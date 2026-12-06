import { NextRequest, NextResponse } from 'next/server';
import { getNFLWeekBoundaries } from '@/lib/utils';
import { normalizeTeamName } from '@/lib/game-id-generator';
import { espnApi } from '@/lib/espn-api';
import { fetchHistoricalOddsForDateRange } from '@/lib/historical-game-matcher';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = parseInt(searchParams.get('week') || '10');
    const year = parseInt(searchParams.get('year') || '2023');

    console.log(`🔍 Deep debugging Thursday game matching for ${year} Week ${week}...`);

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
    espnGameTime.setFullYear(year);
    const espnGameDate = espnGameTime.toISOString().split('T')[0];

    // Normalize team names
    const espnAwayNormalized = normalizeTeamName(espnAwayTeam);
    const espnHomeNormalized = normalizeTeamName(espnHomeTeam);

    // Get core team names (for fuzzy matching)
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

    // Check dates: Wednesday, Thursday, Friday (to catch timezone shifts)
    const checkDates = [];
    const thursdayDate = new Date(espnGameTime);
    for (let i = -1; i <= 1; i++) {
      const checkDate = new Date(thursdayDate);
      checkDate.setDate(checkDate.getDate() + i);
      checkDates.push(checkDate.toISOString().split('T')[0]);
    }

    // Also check adjacent weeks (previous and next week)
    const prevWeekStart = new Date(start);
    prevWeekStart.setDate(prevWeekStart.getDate() - 7);
    const prevWeekEnd = new Date(end);
    prevWeekEnd.setDate(prevWeekEnd.getDate() - 7);
    let prevDate = new Date(prevWeekStart);
    while (prevDate <= prevWeekEnd) {
      checkDates.push(prevDate.toISOString().split('T')[0]);
      prevDate.setDate(prevDate.getDate() + 1);
    }

    const nextWeekStart = new Date(start);
    nextWeekStart.setDate(nextWeekStart.getDate() + 7);
    const nextWeekEnd = new Date(end);
    nextWeekEnd.setDate(nextWeekEnd.getDate() + 7);
    let nextDate = new Date(nextWeekStart);
    while (nextDate <= nextWeekEnd) {
      checkDates.push(nextDate.toISOString().split('T')[0]);
      nextDate.setDate(nextDate.getDate() + 1);
    }

    const uniqueDates = Array.from(new Set(checkDates)).sort();

    // Fetch odds for all these dates
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    console.log(`📅 Checking ${uniqueDates.length} dates for Thursday game match...`);
    const historicalOddsWithTimestamps = await fetchHistoricalOddsForDateRange(uniqueDates, apiKey);
    console.log(`✅ Found ${historicalOddsWithTimestamps.length} total odds games`);

    // Analyze all games for potential matches
    const potentialMatches: any[] = [];
    const allTeamMatches: any[] = [];

    historicalOddsWithTimestamps.forEach((entry: any) => {
      const oddsGame = entry.game;
      const oddsGameTime = new Date(oddsGame.commence_time);
      const oddsGameYear = oddsGameTime.getFullYear();
      
      // Only check games from correct year
      if (oddsGameYear !== year) return;

      const oddsAwayNormalized = normalizeTeamName(oddsGame.away_team);
      const oddsHomeNormalized = normalizeTeamName(oddsGame.home_team);
      const oddsAwayCore = getCoreTeamName(oddsGame.away_team);
      const oddsHomeCore = getCoreTeamName(oddsGame.home_team);

      // Check exact match
      const exactMatch = (
        (espnAwayNormalized === oddsAwayNormalized && espnHomeNormalized === oddsHomeNormalized) ||
        (espnAwayNormalized === oddsHomeNormalized && espnHomeNormalized === oddsAwayNormalized)
      );

      // Check fuzzy match (core team names)
      const fuzzyMatch = (
        (espnAwayCore === oddsAwayCore && espnHomeCore === oddsHomeCore) ||
        (espnAwayCore === oddsHomeCore && espnHomeCore === oddsAwayCore)
      );

      // Check if any team matches
      const anyTeamMatch = (
        espnAwayNormalized === oddsAwayNormalized ||
        espnAwayNormalized === oddsHomeNormalized ||
        espnHomeNormalized === oddsAwayNormalized ||
        espnHomeNormalized === oddsHomeNormalized ||
        espnAwayCore === oddsAwayCore ||
        espnAwayCore === oddsHomeCore ||
        espnHomeCore === oddsAwayCore ||
        espnHomeCore === oddsHomeCore
      );

      if (anyTeamMatch) {
        const timeDiff = Math.abs(espnGameTime.getTime() - oddsGameTime.getTime());
        const hoursDiff = timeDiff / (1000 * 60 * 60);
        const daysDiff = timeDiff / (1000 * 60 * 60 * 24);
        
        allTeamMatches.push({
          away_team: oddsGame.away_team,
          home_team: oddsGame.home_team,
          commence_time: oddsGame.commence_time,
          gameDate: oddsGameTime.toISOString().split('T')[0],
          hoursDiff: hoursDiff.toFixed(1),
          daysDiff: daysDiff.toFixed(1),
          exactMatch,
          fuzzyMatch,
          anyTeamMatch,
          normalized: {
            espnAway: espnAwayNormalized,
            espnHome: espnHomeNormalized,
            oddsAway: oddsAwayNormalized,
            oddsHome: oddsHomeNormalized,
          },
          core: {
            espnAway: espnAwayCore,
            espnHome: espnHomeCore,
            oddsAway: oddsAwayCore,
            oddsHome: oddsHomeCore,
          }
        });
      }

      if (exactMatch || fuzzyMatch) {
        const timeDiff = Math.abs(espnGameTime.getTime() - oddsGameTime.getTime());
        const hoursDiff = timeDiff / (1000 * 60 * 60);
        const daysDiff = timeDiff / (1000 * 60 * 60 * 24);
        
        potentialMatches.push({
          away_team: oddsGame.away_team,
          home_team: oddsGame.home_team,
          commence_time: oddsGame.commence_time,
          gameDate: oddsGameTime.toISOString().split('T')[0],
          hoursDiff: hoursDiff.toFixed(1),
          daysDiff: daysDiff.toFixed(1),
          exactMatch,
          fuzzyMatch,
        });
      }
    });

    // Get all unique teams from Odds API to see what's available
    const allOddsTeams = new Set<string>();
    historicalOddsWithTimestamps.forEach((entry: any) => {
      const oddsGame = entry.game;
      const oddsGameTime = new Date(oddsGame.commence_time);
      if (oddsGameTime.getFullYear() === year) {
        allOddsTeams.add(oddsGame.away_team);
        allOddsTeams.add(oddsGame.home_team);
      }
    });

    return NextResponse.json({
      week,
      year,
      espnThursdayGame: {
        awayTeam: espnAwayTeam,
        homeTeam: espnHomeTeam,
        gameTime: espnGameTime.toISOString(),
        gameDate: espnGameDate,
        normalized: {
          away: espnAwayNormalized,
          home: espnHomeNormalized,
        },
        core: {
          away: espnAwayCore,
          home: espnHomeCore,
        }
      },
      datesChecked: {
        count: uniqueDates.length,
        dates: uniqueDates,
      },
      oddsData: {
        totalGames: historicalOddsWithTimestamps.length,
        gamesInYear: historicalOddsWithTimestamps.filter((e: any) => {
          const gameTime = new Date(e.game.commence_time);
          return gameTime.getFullYear() === year;
        }).length,
      },
      matching: {
        potentialMatches,
        allTeamMatches: allTeamMatches.slice(0, 20), // First 20 for debugging
        totalTeamMatches: allTeamMatches.length,
      },
      availableTeams: Array.from(allOddsTeams).sort().slice(0, 50), // First 50 teams
      conclusion: potentialMatches.length > 0 
        ? `Found ${potentialMatches.length} potential match(es)` 
        : `No matches found. Checked ${historicalOddsWithTimestamps.length} games from ${uniqueDates.length} dates.`
    });

  } catch (error) {
    console.error('❌ Error debugging Thursday game matching:', error);
    return NextResponse.json({
      error: 'Failed to debug Thursday game matching',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




