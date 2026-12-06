/**
 * Get betting lines from Odds API for Week 17, 2025
 */

import { oddsApi } from '../lib/odds-api';
import { getNFLWeekBoundaries } from '../lib/utils';

async function getBettingLines() {
  const week = 17;
  const year = 2025;

  console.log(`📊 Fetching betting lines for Week ${week}, ${year}...\n`);

  try {
    // Use oddsApi service which handles API key internally
    const games = await oddsApi.getNFLGames(week, false, true);
    
    if (games.length === 0) {
      console.log('⚠️ No games found from Odds API');
      return;
    }

    console.log(`✅ Found ${games.length} games with betting lines\n`);
    console.log('='.repeat(100));
    console.log(`📊 BETTING LINES - WEEK ${week}, ${year}`);
    console.log('='.repeat(100));
    console.log();

    // Filter to upcoming games only
    const upcomingGames = games.filter(g => g.status !== 'final' && g.overUnder !== undefined);
    
    if (upcomingGames.length === 0) {
      console.log('⚠️ No upcoming games with betting lines found');
      console.log(`   Total games: ${games.length}`);
      console.log(`   Final games: ${games.filter(g => g.status === 'final').length}`);
      return;
    }

    // Sort by game time
    upcomingGames.sort((a, b) => {
      const timeA = a.gameTime instanceof Date ? a.gameTime.getTime() : new Date(a.gameTime).getTime();
      const timeB = b.gameTime instanceof Date ? b.gameTime.getTime() : new Date(b.gameTime).getTime();
      return timeA - timeB;
    });

    for (const game of upcomingGames) {
      const gameTime = game.gameTime instanceof Date ? game.gameTime : new Date(game.gameTime);
      const timeStr = gameTime.toLocaleString('en-US', { 
        weekday: 'short', 
        month: 'short', 
        day: 'numeric', 
        hour: 'numeric', 
        minute: '2-digit' 
      });

      console.log(`${game.awayTeam} @ ${game.homeTeam}`);
      console.log(`   📅 ${timeStr}`);
      console.log(`   📊 Over/Under: ${game.overUnder}`);
      if (game.spread) {
        console.log(`   📈 Spread: ${game.spread > 0 ? '+' : ''}${game.spread}`);
      }
      console.log();
    }

    console.log('='.repeat(100));
    console.log(`📈 SUMMARY`);
    console.log('='.repeat(100));
    console.log(`Total Upcoming Games: ${upcomingGames.length}`);
    
    if (upcomingGames.length > 0) {
      const avgLine = upcomingGames.reduce((sum, g) => sum + (g.overUnder || 0), 0) / upcomingGames.length;
      const minLine = Math.min(...upcomingGames.map(g => g.overUnder || 0));
      const maxLine = Math.max(...upcomingGames.map(g => g.overUnder || 0));
      
      console.log(`Average Over/Under: ${avgLine.toFixed(1)}`);
      console.log(`Lowest Line: ${minLine}`);
      console.log(`Highest Line: ${maxLine}`);
    }

  } catch (error: any) {
    console.error('❌ Error fetching betting lines:', error.message);
    if (error.message.includes('API key') || error.message.includes('auth')) {
      console.log('\n💡 Tip: Make sure NEXT_PUBLIC_ODDS_API_KEY or ODDS_API_KEY is set in your environment');
    }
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

