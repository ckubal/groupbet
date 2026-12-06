/**
 * Script to call the add-weather-to-2024 API route
 * This processes all weeks and adds weather data to Firebase
 */

async function main() {
  const year = 2024;
  const startWeek = 1;
  const endWeek = 18;
  const baseUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';
  
  const url = `${baseUrl}/api/add-weather-to-2024?year=${year}&startWeek=${startWeek}&endWeek=${endWeek}`;
  
  console.log(`🌤️  Calling weather API: ${url}\n`);
  console.log(`📊 Processing ${year} Weeks ${startWeek}-${endWeek}...\n`);
  
  try {
    const response = await fetch(url);
    const data = await response.json();
    
    if (!response.ok) {
      console.error('❌ Error:', data);
      process.exit(1);
    }
    
    console.log('\n✅ Processing complete!\n');
    console.log('📊 Summary:');
    console.log(`   Successful weeks: ${data.summary.successfulWeeks}/${data.weeksProcessed}`);
    console.log(`   Failed weeks: ${data.summary.failedWeeks}`);
    console.log(`   Total games: ${data.summary.totalGames}`);
    console.log(`   Games with weather: ${data.summary.totalWithWeather}`);
    console.log(`   Outdoor games: ${data.summary.totalOutdoor}`);
    console.log(`   Weather coverage: ${data.summary.weatherCoverage}\n`);
    
    console.log('📋 Week-by-week results:');
    data.results.forEach((r: any) => {
      const status = r.success ? '✅' : '❌';
      const coverage = r.outdoorGames > 0 
        ? ` (${r.gamesWithWeather}/${r.outdoorGames} outdoor with weather)` 
        : '';
      console.log(`   ${status} Week ${r.week}: ${r.matchedGames} games${coverage}`);
      if (r.error) {
        console.log(`      Error: ${r.error}`);
      }
    });
    
  } catch (error) {
    console.error('❌ Failed to call API:', error);
    console.error('\n💡 Make sure the Next.js dev server is running: npm run dev');
    process.exit(1);
  }
}

main();



