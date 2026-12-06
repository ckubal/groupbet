/**
 * Get betting lines directly from Odds API for Week 17, 2025
 */

import { getNFLWeekBoundaries } from '../lib/utils';

const API_KEY = '0493842a2e9dce0503d7b92af55d64dc';

async function getBettingLines() {
  const week = 17;
  const year = 2025;

  console.log(`📊 Fetching betting lines for Week ${week}, ${year}...\n`);

  try {
    const { start, end } = getNFLWeekBoundaries(week, year);
    
    // Fetch directly from Odds API
    const response = await fetch(
      `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?${new URLSearchParams({
        apiKey: API_KEY,
        regions: 'us',
        markets: 'totals,spreads',
        oddsFormat: 'american',
      })}`
    );

    if (!response.ok) {
      throw new Error(`Odds API error: ${response.status} ${response.statusText}`);
    }

    const allOdds = await response.json();
    
    console.log(`✅ Fetched ${allOdds.length} games from Odds API\n`);

    // Filter to games in this week
    const weekGames = allOdds.filter((game: any) => {
      const gameTime = new Date(game.commence_time);
      return gameTime >= start && gameTime <= end;
    });

    console.log(`📅 Found ${weekGames.length} games for Week ${week}\n`);
    console.log('='.repeat(100));
    console.log(`📊 BETTING LINES - WEEK ${week}, ${year}`);
    console.log('='.repeat(100));
    console.log();

    // Sort by game time
    weekGames.sort((a: any, b: any) => {
      return new Date(a.commence_time).getTime() - new Date(b.commence_time).getTime();
    });

    for (const game of weekGames) {
      const gameTime = new Date(game.commence_time);
      const timeStr = gameTime.toLocaleString('en-US', { 
        weekday: 'short', 
        month: 'short', 
        day: 'numeric', 
        hour: 'numeric', 
        minute: '2-digit',
        timeZoneName: 'short'
      });

      // Get totals (over/under) from first bookmaker
      const totals = game.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
      const overUnder = totals?.outcomes?.[0]?.point;
      
      // Get spread from first bookmaker
      const spreads = game.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'spreads');
      const spread = spreads?.outcomes?.[0]?.point;

      console.log(`${game.away_team} @ ${game.home_team}`);
      console.log(`   📅 ${timeStr}`);
      if (overUnder !== undefined) {
        console.log(`   📊 Over/Under: ${overUnder}`);
      } else {
        console.log(`   📊 Over/Under: Not available`);
      }
      if (spread !== undefined) {
        console.log(`   📈 Spread: ${spread > 0 ? '+' : ''}${spread}`);
      }
      console.log();
    }

    console.log('='.repeat(100));
    console.log(`📈 SUMMARY`);
    console.log('='.repeat(100));
    console.log(`Total Games: ${weekGames.length}`);
    
    const gamesWithLines = weekGames.filter((g: any) => {
      const totals = g.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
      return totals?.outcomes?.[0]?.point !== undefined;
    });
    
    if (gamesWithLines.length > 0) {
      const avgLine = gamesWithLines.reduce((sum: number, g: any) => {
        const totals = g.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
        return sum + (totals?.outcomes?.[0]?.point || 0);
      }, 0) / gamesWithLines.length;
      
      const lines = gamesWithLines.map((g: any) => {
        const totals = g.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
        return totals?.outcomes?.[0]?.point || 0;
      });
      
      const minLine = Math.min(...lines);
      const maxLine = Math.max(...lines);
      
      console.log(`Games with Over/Under Lines: ${gamesWithLines.length}`);
      console.log(`Average Over/Under: ${avgLine.toFixed(1)}`);
      console.log(`Lowest Line: ${minLine}`);
      console.log(`Highest Line: ${maxLine}`);
    }

  } catch (error: any) {
    console.error('❌ Error fetching betting lines:', error.message);
  }
}

getBettingLines()
  .then(() => {
    console.log('\n✅ Done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('❌ Error:', error);
    process.exit(1);
  });



