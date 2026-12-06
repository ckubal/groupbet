import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to check what context data is saved for games
 * Checks: bye week info, time slot info, and other context fields
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const week = parseInt(searchParams.get('week') || '1');
    const sampleCount = parseInt(searchParams.get('sampleCount') || '10');

    console.log(`🔍 Checking context data for ${year} Week ${week}...`);

    const adminDb = await getAdminDb();
    const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

    // Get sample games
    const snapshot = await adminDb
      .collection(HISTORICAL_MATCHED_GAMES)
      .where('year', '==', year)
      .where('week', '==', week)
      .limit(sampleCount)
      .get();

    if (snapshot.empty) {
      return NextResponse.json({
        success: false,
        error: `No games found for ${year} Week ${week}`,
      });
    }

    const results: any[] = [];
    const summary = {
      totalGames: snapshot.size,
      gamesWithByeWeek: 0,
      gamesWithTimeSlot: 0,
      gamesWithInternational: 0,
      byeWeekBreakdown: {
        awayTeamHadBye: 0,
        homeTeamHadBye: 0,
        bothHadBye: 0,
        neitherHadBye: 0,
      },
      timeSlotBreakdown: {
        thursday: 0,
        monday: 0,
        sunday_early: 0,
        sunday_afternoon: 0,
        sunday_night: 0,
        saturday: 0,
        international: 0,
      },
    };

    snapshot.forEach((doc) => {
      const data = doc.data();
      const context = data.context || {};

      const gameAnalysis: any = {
        gameId: doc.id,
        awayTeam: data.awayTeam,
        homeTeam: data.homeTeam,
        hasByeWeekData: !!context.byeWeek,
        hasTimeSlotData: !!context.timeSlot,
        hasInternationalData: context.isInternational !== undefined,
        byeWeek: context.byeWeek || null,
        timeSlot: context.timeSlot || null,
        isInternational: context.isInternational || null,
      };

      // Count bye week data
      if (context.byeWeek) {
        summary.gamesWithByeWeek++;
        if (context.byeWeek.awayTeamHadBye && context.byeWeek.homeTeamHadBye) {
          summary.byeWeekBreakdown.bothHadBye++;
        } else if (context.byeWeek.awayTeamHadBye) {
          summary.byeWeekBreakdown.awayTeamHadBye++;
        } else if (context.byeWeek.homeTeamHadBye) {
          summary.byeWeekBreakdown.homeTeamHadBye++;
        } else {
          summary.byeWeekBreakdown.neitherHadBye++;
        }
      }

      // Count time slot data
      if (context.timeSlot) {
        summary.gamesWithTimeSlot++;
        const timeSlot = context.timeSlot;
        if (summary.timeSlotBreakdown[timeSlot as keyof typeof summary.timeSlotBreakdown] !== undefined) {
          summary.timeSlotBreakdown[timeSlot as keyof typeof summary.timeSlotBreakdown]++;
        }
      }

      // Count international games
      if (context.isInternational === true) {
        summary.gamesWithInternational++;
        summary.timeSlotBreakdown.international++;
      }

      results.push(gameAnalysis);
    });

    // Calculate percentages
    const byeWeekCoverage = summary.totalGames > 0
      ? ((summary.gamesWithByeWeek / summary.totalGames) * 100).toFixed(1) + '%'
      : '0%';
    
    const timeSlotCoverage = summary.totalGames > 0
      ? ((summary.gamesWithTimeSlot / summary.totalGames) * 100).toFixed(1) + '%'
      : '0%';

    return NextResponse.json({
      success: true,
      year,
      week,
      summary: {
        ...summary,
        byeWeekCoverage,
        timeSlotCoverage,
      },
      sampleGames: results,
    });
  } catch (error) {
    console.error('❌ Error checking context data:', error);
    return NextResponse.json(
      {
        error: 'Failed to check context data',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



