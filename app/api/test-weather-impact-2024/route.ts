import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { simpleBaselinePrediction, assignSimpleConfidence, determineBet, checkBetResult } from '@/lib/simple-baseline-model';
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
 * API route to test the impact of weather adjustments on 2024 predictions
 * Compares model performance with and without weather adjustments
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const weeksParam = searchParams.get('weeks') || '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18';
    const lastNGames = parseInt(searchParams.get("lastNGames") || "4") as 3 | 4 | 5;
    const useWeighted = searchParams.get("useWeighted") === "true";

    const weeks = weeksParam.split(',').map(w => parseInt(w.trim()));

    console.log(`🧪 Testing weather impact on ${year} weeks ${weeks.join(', ')}...`);

    const adminDb = await getAdminDb();
    
    // Results for both models
    const resultsWithoutWeather: any[] = [];
    const resultsWithWeather: any[] = [];
    
    const summaryWithout = {
      totalGames: 0,
      gamesWithPredictions: 0,
      gamesWithResults: 0,
      overall: { wins: 0, losses: 0, pushes: 0 },
      confidenceBreakdown: {
        high: { total: 0, wins: 0, losses: 0 },
        medium: { total: 0, wins: 0, losses: 0 },
        low: { total: 0, wins: 0, losses: 0 },
      },
      weatherGames: {
        total: 0,
        wins: 0,
        losses: 0,
        avgAdjustment: 0,
      },
    };

    const summaryWith = {
      totalGames: 0,
      gamesWithPredictions: 0,
      gamesWithResults: 0,
      overall: { wins: 0, losses: 0, pushes: 0 },
      confidenceBreakdown: {
        high: { total: 0, wins: 0, losses: 0 },
        medium: { total: 0, wins: 0, losses: 0 },
        low: { total: 0, wins: 0, losses: 0 },
      },
      weatherGames: {
        total: 0,
        wins: 0,
        losses: 0,
        avgAdjustment: 0,
        adjustments: [] as number[],
      },
    };

    for (const week of weeks) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      console.log(`📊 Week ${week}: Found ${snapshot.size} games`);

      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        summaryWithout.totalGames++;
        summaryWith.totalGames++;
        
        // Check if we have required data
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last4Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last4Games;
        
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (!hasTeamPerformance || !hasOverUnderLine) {
          return;
        }

        summaryWithout.gamesWithPredictions++;
        summaryWith.gamesWithPredictions++;

        const overUnderLine = game.historicalOdds!.overUnder!;
        const actualTotal = hasActualScore ? game.espnData!.totalScore! : null;

        // Test WITHOUT weather adjustments
        const predictedWithout = simpleBaselinePrediction(game, { 
          lastNGames, 
          useWeighted, 
          useContextualAdjustments: true,
          adjustWeather: false, // NO weather adjustments
        });
        const confidenceWithout = assignSimpleConfidence(predictedWithout, overUnderLine);
        const betWithout = determineBet(predictedWithout, overUnderLine);

        // Test WITH weather adjustments
        const predictedWith = simpleBaselinePrediction(game, { 
          lastNGames, 
          useWeighted, 
          useContextualAdjustments: true,
          adjustWeather: true, // WITH weather adjustments
        });
        const confidenceWith = assignSimpleConfidence(predictedWith, overUnderLine);
        const betWith = determineBet(predictedWith, overUnderLine);

        // Calculate weather adjustment amount
        const weatherAdjustment = predictedWith - predictedWithout;
        const hasWeather = !!game.context?.weather && !game.context?.venue?.isIndoor;

        const resultWithout: any = {
          week,
          gameId: game.gameId,
          awayTeam: game.awayTeam,
          homeTeam: game.homeTeam,
          predictedTotal: predictedWithout,
          overUnderLine,
          actualTotal,
          confidence: confidenceWithout,
          bet: betWithout,
          weatherAdjustment: 0,
          hasWeather,
        };

        const resultWith: any = {
          week,
          gameId: game.gameId,
          awayTeam: game.awayTeam,
          homeTeam: game.homeTeam,
          predictedTotal: predictedWith,
          overUnderLine,
          actualTotal,
          confidence: confidenceWith,
          bet: betWith,
          weatherAdjustment,
          hasWeather,
        };

        // Evaluate results if we have actual score
        if (actualTotal !== null) {
          summaryWithout.gamesWithResults++;
          summaryWith.gamesWithResults++;

          const wonWithout = checkBetResult(betWithout, actualTotal, overUnderLine);
          const wonWith = checkBetResult(betWith, actualTotal, overUnderLine);
          const isPush = actualTotal === overUnderLine;

          if (isPush) {
            summaryWithout.overall.pushes++;
            summaryWith.overall.pushes++;
          } else if (wonWithout) {
            summaryWithout.overall.wins++;
            summaryWithout.confidenceBreakdown[confidenceWithout].wins++;
          } else {
            summaryWithout.overall.losses++;
            summaryWithout.confidenceBreakdown[confidenceWithout].losses++;
          }

          if (isPush) {
            // Already counted
          } else if (wonWith) {
            summaryWith.overall.wins++;
            summaryWith.confidenceBreakdown[confidenceWith].wins++;
          } else {
            summaryWith.overall.losses++;
            summaryWith.confidenceBreakdown[confidenceWith].losses++;
          }

          resultWithout.won = wonWithout;
          resultWithout.isPush = isPush;
          resultWith.won = wonWith;
          resultWith.isPush = isPush;

          // Track weather-specific games
          if (hasWeather) {
            summaryWithout.weatherGames.total++;
            summaryWith.weatherGames.total++;
            summaryWith.weatherGames.adjustments.push(weatherAdjustment);
            
            if (!isPush) {
              if (wonWithout) summaryWithout.weatherGames.wins++;
              else summaryWithout.weatherGames.losses++;
              
              if (wonWith) summaryWith.weatherGames.wins++;
              else summaryWith.weatherGames.losses++;
            }
          }
        }

        summaryWithout.confidenceBreakdown[confidenceWithout].total++;
        summaryWith.confidenceBreakdown[confidenceWith].total++;

        resultsWithoutWeather.push(resultWithout);
        resultsWithWeather.push(resultWith);
      });
    }

    // Calculate win rates
    const winRateWithout = summaryWithout.gamesWithResults > 0
      ? (summaryWithout.overall.wins / (summaryWithout.gamesWithResults - summaryWithout.overall.pushes) * 100).toFixed(1)
      : '0.0';
    
    const winRateWith = summaryWith.gamesWithResults > 0
      ? (summaryWith.overall.wins / (summaryWith.gamesWithResults - summaryWith.overall.pushes) * 100).toFixed(1)
      : '0.0';

    const weatherWinRateWithout = summaryWithout.weatherGames.total > 0
      ? (summaryWithout.weatherGames.wins / (summaryWithout.weatherGames.total - (summaryWithout.weatherGames.total - summaryWithout.weatherGames.wins - summaryWithout.weatherGames.losses)) * 100).toFixed(1)
      : '0.0';

    const weatherWinRateWith = summaryWith.weatherGames.total > 0
      ? (summaryWith.weatherGames.wins / (summaryWith.weatherGames.total - (summaryWith.weatherGames.total - summaryWith.weatherGames.wins - summaryWith.weatherGames.losses)) * 100).toFixed(1)
      : '0.0';

    const avgWeatherAdjustment = summaryWith.weatherGames.adjustments.length > 0
      ? (summaryWith.weatherGames.adjustments.reduce((sum, adj) => sum + adj, 0) / summaryWith.weatherGames.adjustments.length).toFixed(2)
      : '0.00';

    return NextResponse.json({
      success: true,
      year,
      weeks,
      comparison: {
        withoutWeather: {
          ...summaryWithout,
          winRate: winRateWithout + '%',
          weatherWinRate: weatherWinRateWithout + '%',
        },
        withWeather: {
          ...summaryWith,
          winRate: winRateWith + '%',
          weatherWinRate: weatherWinRateWith + '%',
          avgWeatherAdjustment: parseFloat(avgWeatherAdjustment),
        },
        improvement: {
          overallWinRateChange: (parseFloat(winRateWith) - parseFloat(winRateWithout)).toFixed(1) + '%',
          weatherGamesWinRateChange: (parseFloat(weatherWinRateWith) - parseFloat(weatherWinRateWithout)).toFixed(1) + '%',
          additionalWins: summaryWith.overall.wins - summaryWithout.overall.wins,
          additionalLosses: summaryWith.overall.losses - summaryWithout.overall.losses,
        },
      },
      resultsWithoutWeather: resultsWithoutWeather.slice(0, 50), // Limit to first 50 for response size
      resultsWithWeather: resultsWithWeather.slice(0, 50),
    });
  } catch (error) {
    console.error('❌ Error testing weather impact:', error);
    return NextResponse.json(
      {
        error: 'Failed to test weather impact',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



