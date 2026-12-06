import { getAdminDb } from '../lib/firebase-admin';

async function main() {
  const db = await getAdminDb();
  
  console.log('🔍 Checking existing data in Firebase...\n');
  
  // Check historical_over_under_analysis
  console.log('📊 Checking historical_over_under_analysis collection...');
  const analysisSnapshot = await db.collection('historical_over_under_analysis').limit(10).get();
  console.log(`   Found ${analysisSnapshot.size} documents (showing first 10)`);
  
  const analysisYears = new Set<number>();
  const analysisWeeks = new Map<number, Set<number>>();
  
  analysisSnapshot.forEach(doc => {
    const data = doc.data();
    if (data.year && data.week) {
      analysisYears.add(data.year);
      if (!analysisWeeks.has(data.year)) {
        analysisWeeks.set(data.year, new Set());
      }
      analysisWeeks.get(data.year)!.add(data.week);
      console.log(`   - ${data.year} Week ${data.week}: ${data.games?.length || 0} games`);
    }
  });
  
  // Check all years in collection
  const allAnalysisSnapshot = await db.collection('historical_over_under_analysis').get();
  console.log(`\n   Total documents: ${allAnalysisSnapshot.size}`);
  
  const allYears = new Set<number>();
  const allWeeksByYear = new Map<number, Set<number>>();
  allAnalysisSnapshot.forEach(doc => {
    const data = doc.data();
    if (data.year && data.week) {
      allYears.add(data.year);
      if (!allWeeksByYear.has(data.year)) {
        allWeeksByYear.set(data.year, new Set());
      }
      allWeeksByYear.get(data.year)!.add(data.week);
    }
  });
  
  console.log('\n📈 Full coverage in historical_over_under_analysis:');
  Array.from(allYears).sort().forEach(year => {
    const weeks = Array.from(allWeeksByYear.get(year) || []).sort((a, b) => a - b);
    console.log(`   ${year}: ${weeks.length} weeks - ${weeks.join(', ')}`);
  });
  
  // Check historical_matched_games
  console.log('\n📊 Checking historical_matched_games collection...');
  const gamesSnapshot = await db.collection('historical_matched_games').limit(10).get();
  console.log(`   Found ${gamesSnapshot.size} documents (showing first 10)`);
  
  const gameYears = new Set<number>();
  gamesSnapshot.forEach(doc => {
    const data = doc.data();
    if (data.year) {
      gameYears.add(data.year);
      console.log(`   - ${data.year} Week ${data.week || '?'}: ${data.awayTeam} @ ${data.homeTeam}`);
    }
  });
  
  // Check all games
  const allGamesSnapshot = await db.collection('historical_matched_games').get();
  console.log(`\n   Total games: ${allGamesSnapshot.size}`);
  
  const allGameYears = new Set<number>();
  const allGameWeeksByYear = new Map<number, Set<number>>();
  allGamesSnapshot.forEach(doc => {
    const data = doc.data();
    if (data.year && data.week) {
      allGameYears.add(data.year);
      if (!allGameWeeksByYear.has(data.year)) {
        allGameWeeksByYear.set(data.year, new Set());
      }
      allGameWeeksByYear.get(data.year)!.add(data.week);
    }
  });
  
  console.log('\n📈 Full coverage in historical_matched_games:');
  Array.from(allGameYears).sort().forEach(year => {
    const weeks = Array.from(allGameWeeksByYear.get(year) || []).sort((a, b) => a - b);
    console.log(`   ${year}: ${weeks.length} weeks - ${weeks.join(', ')}`);
  });
  
  console.log('\n✅ Data check complete!');
}

main().catch(console.error);




