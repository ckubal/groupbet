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
 * API route to train optimal weights on combined seasons (excluding early weeks)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const trainingYears = searchParams.get('years')?.split(',').map(y => parseInt(y)) || [2023, 2024];
    const excludeWeeks = searchParams.get('excludeWeeks')?.split(',').map(w => parseInt(w)) || [1, 2, 3, 4];
    const testYear = parseInt(searchParams.get('testYear') || '2025');

    console.log(`🎓 Training on years ${trainingYears.join(', ')} excluding weeks ${excludeWeeks.join(', ')}...`);

    const adminDb = await getAdminDb();
    
    // Load training games (exclude early weeks)
    const trainingGames: MatchedGameData[] = [];
    for (const year of trainingYears) {
      for (let week = 1; week <= 18; week++) {
        if (excludeWeeks.includes(week)) continue; // Skip excluded weeks
        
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
            trainingGames.push(game);
          }
        });
      }
    }

    console.log(`📊 Loaded ${trainingGames.length} training games`);

    // Test different last-3-games weight configurations
    const last3Configs: Array<{ name: string; weights: [number, number, number] }> = [
      { name: 'Equal', weights: [1, 1, 1] },
      { name: 'Linear decay', weights: [0.5, 0.333, 0.167] },
      { name: 'Recent-heavy', weights: [0.45, 0.35, 0.20] },
      { name: 'Very recent-heavy', weights: [0.50, 0.30, 0.20] },
      { name: 'Moderate', weights: [0.40, 0.35, 0.25] },
      { name: 'Exponential decay', weights: [0.60, 0.30, 0.10] },
    ];

    // Test factor weights
    const factorWeightRanges = {
      byeWeek: [0, 0.5, 1.0, 1.5, 2.0],
      timeSlot: [0, 0.5, 1.0, 1.5, 2.0],
      playoffImplications: [0, 0.5, 1.0, 1.5, 2.0],
      weather: [0, 0.5, 0.75, 1.0, 1.25, 1.5],
      homeAway: [0, 0.5, 1.0, 1.5],
    };

    let bestConfig: any = null;
    let bestWinRate = 0;

    // First, find best last-3-games weights
    console.log('Testing last-3-games weight configurations...');
    for (const last3Config of last3Configs) {
      let wins = 0;
      let losses = 0;

      for (const game of trainingGames) {
        const predictedTotal = simpleBaselinePrediction(game, {
          lastNGames: 3,
          useContextualAdjustments: false,
          last3GameWeights: last3Config.weights,
        });

        const overUnderLine = game.historicalOdds!.overUnder!;
        const actualTotal = game.espnData!.totalScore!;
        const bet = determineBet(predictedTotal, overUnderLine);
        const won = checkBetResult(bet, actualTotal, overUnderLine);
        if (actualTotal !== overUnderLine) {
          if (won) wins++;
          else losses++;
        }
      }

      const winRate = wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0;
      if (winRate > bestWinRate) {
        bestWinRate = winRate;
        bestConfig = {
          last3GameWeights: last3Config.weights,
          last3GameWeightsName: last3Config.name,
          factorWeights: {},
        };
      }
    }

    console.log(`Best last-3-games: ${bestConfig.last3GameWeightsName} (${bestWinRate.toFixed(1)}%)`);

    // Then test each factor individually with best last-3-games weights
    const optimalFactorWeights: any = {};
    
    for (const [factor, weights] of Object.entries(factorWeightRanges)) {
      let bestFactorWeight = 0;
      let bestFactorWinRate = 0;

      for (const weight of weights) {
        let wins = 0;
        let losses = 0;

        for (const game of trainingGames) {
          const factorWeights: any = {};
          if (factor === 'byeWeek') factorWeights.byeWeek = weight;
          else if (factor === 'timeSlot') factorWeights.timeSlot = weight;
          else if (factor === 'playoffImplications') factorWeights.playoffImplications = weight;
          else if (factor === 'weather') factorWeights.weather = weight;
          else if (factor === 'homeAway') factorWeights.homeAway = weight;

          const predictedTotal = simpleBaselinePrediction(game, {
            lastNGames: 3,
            useContextualAdjustments: true,
            adjustByeWeek: factor === 'byeWeek' || weight > 0,
            adjustTimeSlot: factor === 'timeSlot' || weight > 0,
            adjustPlayoffImplications: factor === 'playoffImplications' || weight > 0,
            adjustWeather: factor === 'weather' || weight > 0,
            factorWeights,
            last3GameWeights: bestConfig.last3GameWeights,
          });

          const overUnderLine = game.historicalOdds!.overUnder!;
          const actualTotal = game.espnData!.totalScore!;
          const bet = determineBet(predictedTotal, overUnderLine);
          const won = checkBetResult(bet, actualTotal, overUnderLine);
          if (actualTotal !== overUnderLine) {
            if (won) wins++;
            else losses++;
          }
        }

        const winRate = wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0;
        if (winRate > bestFactorWinRate) {
          bestFactorWinRate = winRate;
          bestFactorWeight = weight;
        }
      }

      optimalFactorWeights[factor] = bestFactorWeight;
      console.log(`Best ${factor} weight: ${bestFactorWeight} (${bestFactorWinRate.toFixed(1)}%)`);
    }

    bestConfig.factorWeights = optimalFactorWeights;

    // Test combined model with optimal weights
    let combinedWins = 0;
    let combinedLosses = 0;
    let combinedPushes = 0;

    for (const game of trainingGames) {
      const predictedTotal = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: optimalFactorWeights.byeWeek > 0,
        adjustTimeSlot: optimalFactorWeights.timeSlot > 0,
        adjustPlayoffImplications: optimalFactorWeights.playoffImplications > 0,
        adjustWeather: optimalFactorWeights.weather > 0,
        factorWeights: optimalFactorWeights,
        last3GameWeights: bestConfig.last3GameWeights,
      });

      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData!.totalScore!;
      const bet = determineBet(predictedTotal, overUnderLine);
      const won = checkBetResult(bet, actualTotal, overUnderLine);
      const isPush = actualTotal === overUnderLine;

      if (isPush) {
        combinedPushes++;
      } else if (won) {
        combinedWins++;
      } else {
        combinedLosses++;
      }
    }

    const combinedWinRate = combinedWins + combinedLosses > 0
      ? (combinedWins / (combinedWins + combinedLosses)) * 100
      : 0;

    // Test on excluded Q1 weeks (validation)
    const q1Games: MatchedGameData[] = [];
    for (const year of trainingYears) {
      for (const week of excludeWeeks) {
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
            q1Games.push(game);
          }
        });
      }
    }

    let q1Wins = 0;
    let q1Losses = 0;
    let q1Pushes = 0;

    for (const game of q1Games) {
      const predictedTotal = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: optimalFactorWeights.byeWeek > 0,
        adjustTimeSlot: optimalFactorWeights.timeSlot > 0,
        adjustPlayoffImplications: optimalFactorWeights.playoffImplications > 0,
        adjustWeather: optimalFactorWeights.weather > 0,
        factorWeights: optimalFactorWeights,
        last3GameWeights: bestConfig.last3GameWeights,
      });

      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData!.totalScore!;
      const bet = determineBet(predictedTotal, overUnderLine);
      const won = checkBetResult(bet, actualTotal, overUnderLine);
      const isPush = actualTotal === overUnderLine;

      if (isPush) {
        q1Pushes++;
      } else if (won) {
        q1Wins++;
      } else {
        q1Losses++;
      }
    }

    const q1WinRate = q1Wins + q1Losses > 0
      ? (q1Wins / (q1Wins + q1Losses)) * 100
      : 0;

    return NextResponse.json({
      success: true,
      trainingYears,
      excludeWeeks,
      trainingGames: trainingGames.length,
      optimalWeights: bestConfig,
      trainingPerformance: {
        wins: combinedWins,
        losses: combinedLosses,
        pushes: combinedPushes,
        winRate: Math.round(combinedWinRate * 10) / 10,
      },
      q1Validation: {
        games: q1Games.length,
        wins: q1Wins,
        losses: q1Losses,
        pushes: q1Pushes,
        winRate: Math.round(q1WinRate * 10) / 10,
      },
    });

  } catch (error) {
    console.error('❌ Error training on multi-season:', error);
    return NextResponse.json({
      error: 'Failed to train on multi-season',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



