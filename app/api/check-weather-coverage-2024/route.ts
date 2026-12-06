import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to check weather data coverage for 2024 weeks
 * Shows which weeks have weather data and coverage statistics
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');

    console.log(`🌤️  Checking weather data coverage for ${year}...`);

    const adminDb = await getAdminDb();
    const COLLECTIONS = {
      HISTORICAL_MATCHED_GAMES: 'historical_matched_games',
    };

    // Get all games for the year
    const snapshot = await adminDb
      .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
      .where('year', '==', year)
      .get();

    console.log(`📊 Found ${snapshot.size} total games for ${year}`);

    // Group by week and analyze weather data
    const weekStats: Record<number, {
      totalGames: number;
      outdoorGames: number;
      gamesWithWeather: number;
      gamesWithTemperature: number;
      gamesWithWindSpeed: number;
      gamesWithPrecipitation: number;
      coldGames: number; // < 35°F
      windyGames: number; // > 15 mph
      rainyGames: number; // Rain or Snow
    }> = {};

    snapshot.forEach((doc) => {
      const data = doc.data();
      const week = data.week;
      if (!week) return;

      if (!weekStats[week]) {
        weekStats[week] = {
          totalGames: 0,
          outdoorGames: 0,
          gamesWithWeather: 0,
          gamesWithTemperature: 0,
          gamesWithWindSpeed: 0,
          gamesWithPrecipitation: 0,
          coldGames: 0,
          windyGames: 0,
          rainyGames: 0,
        };
      }

      const stats = weekStats[week];
      stats.totalGames++;

      const context = data.context || {};
      const weather = context.weather;
      const venue = context.venue;
      const isIndoor = venue?.isIndoor === true;

      if (!isIndoor) {
        stats.outdoorGames++;
      }

      if (weather) {
        stats.gamesWithWeather++;
      }

      if (weather?.temperature !== undefined && weather?.temperature !== null) {
        stats.gamesWithTemperature++;
        if (!isIndoor && weather.temperature < 35) {
          stats.coldGames++;
        }
      }

      if (weather?.windSpeed !== undefined && weather?.windSpeed !== null) {
        stats.gamesWithWindSpeed++;
        if (!isIndoor && weather.windSpeed > 15) {
          stats.windyGames++;
        }
      }

      if (weather?.precipitation && weather.precipitation !== 'None') {
        stats.gamesWithPrecipitation++;
        if (!isIndoor && (weather.precipitation === 'Rain' || weather.precipitation === 'Snow')) {
          stats.rainyGames++;
        }
      }
    });

    // Convert to array and calculate coverage percentages
    const weekResults = Object.entries(weekStats)
      .map(([week, stats]) => ({
        week: parseInt(week),
        ...stats,
        weatherCoverage: stats.outdoorGames > 0
          ? ((stats.gamesWithWeather / stats.outdoorGames) * 100).toFixed(1) + '%'
          : 'N/A (no outdoor games)',
        temperatureCoverage: stats.outdoorGames > 0
          ? ((stats.gamesWithTemperature / stats.outdoorGames) * 100).toFixed(1) + '%'
          : 'N/A',
        windSpeedCoverage: stats.outdoorGames > 0
          ? ((stats.gamesWithWindSpeed / stats.outdoorGames) * 100).toFixed(1) + '%'
          : 'N/A',
      }))
      .sort((a, b) => a.week - b.week);

    // Overall summary
    const totalStats = weekResults.reduce(
      (acc, week) => ({
        totalGames: acc.totalGames + week.totalGames,
        outdoorGames: acc.outdoorGames + week.outdoorGames,
        gamesWithWeather: acc.gamesWithWeather + week.gamesWithWeather,
        gamesWithTemperature: acc.gamesWithTemperature + week.gamesWithTemperature,
        gamesWithWindSpeed: acc.gamesWithWindSpeed + week.gamesWithWindSpeed,
        gamesWithPrecipitation: acc.gamesWithPrecipitation + week.gamesWithPrecipitation,
        coldGames: acc.coldGames + week.coldGames,
        windyGames: acc.windyGames + week.windyGames,
        rainyGames: acc.rainyGames + week.rainyGames,
      }),
      {
        totalGames: 0,
        outdoorGames: 0,
        gamesWithWeather: 0,
        gamesWithTemperature: 0,
        gamesWithWindSpeed: 0,
        gamesWithPrecipitation: 0,
        coldGames: 0,
        windyGames: 0,
        rainyGames: 0,
      }
    );

    const overallCoverage = totalStats.outdoorGames > 0
      ? ((totalStats.gamesWithWeather / totalStats.outdoorGames) * 100).toFixed(1) + '%'
      : 'N/A';

    return NextResponse.json({
      success: true,
      year,
      summary: {
        totalWeeks: weekResults.length,
        weeksWithData: weekResults.map(w => w.week),
        overallStats: {
          ...totalStats,
          weatherCoverage: overallCoverage,
          temperatureCoverage: totalStats.outdoorGames > 0
            ? ((totalStats.gamesWithTemperature / totalStats.outdoorGames) * 100).toFixed(1) + '%'
            : 'N/A',
          windSpeedCoverage: totalStats.outdoorGames > 0
            ? ((totalStats.gamesWithWindSpeed / totalStats.outdoorGames) * 100).toFixed(1) + '%'
            : 'N/A',
        },
      },
      weekDetails: weekResults,
    });
  } catch (error) {
    console.error('❌ Error checking weather coverage:', error);
    return NextResponse.json(
      {
        error: 'Failed to check weather coverage',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



