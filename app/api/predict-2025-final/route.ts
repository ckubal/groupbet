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
 * Final improved 2025 betting algorithm
 * Uses:
 * - Multi-season optimal weights (2023+2024 training)
 * - Bias correction for 2025's higher scoring (+3.0 points)
 * - Very tight confidence strategy (high when model and market strongly agree)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2025');
    const biasCorrection = parseFloat(searchParams.get('biasCorrection') || '3.0');
    const confidenceStrategy = searchParams.get('confidenceStrategy') || 'very_tight';

    console.log(`🎯 Final improved ${year} algorithm (bias: +${biasCorrection}, confidence: ${confidenceStrategy})...`);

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

    // Test baseline (no bias correction, traditional confidence)
    let baselineWins = 0;
    let baselineLosses = 0;
    let baselinePushes = 0;
    const baselineConfidence = {
      high: { total: 0, wins: 0 },
      medium: { total: 0, wins: 0 },
      low: { total: 0, wins: 0 },
    };

    // Test improved model (with bias correction and better confidence)
    let improvedWins = 0;
    let improvedLosses = 0;
    let improvedPushes = 0;
    const improvedConfidence = {
      high: { total: 0, wins: 0 },
      medium: { total: 0, wins: 0 },
      low: { total: 0, wins: 0 },
    };

    let totalError = 0;
    let totalAbsoluteError = 0;
    let totalSquaredError = 0;

    for (const game of allGames) {
      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData!.totalScore!;

      // Baseline prediction (no bias correction, traditional confidence)
      const baselinePrediction = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: false,
        adjustTimeSlot: false,
        adjustPlayoffImplications: true,
        adjustWeather: true,
        factorWeights: {
          playoffImplications: 1.5,
          weather: 0,
          homeAway: 0,
        },
        last3GameWeights: [1, 1, 1],
      });
      const baselineConf = assignSimpleConfidence(baselinePrediction, overUnderLine, 'traditional');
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

      // Improved prediction (with bias correction and better confidence strategy)
      const improvedPrediction = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: false,
        adjustTimeSlot: false,
        adjustPlayoffImplications: true,
        adjustWeather: true,
        factorWeights: {
          playoffImplications: 1.5,
          weather: 0,
          homeAway: 0,
        },
        last3GameWeights: [1, 1, 1],
        biasCorrection, // Add bias correction for 2025's higher scoring
      });

      const improvedConf = assignSimpleConfidence(
        improvedPrediction,
        overUnderLine,
        confidenceStrategy as 'traditional' | 'tight' | 'very_tight'
      );
      const improvedBet = determineBet(improvedPrediction, overUnderLine);
      const improvedWon = checkBetResult(improvedBet, actualTotal, overUnderLine);
      const improvedIsPush = actualTotal === overUnderLine;

      improvedConfidence[improvedConf].total++;
      if (improvedIsPush) {
        improvedPushes++;
      } else if (improvedWon) {
        improvedWins++;
        improvedConfidence[improvedConf].wins++;
      } else {
        improvedLosses++;
      }

      // Track error metrics
      const error = improvedPrediction - actualTotal;
      totalError += error;
      totalAbsoluteError += Math.abs(error);
      totalSquaredError += error * error;
    }

    const baselineTotalBets = baselineWins + baselineLosses;
    const baselineWinRate = baselineTotalBets > 0 ? (baselineWins / baselineTotalBets) * 100 : 0;

    const improvedTotalBets = improvedWins + improvedLosses;
    const improvedWinRate = improvedTotalBets > 0 ? (improvedWins / improvedTotalBets) * 100 : 0;

    const meanError = totalError / allGames.length;
    const meanAbsoluteError = totalAbsoluteError / allGames.length;
    const rootMeanSquaredError = Math.sqrt(totalSquaredError / allGames.length);

    return NextResponse.json({
      success: true,
      year,
      totalGames: allGames.length,
      algorithm: 'improved_2025',
      configuration: {
        biasCorrection,
        confidenceStrategy,
        weights: {
          last3GameWeights: [1, 1, 1],
          factorWeights: {
            playoffImplications: 1.5,
            weather: 0,
            homeAway: 0,
            byeWeek: 0,
            timeSlot: 0,
          },
        },
      },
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
      improved: {
        wins: improvedWins,
        losses: improvedLosses,
        pushes: improvedPushes,
        winRate: Math.round(improvedWinRate * 10) / 10,
        accuracyMetrics: {
          meanError: Math.round(meanError * 10) / 10,
          meanAbsoluteError: Math.round(meanAbsoluteError * 10) / 10,
          rootMeanSquaredError: Math.round(rootMeanSquaredError * 10) / 10,
        },
        confidenceBreakdown: {
          high: {
            total: improvedConfidence.high.total,
            wins: improvedConfidence.high.wins,
            winRate: improvedConfidence.high.total > 0
              ? Math.round((improvedConfidence.high.wins / improvedConfidence.high.total) * 100 * 10) / 10
              : 0,
            percentageOfGames: Math.round((improvedConfidence.high.total / allGames.length) * 100 * 10) / 10,
          },
          medium: {
            total: improvedConfidence.medium.total,
            wins: improvedConfidence.medium.wins,
            winRate: improvedConfidence.medium.total > 0
              ? Math.round((improvedConfidence.medium.wins / improvedConfidence.medium.total) * 100 * 10) / 10
              : 0,
            percentageOfGames: Math.round((improvedConfidence.medium.total / allGames.length) * 100 * 10) / 10,
          },
          low: {
            total: improvedConfidence.low.total,
            wins: improvedConfidence.low.wins,
            winRate: improvedConfidence.low.total > 0
              ? Math.round((improvedConfidence.low.wins / improvedConfidence.low.total) * 100 * 10) / 10
              : 0,
            percentageOfGames: Math.round((improvedConfidence.low.total / allGames.length) * 100 * 10) / 10,
          },
        },
      },
      improvement: {
        winRateImprovement: Math.round((improvedWinRate - baselineWinRate) * 10) / 10,
        percentageImprovement: baselineWinRate > 0
          ? Math.round(((improvedWinRate - baselineWinRate) / baselineWinRate) * 100 * 10) / 10
          : 0,
      },
    });

  } catch (error) {
    console.error('❌ Error testing final improved algorithm:', error);
    return NextResponse.json({
      error: 'Failed to test final improved algorithm',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



