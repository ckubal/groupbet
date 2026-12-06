import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to check playoff implications data for games
 * Shows what's currently saved and identifies games with no playoff implications
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2024');
    const week = parseInt(searchParams.get('week') || '18');
    const sampleCount = parseInt(searchParams.get('sampleCount') || '16');

    console.log(`🔍 Checking playoff implications for ${year} Week ${week}...`);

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
      gamesWithPlayoffData: 0,
      gamesWithNoImplications: 0, // Both teams eliminated or clinched
      playoffStatusBreakdown: {
        bothInContention: 0,
        oneInContention: 0,
        bothEliminated: 0,
        bothClinched: 0,
        oneEliminatedOneClinched: 0,
        other: 0,
      },
    };

    snapshot.forEach((doc) => {
      const data = doc.data();
      const context = data.context || {};
      const awayRecord = context.awayTeamRecord || {};
      const homeRecord = context.homeTeamRecord || {};
      const gameImportance = context.gameImportance || {};

      const awayStatus = awayRecord.playoffStatus;
      const homeStatus = homeRecord.playoffStatus;
      const hasPlayoffData = !!(awayStatus && homeStatus);

      // Determine if game has playoff implications (conservative logic)
      // Only flag as "no implications" when BOTH teams truly have nothing to play for
      const awayEliminated = awayStatus === 'eliminated';
      const homeEliminated = homeStatus === 'eliminated';
      const awayMeaningless = awayStatus === 'meaningless';
      const homeMeaningless = homeStatus === 'meaningless';
      
      // Only clinched_bye means truly nothing to play for (for themselves)
      // clinched_playoffs/division may still need bye/seeding
      const awayClinchedBye = awayStatus === 'clinched_bye';
      const homeClinchedBye = homeStatus === 'clinched_bye';
      
      const bothEliminated = awayEliminated && homeEliminated;
      const bothClinchedBye = awayClinchedBye && homeClinchedBye;
      const bothMeaningless = awayMeaningless && homeMeaningless;
      
      // Game has NO playoff implications ONLY when:
      // 1. Both teams eliminated
      // 2. Both teams clinched bye week (#1 seed)
      // 3. Both teams meaningless
      // 
      // NOTE: We do NOT flag clinched_playoffs/division vs eliminated as "no implications"
      // because those teams may still be playing for bye week, seeding, or division title
      const hasNoImplications = bothEliminated || 
                               bothClinchedBye || 
                               bothMeaningless;

      // Check what's actually saved in Firebase
      const savedHasNoImplications = gameImportance.hasNoPlayoffImplications;
      const savedNotes = gameImportance.notes;

      const gameAnalysis: any = {
        gameId: doc.id,
        awayTeam: data.awayTeam,
        homeTeam: data.homeTeam,
        week: data.week,
        hasPlayoffData,
        awayTeamStatus: awayStatus,
        homeTeamStatus: homeStatus,
        currentPlayoffImplications: gameImportance.playoffImplications,
        calculatedHasNoImplications: hasNoImplications, // What we calculate
        savedHasNoImplications: savedHasNoImplications, // What's saved in Firebase
        hasNoPlayoffImplications: savedHasNoImplications !== undefined ? savedHasNoImplications : hasNoImplications, // Use saved if available
        reason: savedNotes || (hasNoImplications 
          ? (bothEliminated ? 'Both teams eliminated' 
             : bothClinched ? 'Both teams clinched' 
             : bothMeaningless ? 'Both teams meaningless' 
             : clinchedEverythingVsEliminated ? 'Clinched everything vs eliminated (late season)'
             : clinchedVsEliminatedLateSeason ? 'Clinched vs eliminated (week 18)'
             : 'Unknown')
          : null),
      };

      if (hasPlayoffData) {
        summary.gamesWithPlayoffData++;
        
        // Categorize playoff status combinations
        const awayInContention = awayStatus === 'in_contention';
        const homeInContention = homeStatus === 'in_contention';
        const awayEliminated = awayStatus === 'eliminated';
        const homeEliminated = homeStatus === 'eliminated';
        const awayClinched = awayStatus === 'clinched_playoffs' || awayStatus === 'clinched_division' || awayStatus === 'clinched_bye';
        const homeClinched = homeStatus === 'clinched_playoffs' || homeStatus === 'clinched_division' || homeStatus === 'clinched_bye';

        if (awayInContention && homeInContention) {
          summary.playoffStatusBreakdown.bothInContention++;
        } else if ((awayInContention && !homeInContention) || (!awayInContention && homeInContention)) {
          summary.playoffStatusBreakdown.oneInContention++;
        } else if (awayEliminated && homeEliminated) {
          summary.playoffStatusBreakdown.bothEliminated++;
        } else if (awayClinched && homeClinched) {
          summary.playoffStatusBreakdown.bothClinched++;
        } else if ((awayEliminated && homeClinched) || (awayClinched && homeEliminated)) {
          summary.playoffStatusBreakdown.oneEliminatedOneClinched++;
        } else {
          summary.playoffStatusBreakdown.other++;
        }

        if (hasNoImplications) {
          summary.gamesWithNoImplications++;
        }
      }

      results.push(gameAnalysis);
    });

    return NextResponse.json({
      success: true,
      year,
      week,
      summary: {
        ...summary,
        gamesWithNoImplicationsPercentage: summary.totalGames > 0
          ? ((summary.gamesWithNoImplications / summary.totalGames) * 100).toFixed(1) + '%'
          : '0%',
      },
      games: results,
      recommendations: {
        needsImprovement: summary.gamesWithNoImplications > 0,
        suggestion: 'Add a flag: context.gameImportance.hasNoPlayoffImplications (true when both teams eliminated/clinched/meaningless)',
      },
    });
  } catch (error) {
    console.error('❌ Error checking playoff implications:', error);
    return NextResponse.json(
      {
        error: 'Failed to check playoff implications',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



