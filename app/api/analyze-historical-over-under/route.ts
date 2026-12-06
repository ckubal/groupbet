import { NextRequest, NextResponse } from 'next/server';
import { matchGamesForWeek } from '@/lib/historical-game-matcher';
import { getAdminDb } from '@/lib/firebase-admin';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const week = parseInt(searchParams.get('week') || '10');
    const year = parseInt(searchParams.get('year') || '2023');
    const forceRefresh = searchParams.get('forceRefresh') === 'true';

    console.log(`📊 Analyzing historical over/under for ${year} Week ${week}...`);

    const adminDb = await getAdminDb();
    
    // Check Firebase cache first
    if (!forceRefresh) {
      try {
        const cachedDoc = await adminDb
          .collection('historical_over_under_analysis')
          .doc(`${year}-week-${week}`)
          .get();
        
        if (cachedDoc.exists) {
          const cached = cachedDoc.data();
          console.log(`💾 Returning cached analysis for ${year} Week ${week}`);
          return NextResponse.json({
            ...cached,
            cached: true,
          });
        }
      } catch (error) {
        console.warn('⚠️ Error checking cache, proceeding with fresh analysis:', error);
      }
    }

    // Get API key
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    // Use extracted matching logic
    const matchingResult = await matchGamesForWeek(week, year, apiKey);

    // Get week boundaries for response
    const { getNFLWeekBoundaries } = await import('@/lib/utils');
    const { start, end } = getNFLWeekBoundaries(week, year);

    // Store game ID mappings (optional - skip if it causes issues)
    // Note: gameIdMappingService uses client SDK, so we'll skip this for now
    // The matched games will be saved with all necessary IDs

    // Calculate summary
    const summary = {
      totalGames: matchingResult.summary.totalEspnGames,
      matchedGames: matchingResult.summary.matchedGames,
      overCount: matchingResult.summary.overCount,
      underCount: matchingResult.summary.underCount,
      pushCount: matchingResult.summary.pushCount,
      filteredOutWrongYear: matchingResult.summary.filteredOutWrongYear || 0,
    };

    const analysisData = {
      week,
      year,
      weekBoundaries: { start, end },
      games: matchingResult.matchedGames,
      summary,
      unmatchedEspnGames: matchingResult.unmatchedEspnGames,
      unmatchedOddsGames: matchingResult.unmatchedOddsGames,
    };

    // Save to Firebase using Admin SDK
    const { Timestamp: AdminTimestamp } = await import('firebase-admin/firestore');
    
    // Save analysis summary
    try {
      await adminDb
        .collection('historical_over_under_analysis')
        .doc(`${year}-week-${week}`)
        .set({
          ...analysisData,
          analyzedAt: AdminTimestamp.now(),
        }, { merge: true });
      console.log(`💾 Saved analysis summary for ${year} Week ${week}`);
    } catch (error) {
      console.error('❌ Failed to save analysis to Firebase:', error);
      // Continue anyway - return the data even if save fails
    }

    // Save matched games to historical_matched_games collection
    try {
      const batchPromises = matchingResult.matchedGames.map(async (game) => {
        const gameDocRef = adminDb.collection('historical_matched_games').doc(game.gameId);
        
        // Convert Date objects to Admin Timestamps
        const cleanGame: any = {
          ...game,
          year,
          week,
          gameTime: game.gameTime instanceof Date 
            ? AdminTimestamp.fromDate(game.gameTime)
            : typeof game.gameTime === 'string'
            ? AdminTimestamp.fromDate(new Date(game.gameTime))
            : game.gameTime,
        };
        
        // Remove undefined values
        const cleanData = JSON.parse(JSON.stringify(cleanGame));
        
        await gameDocRef.set(cleanData, { merge: true });
      });
      
      await Promise.all(batchPromises);
      console.log(`💾 Saved ${matchingResult.matchedGames.length} matched games to historical_matched_games collection`);
    } catch (error) {
      console.error('❌ Failed to save matched games to Firebase:', error);
      // Continue anyway - return the data even if save fails
    }

    return NextResponse.json({
      ...analysisData,
      cached: false,
      analyzedAt: new Date().toISOString(),
      totalEspnGames: matchingResult.summary.totalEspnGames,
      totalHistoricalOddsGames: matchingResult.summary.totalOddsGames,
    });

  } catch (error) {
    console.error('❌ Error analyzing historical over/under:', error);
    return NextResponse.json({
      error: 'Failed to analyze historical over/under',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}
