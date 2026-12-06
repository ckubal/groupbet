import { NextRequest, NextResponse } from 'next/server';
import { matchGamesForWeek } from '@/lib/historical-game-matcher';
import { gameMatchingStatsService } from '@/lib/firebase-service';
import { Timestamp } from 'firebase/firestore';

/**
 * Batch analysis endpoint to match all regular season games from 2021 to present
 * 
 * Parameters:
 * - startYear: Starting year (default: 2021)
 * - endYear: Ending year (default: current year)
 * - startWeek: Starting week (default: 1)
 * - endWeek: Ending week (default: 18)
 * - resumeFrom: Resume from specific week/year in format "year-week" (e.g., "2023-10")
 * - delayMs: Delay between weeks in milliseconds (default: 1500)
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2021');
    const endYear = parseInt(searchParams.get('endYear') || new Date().getFullYear().toString());
    const startWeek = parseInt(searchParams.get('startWeek') || '1');
    const endWeek = parseInt(searchParams.get('endWeek') || '18');
    const resumeFrom = searchParams.get('resumeFrom'); // Format: "year-week"
    const delayMs = parseInt(searchParams.get('delayMs') || '1500');

    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
      return NextResponse.json({
        error: 'Odds API key not found',
      }, { status: 500 });
    }

    // Determine starting point
    let currentYear = startYear;
    let currentWeek = startWeek;
    
    if (resumeFrom) {
      const [resumeYear, resumeWeek] = resumeFrom.split('-').map(Number);
      if (resumeYear && resumeWeek) {
        currentYear = resumeYear;
        currentWeek = resumeWeek;
        console.log(`🔄 Resuming from ${currentYear} Week ${currentWeek}`);
      }
    }

    const results: Array<{
      year: number;
      week: number;
      success: boolean;
      stats?: any;
      error?: string;
      processedAt: string;
    }> = [];

    const errors: Array<{
      year: number;
      week: number;
      error: string;
    }> = [];

    let totalProcessed = 0;
    let totalSuccessful = 0;
    let lastSuccessfulYear = currentYear;
    let lastSuccessfulWeek = currentWeek;

    // Iterate through all year/week combinations
    for (let year = currentYear; year <= endYear; year++) {
      const weekStart = year === currentYear ? currentWeek : startWeek;
      const weekEnd = year === endYear ? endWeek : 18;

      for (let week = weekStart; week <= weekEnd; week++) {
        try {
          console.log(`\n📊 Processing ${year} Week ${week}...`);
          
          // Check if already processed
          const existingStats = await gameMatchingStatsService.getMatchingStats(year, week);
          if (existingStats) {
            console.log(`⏭️  Skipping ${year} Week ${week} - already processed`);
            results.push({
              year,
              week,
              success: true,
              stats: existingStats,
              processedAt: existingStats.analyzedAt?.toDate?.()?.toISOString() || new Date().toISOString(),
            });
            totalProcessed++;
            totalSuccessful++;
            lastSuccessfulYear = year;
            lastSuccessfulWeek = week;
            continue;
          }

          // Match games for this week
          const matchingResult = await matchGamesForWeek(week, year, apiKey);

          // Save matching statistics
          await gameMatchingStatsService.saveMatchingStats(year, week, {
            totalEspnGames: matchingResult.summary.totalEspnGames,
            totalOddsGames: matchingResult.summary.totalOddsGames,
            matchedGames: matchingResult.summary.matchedGames,
            unmatchedEspnGames: matchingResult.summary.unmatchedEspnGames,
            unmatchedOddsGames: matchingResult.summary.unmatchedOddsGames,
            matchRate: matchingResult.summary.matchRate,
            unmatchedEspnDetails: matchingResult.unmatchedEspnGames,
            unmatchedOddsDetails: matchingResult.unmatchedOddsGames,
          });

          // Save full matched game data
          if (matchingResult.matchedGames.length > 0) {
            await gameMatchingStatsService.saveMatchedGames(year, week, matchingResult.matchedGames);
          }

          results.push({
            year,
            week,
            success: true,
            stats: {
              totalEspnGames: matchingResult.summary.totalEspnGames,
              totalOddsGames: matchingResult.summary.totalOddsGames,
              matchedGames: matchingResult.summary.matchedGames,
              matchRate: matchingResult.summary.matchRate,
              overCount: matchingResult.summary.overCount,
              underCount: matchingResult.summary.underCount,
              pushCount: matchingResult.summary.pushCount,
            },
            processedAt: new Date().toISOString(),
          });

          totalProcessed++;
          totalSuccessful++;
          lastSuccessfulYear = year;
          lastSuccessfulWeek = week;

          console.log(`✅ Completed ${year} Week ${week}: ${matchingResult.summary.matchedGames}/${matchingResult.summary.totalEspnGames} matched (${(matchingResult.summary.matchRate * 100).toFixed(1)}%)`);

          // Rate limiting delay (except for last iteration)
          if (!(year === endYear && week === weekEnd)) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
          }

        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : String(error);
          console.error(`❌ Error processing ${year} Week ${week}:`, errorMessage);
          
          errors.push({
            year,
            week,
            error: errorMessage,
          });

          results.push({
            year,
            week,
            success: false,
            error: errorMessage,
            processedAt: new Date().toISOString(),
          });

          totalProcessed++;
          
          // Continue to next week even if this one failed
          // Add delay even on error to respect rate limits
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
    }

    // Calculate summary
    const successfulResults = results.filter(r => r.success);
    const totalEspnGames = successfulResults.reduce((sum, r) => sum + (r.stats?.totalEspnGames || 0), 0);
    const totalMatchedGames = successfulResults.reduce((sum, r) => sum + (r.stats?.matchedGames || 0), 0);
    const totalOverCount = successfulResults.reduce((sum, r) => sum + (r.stats?.overCount || 0), 0);
    const totalUnderCount = successfulResults.reduce((sum, r) => sum + (r.stats?.underCount || 0), 0);
    const totalPushCount = successfulResults.reduce((sum, r) => sum + (r.stats?.pushCount || 0), 0);

    return NextResponse.json({
      success: true,
      summary: {
        totalProcessed,
        totalSuccessful,
        totalFailed: errors.length,
        totalEspnGames,
        totalMatchedGames,
        overallMatchRate: totalEspnGames > 0 ? totalMatchedGames / totalEspnGames : 0,
        totalOverCount,
        totalUnderCount,
        totalPushCount,
        lastSuccessfulYear,
        lastSuccessfulWeek,
        resumeFrom: `${lastSuccessfulYear}-${lastSuccessfulWeek}`,
      },
      results,
      errors: errors.length > 0 ? errors : undefined,
      message: `Processed ${totalProcessed} weeks (${totalSuccessful} successful, ${errors.length} failed). Last successful: ${lastSuccessfulYear} Week ${lastSuccessfulWeek}`,
    });

  } catch (error) {
    console.error('❌ Error in batch analysis:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to run batch analysis',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}




