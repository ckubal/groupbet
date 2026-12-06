import { NextRequest, NextResponse } from 'next/server';
import { getNFLWeekBoundaries } from '@/lib/utils';
import { normalizeTeamName } from '@/lib/game-id-generator';
import { espnApi } from '@/lib/espn-api';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = parseInt(searchParams.get('week') || '10');
    const year = parseInt(searchParams.get('year') || '2023');

    console.log(`🔍 Debugging Thursday game matching for ${year} Week ${week}...`);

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
    // CRITICAL: Correct the year - ESPN API returns wrong year (e.g., 2025 for 2023)
    espnGameTime.setFullYear(year);
    const espnGameDate = espnGameTime.toISOString().split('T')[0];

    // Check Odds API for that date and adjacent dates
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    // Check the Thursday date and adjacent dates (Wed, Thu, Fri)
    const checkDates = [];
    const thursdayDate = new Date(espnGameTime);
    for (let i = -1; i <= 1; i++) {
      const checkDate = new Date(thursdayDate);
      checkDate.setDate(checkDate.getDate() + i);
      checkDates.push(checkDate.toISOString().split('T')[0]);
    }

    const oddsResults: any[] = [];

    for (const dateStr of checkDates) {
      try {
        const date = new Date(`${dateStr}T18:00:00Z`);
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
            // Find games that might match
            const potentialMatches = data.filter((game: any) => {
              const gameTime = new Date(game.commence_time);
              const gameYear = gameTime.getFullYear();
              
              // Must be same year
              if (gameYear !== year) return false;
              
              // Check if team names are similar (fuzzy match)
              const espnAwayNorm = normalizeTeamName(espnAwayTeam);
              const espnHomeNorm = normalizeTeamName(espnHomeTeam);
              const oddsAwayNorm = normalizeTeamName(game.away_team);
              const oddsHomeNorm = normalizeTeamName(game.home_team);
              
              // Extract core team names (remove city prefixes)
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
              const oddsAwayCore = getCoreTeamName(game.away_team);
              const oddsHomeCore = getCoreTeamName(game.home_team);
              
              // Check if core team names match (either order)
              const teamsMatch = (
                (espnAwayCore === oddsAwayCore && espnHomeCore === oddsHomeCore) ||
                (espnAwayCore === oddsHomeCore && espnHomeCore === oddsAwayCore)
              );
              
              return teamsMatch;
            });

            oddsResults.push({
              date: dateStr,
              timestamp,
              totalGames: data.length,
              potentialMatches: potentialMatches.map((game: any) => ({
                awayTeam: game.away_team,
                homeTeam: game.home_team,
                commenceTime: game.commence_time,
                gameDate: new Date(game.commence_time).toISOString().split('T')[0],
                timeDifference: Math.abs(espnGameTime.getTime() - new Date(game.commence_time).getTime()) / (1000 * 60 * 60) + ' hours',
                normalized: {
                  espnAway: normalizeTeamName(espnAwayTeam),
                  espnHome: normalizeTeamName(espnHomeTeam),
                  oddsAway: normalizeTeamName(game.away_team),
                  oddsHome: normalizeTeamName(game.home_team),
                }
              }))
            });
          }
        } else if (response.status === 404) {
          oddsResults.push({
            date: dateStr,
            timestamp,
            totalGames: 0,
            error: '404 - No data available',
            potentialMatches: []
          });
        } else {
          const errorText = await response.text().catch(() => 'Unknown error');
          oddsResults.push({
            date: dateStr,
            timestamp,
            totalGames: 0,
            error: `${response.status} - ${errorText}`,
            potentialMatches: []
          });
        }
      } catch (error) {
        oddsResults.push({
          date: dateStr,
          error: error instanceof Error ? error.message : String(error),
          potentialMatches: []
        });
      }
    }

    return NextResponse.json({
      week,
      year,
      espnThursdayGame: {
        awayTeam: espnAwayTeam,
        homeTeam: espnHomeTeam,
        gameTime: thursdayGame.date,
        gameDate: espnGameDate,
        normalized: {
          away: normalizeTeamName(espnAwayTeam),
          home: normalizeTeamName(espnHomeTeam),
        }
      },
      oddsApiResults: oddsResults,
      summary: {
        totalDatesChecked: checkDates.length,
        datesWithData: oddsResults.filter(r => r.totalGames > 0).length,
        totalPotentialMatches: oddsResults.reduce((sum, r) => sum + (r.potentialMatches?.length || 0), 0)
      }
    });

  } catch (error) {
    console.error('❌ Error debugging Thursday game:', error);
    return NextResponse.json({
      error: 'Failed to debug Thursday game',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




