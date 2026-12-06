import { NextRequest, NextResponse } from 'next/server';
import { fetchHistoricalOddsForDateRange } from '@/lib/historical-game-matcher';
import { normalizeTeamName } from '@/lib/game-id-generator';

export async function GET(request: NextRequest) {
  try {
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'API key not found' }, { status: 500 });
    }

    // Check Nov 9, 2023 specifically
    const dates = ['2023-11-09'];
    const historicalOdds = await fetchHistoricalOddsForDateRange(dates, apiKey);
    
    // Find Falcons or Colts games
    const falconsColtsGames = historicalOdds.filter((entry: any) => {
      const game = entry.game;
      const awayNormalized = normalizeTeamName(game.away_team);
      const homeNormalized = normalizeTeamName(game.home_team);
      return awayNormalized.includes('falcon') || homeNormalized.includes('falcon') ||
             awayNormalized.includes('colt') || homeNormalized.includes('colt');
    });

    // Get all games on Nov 9
    const nov9Games = historicalOdds.map((entry: any) => {
      const game = entry.game;
      const gameTime = new Date(game.commence_time);
      return {
        away_team: game.away_team,
        home_team: game.home_team,
        commence_time: game.commence_time,
        gameDate: gameTime.toISOString().split('T')[0],
        dayOfWeek: gameTime.getDay(),
        hour: gameTime.getUTCHours(),
        normalized: {
          away: normalizeTeamName(game.away_team),
          home: normalizeTeamName(game.home_team),
        }
      };
    });

    return NextResponse.json({
      date: '2023-11-09',
      totalGames: historicalOdds.length,
      falconsColtsGames: falconsColtsGames.map((entry: any) => ({
        away_team: entry.game.away_team,
        home_team: entry.game.home_team,
        commence_time: entry.game.commence_time,
        gameDate: new Date(entry.game.commence_time).toISOString().split('T')[0],
      })),
      allNov9Games: nov9Games,
    });

  } catch (error) {
    return NextResponse.json({
      error: 'Failed to check Nov 9 games',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




