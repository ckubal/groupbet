import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
// Define collections locally to avoid importing client-side Firebase SDK
const COLLECTIONS = {
  HISTORICAL_MATCHED_GAMES: 'historical_matched_games',
  HISTORICAL_OVER_UNDER_ANALYSIS: 'historical_over_under_analysis',
  OPTIMIZED_MODELS: 'optimized_models',
};
import { Timestamp } from 'firebase-admin/firestore';
import type { MatchedGameData } from '@/lib/over-under-model';
import { optimizeModel } from '@/lib/model-optimizer';
import { validateModel } from '@/lib/model-trainer';

/**
 * Train Over/Under Prediction Model
 * 
 * Parameters:
 * - startYear: Training data start (default: 2021)
 * - endYear: Training data end (default: 2024)
 * - testYear: Test data year (default: 2025, or latest available)
 * - generations: Number of GA generations (default: 150)
 * - populationSize: Population size (default: 75)
 * - trainRatio: Ratio of data for training vs testing (default: 0.8)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2021');
    const endYear = parseInt(searchParams.get('endYear') || '2024');
    const testYear = parseInt(searchParams.get('testYear') || '0'); // 0 = auto-detect
    const generations = parseInt(searchParams.get('generations') || '150');
    const populationSize = parseInt(searchParams.get('populationSize') || '75');
    const trainRatio = parseFloat(searchParams.get('trainRatio') || '0.8');

    console.log(`🎓 Starting model training...`);
    console.log(`   Training years: ${startYear}-${endYear}`);
    console.log(`   Generations: ${generations}, Population: ${populationSize}`);

    // Load historical games directly using Admin SDK
    console.log(`📥 Loading historical games from ${startYear} to ${testYear || endYear + 1}...`);
    const adminDb = await getAdminDb();
    const allGames: MatchedGameData[] = [];
    
    // Try historical_matched_games collection first
    let snapshot = await adminDb
      .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
      .where('year', '>=', startYear)
      .where('year', '<=', testYear || endYear + 1)
      .get();
    
    console.log(`   Found ${snapshot.size} games in historical_matched_games collection`);
    
    // If no games found, try historical_over_under_analysis collection
    if (snapshot.size === 0) {
      console.log(`   Checking historical_over_under_analysis collection...`);
      const analysisSnapshot = await adminDb
        .collection(COLLECTIONS.HISTORICAL_OVER_UNDER_ANALYSIS)
        .where('year', '>=', startYear)
        .where('year', '<=', testYear || endYear + 1)
        .get();
      
      console.log(`   Found ${analysisSnapshot.size} analysis documents`);
      
      // Extract games from analysis documents
      analysisSnapshot.forEach((doc) => {
        const data = doc.data();
        if (data.games && Array.isArray(data.games)) {
          data.games.forEach((game: any) => {
            if (game.espnData?.totalScore !== undefined && game.historicalOdds?.overUnder !== undefined) {
              allGames.push(game as MatchedGameData);
            }
          });
        }
      });
      
      console.log(`   Extracted ${allGames.length} games from analysis documents`);
    } else {
      snapshot = snapshot;
    }
    
    // Process games from historical_matched_games collection
    if (snapshot.size > 0) {
      snapshot.forEach((doc) => {
        const data = doc.data();
        
        if (
          data.espnData?.totalScore !== undefined &&
          data.historicalOdds?.overUnder !== undefined &&
          data.context?.teamPerformance
        ) {
          allGames.push({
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
    }
    
    console.log(`✅ Loaded ${allGames.length} total historical games`);
    
    if (allGames.length === 0) {
      return NextResponse.json({
        error: 'No historical games found',
        startYear,
        endYear,
      }, { status: 404 });
    }

    // Split data
    let trainGames: typeof allGames;
    let testGames: typeof allGames;

    if (testYear > 0) {
      // Explicit test year specified - split by year
      trainGames = allGames.filter(g => g.year < testYear);
      testGames = allGames.filter(g => g.year >= testYear);
      console.log(`   Using explicit test year: ${testYear}`);
    } else {
      // Time-based split
      const sorted = [...allGames].sort((a, b) => {
        if (a.year !== b.year) return a.year - b.year;
        return a.week - b.week;
      });
      const splitIndex = Math.floor(sorted.length * trainRatio);
      trainGames = sorted.slice(0, splitIndex);
      testGames = sorted.slice(splitIndex);
      console.log(`📊 Data split: ${trainGames.length} training, ${testGames.length} test games`);
    }

    if (trainGames.length === 0) {
      return NextResponse.json({
        error: 'No training games found',
      }, { status: 404 });
    }

    if (testGames.length === 0) {
      return NextResponse.json({
        error: 'No test games found',
      }, { status: 404 });
    }

    console.log(`   Training: ${trainGames.length} games, Test: ${testGames.length} games`);

    // Train model
    console.log(`🎓 Training model on ${trainGames.length} games...`);
    const startTime = Date.now();
    const optimizedModel = await optimizeModel(trainGames, {
      generations,
      populationSize,
    });
    const trainingTime = Date.now() - startTime;

    console.log(`⏱️  Training completed in ${(trainingTime / 1000 / 60).toFixed(1)} minutes`);

    // Validate on test set
    const validationResults = validateModel(optimizedModel, testGames);

    // Prepare model data for storage
    const modelData = {
      weights: optimizedModel.weights,
      confidenceThresholds: optimizedModel.confidenceThresholds,
      fitness: optimizedModel.fitness,
      validationResults,
      trainedOnGames: trainGames.length,
      testAccuracy: validationResults.overall.accuracy,
    };

    // Save model to Firebase using Admin SDK
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const currentRef = adminDb.collection(COLLECTIONS.OPTIMIZED_MODELS).doc('current');
    const timestampRef = adminDb.collection(COLLECTIONS.OPTIMIZED_MODELS).doc(timestamp);
    
    const dataToSave = {
      version: 'current',
      ...modelData,
      trainedAt: Timestamp.now(),
    };
    
    await currentRef.set(dataToSave);
    await timestampRef.set({ ...dataToSave, version: timestamp });

    console.log(`💾 Model saved as 'current' and '${timestamp}'`);

    // Return results
    return NextResponse.json({
      success: true,
      model: {
        weights: optimizedModel.weights,
        confidenceThresholds: optimizedModel.confidenceThresholds,
        trainedAt: new Date().toISOString(),
        version: timestamp,
      },
      validation: validationResults,
      trainingStats: {
        generations,
        populationSize,
        trainingTimeMinutes: trainingTime / 1000 / 60,
        bestFitness: optimizedModel.fitness,
        trainedOnGames: trainGames.length,
        testGames: testGames.length,
      },
      message: `Model trained successfully! Overall accuracy: ${(validationResults.overall.accuracy * 100).toFixed(1)}%`,
    });

  } catch (error) {
    console.error('❌ Error training model:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to train model',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




