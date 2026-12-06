/**
 * Script to ensure we have ALL historical data before training
 * 
 * 1. Checks what data exists in Firebase
 * 2. Runs batch analysis for any missing weeks/years
 * 3. Verifies completeness
 * 4. Trains the model
 */

import { getAdminDb } from '../lib/firebase-admin';

const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';
const GAME_MATCHING_STATS = 'game_matching_stats';

interface DataCoverage {
  year: number;
  weeks: Set<number>;
  totalGames: number;
}

async function checkDataCoverage(startYear: number, endYear: number): Promise<DataCoverage[]> {
  console.log(`\n📊 Checking data coverage for ${startYear}-${endYear}...`);
  
  const adminDb = await getAdminDb();
  const coverage: DataCoverage[] = [];
  
  // Check historical_matched_games collection
  for (let year = startYear; year <= endYear; year++) {
    const snapshot = await adminDb
      .collection(HISTORICAL_MATCHED_GAMES)
      .where('year', '==', year)
      .get();
    
    const weeks = new Set<number>();
    let totalGames = 0;
    
    snapshot.forEach((doc) => {
      const data = doc.data();
      if (data.week) {
        weeks.add(data.week);
        totalGames++;
      }
    });
    
    coverage.push({
      year,
      weeks,
      totalGames,
    });
    
    console.log(`   ${year}: ${weeks.size} weeks, ${totalGames} games`);
    console.log(`      Weeks: ${Array.from(weeks).sort((a, b) => a - b).join(', ')}`);
  }
  
  return coverage;
}

async function checkStatsCoverage(startYear: number, endYear: number): Promise<Map<string, boolean>> {
  console.log(`\n📊 Checking matching stats coverage...`);
  
  const adminDb = await getAdminDb();
  const statsMap = new Map<string, boolean>();
  
  for (let year = startYear; year <= endYear; year++) {
    for (let week = 1; week <= 18; week++) {
      const docId = `${year}-week-${week}`;
      const docRef = adminDb.collection(GAME_MATCHING_STATS).doc(docId);
      const docSnap = await docRef.get();
      statsMap.set(`${year}-${week}`, docSnap.exists);
    }
  }
  
  return statsMap;
}

async function findMissingWeeks(
  coverage: DataCoverage[],
  startYear: number,
  endYear: number
): Promise<Array<{ year: number; week: number }>> {
  const missing: Array<{ year: number; week: number }> = [];
  
  for (let year = startYear; year <= endYear; year++) {
    const yearCoverage = coverage.find(c => c.year === year);
    const weeks = yearCoverage?.weeks || new Set<number>();
    
    // Check all regular season weeks (1-18)
    for (let week = 1; week <= 18; week++) {
      if (!weeks.has(week)) {
        missing.push({ year, week });
      }
    }
  }
  
  return missing;
}

async function runBatchAnalysisForMissing(
  missing: Array<{ year: number; week: number }>
): Promise<void> {
  if (missing.length === 0) {
    console.log(`\n✅ All weeks are already processed!`);
    return;
  }
  
  console.log(`\n🔄 Need to process ${missing.length} missing week(s)...`);
  
  // Group by year for efficiency
  const byYear = new Map<number, number[]>();
  missing.forEach(({ year, week }) => {
    if (!byYear.has(year)) {
      byYear.set(year, []);
    }
    byYear.get(year)!.push(week);
  });
  
  console.log(`   Missing weeks by year:`);
  byYear.forEach((weeks, year) => {
    console.log(`     ${year}: Weeks ${weeks.sort((a, b) => a - b).join(', ')}`);
  });
  
  // For now, we'll need to call the API endpoint
  // Since we can't easily make HTTP requests from this script,
  // we'll return instructions
  console.log(`\n⚠️  Please run batch analysis for missing weeks:`);
  console.log(`   GET /api/analyze-all-historical-games?startYear=${Math.min(...Array.from(byYear.keys()))}&endYear=${Math.max(...Array.from(byYear.keys()))}`);
  console.log(`\n   Or process specific years/weeks as needed.`);
}

async function main() {
  const startYear = 2021; // NFL data typically starts here
  const endYear = 2025;
  
  console.log('🔍 Ensuring complete data coverage before training...');
  console.log(`   Checking years: ${startYear}-${endYear}`);
  console.log(`   Expected weeks per year: 1-18 (regular season)`);
  
  // Check what data we have
  const coverage = await checkDataCoverage(startYear, endYear);
  
  // Check stats coverage
  const statsCoverage = await checkStatsCoverage(startYear, endYear);
  
  // Find missing weeks
  const missing = await findMissingWeeks(coverage, startYear, endYear);
  
  // Summary
  const totalExpectedWeeks = (endYear - startYear + 1) * 18;
  const totalFoundWeeks = coverage.reduce((sum, c) => sum + c.weeks.size, 0);
  const totalGames = coverage.reduce((sum, c) => sum + c.totalGames, 0);
  
  console.log(`\n📈 Summary:`);
  console.log(`   Expected weeks: ${totalExpectedWeeks}`);
  console.log(`   Found weeks: ${totalFoundWeeks}`);
  console.log(`   Missing weeks: ${missing.length}`);
  console.log(`   Total games: ${totalGames}`);
  
  if (missing.length > 0) {
    console.log(`\n❌ INCOMPLETE DATA DETECTED!`);
    console.log(`   Cannot train model until all data is present.`);
    await runBatchAnalysisForMissing(missing);
    process.exit(1);
  } else {
    console.log(`\n✅ DATA COMPLETE!`);
    console.log(`   All weeks from ${startYear}-${endYear} are present.`);
    console.log(`   Ready to train model on ${totalGames} games.`);
    console.log(`\n   Next step: Run training endpoint`);
    console.log(`   GET /api/train-over-under-model?startYear=${startYear}&endYear=${endYear - 1}&testYear=${endYear}`);
  }
}

main().catch((error) => {
  console.error('❌ Fatal error:', error);
  process.exit(1);
});




