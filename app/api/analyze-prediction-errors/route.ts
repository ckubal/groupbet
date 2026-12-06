import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  simpleBaselinePrediction,
  determineBet,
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
 * API route to analyze prediction errors and scoring trends
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const useMultiSeasonWeights = searchParams.get('multiSeason') === 'true';
    const useAccuracyWeights = searchParams.get('accuracy') === 'true';
    
    // Allow custom weights via params
    const customLast3Weights = searchParams.get('last3GameWeights');
    const customFactorWeights = {
      byeWeek: searchParams.get('byeWeekWeight') ? parseFloat(searchParams.get('byeWeekWeight')!) : undefined,
      timeSlot: searchParams.get('timeSlotWeight') ? parseFloat(searchParams.get('timeSlotWeight')!) : undefined,
      playoffImplications: searchParams.get('playoffWeight') ? parseFloat(searchParams.get('playoffWeight')!) : undefined,
      weather: searchParams.get('weatherWeight') ? parseFloat(searchParams.get('weatherWeight')!) : undefined,
      homeAway: searchParams.get('homeAwayWeight') ? parseFloat(searchParams.get('homeAwayWeight')!) : undefined,
    };

    console.log(`📊 Analyzing prediction errors for ${year}...`);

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

    // Calculate actual average points per game
    const actualTotals = allGames.map(g => g.espnData!.totalScore!);
    const avgActualPoints = actualTotals.reduce((sum, p) => sum + p, 0) / actualTotals.length;

    // Calculate over/under line average
    const overUnderLines = allGames.map(g => g.historicalOdds!.overUnder!);
    const avgOverUnderLine = overUnderLines.reduce((sum, l) => sum + l, 0) / overUnderLines.length;

    // Determine which weights to use
    let last3GameWeights: [number, number, number] | undefined;
    let factorWeights: any = {};
    
    if (customLast3Weights) {
      last3GameWeights = customLast3Weights.split(',').map(w => parseFloat(w.trim())) as [number, number, number];
    } else if (useAccuracyWeights || useMultiSeasonWeights) {
      last3GameWeights = [1, 1, 1];
    } else {
      last3GameWeights = [0.5, 0.333, 0.167];
    }
    
    if (Object.values(customFactorWeights).some(v => v !== undefined)) {
      factorWeights = customFactorWeights;
    } else if (useAccuracyWeights) {
      factorWeights = { timeSlot: 0.5, weather: 1.5, playoffImplications: 0, homeAway: 0, byeWeek: 0 };
    } else if (useMultiSeasonWeights) {
      factorWeights = { playoffImplications: 1.5, weather: 0, homeAway: 0, byeWeek: 0, timeSlot: 0 };
    } else {
      factorWeights = { playoffImplications: 0.5, weather: 1.5, homeAway: 1.5, byeWeek: 0, timeSlot: 0 };
    }

    // Make predictions
    const predictions = allGames.map(game => {
      const predictedTotal = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: (factorWeights.byeWeek ?? 0) > 0,
        adjustTimeSlot: (factorWeights.timeSlot ?? 0) > 0,
        adjustPlayoffImplications: (factorWeights.playoffImplications ?? 0) > 0,
        adjustWeather: (factorWeights.weather ?? 0) > 0,
        factorWeights,
        last3GameWeights,
      });
      return predictedTotal;
    });

    const avgPredictedPoints = predictions.reduce((sum, p) => sum + p, 0) / predictions.length;

    // Analyze errors
    let totalError = 0;
    let totalAbsoluteError = 0;
    let overPredictions = 0; // Predicted higher than actual
    let underPredictions = 0; // Predicted lower than actual
    let exactMatches = 0;
    
    const errors: number[] = [];
    const absoluteErrors: number[] = [];

    for (let i = 0; i < allGames.length; i++) {
      const game = allGames[i];
      const predicted = predictions[i];
      const actual = game.espnData!.totalScore!;
      const error = predicted - actual;
      const absError = Math.abs(error);

      errors.push(error);
      absoluteErrors.push(absError);
      totalError += error;
      totalAbsoluteError += absError;

      if (Math.abs(error) < 0.1) {
        exactMatches++;
      } else if (error > 0) {
        overPredictions++;
      } else {
        underPredictions++;
      }
    }

    const meanError = totalError / allGames.length;
    const meanAbsoluteError = totalAbsoluteError / allGames.length;
    const rootMeanSquaredError = Math.sqrt(
      errors.reduce((sum, e) => sum + e * e, 0) / errors.length
    );

    // Calculate median error
    const sortedErrors = [...errors].sort((a, b) => a - b);
    const medianError = sortedErrors[Math.floor(sortedErrors.length / 2)];

    // Analyze by error magnitude
    const errorRanges = {
      within1: 0,
      within3: 0,
      within5: 0,
      within7: 0,
      over7: 0,
    };

    absoluteErrors.forEach(ae => {
      if (ae <= 1) errorRanges.within1++;
      else if (ae <= 3) errorRanges.within3++;
      else if (ae <= 5) errorRanges.within5++;
      else if (ae <= 7) errorRanges.within7++;
      else errorRanges.over7++;
    });

    // Compare to betting line accuracy
    let bettingWins = 0;
    let bettingLosses = 0;
    let bettingPushes = 0;

    for (let i = 0; i < allGames.length; i++) {
      const game = allGames[i];
      const predicted = predictions[i];
      const actual = game.espnData!.totalScore!;
      const overUnderLine = game.historicalOdds!.overUnder!;
      const bet = determineBet(predicted, overUnderLine);
      
      if (actual > overUnderLine && bet === 'over') bettingWins++;
      else if (actual < overUnderLine && bet === 'under') bettingWins++;
      else if (actual === overUnderLine) bettingPushes++;
      else bettingLosses++;
    }

    const bettingWinRate = bettingWins + bettingLosses > 0
      ? (bettingWins / (bettingWins + bettingLosses)) * 100
      : 0;

    return NextResponse.json({
      success: true,
      year,
      totalGames: allGames.length,
      scoringTrends: {
        avgActualPoints: Math.round(avgActualPoints * 10) / 10,
        avgOverUnderLine: Math.round(avgOverUnderLine * 10) / 10,
        avgPredictedPoints: Math.round(avgPredictedPoints * 10) / 10,
        lineVsActual: Math.round((avgOverUnderLine - avgActualPoints) * 10) / 10,
        predictedVsActual: Math.round((avgPredictedPoints - avgActualPoints) * 10) / 10,
      },
      predictionErrors: {
        meanError: Math.round(meanError * 10) / 10,
        meanAbsoluteError: Math.round(meanAbsoluteError * 10) / 10,
        rootMeanSquaredError: Math.round(rootMeanSquaredError * 10) / 10,
        medianError: Math.round(medianError * 10) / 10,
        overPredictions,
        underPredictions,
        exactMatches,
        overPredictionRate: Math.round((overPredictions / allGames.length) * 100 * 10) / 10,
        underPredictionRate: Math.round((underPredictions / allGames.length) * 100 * 10) / 10,
      },
      errorDistribution: {
        within1: errorRanges.within1,
        within3: errorRanges.within3,
        within5: errorRanges.within5,
        within7: errorRanges.within7,
        over7: errorRanges.over7,
        within1Percent: Math.round((errorRanges.within1 / allGames.length) * 100 * 10) / 10,
        within3Percent: Math.round((errorRanges.within3 / allGames.length) * 100 * 10) / 10,
        within5Percent: Math.round((errorRanges.within5 / allGames.length) * 100 * 10) / 10,
      },
      bettingPerformance: {
        wins: bettingWins,
        losses: bettingLosses,
        pushes: bettingPushes,
        winRate: Math.round(bettingWinRate * 10) / 10,
      },
    });

  } catch (error) {
    console.error('❌ Error analyzing prediction errors:', error);
    return NextResponse.json({
      error: 'Failed to analyze prediction errors',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



