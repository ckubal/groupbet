import { NextRequest, NextResponse } from 'next/server';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    
    // Default to a random 2023 NFL game date (Week 1, September 10, 2023)
    // This was a Sunday with multiple games
    const testDate = dateParam || '2023-09-10';
    
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'API key not found' }, { status: 500 });
    }
    
    console.log(`🧪 Testing historical odds API for date: ${testDate}...`);
    
    // Convert date string to ISO 8601 timestamp (API requires timestamp, not just date)
    // Snapshots are available at 5-minute intervals, so use a time that aligns with that
    let timestamp: string;
    if (testDate.includes('T')) {
      // Already a timestamp - remove milliseconds if present
      timestamp = testDate.replace(/\.\d{3}Z$/, 'Z');
    } else {
      // Convert YYYY-MM-DD to ISO 8601 timestamp
      // Use 18:00 UTC (noon Eastern) which is a common game time
      // Round to nearest 5-minute interval (snapshots are at 5-min intervals)
      const date = new Date(`${testDate}T18:00:00Z`);
      const minutes = date.getMinutes();
      const roundedMinutes = Math.floor(minutes / 5) * 5;
      date.setMinutes(roundedMinutes);
      date.setSeconds(0);
      date.setMilliseconds(0);
      timestamp = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    
    // Call the historical odds endpoint
    const url = `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?` +
      new URLSearchParams({
        apiKey,
        regions: 'us',
        markets: 'spreads,totals,h2h',
        oddsFormat: 'american',
        bookmakers: 'bovada,draftkings,fanduel',
        date: timestamp,
      }).toString();
    
    console.log(`🌐 Calling: ${url.replace(apiKey, 'API_KEY_HIDDEN')}`);
    
    const response = await fetch(url);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`❌ Historical odds API error: ${response.status} ${response.statusText}: ${errorText}`);
      return NextResponse.json({ 
        error: `Historical odds API error: ${response.status}`,
        details: errorText,
        date: testDate
      }, { status: response.status });
    }
    
    const responseData = await response.json();
    
    // Response structure: { data: [...], timestamp: ..., previous_timestamp: ..., next_timestamp: ... }
    const data = responseData.data || responseData; // Handle both structures
    const snapshotTimestamp = responseData.timestamp || timestamp;
    
    console.log(`✅ Historical odds API returned ${Array.isArray(data) ? data.length : 0} games for ${testDate} (snapshot: ${snapshotTimestamp})`);
    
    // Pick a random game and extract over/under
    if (!Array.isArray(data) || data.length === 0) {
      return NextResponse.json({
        success: false,
        message: `No games found for ${testDate}`,
        date: testDate,
        timestamp,
        snapshotTimestamp,
        games: []
      });
    }
    
    // Get the first game (or random if multiple)
    const randomGame = data[Math.floor(Math.random() * data.length)];
    
    // Extract over/under from the game
    let overUnder: number | null = null;
    let overUnderOdds: number | null = null;
    let bookmaker: string | null = null;
    
    // Find best bookmaker (prefer Bovada, then DraftKings, then FanDuel)
    const preferredBookmaker = randomGame.bookmakers.find((b: any) => 
      ['bovada', 'draftkings', 'fanduel'].includes(b.key)
    ) || randomGame.bookmakers[0];
    
    if (preferredBookmaker) {
      bookmaker = preferredBookmaker.key;
      const totalsMarket = preferredBookmaker.markets.find((m: any) => m.key === 'totals');
      if (totalsMarket) {
        const overOutcome = totalsMarket.outcomes.find((o: any) => o.name === 'Over');
        if (overOutcome) {
          overUnder = overOutcome.point || null;
          overUnderOdds = overOutcome.price || null;
        }
      }
    }
    
    return NextResponse.json({
      success: true,
      date: testDate,
      timestamp,
      snapshotTimestamp,
      totalGames: data.length,
      selectedGame: {
        id: randomGame.id,
        awayTeam: randomGame.away_team,
        homeTeam: randomGame.home_team,
        commenceTime: randomGame.commence_time,
        overUnder,
        overUnderOdds,
        bookmaker,
        allBookmakers: randomGame.bookmakers.map((b: any) => b.key)
      },
      allGames: data.map((game: any) => ({
        id: game.id,
        awayTeam: game.away_team,
        homeTeam: game.home_team,
        commenceTime: game.commence_time
      }))
    });
    
  } catch (error) {
    console.error('❌ Error testing historical odds:', error);
    return NextResponse.json({ 
      error: 'Failed to test historical odds',
      details: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}
