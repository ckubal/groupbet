import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { fetchHistoricalWeather } from '@/lib/historical-weather-api';

/**
 * API route to debug why weather data might be missing for certain years
 * Checks venue data, format, and tests weather API availability
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2020');
    const week = parseInt(searchParams.get('week') || '1');
    const testCount = parseInt(searchParams.get('testCount') || '5');

    console.log(`🔍 Debugging weather availability for ${year} Week ${week}...`);

    const adminDb = await getAdminDb();
    const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

    // Get sample games
    const snapshot = await adminDb
      .collection(HISTORICAL_MATCHED_GAMES)
      .where('year', '==', year)
      .where('week', '==', week)
      .limit(testCount)
      .get();

    if (snapshot.empty) {
      return NextResponse.json({
        success: false,
        error: `No games found for ${year} Week ${week}`,
      });
    }

    const results: any[] = [];

    for (const doc of snapshot.docs) {
      const data = doc.data();
      const game = {
        gameId: doc.id,
        awayTeam: data.awayTeam,
        homeTeam: data.homeTeam,
        gameTime: data.gameTime,
        context: data.context || {},
      };

      const venue = game.context.venue;
      const weather = game.context.weather;

      const analysis: any = {
        gameId: game.gameId,
        awayTeam: game.awayTeam,
        homeTeam: game.homeTeam,
        gameTime: game.gameTime?.toDate?.()?.toISOString() || game.gameTime,
        hasVenueData: !!venue,
        hasWeatherData: !!weather,
        venueDetails: null,
        weatherDetails: null,
        weatherApiTest: null,
      };

      // Check venue data
      if (venue) {
        analysis.venueDetails = {
          name: venue.name,
          city: venue.city,
          state: venue.state,
          isIndoor: venue.isIndoor,
          isDome: venue.isDome,
          hasAllRequiredFields: !!(venue.name && venue.city),
        };
      } else {
        analysis.venueDetails = {
          error: 'No venue data in context',
        };
      }

      // Check existing weather data
      if (weather) {
        analysis.weatherDetails = {
          temperature: weather.temperature,
          windSpeed: weather.windSpeed,
          precipitation: weather.precipitation,
          condition: weather.condition,
        };
      }

      // Test weather API if we have venue data and it's outdoor
      if (venue && !venue.isIndoor && venue.name && venue.city) {
        try {
          const gameTime = game.gameTime?.toDate 
            ? game.gameTime.toDate() 
            : typeof game.gameTime === 'string' 
            ? new Date(game.gameTime)
            : new Date();

          console.log(`🌤️  Testing weather API for ${venue.name} on ${gameTime.toISOString()}...`);
          
          const weatherResult = await fetchHistoricalWeather(
            gameTime,
            {
              name: venue.name,
              city: venue.city,
              state: venue.state,
              isIndoor: venue.isIndoor,
            }
          );

          analysis.weatherApiTest = {
            success: !!weatherResult,
            result: weatherResult,
            error: null,
          };
        } catch (error) {
          analysis.weatherApiTest = {
            success: false,
            result: null,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      } else {
        analysis.weatherApiTest = {
          skipped: true,
          reason: !venue 
            ? 'No venue data' 
            : venue.isIndoor 
            ? 'Indoor stadium' 
            : !venue.name || !venue.city 
            ? 'Missing venue name or city'
            : 'Unknown',
        };
      }

      results.push(analysis);
    }

    // Summary
    const summary = {
      totalGamesChecked: results.length,
      gamesWithVenueData: results.filter(r => r.hasVenueData).length,
      gamesWithWeatherData: results.filter(r => r.hasWeatherData).length,
      gamesWithCompleteVenueData: results.filter(r => r.venueDetails?.hasAllRequiredFields).length,
      outdoorGames: results.filter(r => r.venueDetails && !r.venueDetails.isIndoor).length,
      weatherApiTestsRun: results.filter(r => r.weatherApiTest && !r.weatherApiTest.skipped).length,
      weatherApiTestsSuccessful: results.filter(r => r.weatherApiTest?.success).length,
    };

    return NextResponse.json({
      success: true,
      year,
      week,
      summary,
      gameDetails: results,
    });
  } catch (error) {
    console.error('❌ Error debugging weather availability:', error);
    return NextResponse.json(
      {
        error: 'Failed to debug weather availability',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



