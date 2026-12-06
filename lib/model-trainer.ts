/**
 * Model Trainer
 * 
 * Orchestrates data loading, splitting, training, and validation.
 */

import { getAdminDb } from './firebase-admin';
// Define collections locally to avoid importing client-side Firebase SDK
const COLLECTIONS = {
  HISTORICAL_MATCHED_GAMES: 'historical_matched_games',
};
import { MatchedGameData } from './over-under-model';
import { OptimizedModel, optimizeModel } from './model-optimizer';
import {
  predictGameTotal,
  assignConfidence,
  evaluatePrediction,
} from './over-under-model';

export interface ValidationResults {
  overall: {
    totalGames: number;
    correct: number;
    accuracy: number;
    overCorrect: number;
    underCorrect: number;
    pushCount: number;
  };
  byConfidence: {
    high: { total: number; correct: number; accuracy: number };
    medium: { total: number; correct: number; accuracy: number };
    low: { total: number; correct: number; accuracy: number };
  };
  byYear: Record<number, { total: number; correct: number; accuracy: number }>;
  confusionMatrix: {
    predictedOver_actualOver: number;
    predictedOver_actualUnder: number;
    predictedUnder_actualOver: number;
    predictedUnder_actualUnder: number;
    predictedPush: number;
  };
}

/**
 * Load historical matched games from Firebase
 */
export async function loadHistoricalGames(
  startYear: number,
  endYear: number
): Promise<MatchedGameData[]> {
  console.log(`📥 Loading historical games from ${startYear} to ${endYear}...`);
  
  const adminDb = await getAdminDb();
  const games: MatchedGameData[] = [];
  
  try {
    // Query games by year range
    const snapshot = await adminDb
      .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
      .where('year', '>=', startYear)
      .where('year', '<=', endYear)
      .get();
    
    snapshot.forEach((doc) => {
      const data = doc.data();
      
      // Convert Firebase Timestamp to Date if needed
      const gameTime = data.gameTime?.toDate 
        ? data.gameTime.toDate().toISOString()
        : data.gameTime;
      
      // Ensure all required fields exist
      if (
        data.espnData?.totalScore !== undefined &&
        data.historicalOdds?.overUnder !== undefined &&
        data.context?.teamPerformance
      ) {
        games.push({
          gameId: data.gameId || doc.id,
          year: data.year,
          week: data.week,
          espnData: {
            totalScore: data.espnData.totalScore,
          },
          historicalOdds: {
            overUnder: data.historicalOdds.overUnder,
          },
          result: {
            wentOver: data.result?.wentOver || false,
            wentUnder: data.result?.wentUnder || false,
            isPush: data.result?.isPush || false,
          },
          context: {
            venue: {
              isIndoor: data.context?.venue?.isIndoor || false,
            },
            weather: data.context?.weather || undefined,
            timeSlot: data.context?.timeSlot || 'sunday_afternoon',
            gameImportance: {
              playoffImplications: data.context?.gameImportance?.playoffImplications || false,
            },
            teamPerformance: {
              awayTeam: {
                rollingAverages: {
                  last1Game: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last1Game || { pointsScored: 0, pointsAllowed: 0 },
                  last2Games: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last2Games || { pointsScored: 0, pointsAllowed: 0 },
                  last3Games: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last3Games || { pointsScored: 0, pointsAllowed: 0 },
                  last4Games: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last4Games || { pointsScored: 0, pointsAllowed: 0 },
                  last5Games: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last5Games || { pointsScored: 0, pointsAllowed: 0 },
                  last6Games: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last6Games || { pointsScored: 0, pointsAllowed: 0 },
                },
                seasonAverages: {
                  pointsScoredPerGame: data.context?.teamPerformance?.awayTeam?.seasonAverages?.pointsScoredPerGame || 0,
                  pointsAllowedPerGame: data.context?.teamPerformance?.awayTeam?.seasonAverages?.pointsAllowedPerGame || 0,
                },
                weightedAverages: {
                  pointsScored: data.context?.teamPerformance?.awayTeam?.weightedAverages?.pointsScored || 0,
                  pointsAllowed: data.context?.teamPerformance?.awayTeam?.weightedAverages?.pointsAllowed || 0,
                },
              },
              homeTeam: {
                rollingAverages: {
                  last1Game: data.context?.teamPerformance?.awayTeam?.rollingAverages?.last1Game || { pointsScored: 0, pointsAllowed: 0 },
                  last2Games: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last2Games || { pointsScored: 0, pointsAllowed: 0 },
                  last3Games: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last3Games || { pointsScored: 0, pointsAllowed: 0 },
                  last4Games: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last4Games || { pointsScored: 0, pointsAllowed: 0 },
                  last5Games: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last5Games || { pointsScored: 0, pointsAllowed: 0 },
                  last6Games: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last6Games || { pointsScored: 0, pointsAllowed: 0 },
                },
                seasonAverages: {
                  pointsScoredPerGame: data.context?.teamPerformance?.homeTeam?.seasonAverages?.pointsScoredPerGame || 0,
                  pointsAllowedPerGame: data.context?.teamPerformance?.homeTeam?.seasonAverages?.pointsAllowedPerGame || 0,
                },
                weightedAverages: {
                  pointsScored: data.context?.teamPerformance?.homeTeam?.weightedAverages?.pointsScored || 0,
                  pointsAllowed: data.context?.teamPerformance?.homeTeam?.weightedAverages?.pointsAllowed || 0,
                },
              },
            },
            restDays: {
              awayTeam: data.context?.restDays?.awayTeam || 7,
              homeTeam: data.context?.restDays?.homeTeam || 7,
            },
          },
        } as MatchedGameData);
      }
    });
    
    console.log(`✅ Loaded ${games.length} historical games`);
    return games;
  } catch (error) {
    console.error('❌ Error loading historical games:', error);
    throw error;
  }
}

