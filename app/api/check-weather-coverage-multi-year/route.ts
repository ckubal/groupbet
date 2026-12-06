import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to check weather data coverage for multiple years
 * Shows which years/weeks have weather data and coverage statistics
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2020');
    const endYear = parseInt(searchParams.get('endYear') || '2023');

    console.log(`🌤️  Checking weather data coverage for ${startYear}-${endYear}...`);

    const adminDb = await getAdminDb();
    const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

    const yearStats: Record<number, {
      totalGames: number;
      outdoorGames: number;
      gamesWithWeather: number;
      gamesWithTemperature: number;
      gamesWithWindSpeed: number;
      gamesWithPrecipitation: number;
      weeks: Set<number>;
      weekDetails: Record<number, {
        totalGames: number;
        outdoorGames: number;
        gamesWithWeather: number;
      }>;
    }> = {};

    // Initialize year stats
    for (let year = startYear; year <= endYear; year++) {
      yearStats[year] = {
        totalGames: 0,
        outdoorGames: 0,
        gamesWithWeather: 0,
        gamesWithTemperature: 0,
        gamesWithWindSpeed: 0,
        gamesWithPrecipitation: 0,
        weeks: new Set<number>(),
        weekDetails: {},
      };
    }

    // Get all games for the year range
    for (let year = startYear; year <= endYear; year++) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .get();

      console.log(`📊 Found ${snapshot.size} total games for ${year}`);

      snapshot.forEach((doc) => {
        const data = doc.data();
        const week = data.week;
        if (!week) return;

        const stats = yearStats[year];
        stats.totalGames++;
        stats.weeks.add(week);

        // Initialize week details if needed
        if (!stats.weekDetails[week]) {
          stats.weekDetails[week] = {
            totalGames: 0,
            outdoorGames: 0,
            gamesWithWeather: 0,
          };
        }

        const weekStats = stats.weekDetails[week];
        weekStats.totalGames++;

        const context = data.context || {};
        const weather = context.weather;
        const venue = context.venue;
        const isIndoor = venue?.isIndoor === true;

        if (!isIndoor) {
          stats.outdoorGames++;
          weekStats.outdoorGames++;
        }

        if (weather) {
          stats.gamesWithWeather++;
          weekStats.gamesWithWeather++;
        }

        if (weather?.temperature !== undefined && weather?.temperature !== null) {
          stats.gamesWithTemperature++;
        }

        if (weather?.windSpeed !== undefined && weather?.windSpeed !== null) {
          stats.gamesWithWindSpeed++;
        }

        if (weather?.precipitation && weather.precipitation !== 'None') {
          stats.gamesWithPrecipitation++;
        }
      });
    }

    // Convert to response format
    const yearResults = Object.entries(yearStats)
      .map(([yearStr, stats]) => {
        const year = parseInt(yearStr);
        const weeks = Array.from(stats.weeks).sort((a, b) => a - b);
        
        return {
          year,
          totalGames: stats.totalGames,
          outdoorGames: stats.outdoorGames,
          gamesWithWeather: stats.gamesWithWeather,
          gamesWithTemperature: stats.gamesWithTemperature,
          gamesWithWindSpeed: stats.gamesWithWindSpeed,
          gamesWithPrecipitation: stats.gamesWithPrecipitation,
          weeksWithData: weeks.length,
          weeksList: weeks,
          weatherCoverage: stats.outdoorGames > 0
            ? ((stats.gamesWithWeather / stats.outdoorGames) * 100).toFixed(1) + '%'
            : 'N/A (no outdoor games)',
          temperatureCoverage: stats.outdoorGames > 0
            ? ((stats.gamesWithTemperature / stats.outdoorGames) * 100).toFixed(1) + '%'
            : 'N/A',
          windSpeedCoverage: stats.outdoorGames > 0
            ? ((stats.gamesWithWindSpeed / stats.outdoorGames) * 100).toFixed(1) + '%'
            : 'N/A',
          weekDetails: Object.entries(stats.weekDetails)
            .map(([weekStr, weekStats]) => ({
              week: parseInt(weekStr),
              totalGames: weekStats.totalGames,
              outdoorGames: weekStats.outdoorGames,
              gamesWithWeather: weekStats.gamesWithWeather,
              weatherCoverage: weekStats.outdoorGames > 0
                ? ((weekStats.gamesWithWeather / weekStats.outdoorGames) * 100).toFixed(1) + '%'
                : 'N/A',
            }))
            .sort((a, b) => a.week - b.week),
        };
      })
      .sort((a, b) => a.year - b.year);

    // Overall summary
    const totalStats = yearResults.reduce(
      (acc, year) => ({
        totalGames: acc.totalGames + year.totalGames,
        outdoorGames: acc.outdoorGames + year.outdoorGames,
        gamesWithWeather: acc.gamesWithWeather + year.gamesWithWeather,
        gamesWithTemperature: acc.gamesWithTemperature + year.gamesWithTemperature,
        gamesWithWindSpeed: acc.gamesWithWindSpeed + year.gamesWithWindSpeed,
        gamesWithPrecipitation: acc.gamesWithPrecipitation + year.gamesWithPrecipitation,
      }),
      {
        totalGames: 0,
        outdoorGames: 0,
        gamesWithWeather: 0,
        gamesWithTemperature: 0,
        gamesWithWindSpeed: 0,
        gamesWithPrecipitation: 0,
      }
    );

    const overallCoverage = totalStats.outdoorGames > 0
      ? ((totalStats.gamesWithWeather / totalStats.outdoorGames) * 100).toFixed(1) + '%'
      : 'N/A';

    return NextResponse.json({
      success: true,
      years: `${startYear}-${endYear}`,
      summary: {
        totalYears: yearResults.length,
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
      yearDetails: yearResults,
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



