import { NextRequest, NextResponse } from 'next/server';
import { matchGamesForWeek } from '@/lib/historical-game-matcher';
import { getNFLWeekBoundaries } from '@/lib/utils';
import { fetchHistoricalOddsForDateRange } from '@/lib/historical-game-matcher';

export async function GET(request: NextRequest) {
  try {
    const week = 2;
    const year = 2023;
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    
    if (!apiKey) {
      return NextResponse.json({ error: 'Odds API key not found' }, { status: 500 });
    }

    // Get week boundaries
    const { start, end } = getNFLWeekBoundaries(week, year);
    
    // Get ESPN data
    const { espnApi } = await import('@/lib/espn-api');
    const espnData = await espnApi.getScoreboard(week, year);
    
    // Extract dates from ESPN games
    const gameDates = new Set<string>();
    espnData.events?.forEach((event: any) => {
      const gameDate = new Date(event.date);
      gameDate.setFullYear(year);
      gameDates.add(gameDate.toISOString().split('T')[0]);
    });
    
    // Add week boundary dates
    const currentDate = new Date(start);
    while (currentDate <= end) {
      gameDates.add(currentDate.toISOString().split('T')[0]);
      currentDate.setDate(currentDate.getDate() + 1);
    }
    
    const dates = Array.from(gameDates).sort();
    
    // Fetch odds for those dates
    const historicalOdds = await fetchHistoricalOddsForDateRange(dates, apiKey);
    
    // Filter to Week 2 games only
    const week2Odds = historicalOdds.filter(entry => {
      const gameTime = new Date(entry.game.commence_time);
      return gameTime >= start && gameTime <= end && gameTime.getFullYear() === year;
    });
    
    // Get ESPN games
    const espnGames = espnData.events?.map((event: any) => {
      const competition = event.competitions?.[0];
      const homeCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'home');
      const awayCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'away');
      const gameDate = new Date(event.date);
      gameDate.setFullYear(year);
      
      return {
        espnId: event.id,
        awayTeam: awayCompetitor?.team.displayName,
        homeTeam: homeCompetitor?.team.displayName,
        gameTime: gameDate.toISOString(),
        date: gameDate.toISOString().split('T')[0],
      };
    }) || [];
    
    // Try to match manually
    const { doGamesMatch, normalizeTeamName } = await import('@/lib/game-id-generator');
    const matchAttempts: any[] = [];
    
    for (const espnGame of espnGames) {
      for (const oddsEntry of week2Odds) {
        const oddsGame = oddsEntry.game;
        const matchResult = doGamesMatch(
          {
            gameTime: espnGame.gameTime,
            awayTeam: espnGame.awayTeam,
            homeTeam: espnGame.homeTeam,
          },
          {
            gameTime: oddsGame.commence_time,
            awayTeam: oddsGame.away_team,
            homeTeam: oddsGame.home_team,
          },
          true, // strict time check
          true  // debug mode
        );
        
        // Check if team names are close
        const espnAway = normalizeTeamName(espnGame.awayTeam);
        const espnHome = normalizeTeamName(espnGame.homeTeam);
        const oddsAway = normalizeTeamName(oddsGame.away_team);
        const oddsHome = normalizeTeamName(oddsGame.home_team);
        const teamsMatch = (espnAway === oddsAway && espnHome === oddsHome) || (espnAway === oddsHome && espnHome === oddsAway);
        
        if (matchResult || teamsMatch) {
          const date1 = new Date(espnGame.gameTime);
          const date2 = new Date(oddsGame.commence_time);
          const sameDay = (
            date1.getFullYear() === date2.getFullYear() &&
            date1.getMonth() === date2.getMonth() &&
            date1.getDate() === date2.getDate()
          );
          const timeDiff = Math.abs(date1.getTime() - date2.getTime()) / (1000 * 60 * 60);
          
          matchAttempts.push({
            matched: matchResult,
            teamsMatch,
            sameDay,
            timeDiffHours: timeDiff,
            espnGame: {
              awayTeam: espnGame.awayTeam,
              homeTeam: espnGame.homeTeam,
              gameTime: espnGame.gameTime,
              normalized: { away: espnAway, home: espnHome },
            },
            oddsGame: {
              awayTeam: oddsGame.away_team,
              homeTeam: oddsGame.home_team,
              commenceTime: oddsGame.commence_time,
              normalized: { away: oddsAway, home: oddsHome },
            },
          });
        }
      }
    }
    
    return NextResponse.json({
      week,
      year,
      weekBoundaries: { start: start.toISOString(), end: end.toISOString() },
      datesQueried: dates,
      espnGamesCount: espnGames.length,
      week2OddsCount: week2Odds.length,
      totalOddsCount: historicalOdds.length,
      espnGames: espnGames.slice(0, 5),
      week2OddsGames: week2Odds.slice(0, 5).map(e => ({
        awayTeam: e.game.away_team,
        homeTeam: e.game.home_team,
        commenceTime: e.game.commence_time,
        hasBookmakers: !!e.game.bookmakers,
        bookmakerCount: e.game.bookmakers?.length || 0,
        bookmakerKeys: e.game.bookmakers?.map((b: any) => b.key) || [],
        hasTotals: e.game.bookmakers?.some((b: any) => b.markets?.some((m: any) => m.key === 'totals')) || false,
        gameStructure: Object.keys(e.game),
      })),
      matchAttempts: matchAttempts.slice(0, 10),
    });
    
  } catch (error) {
    console.error('❌ Error debugging Week 2:', error);
    return NextResponse.json({
      error: 'Failed to debug Week 2',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




