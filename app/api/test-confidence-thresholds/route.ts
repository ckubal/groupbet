import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  simpleBaselinePrediction,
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
 * Assign confidence based on margin between prediction and line
 */
function assignConfidence(
  predictedTotal: number,
  overUnderLine: number,
  highThreshold: number,
  mediumThreshold: number
): 'high' | 'medium' | 'low' {
  const margin = Math.abs(predictedTotal - overUnderLine);
  
  if (margin >= highThreshold) {
    return 'high';
  } else if (margin >= mediumThreshold) {
    return 'medium';
  } else {
    return 'low';
  }
}

/**
 * API route to test different confidence threshold strategies
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');

    console.log(`🧪 Testing confidence thresholds on ${year}...`);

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

    // Test different threshold combinations
    const thresholdConfigs = [
      { name: 'Current (7/3)', high: 7, medium: 3 },
      { name: 'Tighter (5/2)', high: 5, medium: 2 },
      { name: 'Very Tight (4/1.5)', high: 4, medium: 1.5 },
      { name: 'Wide (10/5)', high: 10, medium: 5 },
      { name: 'Inverted Logic (3/7)', high: 3, medium: 7 }, // Smaller margin = higher confidence
    ];

    const results: Array<{
      name: string;
      thresholds: { high: number; medium: number };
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

    for (const config of thresholdConfigs) {
      let wins = 0;
      let losses = 0;
      let pushes = 0;
      const confidenceBreakdown = {
        high: { total: 0, wins: 0 },
        medium: { total: 0, wins: 0 },
        low: { total: 0, wins: 0 },
      };

      for (const game of allGames) {
        const predictedTotal = simpleBaselinePrediction(game, {
          lastNGames: 3,
          useContextualAdjustments: true,
          adjustByeWeek: false,
          adjustTimeSlot: false,
          adjustPlayoffImplications: true,
          adjustWeather: true,
          factorWeights: {
            playoffImplications: 0.5,
            weather: 1.5,
            homeAway: 1.5,
          },
          last3GameWeights: [0.5, 0.333, 0.167],
        });

        const overUnderLine = game.historicalOdds!.overUnder!;
        const actualTotal = game.espnData!.totalScore!;
        const confidence = assignConfidence(
          predictedTotal,
          overUnderLine,
          config.high,
          config.medium
        );
        const bet = determineBet(predictedTotal, overUnderLine);
        const won = checkBetResult(bet, actualTotal, overUnderLine);
        const isPush = actualTotal === overUnderLine;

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
        thresholds: { high: config.high, medium: config.medium },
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
        thresholds: bestResult.thresholds,
        winRate: bestResult.winRate,
        wins: bestResult.wins,
        losses: bestResult.losses,
        confidenceBreakdown: bestResult.confidenceBreakdown,
      },
    });

  } catch (error) {
    console.error('❌ Error testing confidence thresholds:', error);
    return NextResponse.json({
      error: 'Failed to test confidence thresholds',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



