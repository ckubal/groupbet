import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { COLLECTIONS } from '@/lib/firebase-service';

/**
 * Check weather data status for 2024 weeks
 * Shows which weeks have weather data and coverage statistics
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const startWeek = parseInt(searchParams.get('startWeek') || '1');
    const endWeek = parseInt(searchParams.get('endWeek') || '18');

    console.log(`🌤️  Checking weather data status for ${year} Weeks ${startWeek}-${endWeek}...`);

    const adminDb = await getAdminDb();

    const weekStats: Array<{
      week: number;
      totalGames: number;
      outdoorGames: number;
      gamesWithWeather: number;
      gamesWithTemperature: number;
      gamesWithWindSpeed: number;
      gamesWithPrecipitation: number;
      weatherCoverage: string;
      sampleGames: Array<{
        gameId: string;
        matchup: string;
        isOutdoor: boolean;
        hasWeather: boolean;
        temperature?: number;
        windSpeed?: number;
        precipitation?: string;
      }>;
    }> = [];

    for (let week = startWeek; week <= endWeek; week++) {
      const snapshot = await adminDb
        .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      let totalGames = 0;
      let outdoorGames = 0;
      let gamesWithWeather = 0;
      let gamesWithTemperature = 0;
      let gamesWithWindSpeed = 0;
      let gamesWithPrecipitation = 0;
      const sampleGames: Array<{
        gameId: string;
        matchup: string;
        isOutdoor: boolean;
        hasWeather: boolean;
        temperature?: number;
        windSpeed?: number;
        precipitation?: string;
      }> = [];

      snapshot.forEach((doc) => {
        const data = doc.data();
        totalGames++;

        const context = data.context || {};
        const weather = context.weather;
        const venue = context.venue;
        const isIndoor = venue?.isIndoor === true;
        const isOutdoor = !isIndoor;

        if (isOutdoor) {
          outdoorGames++;
        }

        if (weather) {
          gamesWithWeather++;
          if (weather.temperature !== undefined && weather.temperature !== null) {
            gamesWithTemperature++;
          }
          if (weather.windSpeed !== undefined && weather.windSpeed !== null) {
            gamesWithWindSpeed++;
          }
          if (weather.precipitation && weather.precipitation !== 'None') {
            gamesWithPrecipitation++;
          }
        }

        // Collect sample games (first 3 outdoor games)
        if (isOutdoor && sampleGames.length < 3) {
          sampleGames.push({
            gameId: doc.id,
            matchup: `${data.awayTeam || 'Unknown'} @ ${data.homeTeam || 'Unknown'}`,
            isOutdoor: true,
            hasWeather: !!weather,
            temperature: weather?.temperature,
            windSpeed: weather?.windSpeed,
            precipitation: weather?.precipitation,
          });
        }
      });

      const weatherCoverage = outdoorGames > 0
        ? `${((gamesWithWeather / outdoorGames) * 100).toFixed(1)}%`
        : 'N/A (no outdoor games)';

      weekStats.push({
        week,
        totalGames,
        outdoorGames,
        gamesWithWeather,
        gamesWithTemperature,
        gamesWithWindSpeed,
        gamesWithPrecipitation,
        weatherCoverage,
        sampleGames,
      });
    }

    // Calculate summary
    const totalGames = weekStats.reduce((sum, w) => sum + w.totalGames, 0);
    const totalOutdoor = weekStats.reduce((sum, w) => sum + w.outdoorGames, 0);
    const totalWithWeather = weekStats.reduce((sum, w) => sum + w.gamesWithWeather, 0);
    const totalWithTemperature = weekStats.reduce((sum, w) => sum + w.gamesWithTemperature, 0);
    const totalWithWindSpeed = weekStats.reduce((sum, w) => sum + w.gamesWithWindSpeed, 0);
    const totalWithPrecipitation = weekStats.reduce((sum, w) => sum + w.gamesWithPrecipitation, 0);

    const weeksWithCompleteWeather = weekStats.filter(
      w => w.outdoorGames > 0 && w.gamesWithWeather === w.outdoorGames
    ).length;

    const overallCoverage = totalOutdoor > 0
      ? `${((totalWithWeather / totalOutdoor) * 100).toFixed(1)}%`
      : '0%';

    return NextResponse.json({
      success: true,
      year,
      weeksChecked: `${startWeek}-${endWeek}`,
      summary: {
        totalGames,
        totalOutdoorGames: totalOutdoor,
        totalWithWeather,
        totalWithTemperature,
        totalWithWindSpeed,
        totalWithPrecipitation,
        overallWeatherCoverage: overallCoverage,
        weeksWithCompleteWeather,
        weeksNeedingWeather: weekStats.filter(w => w.outdoorGames > 0 && w.gamesWithWeather < w.outdoorGames).length,
      },
      weekStats: weekStats.sort((a, b) => a.week - b.week),
    });
  } catch (error) {
    console.error('❌ Error checking weather status:', error);
    return NextResponse.json(
      {
        error: 'Failed to check weather status',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



