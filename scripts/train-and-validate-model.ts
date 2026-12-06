/**
 * Script to train and validate the over/under prediction model
 * 
 * This script:
 * 1. Checks for historical matched games
 * 2. Trains the model if data exists
 * 3. Backtests the model on all historical data
 */

// Use Firebase Admin SDK directly (no client SDK needed)
import { getFirestore } from '../lib/firebase-admin';
import { COLLECTIONS } from '../lib/firebase-service';
import { Timestamp } from 'firebase-admin/firestore';
import type { MatchedGameData } from '../lib/over-under-model';

// Load historical games directly using Admin SDK
async function loadHistoricalGamesDirect(
  startYear: number,
  endYear: number
): Promise<MatchedGameData[]> {
  console.log(`📥 Loading historical games from ${startYear} to ${endYear}...`);
  
  const adminDb = getFirestore();
  const games: MatchedGameData[] = [];
  
  try {
    const snapshot = await adminDb
      .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
      .where('year', '>=', startYear)
      .where('year', '<=', endYear)
      .get();
    
    snapshot.forEach((doc) => {
      const data = doc.data();
      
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
                  last1Game: data.context?.teamPerformance?.homeTeam?.rollingAverages?.last1Game || { pointsScored: 0, pointsAllowed: 0 },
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

// Split data function
function splitData(
  games: MatchedGameData[],
  trainRatio: number = 0.8
): { train: MatchedGameData[]; test: MatchedGameData[] } {
  const sorted = [...games].sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    return a.week - b.week;
  });
  
  const splitIndex = Math.floor(sorted.length * trainRatio);
  const train = sorted.slice(0, splitIndex);
  const test = sorted.slice(splitIndex);
  
  console.log(`📊 Data split: ${train.length} training, ${test.length} test games`);
  
  const trainYears = new Set(train.map(g => g.year));
  const testYears = new Set(test.map(g => g.year));
  console.log(`   Training years: ${Array.from(trainYears).sort().join(', ')}`);
  console.log(`   Test years: ${Array.from(testYears).sort().join(', ')}`);
  
  return { train, test };
}

// Import training functions
async function trainModelDirect(
  trainGames: MatchedGameData[],
  config?: { generations?: number; populationSize?: number }
) {
  const { optimizeModel } = await import('../lib/model-optimizer');
  console.log(`🎓 Training model on ${trainGames.length} games...`);
  
  if (trainGames.length === 0) {
    throw new Error('No training games provided');
  }
  
  return await optimizeModel(trainGames, {
    generations: config?.generations || 150,
    populationSize: config?.populationSize || 75,
  });
}

// Import validation function
function validateModelDirect(
  model: { weights: any; confidenceThresholds: any },
  testGames: MatchedGameData[]
) {
  const { validateModel } = require('../lib/model-trainer');
  return validateModel(model, testGames);
}

async function main() {
  console.log('🚀 Starting model training and validation process...\n');

  // Step 1: Check for historical data
  console.log('📊 Step 1: Checking for historical matched games...');
  const startYear = 2021;
  const endYear = 2024;
  
  try {
    const allGames = await loadHistoricalGamesDirect(startYear, endYear + 1);
    
    if (allGames.length === 0) {
      console.log('❌ No historical matched games found!');
      console.log('   Please run the batch analysis first:');
      console.log('   GET /api/analyze-all-historical-games?startYear=2021&endYear=2024');
      process.exit(1);
    }
    
    console.log(`✅ Found ${allGames.length} historical matched games`);
    
    // Check year distribution
    const yearCounts: Record<number, number> = {};
    allGames.forEach(game => {
      yearCounts[game.year] = (yearCounts[game.year] || 0) + 1;
    });
    console.log('   Year distribution:');
    Object.entries(yearCounts).sort().forEach(([year, count]) => {
      console.log(`     ${year}: ${count} games`);
    });
    
  } catch (error) {
    console.error('❌ Error loading historical games:', error);
    process.exit(1);
  }

  // Step 2: Split data
  console.log('\n📊 Step 2: Splitting data into train/test sets...');
  const { train, test } = splitData(allGames, 0.8);
  
  if (train.length === 0 || test.length === 0) {
    console.error('❌ Insufficient data for training/testing split');
    process.exit(1);
  }

  // Step 3: Train model
  console.log('\n🎓 Step 3: Training model...');
  console.log(`   Training on ${train.length} games`);
  console.log(`   This may take 30-60 minutes...\n`);
  
  const trainingStartTime = Date.now();
  let optimizedModel;
  
  try {
    optimizedModel = await trainModelDirect(train, {
      generations: 150,
      populationSize: 75,
    });
    const trainingTime = (Date.now() - trainingStartTime) / 1000 / 60;
    console.log(`\n✅ Training completed in ${trainingTime.toFixed(1)} minutes`);
  } catch (error) {
    console.error('❌ Error training model:', error);
    process.exit(1);
  }

  // Step 4: Validate on test set
  console.log('\n🔍 Step 4: Validating on test set...');
  const validationResults = validateModelDirect(optimizedModel, test);
  
  // Step 5: Save model
  console.log('\n💾 Step 5: Saving model to Firebase...');
  const modelData = {
    weights: optimizedModel.weights,
    confidenceThresholds: optimizedModel.confidenceThresholds,
    fitness: optimizedModel.fitness,
    validationResults,
    trainedOnGames: train.length,
    testAccuracy: validationResults.overall.accuracy,
  };
  
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  
  // Save using Admin SDK directly
  const adminDb = getFirestore();
  const currentRef = adminDb.collection(COLLECTIONS.OPTIMIZED_MODELS).doc('current');
  const timestampRef = adminDb.collection(COLLECTIONS.OPTIMIZED_MODELS).doc(timestamp);
  
  const dataToSave = {
    version: 'current',
    ...modelData,
    trainedAt: Timestamp.now(),
  };
  
  await currentRef.set(dataToSave);
  await timestampRef.set({ ...dataToSave, version: timestamp });
  console.log(`✅ Model saved as 'current' and '${timestamp}'`);

  // Step 6: Backtest on all historical data
  console.log('\n🔬 Step 6: Backtesting on all historical data...');
  const allHistoricalGames = await loadHistoricalGamesDirect(2021, 2025);
  
  let backtestCorrect = 0;
  let backtestHighCorrect = 0;
  let backtestMediumCorrect = 0;
  let backtestLowCorrect = 0;
  let backtestHighTotal = 0;
  let backtestMediumTotal = 0;
  let backtestLowTotal = 0;
  
  const { predictGameTotal, assignConfidence, evaluatePrediction } = await import('../lib/over-under-model');
  
  for (const game of allHistoricalGames) {
    try {
      const predictedTotal = predictGameTotal(game, optimizedModel.weights);
      const overUnderLine = game.historicalOdds.overUnder;
      const actualTotal = game.espnData.totalScore;
      
      const result = evaluatePrediction(
        predictedTotal,
        actualTotal,
        overUnderLine,
        optimizedModel.confidenceThresholds
      );
      
      if (result.correct) {
        backtestCorrect++;
      }
      
      if (result.confidence === 'high') {
        backtestHighTotal++;
        if (result.correct) backtestHighCorrect++;
      } else if (result.confidence === 'medium') {
        backtestMediumTotal++;
        if (result.correct) backtestMediumCorrect++;
      } else {
        backtestLowTotal++;
        if (result.correct) backtestLowCorrect++;
      }
    } catch (error) {
      // Skip games with errors
      continue;
    }
  }
  
  const backtestAccuracy = allHistoricalGames.length > 0 
    ? backtestCorrect / allHistoricalGames.length 
    : 0;
  
  console.log('\n📊 Backtest Results:');
  console.log(`   Total games: ${allHistoricalGames.length}`);
  console.log(`   Overall accuracy: ${(backtestAccuracy * 100).toFixed(1)}%`);
  console.log(`   High confidence: ${backtestHighTotal > 0 ? (backtestHighCorrect / backtestHighTotal * 100).toFixed(1) : 0}% (${backtestHighTotal} games)`);
  console.log(`   Medium confidence: ${backtestMediumTotal > 0 ? (backtestMediumCorrect / backtestMediumTotal * 100).toFixed(1) : 0}% (${backtestMediumTotal} games)`);
  console.log(`   Low confidence: ${backtestLowTotal > 0 ? (backtestLowCorrect / backtestLowTotal * 100).toFixed(1) : 0}% (${backtestLowTotal} games)`);
  console.log(`   Improvement over random: ${((backtestAccuracy - 0.5) * 100).toFixed(1)}%`);

  console.log('\n✅ Model training and validation complete!');
  console.log('\n📋 Summary:');
  console.log(`   Model fitness: ${optimizedModel.fitness.toFixed(4)}`);
  console.log(`   Test set accuracy: ${(validationResults.overall.accuracy * 100).toFixed(1)}%`);
  console.log(`   Full backtest accuracy: ${(backtestAccuracy * 100).toFixed(1)}%`);
  console.log(`   High confidence accuracy: ${backtestHighTotal > 0 ? (backtestHighCorrect / backtestHighTotal * 100).toFixed(1) : 0}%`);
}

main().catch((error) => {
  console.error('❌ Fatal error:', error);
  process.exit(1);
});




