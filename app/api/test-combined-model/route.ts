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
 * API route to test combined model with all factors and optimal weights
 * Compares combined model against baseline
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    
    // Optimal weights (to be updated after testing)
    const optimalWeights = {
      last3GameWeights: [0.45, 0.35, 0.20] as [number, number, number], // Default, can be overridden
      factorWeights: {
        byeWeek: 1.5, // Default, can be overridden via params
        timeSlot: 1.0,
        playoffImplications: 1.0,
        weather: 1.0,
        homeAway: 1.0,
      },
    };

    // Allow override via params
    const last3GameWeightsParam = searchParams.get('last3GameWeights');
    if (last3GameWeightsParam) {
      optimalWeights.last3GameWeights = last3GameWeightsParam.split(',').map(w => parseFloat(w.trim())) as [number, number, number];
    }
    if (searchParams.get('byeWeekWeight')) {
      optimalWeights.factorWeights.byeWeek = parseFloat(searchParams.get('byeWeekWeight')!);
    }
    if (searchParams.get('timeSlotWeight')) {
      optimalWeights.factorWeights.timeSlot = parseFloat(searchParams.get('timeSlotWeight')!);
    }
    if (searchParams.get('playoffWeight')) {
      optimalWeights.factorWeights.playoffImplications = parseFloat(searchParams.get('playoffWeight')!);
    }
    if (searchParams.get('weatherWeight')) {
      optimalWeights.factorWeights.weather = parseFloat(searchParams.get('weatherWeight')!);
    }
    if (searchParams.get('homeAwayWeight')) {
      optimalWeights.factorWeights.homeAway = parseFloat(searchParams.get('homeAwayWeight')!);
    }

    console.log(`🧪 Testing combined model on ${year} with optimal weights...`);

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

    // Test baseline (equal weights, no adjustments)
    let baselineWins = 0;
    let baselineLosses = 0;
    let baselinePushes = 0;
    const baselineConfidence = {
      high: { total: 0, wins: 0 },
      medium: { total: 0, wins: 0 },
      low: { total: 0, wins: 0 },
    };

    // Test combined model
    let combinedWins = 0;
    let combinedLosses = 0;
    let combinedPushes = 0;
    const combinedConfidence = {
      high: { total: 0, wins: 0 },
      medium: { total: 0, wins: 0 },
      low: { total: 0, wins: 0 },
    };

    for (const game of allGames) {
      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData!.totalScore!;

      // Baseline prediction (equal weights, no adjustments)
      const baselinePrediction = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: false,
      });
      const baselineConf = assignSimpleConfidence(baselinePrediction, overUnderLine);
      const baselineBet = determineBet(baselinePrediction, overUnderLine);
      const baselineWon = checkBetResult(baselineBet, actualTotal, overUnderLine);
      const baselineIsPush = actualTotal === overUnderLine;

      baselineConfidence[baselineConf].total++;
      if (baselineIsPush) {
        baselinePushes++;
      } else if (baselineWon) {
        baselineWins++;
        baselineConfidence[baselineConf].wins++;
      } else {
        baselineLosses++;
      }

      // Combined model prediction
      const combinedPrediction = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: true,
        adjustTimeSlot: true,
        adjustPlayoffImplications: true,
        adjustWeather: true,
        factorWeights: optimalWeights.factorWeights,
        last3GameWeights: optimalWeights.last3GameWeights,
      });
      const combinedConf = assignSimpleConfidence(combinedPrediction, overUnderLine);
      const combinedBet = determineBet(combinedPrediction, overUnderLine);
      const combinedWon = checkBetResult(combinedBet, actualTotal, overUnderLine);
      const combinedIsPush = actualTotal === overUnderLine;

      combinedConfidence[combinedConf].total++;
      if (combinedIsPush) {
        combinedPushes++;
      } else if (combinedWon) {
        combinedWins++;
        combinedConfidence[combinedConf].wins++;
      } else {
        combinedLosses++;
      }
    }

    const baselineTotalBets = baselineWins + baselineLosses;
    const baselineWinRate = baselineTotalBets > 0 ? (baselineWins / baselineTotalBets) * 100 : 0;

    const combinedTotalBets = combinedWins + combinedLosses;
    const combinedWinRate = combinedTotalBets > 0 ? (combinedWins / combinedTotalBets) * 100 : 0;

    const improvement = combinedWinRate - baselineWinRate;

    return NextResponse.json({
      success: true,
      year,
      totalGames: allGames.length,
      optimalWeights,
      baseline: {
        wins: baselineWins,
        losses: baselineLosses,
        pushes: baselinePushes,
        winRate: Math.round(baselineWinRate * 10) / 10,
        confidenceBreakdown: {
          high: {
            total: baselineConfidence.high.total,
            wins: baselineConfidence.high.wins,
            winRate: baselineConfidence.high.total > 0
              ? Math.round((baselineConfidence.high.wins / baselineConfidence.high.total) * 100 * 10) / 10
              : 0,
          },
          medium: {
            total: baselineConfidence.medium.total,
            wins: baselineConfidence.medium.wins,
            winRate: baselineConfidence.medium.total > 0
              ? Math.round((baselineConfidence.medium.wins / baselineConfidence.medium.total) * 100 * 10) / 10
              : 0,
          },
          low: {
            total: baselineConfidence.low.total,
            wins: baselineConfidence.low.wins,
            winRate: baselineConfidence.low.total > 0
              ? Math.round((baselineConfidence.low.wins / baselineConfidence.low.total) * 100 * 10) / 10
              : 0,
          },
        },
      },
      combined: {
        wins: combinedWins,
        losses: combinedLosses,
        pushes: combinedPushes,
        winRate: Math.round(combinedWinRate * 10) / 10,
        confidenceBreakdown: {
          high: {
            total: combinedConfidence.high.total,
            wins: combinedConfidence.high.wins,
            winRate: combinedConfidence.high.total > 0
              ? Math.round((combinedConfidence.high.wins / combinedConfidence.high.total) * 100 * 10) / 10
              : 0,
          },
          medium: {
            total: combinedConfidence.medium.total,
            wins: combinedConfidence.medium.wins,
            winRate: combinedConfidence.medium.total > 0
              ? Math.round((combinedConfidence.medium.wins / combinedConfidence.medium.total) * 100 * 10) / 10
              : 0,
          },
          low: {
            total: combinedConfidence.low.total,
            wins: combinedConfidence.low.wins,
            winRate: combinedConfidence.low.total > 0
              ? Math.round((combinedConfidence.low.wins / combinedConfidence.low.total) * 100 * 10) / 10
              : 0,
          },
        },
      },
      improvement: {
        winRateImprovement: Math.round(improvement * 10) / 10,
        percentageImprovement: baselineWinRate > 0
          ? Math.round((improvement / baselineWinRate) * 100 * 10) / 10
          : 0,
      },
    });

  } catch (error) {
    console.error('❌ Error testing combined model:', error);
    return NextResponse.json({
      error: 'Failed to test combined model',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



