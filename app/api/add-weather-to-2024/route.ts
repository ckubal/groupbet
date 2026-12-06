import { NextRequest, NextResponse } from 'next/server';
import { matchGamesForWeek } from '@/lib/historical-game-matcher';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to add weather data to games
 * Processes specified weeks/years with forceRefresh to ensure weather data is fetched
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startWeek = parseInt(searchParams.get('startWeek') || '1');
    const endWeek = parseInt(searchParams.get('endWeek') || '18');
    const year = parseInt(searchParams.get('year') || '2024');
    const startYear = parseInt(searchParams.get('startYear') || year.toString());
    const endYear = parseInt(searchParams.get('endYear') || year.toString());
    const stopOnError = searchParams.get('stopOnError') !== 'false'; // Default true

    console.log(`🌤️  Adding weather data to ${startYear}-${endYear}, Weeks ${startWeek}-${endWeek}...`);

    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    const adminDb = await getAdminDb();
    const { Timestamp: AdminTimestamp } = await import('firebase-admin/firestore');

    const allResults: Array<{
      year: number;
      week: number;
      success: boolean;
      matchedGames: number;
      gamesWithWeather: number;
      outdoorGames: number;
      error?: string;
    }> = [];

    let shouldStop = false;

    // Process each year
    for (let currentYear = startYear; currentYear <= endYear && !shouldStop; currentYear++) {
      console.log(`\n======================================================================`);
      console.log(`📅 Processing Year ${currentYear}`);
      console.log(`======================================================================`);

      // Determine week range for this year
      const weekStart = currentYear === startYear ? startWeek : 1;
      const weekEnd = currentYear === endYear ? endWeek : 18;

      for (let week = weekStart; week <= weekEnd && !shouldStop; week++) {
        try {
          console.log(`\n📊 Processing ${currentYear} Week ${week}...`);

          // Match games (this will fetch weather data via historical-weather-api)
          const matchingResult = await matchGamesForWeek(week, currentYear, apiKey);

          // Count games with weather data
          let gamesWithWeather = 0;
          let outdoorGames = 0;
          for (const game of matchingResult.matchedGames) {
            if (game.context?.venue && !game.context.venue.isIndoor) {
              outdoorGames++;
            }
            if (game.context?.weather) {
              gamesWithWeather++;
            }
          }

          // Save matched games to Firebase
          const batchPromises = matchingResult.matchedGames.map(async (game) => {
            const gameDocRef = adminDb.collection('historical_matched_games').doc(game.gameId);

            // Convert Date objects to Admin Timestamps
            const cleanGame: any = {
              ...game,
              year: currentYear,
              week,
              gameTime:
                game.gameTime instanceof Date
                  ? AdminTimestamp.fromDate(game.gameTime)
                  : typeof game.gameTime === 'string'
                  ? AdminTimestamp.fromDate(new Date(game.gameTime))
                  : game.gameTime,
            };

            // Remove undefined values (necessary for Firebase compatibility)
            const cleanData = JSON.parse(JSON.stringify(cleanGame));

            await gameDocRef.set(cleanData, { merge: true });
          });

          await Promise.all(batchPromises);

          // Save analysis summary
          const analysisData = {
            year: currentYear,
            week,
            totalGames: matchingResult.matchedGames.length,
            matchedGames: matchingResult.matchedGames.length,
            unmatchedEspnGames: matchingResult.unmatchedEspnGames.length,
            unmatchedOddsGames: matchingResult.unmatchedOddsGames.length,
            gamesWithWeather,
            outdoorGames,
            games: matchingResult.matchedGames
              .map((g) => ({
                gameId: g.gameId,
                awayTeam: g.awayTeam,
                homeTeam: g.homeTeam,
                overUnder: g.historicalOdds?.overUnder ?? null,
                hasWeather: !!g.context?.weather,
                isOutdoor: !g.context?.venue?.isIndoor,
                weather: g.context?.weather
                  ? {
                      temperature: g.context.weather.temperature,
                      windSpeed: g.context.weather.windSpeed,
                      precipitation: g.context.weather.precipitation,
                      condition: g.context.weather.condition,
                    }
                  : null,
              }))
              .filter((g) => g.gameId), // Remove any entries without gameId
          };

          // Remove undefined values before saving
          const cleanAnalysisData = JSON.parse(
            JSON.stringify({
              ...analysisData,
              analyzedAt: AdminTimestamp.now(),
            })
          );

          await adminDb
            .collection('historical_over_under_analysis')
            .doc(`${currentYear}-week-${week}`)
            .set(cleanAnalysisData, { merge: true });

          console.log(
            `✅ ${currentYear} Week ${week}: ${matchingResult.matchedGames.length} games matched, ${gamesWithWeather}/${outdoorGames} outdoor games with weather`
          );

          allResults.push({
            year: currentYear,
            week,
            success: true,
            matchedGames: matchingResult.matchedGames.length,
            gamesWithWeather,
            outdoorGames,
          });

          // Small delay to avoid rate limiting
          await new Promise((resolve) => setTimeout(resolve, 1000));
        } catch (error) {
          console.error(`❌ Error processing ${currentYear} Week ${week}:`, error);
          const errorMessage = error instanceof Error ? error.message : String(error);
          allResults.push({
            year: currentYear,
            week,
            success: false,
            matchedGames: 0,
            gamesWithWeather: 0,
            outdoorGames: 0,
            error: errorMessage,
          });

          if (stopOnError) {
            console.error(`\n⚠️  Stopping due to error (stopOnError=true)`);
            shouldStop = true;
            break;
          }
        }
      }
    }

    // Summary
    const successful = allResults.filter((r) => r.success);
    const failed = allResults.filter((r) => !r.success);
    const totalGames = allResults.reduce((sum, r) => sum + r.matchedGames, 0);
    const totalWithWeather = allResults.reduce((sum, r) => sum + r.gamesWithWeather, 0);
    const totalOutdoor = allResults.reduce((sum, r) => sum + r.outdoorGames, 0);

    const summary = {
      successfulWeeks: successful.length,
      failedWeeks: failed.length,
      totalWeeksProcessed: allResults.length,
      totalGames,
      totalWithWeather,
      totalOutdoor,
      weatherCoverage: totalOutdoor > 0 ? ((totalWithWeather / totalOutdoor) * 100).toFixed(1) + '%' : '0%',
      stoppedEarly: shouldStop,
    };

    // Group results by year
    const resultsByYear: Record<number, typeof allResults> = {};
    for (const result of allResults) {
      if (!resultsByYear[result.year]) {
        resultsByYear[result.year] = [];
      }
      resultsByYear[result.year].push(result);
    }

    return NextResponse.json({
      success: true,
      yearsProcessed: `${startYear}-${endYear}`,
      summary,
      resultsByYear,
      allResults,
    });
  } catch (error) {
    console.error('❌ Error adding weather data:', error);
    return NextResponse.json(
      {
        error: 'Failed to add weather data',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
