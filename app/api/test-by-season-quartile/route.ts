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
 * API route to analyze model performance by season quartiles
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');

    console.log(`📊 Analyzing ${year} season by quartiles...`);

    const adminDb = await getAdminDb();
    
    // Load all games for the year, grouped by week
    const gamesByWeek: Record<number, MatchedGameData[]> = {};
    for (let week = 1; week <= 18; week++) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      gamesByWeek[week] = [];
      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last3Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last3Games;
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (hasTeamPerformance && hasOverUnderLine && hasActualScore) {
          gamesByWeek[week].push(game);
        }
      });
    }

    // Define quartiles (weeks 1-4, 5-8, 9-12, 13-18)
    const quartiles = [
      { name: 'Q1 (Weeks 1-4)', weeks: [1, 2, 3, 4] },
      { name: 'Q2 (Weeks 5-8)', weeks: [5, 6, 7, 8] },
      { name: 'Q3 (Weeks 9-12)', weeks: [9, 10, 11, 12] },
      { name: 'Q4 (Weeks 13-18)', weeks: [13, 14, 15, 16, 17, 18] },
    ];

    const results: Array<{
      quartile: string;
      weeks: number[];
      totalGames: number;
      baseline: {
        wins: number;
        losses: number;
        pushes: number;
        winRate: number;
      };
      combined: {
        wins: number;
        losses: number;
        pushes: number;
        winRate: number;
      };
      improvement: number;
    }> = [];

    for (const quartile of quartiles) {
      const quartileGames: MatchedGameData[] = [];
      for (const week of quartile.weeks) {
        quartileGames.push(...(gamesByWeek[week] || []));
      }

      let baselineWins = 0;
      let baselineLosses = 0;
      let baselinePushes = 0;
      let combinedWins = 0;
      let combinedLosses = 0;
      let combinedPushes = 0;

      for (const game of quartileGames) {
        const overUnderLine = game.historicalOdds!.overUnder!;
        const actualTotal = game.espnData!.totalScore!;

        // Baseline prediction
        const baselinePrediction = simpleBaselinePrediction(game, {
          lastNGames: 3,
          useContextualAdjustments: false,
        });
        const baselineBet = determineBet(baselinePrediction, overUnderLine);
        const baselineWon = checkBetResult(baselineBet, actualTotal, overUnderLine);
        const baselineIsPush = actualTotal === overUnderLine;

        if (baselineIsPush) {
          baselinePushes++;
        } else if (baselineWon) {
          baselineWins++;
        } else {
          baselineLosses++;
        }

        // Combined model prediction
        const combinedPrediction = simpleBaselinePrediction(game, {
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
        const combinedBet = determineBet(combinedPrediction, overUnderLine);
        const combinedWon = checkBetResult(combinedBet, actualTotal, overUnderLine);
        const combinedIsPush = actualTotal === overUnderLine;

        if (combinedIsPush) {
          combinedPushes++;
        } else if (combinedWon) {
          combinedWins++;
        } else {
          combinedLosses++;
        }
      }

      const baselineTotalBets = baselineWins + baselineLosses;
      const baselineWinRate = baselineTotalBets > 0 ? (baselineWins / baselineTotalBets) * 100 : 0;

      const combinedTotalBets = combinedWins + combinedLosses;
      const combinedWinRate = combinedTotalBets > 0 ? (combinedWins / combinedTotalBets) * 100 : 0;

      results.push({
        quartile: quartile.name,
        weeks: quartile.weeks,
        totalGames: quartileGames.length,
        baseline: {
          wins: baselineWins,
          losses: baselineLosses,
          pushes: baselinePushes,
          winRate: Math.round(baselineWinRate * 10) / 10,
        },
        combined: {
          wins: combinedWins,
          losses: combinedLosses,
          pushes: combinedPushes,
          winRate: Math.round(combinedWinRate * 10) / 10,
        },
        improvement: Math.round((combinedWinRate - baselineWinRate) * 10) / 10,
      });
    }

    // Calculate overall totals
    const overallBaseline = {
      wins: results.reduce((sum, r) => sum + r.baseline.wins, 0),
      losses: results.reduce((sum, r) => sum + r.baseline.losses, 0),
      pushes: results.reduce((sum, r) => sum + r.baseline.pushes, 0),
    };
    const overallBaselineTotal = overallBaseline.wins + overallBaseline.losses;
    const overallBaselineWinRate = overallBaselineTotal > 0
      ? Math.round((overallBaseline.wins / overallBaselineTotal) * 100 * 10) / 10
      : 0;

    const overallCombined = {
      wins: results.reduce((sum, r) => sum + r.combined.wins, 0),
      losses: results.reduce((sum, r) => sum + r.combined.losses, 0),
      pushes: results.reduce((sum, r) => sum + r.combined.pushes, 0),
    };
    const overallCombinedTotal = overallCombined.wins + overallCombined.losses;
    const overallCombinedWinRate = overallCombinedTotal > 0
      ? Math.round((overallCombined.wins / overallCombinedTotal) * 100 * 10) / 10
      : 0;

    return NextResponse.json({
      success: true,
      year,
      quartiles: results,
      overall: {
        baseline: {
          ...overallBaseline,
          winRate: overallBaselineWinRate,
        },
        combined: {
          ...overallCombined,
          winRate: overallCombinedWinRate,
        },
        improvement: Math.round((overallCombinedWinRate - overallBaselineWinRate) * 10) / 10,
      },
    });

  } catch (error) {
    console.error('❌ Error analyzing by quartile:', error);
    return NextResponse.json({
      error: 'Failed to analyze by quartile',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