/**
 * Split data into training and test sets
 * Uses time-based split (earlier years for training, later for testing)
 */
export function splitData(
  games: MatchedGameData[],
  trainRatio: number = 0.8
): { train: MatchedGameData[]; test: MatchedGameData[] } {
  // Sort by year and week
  const sorted = [...games].sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    return a.week - b.week;
  });
  
  // Split by time (earlier games for training)
  const splitIndex = Math.floor(sorted.length * trainRatio);
  
  const train = sorted.slice(0, splitIndex);
  const test = sorted.slice(splitIndex);
  
  console.log(`📊 Data split: ${train.length} training, ${test.length} test games`);
  
  // Log year distribution
  const trainYears = new Set(train.map(g => g.year));
  const testYears = new Set(test.map(g => g.year));
  console.log(`   Training years: ${Array.from(trainYears).sort().join(', ')}`);
  console.log(`   Test years: ${Array.from(testYears).sort().join(', ')}`);
  
  return { train, test };
}

/**
 * Train model on training data
 */
export async function trainModel(
  trainGames: MatchedGameData[],
  config?: { generations?: number; populationSize?: number }
): Promise<OptimizedModel> {
  console.log(`🎓 Training model on ${trainGames.length} games...`);
  
  if (trainGames.length === 0) {
    throw new Error('No training games provided');
  }
  
  const optimizedModel = await optimizeModel(trainGames, {
    generations: config?.generations || 150,
    populationSize: config?.populationSize || 75,
  });
  
  return optimizedModel;
}

/**
 * Validate model on test data
 */
