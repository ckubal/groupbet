import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  simpleBaselinePrediction,
  assignSimpleConfidence,
  determineBet,
  checkBetResult,
} from '@/lib/simple-baseline-model';
import { MatchedGameData } from '@/lib/over-under-model';

const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

function convertToMatchedGameData(data: any, docId: string): MatchedGameData {
  return {
    gameId: data.gameId || docId,
    year: data.year,
    week: data.week,
    espnData: {
      totalScore: data.espnData?.totalScore,
    },
    historicalOdds: {
      overUnder: data.historicalOdds?.overUnder,
    },
    result: {
      wentOver: data.result?.wentOver || false,
      wentUnder: data.result?.wentUnder || false,
      isPush: data.result?.isPush || false,
    },
    context: data.context || {},
  } as MatchedGameData;
}

/**
 * API route to test different weight distributions for last 3 games
 * Tests various weight configurations to find optimal distribution
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');

    // Predefined weight configurations to test
    const weightConfigs: Array<{ name: string; weights: [number, number, number] }> = [
      { name: 'Equal', weights: [1, 1, 1] }, // 33.3% each
      { name: 'Recent-heavy', weights: [0.45, 0.35, 0.20] }, // 45%/35%/20%
      { name: 'Very recent-heavy', weights: [0.50, 0.30, 0.20] }, // 50%/30%/20%
      { name: 'Moderate', weights: [0.40, 0.35, 0.25] }, // 40%/35%/25%
      { name: 'Linear decay', weights: [0.50, 0.333, 0.167] }, // 50%/33.3%/16.7%
      { name: 'Exponential decay', weights: [0.60, 0.30, 0.10] }, // 60%/30%/10%
    ];

    console.log(`🧪 Testing weighted baseline models on ${year}...`);

    const adminDb = await getAdminDb();
    
    // Load all games for the year
    const allGames: MatchedGameData[] = [];
    for (let week = 1; week <= 18; week++) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        // Only include games with required data
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last3Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last3Games;
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (hasTeamPerformance && hasOverUnderLine && hasActualScore) {
          allGames.push(game);
        }
      });
    }

    console.log(`📊 Loaded ${allGames.length} games for ${year}`);

    // Test each weight configuration
    const results: Array<{
      name: string;
      weights: [number, number, number];
      totalGames: number;
      wins: number;
      losses: number;
      pushes: number;
      winRate: number;
      confidenceBreakdown: {
        high: { total: number; wins: number; winRate: number };
        medium: { total: number; wins: number; winRate: number };
        low: { total: number; wins: number; winRate: number };
      };
    }> = [];

    for (const config of weightConfigs) {
      let wins = 0;
      let losses = 0;
      let pushes = 0;
      const confidenceBreakdown = {
        high: { total: 0, wins: 0 },
        medium: { total: 0, wins: 0 },
        low: { total: 0, wins: 0 },
      };

      for (const game of allGames) {
        // Make prediction with weighted last 3 games, no contextual adjustments
        const predictedTotal = simpleBaselinePrediction(game, {
          lastNGames: 3,
          useContextualAdjustments: false,
          last3GameWeights: config.weights,
        });

        const overUnderLine = game.historicalOdds!.overUnder!;
        const actualTotal = game.espnData!.totalScore!;
        const confidence = assignSimpleConfidence(predictedTotal, overUnderLine);
        const bet = determineBet(predictedTotal, overUnderLine);
        const won = checkBetResult(bet, actualTotal, overUnderLine);
        const isPush = actualTotal === overUnderLine;

        // Track results
        confidenceBreakdown[confidence].total++;
        if (isPush) {
          pushes++;
        } else if (won) {
          wins++;
          confidenceBreakdown[confidence].wins++;
        } else {
          losses++;
        }
      }

      const totalBets = wins + losses;
      const winRate = totalBets > 0 ? (wins / totalBets) * 100 : 0;

      results.push({
        name: config.name,
        weights: config.weights,
        totalGames: allGames.length,
        wins,
        losses,
        pushes,
        winRate: Math.round(winRate * 10) / 10,
        confidenceBreakdown: {
          high: {
            total: confidenceBreakdown.high.total,
            wins: confidenceBreakdown.high.wins,
            winRate: confidenceBreakdown.high.total > 0
              ? Math.round((confidenceBreakdown.high.wins / confidenceBreakdown.high.total) * 100 * 10) / 10
              : 0,
          },
          medium: {
            total: confidenceBreakdown.medium.total,
            wins: confidenceBreakdown.medium.wins,
            winRate: confidenceBreakdown.medium.total > 0
              ? Math.round((confidenceBreakdown.medium.wins / confidenceBreakdown.medium.total) * 100 * 10) / 10
              : 0,
          },
          low: {
            total: confidenceBreakdown.low.total,
            wins: confidenceBreakdown.low.wins,
            winRate: confidenceBreakdown.low.total > 0
              ? Math.round((confidenceBreakdown.low.wins / confidenceBreakdown.low.total) * 100 * 10) / 10
              : 0,
          },
        },
      });
    }

    // Find best configuration
    const bestResult = results.reduce((best, current) => 
      current.winRate > best.winRate ? current : best
    );

    return NextResponse.json({
      success: true,
      year,
      totalGames: allGames.length,
      results,
      bestConfiguration: {
        name: bestResult.name,
        weights: bestResult.weights,
        winRate: bestResult.winRate,
        wins: bestResult.wins,
        losses: bestResult.losses,
        confidenceBreakdown: bestResult.confidenceBreakdown,
      },
    });

  } catch (error) {
    console.error('❌ Error testing weighted baseline:', error);
    return NextResponse.json({
      error: 'Failed to test weighted baseline',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



