import { NextRequest, NextResponse } from 'next/server';
import { fetchHistoricalOddsForDateRange } from '@/lib/historical-game-matcher';
import { getNFLWeekBoundaries } from '@/lib/utils';
import { doGamesMatch } from '@/lib/game-id-generator';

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
    
    // Get first ESPN game
    const firstEspnGame = espnData.events?.[0];
    if (!firstEspnGame) {
      return NextResponse.json({ error: 'No ESPN games found' }, { status: 404 });
    }
    
    const competition = firstEspnGame.competitions?.[0];
    const homeCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'home');
    const awayCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'away');
    const homeTeam = homeCompetitor?.team.displayName;
    const awayTeam = awayCompetitor?.team.displayName;
    const gameDate = new Date(firstEspnGame.date);
    gameDate.setFullYear(year);
    
    // Get dates for this game
    const gameDates = [gameDate.toISOString().split('T')[0]];
    
    // Fetch odds
    const historicalOdds = await fetchHistoricalOddsForDateRange(gameDates, apiKey);
    
    // Find matching odds
    const matchingOdds = historicalOdds.find(entry => {
      return doGamesMatch(
        { gameTime: gameDate, awayTeam, homeTeam },
        { gameTime: entry.game.commence_time, awayTeam: entry.game.away_team, homeTeam: entry.game.home_team },
        true,
        false
      );
    });
    
    if (!matchingOdds) {
      return NextResponse.json({ error: 'No matching odds found' }, { status: 404 });
    }
    
    const oddsGame = matchingOdds.game;
    
    // Analyze bookmaker structure
    const bookmakerAnalysis = oddsGame.bookmakers?.map((bookmaker: any) => {
      const markets = bookmaker.markets || [];
      const totalsMarket = markets.find((m: any) => m.key === 'totals');
      const allMarketKeys = markets.map((m: any) => m.key);
      
      return {
        key: bookmaker.key,
        title: bookmaker.title,
        markets: {
          count: markets.length,
          keys: allMarketKeys,
          hasTotals: !!totalsMarket,
          totalsStructure: totalsMarket ? {
            key: totalsMarket.key,
            outcomes: totalsMarket.outcomes?.map((o: any) => ({
              name: o.name,
              point: o.point,
              price: o.price,
            })) || [],
          } : null,
        },
      };
    }) || [];
    
    return NextResponse.json({
      espnGame: {
        awayTeam,
        homeTeam,
        gameTime: gameDate.toISOString(),
      },
      oddsGame: {
        awayTeam: oddsGame.away_team,
        homeTeam: oddsGame.home_team,
        commenceTime: oddsGame.commence_time,
        bookmakerCount: oddsGame.bookmakers?.length || 0,
      },
      bookmakerAnalysis,
      preferredBookmaker: bookmakerAnalysis.find(b => ['bovada', 'draftkings', 'fanduel'].includes(b.key)) || bookmakerAnalysis[0],
    });
    
  } catch (error) {
    console.error('❌ Error debugging Week 2 totals:', error);
    return NextResponse.json({
      error: 'Failed to debug Week 2 totals',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