export function validateModel(
  model: OptimizedModel,
  testGames: MatchedGameData[]
): ValidationResults {
  console.log(`🔍 Validating model on ${testGames.length} test games...`);
  
  let correct = 0;
  let overCorrect = 0;
  let underCorrect = 0;
  let pushCount = 0;
  
  const byConfidence = {
    high: { total: 0, correct: 0 },
    medium: { total: 0, correct: 0 },
    low: { total: 0, correct: 0 },
  };
  
  const byYear: Record<number, { total: 0; correct: 0 }> = {};
  
  const confusionMatrix = {
    predictedOver_actualOver: 0,
    predictedOver_actualUnder: 0,
    predictedUnder_actualOver: 0,
    predictedUnder_actualUnder: 0,
    predictedPush: 0,
  };
  
  for (const game of testGames) {
    try {
      const predictedTotal = predictGameTotal(game, model.weights);
      const overUnderLine = game.historicalOdds.overUnder;
      const actualTotal = game.espnData.totalScore;
      
      const result = evaluatePrediction(
        predictedTotal,
        actualTotal,
        overUnderLine,
        model.confidenceThresholds
      );
      
      // Track by confidence
      byConfidence[result.confidence].total++;
      if (result.correct) {
        byConfidence[result.confidence].correct++;
      }
      
      // Track by year
      if (!byYear[game.year]) {
        byYear[game.year] = { total: 0, correct: 0 };
      }
      byYear[game.year].total++;
      if (result.correct) {
        byYear[game.year].correct++;
      }
      
      // Overall tracking
      if (result.correct) {
        correct++;
        if (result.predictedResult === 'over') overCorrect++;
        if (result.predictedResult === 'under') underCorrect++;
      }
      
      if (result.predictedResult === 'push' || result.actualResult === 'push') {
        pushCount++;
      }
      
      // Confusion matrix
      if (result.predictedResult === 'over' && result.actualResult === 'over') {
        confusionMatrix.predictedOver_actualOver++;
      } else if (result.predictedResult === 'over' && result.actualResult === 'under') {
        confusionMatrix.predictedOver_actualUnder++;
      } else if (result.predictedResult === 'under' && result.actualResult === 'over') {
        confusionMatrix.predictedUnder_actualOver++;
      } else if (result.predictedResult === 'under' && result.actualResult === 'under') {
        confusionMatrix.predictedUnder_actualUnder++;
      } else {
        confusionMatrix.predictedPush++;
      }
    } catch (error) {
      console.warn(`⚠️ Error validating game ${game.gameId}:`, error);
      continue;
    }
  }
  
  const totalGames = testGames.length;
  const accuracy = totalGames > 0 ? correct / totalGames : 0;
  
  const results: ValidationResults = {
    overall: {
      totalGames,
      correct,
      accuracy,
      overCorrect,
      underCorrect,
      pushCount,
    },
    byConfidence: {
      high: {
        total: byConfidence.high.total,
        correct: byConfidence.high.correct,
        accuracy: byConfidence.high.total > 0 ? byConfidence.high.correct / byConfidence.high.total : 0,
      },
      medium: {
        total: byConfidence.medium.total,
        correct: byConfidence.medium.correct,
        accuracy: byConfidence.medium.total > 0 ? byConfidence.medium.correct / byConfidence.medium.total : 0,
      },
      low: {
        total: byConfidence.low.total,
        correct: byConfidence.low.correct,
        accuracy: byConfidence.low.total > 0 ? byConfidence.low.correct / byConfidence.low.total : 0,
      },
    },
    byYear: Object.fromEntries(
      Object.entries(byYear).map(([year, stats]) => [
        year,
        {
          total: stats.total,
          correct: stats.correct,
          accuracy: stats.total > 0 ? stats.correct / stats.total : 0,
        },
      ])
    ),
    confusionMatrix,
  };
  
  console.log(`✅ Validation complete:`);
  console.log(`   Overall accuracy: ${(accuracy * 100).toFixed(1)}%`);
  console.log(`   High confidence: ${(results.byConfidence.high.accuracy * 100).toFixed(1)}% (${results.byConfidence.high.total} games)`);
  console.log(`   Medium confidence: ${(results.byConfidence.medium.accuracy * 100).toFixed(1)}% (${results.byConfidence.medium.total} games)`);
  console.log(`   Low confidence: ${(results.byConfidence.low.accuracy * 100).toFixed(1)}% (${results.byConfidence.low.total} games)`);
  
  return results;
}




