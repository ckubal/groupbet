import { getAdminDb } from '../lib/firebase-admin';

async function main() {
  const db = await getAdminDb();
  
  console.log('🔍 Checking ALL Firebase collections for historical game data...\n');
  
  // List all collections
  const collections = [
    'historical_over_under_analysis',
    'historical_matched_games',
    'game_matching_stats',
    'final_games',
    'games',
  ];
  
  for (const collectionName of collections) {
    try {
      const snapshot = await db.collection(collectionName).limit(5).get();
      console.log(`📊 ${collectionName}:`);
      console.log(`   Total documents: ${snapshot.size} (showing first 5)`);
      
      if (snapshot.size > 0) {
        snapshot.forEach((doc, idx) => {
          const data = doc.data();
          if (collectionName === 'final_games' || collectionName === 'games') {
            console.log(`   ${idx + 1}. ${data.awayTeam} @ ${data.homeTeam} - Week ${data.week || '?'} ${data.year || ''}`);
          } else if (collectionName === 'historical_over_under_analysis') {
            console.log(`   ${idx + 1}. ${data.year} Week ${data.week} - ${data.games?.length || 0} games`);
          } else if (collectionName === 'historical_matched_games') {
            console.log(`   ${idx + 1}. ${data.year} Week ${data.week} - ${data.awayTeam} @ ${data.homeTeam}`);
          } else {
            console.log(`   ${idx + 1}. ${JSON.stringify(data).substring(0, 100)}...`);
          }
        });
        
        // Get full count
        const fullSnapshot = await db.collection(collectionName).get();
        console.log(`   Full count: ${fullSnapshot.size} documents`);
        
        // Check year range if it has year field
        if (fullSnapshot.size > 0) {
          const years = new Set<number>();
          fullSnapshot.forEach(doc => {
            const data = doc.data();
            if (data.year) years.add(data.year);
          });
          if (years.size > 0) {
            console.log(`   Years: ${Array.from(years).sort().join(', ')}`);
          }
        }
      }
      console.log('');
    } catch (error) {
      console.log(`   ❌ Error: ${error}`);
      console.log('');
    }
  }
  
  console.log('✅ Collection check complete!');
}

main().catch(console.error);




