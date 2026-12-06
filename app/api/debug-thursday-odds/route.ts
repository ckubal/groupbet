import { NextRequest, NextResponse } from 'next/server';
import { getNFLWeekBoundaries } from '@/lib/utils';
import { normalizeTeamName } from '@/lib/game-id-generator';
import { espnApi } from '@/lib/espn-api';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = parseInt(searchParams.get('week') || '10');
    const year = parseInt(searchParams.get('year') || '2023');

    console.log(`🔍 Debugging Thursday game odds availability for ${year} Week ${week}...`);

    // Get week boundaries
    const { start, end } = getNFLWeekBoundaries(week, year);

    // Fetch ESPN data
    const espnData = await espnApi.getScoreboard(week, year);
    if (!espnData || !espnData.events) {
      return NextResponse.json({
        error: `No ESPN data available for ${year} Week ${week}`,
      }, { status: 404 });
    }

    // Find Thursday game from ESPN
    const thursdayGame = espnData.events.find((event: any) => {
      const gameTime = new Date(event.date);
      // CRITICAL: Correct the year - ESPN API returns wrong year
      gameTime.setFullYear(year);
      const dayOfWeek = gameTime.getDay();
      return dayOfWeek === 4; // Thursday
    });

    if (!thursdayGame) {
      return NextResponse.json({
        error: `No Thursday game found in ESPN data for ${year} Week ${week}`,
      }, { status: 404 });
    }

    const competition = thursdayGame.competitions?.[0];
    const homeCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'home');
    const awayCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'away');

    if (!homeCompetitor || !awayCompetitor) {
      return NextResponse.json({
        error: 'Invalid Thursday game data from ESPN',
      }, { status: 500 });
    }

    const espnAwayTeam = awayCompetitor.team.displayName;
    const espnHomeTeam = homeCompetitor.team.displayName;
    let espnGameTime = new Date(thursdayGame.date);
    // CRITICAL: Correct the year
    espnGameTime.setFullYear(year);
    const espnGameDate = espnGameTime.toISOString().split('T')[0];
    const espnDayOfWeek = espnGameTime.getDay();
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const espnDayName = dayNames[espnDayOfWeek];

    // Check Odds API for Wednesday, Thursday, Friday (to catch timezone shifts)
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    // Check 3 days: Wednesday, Thursday, Friday
    const checkDates = [];
    const thursdayDate = new Date(espnGameTime);
    for (let i = -1; i <= 1; i++) {
      const checkDate = new Date(thursdayDate);
      checkDate.setDate(checkDate.getDate() + i);
      const dayOfWeek = checkDate.getDay();
      checkDates.push({
        date: checkDate.toISOString().split('T')[0],
        dayName: dayNames[dayOfWeek],
        offset: i
      });
    }

    const oddsResults: any[] = [];
    const allOddsGames: any[] = [];

    for (const dateInfo of checkDates) {
      try {
        const date = new Date(`${dateInfo.date}T18:00:00Z`);
        const minutes = date.getMinutes();
        const roundedMinutes = Math.floor(minutes / 5) * 5;
        date.setMinutes(roundedMinutes);
        date.setSeconds(0);
        date.setMilliseconds(0);
        const timestamp = date.toISOString().replace(/\.\d{3}Z$/, 'Z');

        const response = await fetch(
          `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?${new URLSearchParams({
            apiKey,
            regions: 'us',
            markets: 'spreads,totals,h2h',
            oddsFormat: 'american',
            bookmakers: 'bovada,draftkings,fanduel',
            date: timestamp,
          })}`
        );

        if (response.ok) {
          const responseData = await response.json();
          const data = responseData.data || responseData;
          if (Array.isArray(data)) {
            // Analyze all games from this date
            const gamesByDay: Record<string, any[]> = {};
            data.forEach((game: any) => {
              const gameTime = new Date(game.commence_time);
              const gameDayOfWeek = gameTime.getDay();
              const gameDayName = dayNames[gameDayOfWeek];
              if (!gamesByDay[gameDayName]) {
                gamesByDay[gameDayName] = [];
              }
              gamesByDay[gameDayName].push({
                away_team: game.away_team,
                home_team: game.home_team,
                commence_time: game.commence_time,
                gameDate: gameTime.toISOString().split('T')[0],
                dayOfWeek: gameDayName,
                hour: gameTime.getUTCHours(),
              });
            });

            // Check for potential matches
            const getCoreTeamName = (team: string): string => {
              const normalized = normalizeTeamName(team);
              const cityPrefixes = [
                'lasvegas', 'oakland', 'sandiego', 'stlouis', 'newyork', 'losangeles', 
                'sanfrancisco', 'tampabay', 'greenbay', 'kansascity', 'newengland', 
                'neworleans', 'washington', 'philadelphia', 'pittsburgh', 'baltimore',
                'cincinnati', 'cleveland', 'detroit', 'chicago', 'minneapolis', 'atlanta',
                'carolina', 'jacksonville', 'miami', 'buffalo', 'boston', 'arizona',
                'seattle', 'denver', 'houston', 'dallas', 'indianapolis', 'tennessee'
              ];
              for (const city of cityPrefixes) {
                if (normalized.startsWith(city)) {
                  return normalized.substring(city.length);
                }
              }
              return normalized;
            };

            const espnAwayCore = getCoreTeamName(espnAwayTeam);
            const espnHomeCore = getCoreTeamName(espnHomeTeam);

            const potentialMatches = data.filter((game: any) => {
              const gameTime = new Date(game.commence_time);
              const gameYear = gameTime.getFullYear();
              if (gameYear !== year) return false;
              
              const oddsAwayCore = getCoreTeamName(game.away_team);
              const oddsHomeCore = getCoreTeamName(game.home_team);
              
              return (
                (espnAwayCore === oddsAwayCore && espnHomeCore === oddsHomeCore) ||
                (espnAwayCore === oddsHomeCore && espnHomeCore === oddsAwayCore)
              );
            });

            oddsResults.push({
              date: dateInfo.date,
              dayName: dateInfo.dayName,
              offset: dateInfo.offset,
              timestamp,
              totalGames: data.length,
              gamesByDay,
              potentialMatches: potentialMatches.map((game: any) => ({
                away_team: game.away_team,
                home_team: game.home_team,
                commence_time: game.commence_time,
                gameDate: new Date(game.commence_time).toISOString().split('T')[0],
                dayOfWeek: dayNames[new Date(game.commence_time).getDay()],
                hour: new Date(game.commence_time).getUTCHours(),
                timeDifference: Math.abs(espnGameTime.getTime() - new Date(game.commence_time).getTime()) / (1000 * 60 * 60) + ' hours',
              }))
            });

            allOddsGames.push(...data);
          }
        } else if (response.status === 404) {
          oddsResults.push({
            date: dateInfo.date,
            dayName: dateInfo.dayName,
            offset: dateInfo.offset,
            totalGames: 0,
            error: '404 - No data available',
            gamesByDay: {},
            potentialMatches: []
          });
        } else {
          const errorText = await response.text().catch(() => 'Unknown error');
          oddsResults.push({
            date: dateInfo.date,
            dayName: dateInfo.dayName,
            offset: dateInfo.offset,
            totalGames: 0,
            error: `${response.status} - ${errorText.substring(0, 200)}`,
            gamesByDay: {},
            potentialMatches: []
          });
        }
      } catch (error) {
        oddsResults.push({
          date: dateInfo.date,
          dayName: dateInfo.dayName,
          offset: dateInfo.offset,
          error: error instanceof Error ? error.message : String(error),
          gamesByDay: {},
          potentialMatches: []
        });
      }
    }

    // Analyze all games by day of week
    const allGamesByDay: Record<string, any[]> = {};
    allOddsGames.forEach((game: any) => {
      const gameTime = new Date(game.commence_time);
      const gameYear = gameTime.getFullYear();
      if (gameYear !== year) return; // Only count games from correct year
      
      const gameDayOfWeek = gameTime.getDay();
      const gameDayName = dayNames[gameDayOfWeek];
      if (!allGamesByDay[gameDayName]) {
        allGamesByDay[gameDayName] = [];
      }
      allGamesByDay[gameDayName].push({
        away_team: game.away_team,
        home_team: game.home_team,
        commence_time: game.commence_time,
        gameDate: gameTime.toISOString().split('T')[0],
        hour: gameTime.getUTCHours(),
      });
    });

    return NextResponse.json({
      week,
      year,
      espnThursdayGame: {
        awayTeam: espnAwayTeam,
        homeTeam: espnHomeTeam,
        gameTime: espnGameTime.toISOString(),
        gameDate: espnGameDate,
        dayOfWeek: espnDayName,
        hour: espnGameTime.getUTCHours(),
        normalized: {
          away: normalizeTeamName(espnAwayTeam),
          home: normalizeTeamName(espnHomeTeam),
        }
      },
      oddsApiResults: oddsResults,
      summary: {
        totalDatesChecked: checkDates.length,
        datesWithData: oddsResults.filter(r => r.totalGames > 0).length,
        totalPotentialMatches: oddsResults.reduce((sum, r) => sum + (r.potentialMatches?.length || 0), 0),
        allGamesByDay: Object.keys(allGamesByDay).map(day => ({
          day,
          count: allGamesByDay[day].length,
          games: allGamesByDay[day].slice(0, 5) // First 5 games as sample
        }))
      }
    });

  } catch (error) {
    console.error('❌ Error debugging Thursday game odds:', error);
    return NextResponse.json({
      error: 'Failed to debug Thursday game odds',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




