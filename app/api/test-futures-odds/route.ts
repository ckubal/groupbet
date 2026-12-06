import { NextRequest, NextResponse } from 'next/server';

/**
 * API route to test if Odds API provides futures markets
 * Tests: Super Bowl winner, division winner, conference winner, etc.
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const testHistorical = searchParams.get('historical') === 'true';
    const date = searchParams.get('date') || '2024-09-15'; // Early season date

    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    const results: any = {
      currentFutures: null,
      historicalFutures: null,
      errors: [],
    };

    // Test 1: Current futures markets (try "outrights")
    console.log('🧪 Testing current futures markets (outrights)...');
    try {
      const currentUrl = `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?` +
        new URLSearchParams({
          apiKey,
          regions: 'us',
          markets: 'outrights', // Try outrights market (futures)
          oddsFormat: 'american',
        });

      const currentResponse = await fetch(currentUrl);
      if (currentResponse.ok) {
        const currentData = await currentResponse.json();
        results.currentFutures = {
          success: true,
          gamesFound: currentData.length,
          sample: currentData.slice(0, 3),
          markets: currentData[0]?.bookmakers?.[0]?.markets?.map((m: any) => m.key) || [],
        };
        console.log(`✅ Current futures: Found ${currentData.length} items`);
      } else {
        const errorText = await currentResponse.text();
        results.errors.push(`Current futures failed: ${currentResponse.status} - ${errorText}`);
        console.log(`❌ Current futures failed: ${currentResponse.status}`);
      }
    } catch (error) {
      results.errors.push(`Current futures error: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Test 2: Try outrights endpoint (v4)
    console.log('🧪 Testing outrights endpoint (v4)...');
    try {
      const outrightsUrl = `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?` +
        new URLSearchParams({
          apiKey,
          regions: 'us',
          markets: 'outrights',
          oddsFormat: 'american',
        });
      
      const outrightsResponse = await fetch(outrightsUrl);
      if (outrightsResponse.ok) {
        const outrightsData = await outrightsResponse.json();
        results.outrightsMarket = {
          success: true,
          itemsFound: outrightsData.length,
          sample: outrightsData.slice(0, 5),
        };
        console.log(`✅ Outrights market: Found ${outrightsData.length} items`);
      } else {
        const errorText = await outrightsResponse.text();
        results.errors.push(`Outrights market failed: ${outrightsResponse.status} - ${errorText}`);
        console.log(`❌ Outrights market failed: ${outrightsResponse.status}`);
      }
    } catch (error) {
      results.errors.push(`Outrights market error: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Test 2b: Try v3 API outrights endpoint (legacy)
    console.log('🧪 Testing v3 outrights endpoint...');
    try {
      const v3OutrightsUrl = `https://api.the-odds-api.com/v3/odds?` +
        new URLSearchParams({
          apiKey,
          sport: 'americanfootball_nfl',
          region: 'us',
          mkt: 'outrights',
          oddsFormat: 'american',
        });

      const v3Response = await fetch(v3OutrightsUrl);
      if (v3Response.ok) {
        const v3Data = await v3Response.json();
        results.v3Outrights = {
          success: true,
          data: v3Data,
        };
        console.log(`✅ V3 outrights: Found data`);
      } else {
        const errorText = await v3Response.text();
        results.errors.push(`V3 outrights failed: ${v3Response.status} - ${errorText}`);
        console.log(`❌ V3 outrights failed: ${v3Response.status}`);
      }
    } catch (error) {
      results.errors.push(`V3 outrights error: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Test 3: Historical futures (if historical API supports it)
    if (testHistorical) {
      console.log(`🧪 Testing historical futures for ${date}...`);
      try {
        // Try historical API with futures market
        const historicalUrl = `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?` +
          new URLSearchParams({
            apiKey,
            regions: 'us',
            markets: 'outrights', // Try outrights for historical
            oddsFormat: 'american',
            date: `${date}T18:00:00Z`,
          });

        const historicalResponse = await fetch(historicalUrl);
        if (historicalResponse.ok) {
          const historicalData = await historicalResponse.json();
          results.historicalFutures = {
            success: true,
            data: historicalData.data || historicalData,
            timestamp: historicalData.timestamp,
          };
          console.log(`✅ Historical futures: Found data`);
        } else {
          const errorText = await historicalResponse.text();
          results.errors.push(`Historical futures failed: ${historicalResponse.status} - ${errorText}`);
          console.log(`❌ Historical futures failed: ${historicalResponse.status}`);
        }
      } catch (error) {
        results.errors.push(`Historical futures error: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // Test 4: Check sports endpoint for outrights support
    console.log('🧪 Checking sports endpoint for outrights support...');
    try {
      const sportsUrl = `https://api.the-odds-api.com/v4/sports?` +
        new URLSearchParams({
          apiKey,
        });

      const sportsResponse = await fetch(sportsUrl);
      if (sportsResponse.ok) {
        const sportsData = await sportsResponse.json();
        const nflSport = sportsData.find((s: any) => s.key === 'americanfootball_nfl');
        results.nflSportInfo = {
          key: nflSport?.key,
          title: nflSport?.title,
          hasOutrights: nflSport?.has_outrights || false,
          active: nflSport?.active,
        };
        console.log(`✅ NFL sport info: has_outrights=${nflSport?.has_outrights}`);
      }
    } catch (error) {
      results.errors.push(`Sports endpoint error: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Test 5: Check what markets are available in regular odds
    console.log('🧪 Checking available markets in regular odds...');
    try {
      const regularUrl = `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?` +
        new URLSearchParams({
          apiKey,
          regions: 'us',
          markets: 'h2h,spreads,totals',
          oddsFormat: 'american',
        });

      const regularResponse = await fetch(regularUrl);
      if (regularResponse.ok) {
        const regularData = await regularResponse.json();
        if (regularData.length > 0 && regularData[0].bookmakers) {
          const allMarkets = new Set<string>();
          regularData.forEach((game: any) => {
            game.bookmakers?.forEach((bookmaker: any) => {
              bookmaker.markets?.forEach((market: any) => {
                allMarkets.add(market.key);
              });
            });
          });
          results.availableMarkets = Array.from(allMarkets);
        }
      }
    } catch (error) {
      // Ignore errors for this test
    }

    return NextResponse.json({
      success: true,
      tests: results,
      summary: {
        currentFuturesAvailable: !!results.currentFutures?.success,
        futuresEndpointAvailable: !!results.futuresEndpoint?.success,
        historicalFuturesAvailable: !!results.historicalFutures?.success,
        errors: results.errors.length,
      },
    });
  } catch (error) {
    console.error('❌ Error testing futures odds:', error);
    return NextResponse.json(
      {
        error: 'Failed to test futures odds',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



