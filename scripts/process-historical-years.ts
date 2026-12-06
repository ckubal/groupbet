/**
 * Process historical years (2022, 2021, 2020) week by week
 * Stops if a week has unmatched games, saves to Firebase
 */

import { matchGamesForWeek } from '@/lib/historical-game-matcher';
import { gameMatchingStatsService } from '@/lib/firebase-service';

const DELAY_MS = 1500; // Delay between weeks to respect rate limits

interface ProcessResult {
  year: number;
  week: number;
  success: boolean;
  hasUnmatchedGames: boolean;
  stats?: {
    totalEspnGames: number;
    matchedGames: number;
    unmatchedEspnGames: number;
    matchRate: number;
  };
  error?: string;
}

async function processYear(year: number, startWeek: number = 1, endWeek: number = 18): Promise<{
  success: boolean;
  stoppedAtWeek?: number;
  results: ProcessResult[];
}> {
  const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
  if (!apiKey) {
    throw new Error('NEXT_PUBLIC_ODDS_API_KEY environment variable not set');
  }

  const results: ProcessResult[] = [];
  let stoppedAtWeek: number | undefined;

  console.log(`\n${'='.repeat(60)}`);
  console.log(`📅 Processing ${year} (Weeks ${startWeek}-${endWeek})`);
  console.log(`${'='.repeat(60)}\n`);

  for (let week = startWeek; week <= endWeek; week++) {
    try {
      console.log(`\n📊 Processing ${year} Week ${week}...`);

      // Check if already processed
      const existingStats = await gameMatchingStatsService.getMatchingStats(year, week);
      if (existingStats) {
        console.log(`⏭️  Skipping ${year} Week ${week} - already processed`);
        const hasUnmatched = (existingStats.unmatchedEspnGames || 0) > 0;
        results.push({
          year,
          week,
          success: true,
          hasUnmatchedGames: hasUnmatched,
          stats: {
            totalEspnGames: existingStats.totalEspnGames || 0,
            matchedGames: existingStats.matchedGames || 0,
            unmatchedEspnGames: existingStats.unmatchedEspnGames || 0,
            matchRate: existingStats.matchRate || 0,
          },
        });

        // If already processed week has unmatched games, stop
        if (hasUnmatched) {
          console.log(`⚠️  ${year} Week ${week} has unmatched games - stopping`);
          stoppedAtWeek = week;
          break;
        }
        continue;
      }

      // Match games for this week
      const matchingResult = await matchGamesForWeek(week, year, apiKey);

      // Check if there are unmatched ESPN games
      const hasUnmatchedGames = matchingResult.unmatchedEspnGames.length > 0;

      if (hasUnmatchedGames) {
        console.log(`⚠️  ${year} Week ${week} has ${matchingResult.unmatchedEspnGames.length} unmatched ESPN games:`);
        matchingResult.unmatchedEspnGames.forEach((game, idx) => {
          console.log(`   ${idx + 1}. ${game.awayTeam} @ ${game.homeTeam} (${game.gameTime}) - ${game.matchFailureReason}`);
        });
        console.log(`\n🛑 Stopping at ${year} Week ${week} due to unmatched games`);
        stoppedAtWeek = week;
      }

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
        hasUnmatchedGames,
        stats: {
          totalEspnGames: matchingResult.summary.totalEspnGames,
          matchedGames: matchingResult.summary.matchedGames,
          unmatchedEspnGames: matchingResult.summary.unmatchedEspnGames,
          matchRate: matchingResult.summary.matchRate,
        },
      });

      console.log(`✅ Completed ${year} Week ${week}: ${matchingResult.summary.matchedGames}/${matchingResult.summary.totalEspnGames} matched (${(matchingResult.summary.matchRate * 100).toFixed(1)}%)`);

      // Stop if we have unmatched games
      if (hasUnmatchedGames) {
        break;
      }

      // Rate limiting delay (except for last iteration)
      if (week < endWeek) {
        await new Promise(resolve => setTimeout(resolve, DELAY_MS));
      }

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error(`❌ Error processing ${year} Week ${week}:`, errorMessage);

      results.push({
        year,
        week,
        success: false,
        hasUnmatchedGames: false,
        error: errorMessage,
      });

      // Stop on error
      stoppedAtWeek = week;
      break;
    }
  }

  return {
    success: stoppedAtWeek === undefined,
    stoppedAtWeek,
    results,
  };
}

async function main() {
  console.log('🚀 Starting historical year processing (2022 → 2021 → 2020)');
  console.log('   Stopping if any week has unmatched games\n');

  const years = [2022, 2021, 2020];
  const allResults: ProcessResult[] = [];
  let lastSuccessfulYear: number | null = null;
  let lastSuccessfulWeek: number | null = null;

  for (const year of years) {
    try {
      // Check if we have data for this year by trying to fetch Week 1
      console.log(`\n🔍 Checking if we have data for ${year}...`);
      const testResult = await processYear(year, 1, 1);
      
      if (!testResult.success || testResult.stoppedAtWeek) {
        console.log(`\n⚠️  ${year} Week 1 failed or has unmatched games - skipping ${year}`);
        if (testResult.results.length > 0) {
          allResults.push(...testResult.results);
        }
        continue;
      }

      // Process all weeks for this year
      const yearResult = await processYear(year, 1, 18);
      allResults.push(...yearResult.results);

      if (yearResult.success) {
        const successfulWeeks = yearResult.results.filter(r => r.success && !r.hasUnmatchedGames);
        if (successfulWeeks.length > 0) {
          const lastWeek = successfulWeeks[successfulWeeks.length - 1];
          lastSuccessfulYear = year;
          lastSuccessfulWeek = lastWeek.week;
        }
        console.log(`\n✅ Successfully completed all weeks for ${year}`);
      } else {
        console.log(`\n⚠️  Stopped processing ${year} at Week ${yearResult.stoppedAtWeek}`);
        break; // Stop processing remaining years
      }

    } catch (error) {
      console.error(`\n❌ Error processing ${year}:`, error);
      break; // Stop processing remaining years
    }
  }

  // Print summary
  console.log(`\n${'='.repeat(60)}`);
  console.log('📊 SUMMARY');
  console.log(`${'='.repeat(60)}`);
  
  const successfulResults = allResults.filter(r => r.success && !r.hasUnmatchedGames);
  const failedResults = allResults.filter(r => !r.success);
  const unmatchedResults = allResults.filter(r => r.success && r.hasUnmatchedGames);

  console.log(`\n✅ Successful weeks: ${successfulResults.length}`);
  console.log(`⚠️  Weeks with unmatched games: ${unmatchedResults.length}`);
  console.log(`❌ Failed weeks: ${failedResults.length}`);

  if (lastSuccessfulYear && lastSuccessfulWeek) {
    console.log(`\n📍 Last successful: ${lastSuccessfulYear} Week ${lastSuccessfulWeek}`);
  }

  if (unmatchedResults.length > 0) {
    console.log(`\n⚠️  Weeks with unmatched games:`);
    unmatchedResults.forEach(r => {
      console.log(`   - ${r.year} Week ${r.week}: ${r.stats?.unmatchedEspnGames || 0} unmatched`);
    });
  }

  if (failedResults.length > 0) {
    console.log(`\n❌ Failed weeks:`);
    failedResults.forEach(r => {
      console.log(`   - ${r.year} Week ${r.week}: ${r.error}`);
    });
  }

  console.log(`\n${'='.repeat(60)}\n`);
}

// Run the script
if (require.main === module) {
  main().catch(error => {
    console.error('❌ Fatal error:', error);
    process.exit(1);
  });
}

export { processYear, main };




