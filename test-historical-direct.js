/**
 * Direct test of historical odds API
 * This bypasses Next.js and tests the API directly
 */

// Load environment variables from .env.local if it exists
const fs = require('fs');
const path = require('path');

const envPath = path.join(__dirname, '.env.local');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const match = line.match(/^([^=]+)=(.*)$/);
    if (match) {
      process.env[match[1].trim()] = match[2].trim();
    }
  });
}

const testDate = process.argv[2] || '2023-09-10';
const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;

if (!apiKey) {
  console.error('❌ NEXT_PUBLIC_ODDS_API_KEY not found');
  console.error('Please set it in .env.local or as an environment variable');
  process.exit(1);
}

async function testHistoricalOdds() {
  console.log(`🧪 Testing historical odds API for date: ${testDate}\n`);
  
  // Convert date string to ISO 8601 timestamp (API requires timestamp, not just date)
  // Snapshots are available at 5-minute intervals, so use a time that aligns with that
  let timestamp;
  if (testDate.includes('T')) {
    // Already a timestamp - remove milliseconds if present
    timestamp = testDate.replace(/\.\d{3}Z$/, 'Z');
  } else {
    // Convert YYYY-MM-DD to ISO 8601 timestamp
    // Use 18:00 UTC (noon Eastern) which is a common game time
    // Round to nearest 5-minute interval (snapshots are at 5-min intervals)
    const date = new Date(`${testDate}T18:00:00Z`);
    // Round to nearest 5 minutes
    const minutes = date.getMinutes();
    const roundedMinutes = Math.floor(minutes / 5) * 5;
    date.setMinutes(roundedMinutes);
    date.setSeconds(0);
    date.setMilliseconds(0);
    timestamp = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  
  const url = `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?` +
    new URLSearchParams({
      apiKey,
      regions: 'us',
      markets: 'spreads,totals,h2h',
      oddsFormat: 'american',
      bookmakers: 'bovada,draftkings,fanduel',
      date: timestamp,
    }).toString();
  
  console.log(`🌐 Endpoint: /v4/historical/sports/americanfootball_nfl/odds`);
  console.log(`📅 Date: ${testDate}`);
  console.log(`⏰ Timestamp: ${timestamp}\n`);
  
  try {
    const response = await fetch(url);
    
    console.log(`📡 Response Status: ${response.status} ${response.statusText}\n`);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ API Error:`);
      console.error(`   Status: ${response.status}`);
      console.error(`   Details: ${errorText}`);
      
      if (response.status === 422) {
        console.error(`\n💡 422 usually means:`);
        console.error(`   - Invalid date format (should be YYYY-MM-DD)`);
        console.error(`   - Date too far in the past or future`);
        console.error(`   - Historical data not available for this date`);
      }
      
      process.exit(1);
    }
    
    const responseData = await response.json();
    
    // Response structure: { data: [...], timestamp: ..., previous_timestamp: ..., next_timestamp: ... }
    const data = responseData.data || responseData; // Handle both structures
    const snapshotTimestamp = responseData.timestamp || timestamp;
    
    console.log(`✅ Success! Found ${data.length} games`);
    console.log(`📸 Snapshot timestamp: ${snapshotTimestamp}\n`);
    
    if (!Array.isArray(data) || data.length === 0) {
      console.log(`⚠️ No games found for this date`);
      console.log(`Response structure:`, JSON.stringify(responseData, null, 2));
      process.exit(0);
    }
    
    // Pick a random game
    const randomIndex = Math.floor(Math.random() * data.length);
    const game = data[randomIndex];
    
    console.log(`📊 Random Game Selected (${randomIndex + 1} of ${data.length}):`);
    console.log(`   ${game.away_team} @ ${game.home_team}`);
    console.log(`   Game Time: ${new Date(game.commence_time).toLocaleString()}`);
    console.log(`   Game ID: ${game.id}\n`);
    
    // Find best bookmaker
    const preferredBookmaker = game.bookmakers.find(b => 
      ['bovada', 'draftkings', 'fanduel'].includes(b.key)
    ) || game.bookmakers[0];
    
    if (!preferredBookmaker) {
      console.log('❌ No bookmaker data available');
      process.exit(1);
    }
    
    console.log(`📚 Bookmaker: ${preferredBookmaker.key} (${preferredBookmaker.title})`);
    console.log(`   Available: ${game.bookmakers.map(b => b.key).join(', ')}\n`);
    
    // Extract Over/Under
    const totalsMarket = preferredBookmaker.markets.find(m => m.key === 'totals');
    
    if (totalsMarket) {
      const overOutcome = totalsMarket.outcomes.find(o => o.name === 'Over');
      const underOutcome = totalsMarket.outcomes.find(o => o.name === 'Under');
      
      if (overOutcome && overOutcome.point) {
        console.log(`🎯 Over/Under:`);
        console.log(`   Line: ${overOutcome.point}`);
        console.log(`   Over Odds: ${overOutcome.price}`);
        console.log(`   Under Odds: ${underOutcome?.price || 'N/A'}`);
      } else {
        console.log('❌ No over/under data found');
      }
    } else {
      console.log('❌ No totals market found');
    }
    
    // Show spread
    const spreadsMarket = preferredBookmaker.markets.find(m => m.key === 'spreads');
    if (spreadsMarket) {
      const homeSpread = spreadsMarket.outcomes.find(o => o.name === game.home_team);
      if (homeSpread) {
        console.log(`\n📈 Spread:`);
        console.log(`   ${game.home_team} ${homeSpread.point} (${homeSpread.price})`);
      }
    }
    
    // Show moneyline
    const h2hMarket = preferredBookmaker.markets.find(m => m.key === 'h2h');
    if (h2hMarket) {
      const homeML = h2hMarket.outcomes.find(o => o.name === game.home_team);
      const awayML = h2hMarket.outcomes.find(o => o.name === game.away_team);
      if (homeML && awayML) {
        console.log(`\n💰 Moneyline:`);
        console.log(`   ${game.home_team}: ${homeML.price}`);
        console.log(`   ${game.away_team}: ${awayML.price}`);
      }
    }
    
    console.log(`\n✅ Historical odds test completed successfully!`);
    
  } catch (error) {
    console.error('❌ Error:', error.message);
    if (error.stack) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

testHistoricalOdds();
