/**
 * Test script to fetch historical odds for a 2023 NFL game
 * 
 * Usage:
 *   NEXT_PUBLIC_ODDS_API_KEY=your_key node test-historical-odds.js [date]
 *   Or: node test-historical-odds.js [date] (if env var is already set)
 * 
 * Examples:
 *   NEXT_PUBLIC_ODDS_API_KEY=your_key node test-historical-odds.js 2023-09-10
 *   NEXT_PUBLIC_ODDS_API_KEY=your_key node test-historical-odds.js 2023-12-25
 */

const testDate = process.argv[2] || '2023-09-10'; // Default to Week 1, 2023

async function testHistoricalOdds() {
  // Try to load from .env.local if dotenv is available
  try {
    require('dotenv').config({ path: '.env.local' });
  } catch (e) {
    // dotenv not available, continue
  }
  
  const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
  
  if (!apiKey) {
    console.error('❌ NEXT_PUBLIC_ODDS_API_KEY environment variable not set');
    console.error('\nPlease set it using one of these methods:');
    console.error('  1. NEXT_PUBLIC_ODDS_API_KEY=your_key node test-historical-odds.js');
    console.error('  2. Or use the API route: http://localhost:3000/api/test-historical-odds?date=2023-09-10');
    process.exit(1);
  }
  
  console.log(`🧪 Testing historical odds API for date: ${testDate}...`);
  
  // Call the historical odds endpoint
  const url = `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?` +
    new URLSearchParams({
      apiKey,
      regions: 'us',
      markets: 'spreads,totals,h2h',
      oddsFormat: 'american',
      bookmakers: 'bovada,draftkings,fanduel',
      date: testDate,
    }).toString();
  
  console.log(`🌐 Calling: ${url.replace(apiKey, 'API_KEY_HIDDEN')}`);
  
  try {
    const response = await fetch(url);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ Historical odds API error: ${response.status} ${response.statusText}`);
      console.error(`Details: ${errorText}`);
      process.exit(1);
    }
    
    const data = await response.json();
    console.log(`✅ Historical odds API returned ${data.length} games for ${testDate}\n`);
    
    if (data.length === 0) {
      console.log(`⚠️ No games found for ${testDate}`);
      process.exit(0);
    }
    
    // Pick a random game
    const randomGame = data[Math.floor(Math.random() * data.length)];
    
    console.log(`📊 Selected Game:`);
    console.log(`   ${randomGame.away_team} @ ${randomGame.home_team}`);
    console.log(`   Game Time: ${randomGame.commence_time}`);
    console.log(`   Game ID: ${randomGame.id}\n`);
    
    // Extract over/under from the game
    const preferredBookmaker = randomGame.bookmakers.find((b) => 
      ['bovada', 'draftkings', 'fanduel'].includes(b.key)
    ) || randomGame.bookmakers[0];
    
    if (!preferredBookmaker) {
      console.log('❌ No bookmaker data found');
      process.exit(1);
    }
    
    console.log(`📚 Using bookmaker: ${preferredBookmaker.key} (${preferredBookmaker.title})`);
    console.log(`   Available bookmakers: ${randomGame.bookmakers.map(b => b.key).join(', ')}\n`);
    
    const totalsMarket = preferredBookmaker.markets.find((m) => m.key === 'totals');
    
    if (totalsMarket) {
      const overOutcome = totalsMarket.outcomes.find((o) => o.name === 'Over');
      const underOutcome = totalsMarket.outcomes.find((o) => o.name === 'Under');
      
      if (overOutcome && overOutcome.point) {
        console.log(`🎯 Over/Under:`);
        console.log(`   Line: ${overOutcome.point}`);
        console.log(`   Over Odds: ${overOutcome.price}`);
        console.log(`   Under Odds: ${underOutcome?.price || 'N/A'}`);
      } else {
        console.log('❌ No over/under data found in totals market');
      }
    } else {
      console.log('❌ No totals market found');
    }
    
    // Also show spread and moneyline
    const spreadsMarket = preferredBookmaker.markets.find((m) => m.key === 'spreads');
    const h2hMarket = preferredBookmaker.markets.find((m) => m.key === 'h2h');
    
    console.log('\n📈 Additional Betting Lines:');
    
    if (spreadsMarket) {
      const homeSpread = spreadsMarket.outcomes.find((o) => o.name === randomGame.home_team);
      if (homeSpread) {
        console.log(`   Spread: ${randomGame.home_team} ${homeSpread.point} (${homeSpread.price})`);
      }
    }
    
    if (h2hMarket) {
      const homeML = h2hMarket.outcomes.find((o) => o.name === randomGame.home_team);
      const awayML = h2hMarket.outcomes.find((o) => o.name === randomGame.away_team);
      if (homeML && awayML) {
        console.log(`   Moneyline: ${randomGame.home_team} ${homeML.price}, ${randomGame.away_team} ${awayML.price}`);
      }
    }
    
    console.log(`\n✅ Test completed successfully!`);
    
  } catch (error) {
    console.error('❌ Error testing historical odds:', error);
    process.exit(1);
  }
}

testHistoricalOdds();
