import { NextRequest, NextResponse } from 'next/server';
import { oddsApi } from '@/lib/odds-api';

/**
 * API route to load betting lines for a specific week from Odds API
 * This fetches fresh odds and caches them so predictions can use them
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = parseInt(searchParams.get('week') || '16');
    const forceRefresh = searchParams.get('force') === 'true';

    console.log(`📊 Loading betting lines for Week ${week}...`);

    // Use oddsApi.getNFLGames which will fetch from Odds API and cache
    // Use skipCaching=true to avoid Firebase read issues, but still fetch fresh odds
    let games;
    try {
      games = await oddsApi.getNFLGames(week, forceRefresh, true);
    } catch (error: any) {
      console.error('Error getting games from oddsApi:', error);
      // If Firebase error, try direct fetch from Odds API
      if (error?.message?.includes('Firebase') || error?.message?.includes('auth')) {
        console.log('Firebase error, fetching directly from Odds API...');
        const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
        if (!apiKey) {
          throw new Error('Odds API key not configured');
        }
        
        // Fetch from Odds API directly
        const oddsResponse = await fetch(
          `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?${new URLSearchParams({
            apiKey,
            regions: 'us',
            markets: 'spreads,totals,h2h',
            oddsFormat: 'american',
            bookmakers: 'bovada,draftkings,fanduel',
          })}`
        );
        
        if (!oddsResponse.ok) {
          throw new Error(`Odds API failed: ${oddsResponse.status}`);
        }
        
        const oddsData = await oddsResponse.json();
        console.log(`✅ Fetched ${oddsData.length} games from Odds API`);
        
        // Convert to Game format
        const { getNFLWeekBoundaries } = await import('@/lib/utils');
        const { start, end } = getNFLWeekBoundaries(week, 2025);
        
        games = oddsData
          .filter((oddsGame: any) => {
            const gameTime = new Date(oddsGame.commence_time);
            return gameTime >= start && gameTime < end;
          })
          .map((oddsGame: any) => {
            const totals = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
            const spreads = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'spreads');
            const h2h = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'h2h');
            
            return {
              id: oddsGame.id,
              awayTeam: oddsGame.away_team,
              homeTeam: oddsGame.home_team,
              status: 'upcoming',
              gameTime: new Date(oddsGame.commence_time),
              overUnder: totals?.outcomes?.[0]?.point,
              overUnderOdds: totals?.outcomes?.[0]?.price,
              spread: spreads?.outcomes?.[0]?.point,
              spreadOdds: spreads?.outcomes?.[0]?.price,
              homeMoneyline: h2h?.outcomes?.find((o: any) => o.name === oddsGame.home_team)?.price,
              awayMoneyline: h2h?.outcomes?.find((o: any) => o.name === oddsGame.away_team)?.price,
            };
          });
      } else {
        throw error;
      }
    }

    console.log(`✅ Loaded ${games.length} games for Week ${week}`);

    // Count games with betting lines
    const gamesWithLines = games.filter(g => g.overUnder !== undefined);
    const upcomingGames = games.filter(g => 
      g.status !== 'final' && 
      g.status !== 'live' &&
      g.overUnder !== undefined
    );

    return NextResponse.json({
      success: true,
      week,
      totalGames: games.length,
      gamesWithBettingLines: gamesWithLines.length,
      upcomingGamesWithLines: upcomingGames.length,
      games: upcomingGames.map(g => ({
        id: g.id,
        awayTeam: g.awayTeam,
        homeTeam: g.homeTeam,
        status: g.status,
        overUnder: g.overUnder,
        spread: g.spread,
        gameTime: g.gameTime,
      })),
    });

  } catch (error) {
    console.error('❌ Error loading betting lines:', error);
    return NextResponse.json({
      error: 'Failed to load betting lines',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



