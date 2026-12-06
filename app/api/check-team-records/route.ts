import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to check what team record data is saved for games
 * Verifies wins, losses, winPercentage, and playoff status are all saved
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const week = parseInt(searchParams.get('week') || '5');
    const sampleCount = parseInt(searchParams.get('sampleCount') || '5');

    console.log(`🔍 Checking team records for ${year} Week ${week}...`);

    const adminDb = await getAdminDb();
    const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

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
      gamesWithAwayRecords: 0,
      gamesWithHomeRecords: 0,
      gamesWithCompleteRecords: 0,
      recordFieldsPresent: {
        wins: 0,
        losses: 0,
        ties: 0,
        winPercentage: 0,
        playoffStatus: 0,
        conferenceRecord: 0,
        divisionRecord: 0,
      },
    };

    snapshot.forEach((doc) => {
      const data = doc.data();
      const context = data.context || {};
      const awayRecord = context.awayTeamRecord || {};
      const homeRecord = context.homeTeamRecord || {};

      const gameData: any = {
        gameId: doc.id,
        awayTeam: data.awayTeam,
        homeTeam: data.homeTeam,
        week: data.week,
        awayRecord: {},
        homeRecord: {},
      };

      // Check away team record
      if (awayRecord.wins !== undefined && awayRecord.losses !== undefined) {
        summary.gamesWithAwayRecords++;
        gameData.awayRecord = {
          wins: awayRecord.wins,
          losses: awayRecord.losses,
          ties: awayRecord.ties,
          winPercentage: awayRecord.winPercentage,
          playoffStatus: awayRecord.playoffStatus,
          conferenceRecord: awayRecord.conferenceRecord,
          divisionRecord: awayRecord.divisionRecord,
        };

        if (awayRecord.wins !== undefined) summary.recordFieldsPresent.wins++;
        if (awayRecord.losses !== undefined) summary.recordFieldsPresent.losses++;
        if (awayRecord.ties !== undefined) summary.recordFieldsPresent.ties++;
        if (awayRecord.winPercentage !== undefined) summary.recordFieldsPresent.winPercentage++;
        if (awayRecord.playoffStatus) summary.recordFieldsPresent.playoffStatus++;
        if (awayRecord.conferenceRecord) summary.recordFieldsPresent.conferenceRecord++;
        if (awayRecord.divisionRecord) summary.recordFieldsPresent.divisionRecord++;
      }

      // Check home team record
      if (homeRecord.wins !== undefined && homeRecord.losses !== undefined) {
        summary.gamesWithHomeRecords++;
        gameData.homeRecord = {
          wins: homeRecord.wins,
          losses: homeRecord.losses,
          ties: homeRecord.ties,
          winPercentage: homeRecord.winPercentage,
          playoffStatus: homeRecord.playoffStatus,
          conferenceRecord: homeRecord.conferenceRecord,
          divisionRecord: homeRecord.divisionRecord,
        };
      }

      if (gameData.awayRecord.wins !== undefined && gameData.homeRecord.wins !== undefined) {
        summary.gamesWithCompleteRecords++;
      }

      results.push(gameData);
    });

    return NextResponse.json({
      success: true,
      year,
      week,
      summary: {
        ...summary,
        awayRecordCoverage: summary.totalGames > 0
          ? ((summary.gamesWithAwayRecords / summary.totalGames) * 100).toFixed(1) + '%'
          : '0%',
        homeRecordCoverage: summary.totalGames > 0
          ? ((summary.gamesWithHomeRecords / summary.totalGames) * 100).toFixed(1) + '%'
          : '0%',
        completeRecordCoverage: summary.totalGames > 0
          ? ((summary.gamesWithCompleteRecords / summary.totalGames) * 100).toFixed(1) + '%'
          : '0%',
      },
      sampleGames: results,
    });
  } catch (error) {
    console.error('❌ Error checking team records:', error);
    return NextResponse.json(
      {
        error: 'Failed to check team records',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



