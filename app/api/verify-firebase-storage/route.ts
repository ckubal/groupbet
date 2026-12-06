import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { COLLECTIONS } from '@/lib/firebase-service';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2023');
    const weeks = searchParams.get('weeks')?.split(',').map(w => parseInt(w)) || [10, 11, 12];

    const adminDb = await getAdminDb();

    const results: Record<number, any> = {};

    for (const week of weeks) {
      // Check historical_matched_games collection
      const matchedGamesSnapshot = await adminDb
        .collection(COLLECTIONS.HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      // Check historical_over_under_analysis collection
      const analysisDocId = `${year}-week-${week}`;
      const analysisDoc = await adminDb
        .collection(COLLECTIONS.HISTORICAL_OVER_UNDER_ANALYSIS)
        .doc(analysisDocId)
        .get();

      results[week] = {
        matchedGamesCount: matchedGamesSnapshot.size,
        hasAnalysis: analysisDoc.exists,
        analysisGamesCount: analysisDoc.exists ? (analysisDoc.data()?.games?.length || 0) : 0,
        sampleGameIds: matchedGamesSnapshot.docs.slice(0, 3).map(doc => doc.id),
      };
    }

    return NextResponse.json({
      year,
      weeks,
      results,
      summary: {
        totalMatchedGames: Object.values(results).reduce((sum, r) => sum + r.matchedGamesCount, 0),
        totalWeeksWithData: Object.values(results).filter(r => r.matchedGamesCount > 0).length,
      }
    });

  } catch (error) {
    console.error('❌ Error verifying Firebase storage:', error);
    return NextResponse.json({
      error: 'Failed to verify Firebase storage',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




