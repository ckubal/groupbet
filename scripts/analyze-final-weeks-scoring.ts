/**
 * Analyze historical scoring patterns in the final 2 weeks of NFL seasons
 * Compares weeks 17-18 scoring vs rest of season
 */

import { getAdminDb } from '../lib/firebase-admin';
import { MatchedGameData } from '../lib/over-under-model';

const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

function convertToMatchedGameData(data: any, docId: string): MatchedGameData {
  return {
    gameId: docId,
    year: data.year,
    week: data.week,
    espnData: data.espnData,
    historicalOdds: data.historicalOdds,
    context: data.context,
    result: data.result,
  } as MatchedGameData;
}

async function analyzeFinalWeeksScoring() {
  console.log('📊 Analyzing historical scoring patterns in final 2 weeks...\n');

  const adminDb = await getAdminDb();
  
  const years = [2023, 2024, 2025];
  const results: Array<{
    year: number;
    finalWeeks: { games: number; avgTotal: number; avgLine: number };
    restOfSeason: { games: number; avgTotal: number; avgLine: number };
    difference: number;
  }> = [];

  for (const year of years) {
    console.log(`\n📅 Analyzing ${year} season...`);
    
    // Load all games for the year
    const allGames: MatchedGameData[] = [];
    for (let week = 1; week <= 18; week++) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        // Only include games with actual scores
        if (game.espnData?.totalScore !== undefined && game.historicalOdds?.overUnder) {
          allGames.push(game);
        }
      });
    }

    console.log(`   Found ${allGames.length} games with scores`);

    // Separate final weeks (17-18) from rest of season
    const finalWeeksGames = allGames.filter(g => g.week >= 17);
    const restOfSeasonGames = allGames.filter(g => g.week < 17);

    // Calculate averages
    const finalWeeksTotal = finalWeeksGames.reduce((sum, g) => sum + (g.espnData?.totalScore || 0), 0);
    const finalWeeksLine = finalWeeksGames.reduce((sum, g) => sum + (g.historicalOdds?.overUnder || 0), 0);
    const finalWeeksAvg = finalWeeksGames.length > 0 ? finalWeeksTotal / finalWeeksGames.length : 0;
    const finalWeeksLineAvg = finalWeeksGames.length > 0 ? finalWeeksLine / finalWeeksGames.length : 0;

    const restTotal = restOfSeasonGames.reduce((sum, g) => sum + (g.espnData?.totalScore || 0), 0);
    const restLine = restOfSeasonGames.reduce((sum, g) => sum + (g.historicalOdds?.overUnder || 0), 0);
    const restAvg = restOfSeasonGames.length > 0 ? restTotal / restOfSeasonGames.length : 0;
    const restLineAvg = restOfSeasonGames.length > 0 ? restLine / restOfSeasonGames.length : 0;

    const difference = finalWeeksAvg - restAvg;

    results.push({
      year,
      finalWeeks: {
        games: finalWeeksGames.length,
        avgTotal: finalWeeksAvg,
        avgLine: finalWeeksLineAvg,
      },
      restOfSeason: {
        games: restOfSeasonGames.length,
        avgTotal: restAvg,
        avgLine: restLineAvg,
      },
      difference,
    });

    console.log(`   Final Weeks (17-18): ${finalWeeksGames.length} games, Avg: ${finalWeeksAvg.toFixed(1)} pts`);
    console.log(`   Rest of Season (1-16): ${restOfSeasonGames.length} games, Avg: ${restAvg.toFixed(1)} pts`);
    console.log(`   Difference: ${difference > 0 ? '+' : ''}${difference.toFixed(1)} pts (${difference > 0 ? 'HIGHER' : 'LOWER'} in final weeks)`);
  }

  // Overall summary
  console.log('\n' + '='.repeat(80));
  console.log('📊 OVERALL SUMMARY');
  console.log('='.repeat(80));

  const overallFinal = results.reduce((sum, r) => sum + r.finalWeeks.avgTotal * r.finalWeeks.games, 0) / 
                      results.reduce((sum, r) => sum + r.finalWeeks.games, 0);
  const overallRest = results.reduce((sum, r) => sum + r.restOfSeason.avgTotal * r.restOfSeason.games, 0) / 
                      results.reduce((sum, r) => sum + r.restOfSeason.games, 0);
  const overallDiff = overallFinal - overallRest;

  console.log(`\nFinal Weeks (17-18) Average: ${overallFinal.toFixed(1)} points`);
  console.log(`Rest of Season (1-16) Average: ${overallRest.toFixed(1)} points`);
  console.log(`\n🎯 Overall Difference: ${overallDiff > 0 ? '+' : ''}${overallDiff.toFixed(1)} points`);
  console.log(`   Games are ${overallDiff > 0 ? 'HIGHER' : 'LOWER'} scoring in the final 2 weeks`);

  // Detailed breakdown by year
  console.log('\n' + '-'.repeat(80));
  console.log('📋 YEAR-BY-YEAR BREAKDOWN');
  console.log('-'.repeat(80));
  console.log('\n| Year | Final Weeks Avg | Rest Avg | Difference | Trend |');
  console.log('|------|-----------------|----------|------------|-------|');
  
  for (const result of results) {
    const trend = result.difference > 0 ? '⬆️ Higher' : result.difference < 0 ? '⬇️ Lower' : '➡️ Same';
    console.log(`| ${result.year} | ${result.finalWeeks.avgTotal.toFixed(1)} | ${result.restOfSeason.avgTotal.toFixed(1)} | ${result.difference > 0 ? '+' : ''}${result.difference.toFixed(1)} | ${trend} |`);
  }

  // Week-by-week breakdown for final weeks
  console.log('\n' + '-'.repeat(80));
  console.log('📋 WEEK-BY-WEEK BREAKDOWN (Final Weeks)');
  console.log('-'.repeat(80));

  for (const year of years) {
    console.log(`\n${year} Season:`);
    
    for (let week = 17; week <= 18; week++) {
      const weekGames: MatchedGameData[] = [];
      for (let w = 1; w <= 18; w++) {
        const snapshot = await adminDb
          .collection(HISTORICAL_MATCHED_GAMES)
          .where('year', '==', year)
          .where('week', '==', w)
          .get();

        snapshot.forEach((doc) => {
          const data = doc.data();
          const game = convertToMatchedGameData(data, doc.id);
          if (game.week === week && game.espnData?.totalScore !== undefined) {
            weekGames.push(game);
          }
        });
      }

      if (weekGames.length > 0) {
        const avg = weekGames.reduce((sum, g) => sum + (g.espnData?.totalScore || 0), 0) / weekGames.length;
        console.log(`   Week ${week}: ${weekGames.length} games, Avg: ${avg.toFixed(1)} pts`);
      }
    }
  }
}

// Run the analysis
analyzeFinalWeeksScoring()
  .then(() => {
    console.log('\n✅ Analysis complete!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('❌ Error:', error);
    process.exit(1);
  });



