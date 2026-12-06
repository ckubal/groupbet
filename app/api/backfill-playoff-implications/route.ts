import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * API route to backfill hasNoPlayoffImplications flag for all existing games
 * Also ensures team records are properly saved
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const startYear = parseInt(searchParams.get('startYear') || '2020');
    const endYear = parseInt(searchParams.get('endYear') || '2024');
    const dryRun = searchParams.get('dryRun') === 'true';

    console.log(`🔄 Backfilling playoff implications flag for ${startYear}-${endYear}...`);
    if (dryRun) {
      console.log(`⚠️  DRY RUN MODE - No changes will be saved`);
    }

    const adminDb = await getAdminDb();
    const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

    const results: any[] = [];
    let totalProcessed = 0;
    let totalUpdated = 0;
    let totalWithRecords = 0;
    let totalMissingRecords = 0;

    for (let year = startYear; year <= endYear; year++) {
      console.log(`\n📅 Processing ${year}...`);

      // Get all games for this year
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .get();

      console.log(`   Found ${snapshot.size} games`);

      for (const doc of snapshot.docs) {
        totalProcessed++;
        const data = doc.data();
        const context = data.context || {};
        const awayRecord = context.awayTeamRecord || {};
        const homeRecord = context.homeTeamRecord || {};
        const gameImportance = context.gameImportance || {};

        // Check if we have record data
        const hasAwayRecord = !!(awayRecord.wins !== undefined && awayRecord.losses !== undefined);
        const hasHomeRecord = !!(homeRecord.wins !== undefined && homeRecord.losses !== undefined);
        const hasRecords = hasAwayRecord && hasHomeRecord;

        if (hasRecords) {
          totalWithRecords++;
        } else {
          totalMissingRecords++;
        }

        // Calculate hasNoPlayoffImplications
        const awayStatus = awayRecord.playoffStatus;
        const homeStatus = homeRecord.playoffStatus;

        let hasNoPlayoffImplications = false;
        let reason: string | null = null;

        if (awayStatus && homeStatus) {
          const awayEliminated = awayStatus === 'eliminated';
          const homeEliminated = homeStatus === 'eliminated';
          const awayMeaningless = awayStatus === 'meaningless';
          const homeMeaningless = homeStatus === 'meaningless';
          
          // Only consider "clinched_bye" as truly having nothing to play for
          // clinched_playoffs and clinched_division may still need bye/seeding
          const awayClinchedBye = awayStatus === 'clinched_bye';
          const homeClinchedBye = homeStatus === 'clinched_bye';

          const bothEliminated = awayEliminated && homeEliminated;
          const bothClinchedBye = awayClinchedBye && homeClinchedBye;
          const bothMeaningless = awayMeaningless && homeMeaningless;

          // Only flag as "no implications" when BOTH teams truly have nothing to play for
          // Do NOT flag clinched_playoffs/division vs eliminated - those teams may still need bye/seeding
          hasNoPlayoffImplications = bothEliminated || 
                                     bothClinchedBye || 
                                     bothMeaningless;

          if (hasNoPlayoffImplications) {
            if (bothEliminated) {
              reason = 'Both teams eliminated';
            } else if (bothClinchedBye) {
              reason = 'Both teams clinched bye week (#1 seed)';
            } else if (bothMeaningless) {
              reason = 'Both teams meaningless';
            }
          }
        }

        // Check if update is needed
        const needsUpdate = gameImportance.hasNoPlayoffImplications === undefined ||
                           gameImportance.hasNoPlayoffImplications !== hasNoPlayoffImplications;

        if (needsUpdate) {
          if (!dryRun) {
            // Update the game document - need to update nested object properly
            const currentContext = data.context || {};
            const currentGameImportance = currentContext.gameImportance || {};
            
            const updatedGameImportance = {
              ...currentGameImportance,
              hasNoPlayoffImplications,
            };
            
            if (reason && hasNoPlayoffImplications) {
              updatedGameImportance.notes = reason;
            }

            // Update the entire context object
            await doc.ref.update({
              context: {
                ...currentContext,
                gameImportance: updatedGameImportance,
              },
            });
            
            totalUpdated++;
          } else {
            totalUpdated++; // Count what would be updated
          }

          results.push({
            gameId: doc.id,
            year,
            week: data.week,
            awayTeam: data.awayTeam,
            homeTeam: data.homeTeam,
            hasRecords,
            awayRecord: hasAwayRecord ? {
              wins: awayRecord.wins,
              losses: awayRecord.losses,
              playoffStatus: awayStatus,
            } : null,
            homeRecord: hasHomeRecord ? {
              wins: homeRecord.wins,
              losses: homeRecord.losses,
              playoffStatus: homeStatus,
            } : null,
            currentHasNoImplications: gameImportance.hasNoPlayoffImplications,
            newHasNoImplications: hasNoPlayoffImplications,
            reason,
            needsUpdate,
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      dryRun,
      yearsProcessed: `${startYear}-${endYear}`,
      summary: {
        totalGamesProcessed: totalProcessed,
        totalGamesUpdated: totalUpdated,
        gamesWithRecords: totalWithRecords,
        gamesMissingRecords: totalMissingRecords,
        recordsCoverage: totalProcessed > 0
          ? ((totalWithRecords / totalProcessed) * 100).toFixed(1) + '%'
          : '0%',
      },
      sampleUpdates: results.slice(0, 20), // Show first 20 updates
    });
  } catch (error) {
    console.error('❌ Error backfilling playoff implications:', error);
    return NextResponse.json(
      {
        error: 'Failed to backfill playoff implications',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}



