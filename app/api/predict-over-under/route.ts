import { NextRequest, NextResponse } from 'next/server';
import {
  predictGameTotal,
  assignConfidence,
  calculateConfidenceScore,
  MatchedGameData,
} from '@/lib/over-under-model';
import { getAdminDb } from '@/lib/firebase-admin';

// Define collections locally to avoid importing firebase-service (which initializes client SDK)
const COLLECTIONS = {
  HISTORICAL_MATCHED_GAMES: 'historical_matched_games',
  OPTIMIZED_MODELS: 'optimized_models',
};

/**
 * Predict Over/Under for Games
 * 
 * Parameters:
 * - week: NFL week (optional if gameId provided)
 * - year: Year (optional if gameId provided)
 * - gameId: Specific game ID (optional)
 * - version: Model version to use (default: 'current')
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = searchParams.get('week') ? parseInt(searchParams.get('week')!) : undefined;
    const year = searchParams.get('year') ? parseInt(searchParams.get('year')!) : undefined;
    const gameId = searchParams.get('gameId') || undefined;
    const version = searchParams.get('version') || 'current';

    console.log(`🔮 Generating predictions...`);

    // Load optimized model using Admin SDK (avoids client SDK initialization)
    const adminDb = await getAdminDb();
    let model: any = null;
    
    if (version === 'current') {
      const snapshot = await adminDb
        .collection(COLLECTIONS.OPTIMIZED_MODELS)
        .orderBy('trainedAt', 'desc')
        .limit(1)
        .get();
      
      if (!snapshot.empty) {
        model = snapshot.docs[0].data();
      }
    } else {
      const docSnap = await adminDb
        .collection(COLLECTIONS.OPTIMIZED_MODELS)
        .doc(version)
        .get();
      
      if (docSnap.exists) {
        model = docSnap.data();
      }
    }
    
    if (!model) {
      return NextResponse.json({
        error: `Model version '${version}' not found. Train a model first.`,
      }, { status: 404 });
    }

    const weights = model.weights;
    const thresholds = model.confidenceThresholds;

    // Load games to predict (adminDb already initialized above)
    let games: MatchedGameData[] = [];

    if (gameId) {
      // Single game
      const docRef = adminDb.collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES).doc(gameId);
      const docSnap = await docRef.get();
      
      if (!docSnap.exists()) {
        return NextResponse.json({
          error: `Game ${gameId} not found`,
        }, { status: 404 });
      }

      const data = docSnap.data()!;
      games.push(convertToMatchedGameData(data, docSnap.id));
    } else if (week && year) {
      // All games for a week
      const snapshot = await adminDb
        .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      snapshot.forEach((doc) => {
        games.push(convertToMatchedGameData(doc.data(), doc.id));
      });
    } else {
      return NextResponse.json({
        error: 'Must provide either gameId or both week and year',
      }, { status: 400 });
    }

    if (games.length === 0) {
      return NextResponse.json({
        error: 'No games found',
      }, { status: 404 });
    }

    console.log(`   Predicting ${games.length} game(s)`);

    // Generate predictions
    const predictions = games.map((game) => {
      try {
        const predictedTotal = predictGameTotal(game, weights);
        const overUnderLine = game.historicalOdds.overUnder;
        const confidence = assignConfidence(predictedTotal, overUnderLine, thresholds);
        const confidenceScore = calculateConfidenceScore(predictedTotal, overUnderLine);
        
        const predictedResult = predictedTotal > overUnderLine ? 'over' : 'under';
        const margin = Math.abs(predictedTotal - overUnderLine);

        // Prepare prediction data for storage
        const predictionData = {
          predictedTotal,
          confidence,
          confidenceScore,
          factors: {
            lastNGamesWeight: weights.lastNGamesWeight,
            seasonAvgWeight: weights.seasonAvgWeight,
            weightedAvgWeight: weights.weightedAvgWeight,
            pointsScoredWeight: weights.pointsScoredWeight,
            playoffImplicationsWeight: weights.playoffImplicationsWeight,
            weekInSeasonWeight: weights.weekInSeasonWeight,
            weatherWeight: weights.weatherWeight,
            restDaysWeight: weights.restDaysWeight,
            venueWeight: weights.venueWeight,
            timeSlotWeight: weights.timeSlotWeight,
          },
        };

        // Update game document with prediction
        const gameRef = adminDb.collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES).doc(game.gameId);
        gameRef.update({
          prediction: predictionData,
        }).catch((error) => {
          console.warn(`⚠️ Failed to update prediction for ${game.gameId}:`, error);
        });

        return {
          gameId: game.gameId,
          year: game.year,
          week: game.week,
          predictedTotal: Math.round(predictedTotal * 10) / 10,
          overUnderLine,
          predictedResult,
          confidence,
          confidenceScore: Math.round(confidenceScore * 100) / 100,
          margin: Math.round(margin * 10) / 10,
          actualTotal: game.espnData?.totalScore,
          actualResult: game.result?.wentOver ? 'over' : game.result?.wentUnder ? 'under' : 'push',
        };
      } catch (error) {
        console.warn(`⚠️ Error predicting game ${game.gameId}:`, error);
        return {
          gameId: game.gameId,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    });

    return NextResponse.json({
      success: true,
      modelVersion: version,
      predictions,
      summary: {
        total: predictions.length,
        highConfidence: predictions.filter(p => p.confidence === 'high').length,
        mediumConfidence: predictions.filter(p => p.confidence === 'medium').length,
        lowConfidence: predictions.filter(p => p.confidence === 'low').length,
      },
    });

  } catch (error) {
    console.error('❌ Error generating predictions:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to generate predictions',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}

/**
 * Helper function to convert Firebase document to MatchedGameData
 */
function convertToMatchedGameData(data: any, docId: string): MatchedGameData {
  return {
    gameId: data.gameId || docId,
    year: data.year,
    week: data.week,
    espnData: {
      totalScore: data.espnData?.totalScore || 0,
    },
    historicalOdds: {
      overUnder: data.historicalOdds?.overUnder || 0,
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
  };
}




