import { NextRequest, NextResponse } from 'next/server';
import { gameMatchingStatsService } from '@/lib/firebase-service';

/**
 * Summary statistics endpoint for historical game matching
 * 
 * Parameters:
 * - startYear: Starting year (default: 2021)
 * - endYear: Ending year (default: current year)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2021');
    const endYear = parseInt(searchParams.get('endYear') || new Date().getFullYear().toString());

    console.log(`📊 Getting matching summary for ${startYear}-${endYear}...`);

    // Get overall statistics
    const overallStats = await gameMatchingStatsService.getOverallStats(startYear, endYear);

    // Get failure reason breakdown
    const { getAdminDb } = await import('@/lib/firebase-admin');
    const adminDb = await getAdminDb();
    const { COLLECTIONS } = await import('@/lib/firebase-service');
    
    // Query all stats to get failure reasons
    const statsSnapshot = await adminDb.collection('game_matching_stats')
      .where('year', '>=', startYear)
      .where('year', '<=', endYear)
      .get();

    const failureReasons: Record<string, number> = {};
    const unmatchedByTimeSlot: Record<string, number> = {};
    
    statsSnapshot.forEach((doc) => {
      const data = doc.data();
      const unmatchedEspnDetails = data.unmatchedEspnDetails || [];
      
      unmatchedEspnDetails.forEach((game: any) => {
        const reason = game.matchFailureReason || 'unknown';
        failureReasons[reason] = (failureReasons[reason] || 0) + 1;
        
        if (game.timeSlot) {
          unmatchedByTimeSlot[game.timeSlot] = (unmatchedByTimeSlot[game.timeSlot] || 0) + 1;
        }
      });
    });

    // Calculate trends over time
    const statsByYear: Record<number, any> = {};
    statsSnapshot.forEach((doc) => {
      const data = doc.data();
      const year = data.year;
      if (!statsByYear[year]) {
        statsByYear[year] = {
          weeks: 0,
          totalEspnGames: 0,
          totalMatchedGames: 0,
          totalUnmatchedEspnGames: 0,
          totalUnmatchedOddsGames: 0,
        };
      }
      
      statsByYear[year].weeks++;
      statsByYear[year].totalEspnGames += data.totalEspnGames || 0;
      statsByYear[year].totalMatchedGames += data.matchedGames || 0;
      statsByYear[year].totalUnmatchedEspnGames += data.unmatchedEspnGames || 0;
      statsByYear[year].totalUnmatchedOddsGames += data.unmatchedOddsGames || 0;
    });

    // Calculate match rates by year
    Object.keys(statsByYear).forEach((yearStr) => {
      const year = parseInt(yearStr);
      const yearStats = statsByYear[year];
      yearStats.matchRate = yearStats.totalEspnGames > 0 
        ? yearStats.totalMatchedGames / yearStats.totalEspnGames 
        : 0;
    });

    return NextResponse.json({
      success: true,
      period: {
        startYear,
        endYear,
      },
      overall: {
        totalWeeks: overallStats.totalWeeks,
        totalEspnGames: overallStats.totalEspnGames,
        totalMatchedGames: overallStats.totalMatchedGames,
        overallMatchRate: overallStats.overallMatchRate,
        totalOverCount: overallStats.overCount,
        totalUnderCount: overallStats.underCount,
        totalPushCount: overallStats.pushCount,
      },
      byYear: statsByYear,
      failureReasons: {
        breakdown: failureReasons,
        total: Object.values(failureReasons).reduce((sum, count) => sum + count, 0),
      },
      unmatchedByTimeSlot,
      message: `Analyzed ${overallStats.totalWeeks} weeks from ${startYear}-${endYear}. Overall match rate: ${(overallStats.overallMatchRate * 100).toFixed(1)}%`,
    });

  } catch (error) {
    console.error('❌ Error getting matching summary:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to get matching summary',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




