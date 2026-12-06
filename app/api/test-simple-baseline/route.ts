import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  simpleBaselinePrediction,
  assignSimpleConfidence,
  determineBet,
  checkBetResult,
} from '@/lib/simple-baseline-model';
import { MatchedGameData } from '@/lib/over-under-model';

const COLLECTIONS = {
  HISTORICAL_MATCHED_GAMES: 'historical_matched_games',
};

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

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const weeksParam = searchParams.get('weeks') || '10,11,12';
    const lastNGames = parseInt(searchParams.get("lastNGames") || "4") as 3 | 4 | 5;
    const useWeighted = searchParams.get("useWeighted") === "true";
    const weeks = weeksParam.split(',').map(w => parseInt(w.trim()));

    console.log(`🧪 Testing simple baseline model for ${year} weeks ${weeks.join(', ')}...`);

    const adminDb = await getAdminDb();
    const results: any[] = [];
    const summary = {
      totalGames: 0,
      gamesWithPredictions: 0,
      gamesWithResults: 0,
      confidenceBreakdown: {
        high: { total: 0, wins: 0, losses: 0 },
        medium: { total: 0, wins: 0, losses: 0 },
        low: { total: 0, wins: 0, losses: 0 },
      },
      overall: { wins: 0, losses: 0, pushes: 0 },
      // Weather data stats
      weatherStats: {
        totalGames: 0,
        hasWeather: 0,
        hasTemperature: 0,
        hasWindSpeed: 0,
        hasPrecipitation: 0,
        outdoorGames: 0,
        coldGames: 0, // < 35°F
        windyGames: 0, // > 15 mph
        rainyGames: 0, // Rain or Snow
      },
    };

    for (const week of weeks) {
      const snapshot = await adminDb
        .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      console.log(`📊 Week ${week}: Found ${snapshot.size} games`);

      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        summary.totalGames++;
        
        // Check weather data availability
        const context = data.context || {};
        const weather = context.weather;
        const venue = context.venue;
        const isIndoor = venue?.isIndoor === true;
        
        summary.weatherStats.totalGames++;
        if (weather) summary.weatherStats.hasWeather++;
        if (weather?.temperature !== undefined && weather?.temperature !== null) summary.weatherStats.hasTemperature++;
        if (weather?.windSpeed !== undefined && weather?.windSpeed !== null) summary.weatherStats.hasWindSpeed++;
        if (weather?.precipitation && weather.precipitation !== 'None') summary.weatherStats.hasPrecipitation++;
        if (!isIndoor) summary.weatherStats.outdoorGames++;
        if (!isIndoor && weather?.temperature !== undefined && weather.temperature < 35) summary.weatherStats.coldGames++;
        if (!isIndoor && weather?.windSpeed !== undefined && weather.windSpeed > 15) summary.weatherStats.windyGames++;
        if (!isIndoor && weather?.precipitation && (weather.precipitation === 'Rain' || weather.precipitation === 'Snow')) summary.weatherStats.rainyGames++;

        // Check if we have required data
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last4Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last4Games;
        
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (!hasTeamPerformance || !hasOverUnderLine) {
          results.push({
            week,
            gameId: game.gameId,
            awayTeam: data.espnData?.awayTeam || 'Unknown',
            homeTeam: data.espnData?.homeTeam || 'Unknown',
            error: !hasTeamPerformance ? 'Missing team performance data' : 'Missing over/under line',
          });
          return;
        }

        summary.gamesWithPredictions++;

        // Make prediction
        // Individual adjustment flags (explicitly check for 'true' string)
        const useAdjustments = searchParams.get('useAdjustments') !== 'false';
        const adjustByeWeek = useAdjustments && searchParams.get('adjustByeWeek') === 'true';
        const adjustPlayoffImplications = useAdjustments && searchParams.get('adjustPlayoffImplications') === 'true';
        const adjustEliminatedTeams = useAdjustments && searchParams.get('adjustEliminatedTeams') === 'true';
        const adjustWeather = useAdjustments && searchParams.get('adjustWeather') === 'true';
        const adjustTimeSlot = useAdjustments && searchParams.get('adjustTimeSlot') === 'true';
        
        const predictedTotal = simpleBaselinePrediction(game, { 
          lastNGames, 
          useWeighted, 
          useContextualAdjustments: useAdjustments,
          adjustByeWeek,
          adjustPlayoffImplications,
          adjustEliminatedTeams,
          adjustWeather,
          adjustTimeSlot,
        });
        const overUnderLine = game.historicalOdds!.overUnder!;
        const confidence = assignSimpleConfidence(predictedTotal, overUnderLine);
        const bet = determineBet(predictedTotal, overUnderLine);
        const margin = Math.abs(predictedTotal - overUnderLine);

        const result: any = {
          week,
          gameId: game.gameId,
          awayTeam: data.espnData?.awayTeam || 'Unknown',
          homeTeam: data.espnData?.homeTeam || 'Unknown',
          predictedTotal: Math.round(predictedTotal * 10) / 10,
          overUnderLine,
          margin: Math.round(margin * 10) / 10,
          bet,
          confidence,
        };

        // Check if we have actual result
        if (hasActualScore) {
          summary.gamesWithResults++;
          const actualTotal = game.espnData!.totalScore!;
          const won = checkBetResult(bet, actualTotal, overUnderLine);
          const isPush = actualTotal === overUnderLine;

          result.actualTotal = actualTotal;
          result.won = won;
          result.isPush = isPush;

          // Update summary
          if (isPush) {
            summary.overall.pushes++;
          } else if (won) {
            summary.overall.wins++;
            summary.confidenceBreakdown[confidence].wins++;
          } else {
            summary.overall.losses++;
            summary.confidenceBreakdown[confidence].losses++;
          }
        }

        summary.confidenceBreakdown[confidence].total++;
        results.push(result);
      });
    }

    // Calculate win rates
    const overallWinRate = summary.overall.wins + summary.overall.losses > 0
      ? (summary.overall.wins / (summary.overall.wins + summary.overall.losses)) * 100
      : 0;

    const highWinRate = summary.confidenceBreakdown.high.wins + summary.confidenceBreakdown.high.losses > 0
      ? (summary.confidenceBreakdown.high.wins / (summary.confidenceBreakdown.high.wins + summary.confidenceBreakdown.high.losses)) * 100
      : 0;

    const mediumWinRate = summary.confidenceBreakdown.medium.wins + summary.confidenceBreakdown.medium.losses > 0
      ? (summary.confidenceBreakdown.medium.wins / (summary.confidenceBreakdown.medium.wins + summary.confidenceBreakdown.medium.losses)) * 100
      : 0;

    const lowWinRate = summary.confidenceBreakdown.low.wins + summary.confidenceBreakdown.low.losses > 0
      ? (summary.confidenceBreakdown.low.wins / (summary.confidenceBreakdown.low.wins + summary.confidenceBreakdown.low.losses)) * 100
      : 0;

    return NextResponse.json({
      year,
      weeks,
      summary: {
        ...summary,
        winRates: {
          overall: Math.round(overallWinRate * 10) / 10,
          high: Math.round(highWinRate * 10) / 10,
          medium: Math.round(mediumWinRate * 10) / 10,
          low: Math.round(lowWinRate * 10) / 10,
        },
      },
      results,
    });

  } catch (error) {
    console.error('❌ Error testing simple baseline:', error);
    return NextResponse.json({
      error: 'Failed to test simple baseline model',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
