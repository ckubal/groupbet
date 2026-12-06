import { NextRequest, NextResponse } from 'next/server';
import { gameMatchingStatsService } from '@/lib/firebase-service';
import {
  predictGameTotal,
  assignConfidence,
  evaluatePrediction,
  MatchedGameData,
} from '@/lib/over-under-model';
import { getAdminDb } from '@/lib/firebase-admin';
import { COLLECTIONS } from '@/lib/firebase-service';
import { loadHistoricalGames } from '@/lib/model-trainer';

/**
 * Backtest Model on All Historical Data
 * 
 * Parameters:
 * - startYear: Start year for backtest (default: 2021)
 * - endYear: End year for backtest (default: current year)
 * - version: Model version to use (default: 'current')
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2021');
    const endYear = parseInt(searchParams.get('endYear') || new Date().getFullYear().toString());
    const version = searchParams.get('version') || 'current';

    console.log(`🔬 Backtesting model version '${version}' on ${startYear}-${endYear}...`);

    // Load optimized model
    const model = await gameMatchingStatsService.getOptimizedModel(version);
    
    if (!model) {
      return NextResponse.json({
        error: `Model version '${version}' not found. Train a model first.`,
      }, { status: 404 });
    }

    const weights = model.weights;
    const thresholds = model.confidenceThresholds;

    // Load all historical games
    const games = await loadHistoricalGames(startYear, endYear);
    
    if (games.length === 0) {
      return NextResponse.json({
        error: 'No historical games found',
        startYear,
        endYear,
      }, { status: 404 });
    }

    console.log(`   Backtesting on ${games.length} games`);

    // Track results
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

    const adminDb = await getAdminDb();
    let updatedCount = 0;

    // Process each game
    for (const game of games) {
      try {
        const predictedTotal = predictGameTotal(game, weights);
        const overUnderLine = game.historicalOdds.overUnder;
        const actualTotal = game.espnData.totalScore;
        
        const result = evaluatePrediction(
          predictedTotal,
          actualTotal,
          overUnderLine,
          thresholds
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
        
        // Store model validation in game document
        const modelValidation = {
          predictionCorrect: result.correct,
          actualResult: result.actualResult,
          predictedResult: result.predictedResult,
          margin: result.margin,
        };
        
        const gameRef = adminDb.collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES).doc(game.gameId);
        await gameRef.update({
          modelValidation,
        });
        updatedCount++;
        
      } catch (error) {
        console.warn(`⚠️ Error backtesting game ${game.gameId}:`, error);
        continue;
      }
    }

    const totalGames = games.length;
    const accuracy = totalGames > 0 ? correct / totalGames : 0;
    const improvementOverRandom = accuracy - 0.5; // 50% is random chance

    const results = {
      totalGames,
      overallAccuracy: accuracy,
      improvementOverRandom,
      correct,
      overCorrect,
      underCorrect,
      pushCount,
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

    console.log(`✅ Backtest complete:`);
    console.log(`   Overall accuracy: ${(accuracy * 100).toFixed(1)}%`);
    console.log(`   High confidence: ${(results.byConfidence.high.accuracy * 100).toFixed(1)}% (${results.byConfidence.high.total} games)`);
    console.log(`   Medium confidence: ${(results.byConfidence.medium.accuracy * 100).toFixed(1)}% (${results.byConfidence.medium.total} games)`);
    console.log(`   Low confidence: ${(results.byConfidence.low.accuracy * 100).toFixed(1)}% (${results.byConfidence.low.total} games)`);
    console.log(`   Updated ${updatedCount} game documents with model validation`);

    return NextResponse.json({
      success: true,
      modelVersion: version,
      period: {
        startYear,
        endYear,
      },
      ...results,
      message: `Backtest complete! Overall accuracy: ${(accuracy * 100).toFixed(1)}% (${(improvementOverRandom * 100).toFixed(1)}% improvement over random)`,
    });

  } catch (error) {
    console.error('❌ Error backtesting model:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to backtest model',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




