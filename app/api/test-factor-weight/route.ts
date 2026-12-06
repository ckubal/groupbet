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
 * API route to test individual factors with different weights
 * Tests a single factor across a range of weight values using grid search
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const factor = searchParams.get('factor') || 'byeWeek';
    const weightRangeParam = searchParams.get('weightRange') || '0,0.5,1.0,1.5,2.0';
    const useBaseline = searchParams.get('baseline') !== 'false';
    const last3GameWeightsParam = searchParams.get('last3GameWeights'); // e.g., "0.45,0.35,0.20"

    const weightRange = weightRangeParam.split(',').map(w => parseFloat(w.trim()));
    const last3GameWeights: [number, number, number] | undefined = last3GameWeightsParam
      ? last3GameWeightsParam.split(',').map(w => parseFloat(w.trim())) as [number, number, number]
      : undefined;

    console.log(`🧪 Testing factor "${factor}" on ${year} with weights: ${weightRange.join(', ')}...`);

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

    // Test each weight value
    const results: Array<{
      weight: number;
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

    for (const weight of weightRange) {
      let wins = 0;
      let losses = 0;
      let pushes = 0;
      const confidenceBreakdown = {
        high: { total: 0, wins: 0 },
        medium: { total: 0, wins: 0 },
        low: { total: 0, wins: 0 },
      };

      for (const game of allGames) {
        // Configure factor weights based on which factor we're testing
        const factorWeights: any = {};
        if (factor === 'byeWeek') {
          factorWeights.byeWeek = weight;
        } else if (factor === 'timeSlot') {
          factorWeights.timeSlot = weight;
        } else if (factor === 'playoffImplications') {
          factorWeights.playoffImplications = weight;
        } else if (factor === 'weather') {
          factorWeights.weather = weight;
        } else if (factor === 'homeAway') {
          factorWeights.homeAway = weight;
        }

        // Make prediction
        const predictedTotal = simpleBaselinePrediction(game, {
          lastNGames: 3,
          useContextualAdjustments: useBaseline,
          adjustByeWeek: factor === 'byeWeek' || useBaseline,
          adjustTimeSlot: factor === 'timeSlot' || useBaseline,
          adjustPlayoffImplications: factor === 'playoffImplications' || useBaseline,
          adjustWeather: factor === 'weather' || useBaseline,
          factorWeights,
          last3GameWeights,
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
        weight,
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

    // Find best weight
    const bestResult = results.reduce((best, current) => 
      current.winRate > best.winRate ? current : best
    );

    return NextResponse.json({
      success: true,
      year,
      factor,
      useBaseline,
      last3GameWeights,
      totalGames: allGames.length,
      results,
      bestWeight: {
        weight: bestResult.weight,
        winRate: bestResult.winRate,
        wins: bestResult.wins,
        losses: bestResult.losses,
        confidenceBreakdown: bestResult.confidenceBreakdown,
      },
    });

  } catch (error) {
    console.error('❌ Error testing factor weight:', error);
    return NextResponse.json({
      error: 'Failed to test factor weight',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



