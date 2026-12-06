import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { MatchedGameData } from '@/lib/over-under-model';
import { getNFLWeekBoundaries } from '@/lib/utils';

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

/**
 * Analyze historical scoring patterns in final 2 weeks vs rest of season
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const yearsParam = searchParams.get('years') || '2023,2024,2025';
    const years = yearsParam.split(',').map(y => parseInt(y.trim()));

    console.log(`📊 Analyzing final weeks scoring for years: ${years.join(', ')}...`);

    const adminDb = await getAdminDb();
    
    const results: Array<{
      year: number;
      finalWeeks: { games: number; avgTotal: number; avgLine: number; gamesData: Array<{ week: number; total: number; line: number }> };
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

      // Separate final weeks (17-18) from rest of season
      const finalWeeksGames = allGames.filter(g => g.week >= 17);
      const restOfSeasonGames = allGames.filter(g => g.week < 17);

      // Calculate averages for final weeks
      const finalWeeksTotal = finalWeeksGames.reduce((sum, g) => sum + (g.espnData?.totalScore || 0), 0);
      const finalWeeksLine = finalWeeksGames.reduce((sum, g) => sum + (g.historicalOdds?.overUnder || 0), 0);
      const finalWeeksAvg = finalWeeksGames.length > 0 ? finalWeeksTotal / finalWeeksGames.length : 0;
      const finalWeeksLineAvg = finalWeeksGames.length > 0 ? finalWeeksLine / finalWeeksGames.length : 0;

      // Calculate averages for rest of season
      const restTotal = restOfSeasonGames.reduce((sum, g) => sum + (g.espnData?.totalScore || 0), 0);
      const restLine = restOfSeasonGames.reduce((sum, g) => sum + (g.historicalOdds?.overUnder || 0), 0);
      const restAvg = restOfSeasonGames.length > 0 ? restTotal / restOfSeasonGames.length : 0;
      const restLineAvg = restOfSeasonGames.length > 0 ? restLine / restOfSeasonGames.length : 0;

      const difference = finalWeeksAvg - restAvg;

      // Get week-by-week breakdown for final weeks
      const finalWeeksByWeek: Record<number, Array<{ total: number; line: number }>> = {};
      finalWeeksGames.forEach(g => {
        if (!finalWeeksByWeek[g.week]) {
          finalWeeksByWeek[g.week] = [];
        }
        finalWeeksByWeek[g.week].push({
          total: g.espnData?.totalScore || 0,
          line: g.historicalOdds?.overUnder || 0,
        });
      });

      const gamesData = Object.entries(finalWeeksByWeek).map(([week, games]) => ({
        week: parseInt(week),
        total: games.reduce((sum, g) => sum + g.total, 0) / games.length,
        line: games.reduce((sum, g) => sum + g.line, 0) / games.length,
      }));

      results.push({
        year,
        finalWeeks: {
          games: finalWeeksGames.length,
          avgTotal: finalWeeksAvg,
          avgLine: finalWeeksLineAvg,
          gamesData,
        },
        restOfSeason: {
          games: restOfSeasonGames.length,
          avgTotal: restAvg,
          avgLine: restLineAvg,
        },
        difference,
      });
    }

    // Calculate overall averages
    const totalFinalGames = results.reduce((sum, r) => sum + r.finalWeeks.games, 0);
    const totalRestGames = results.reduce((sum, r) => sum + r.restOfSeason.games, 0);
    const overallFinal = results.reduce((sum, r) => sum + r.finalWeeks.avgTotal * r.finalWeeks.games, 0) / totalFinalGames;
    const overallRest = results.reduce((sum, r) => sum + r.restOfSeason.avgTotal * r.restOfSeason.games, 0) / totalRestGames;
    const overallDiff = overallFinal - overallRest;

    return NextResponse.json({
      summary: {
        overallFinalWeeksAvg: overallFinal,
        overallRestOfSeasonAvg: overallRest,
        overallDifference: overallDiff,
        trend: overallDiff > 0 ? 'HIGHER' : overallDiff < 0 ? 'LOWER' : 'SAME',
        totalFinalWeeksGames: totalFinalGames,
        totalRestOfSeasonGames: totalRestGames,
      },
      byYear: results.map(r => ({
        year: r.year,
        finalWeeks: {
          games: r.finalWeeks.games,
          avgTotal: r.finalWeeks.avgTotal,
          avgLine: r.finalWeeks.avgLine,
          weekBreakdown: r.finalWeeks.gamesData,
        },
        restOfSeason: {
          games: r.restOfSeason.games,
          avgTotal: r.restOfSeason.avgTotal,
          avgLine: r.restOfSeason.avgLine,
        },
        difference: r.difference,
        trend: r.difference > 0 ? 'HIGHER' : r.difference < 0 ? 'LOWER' : 'SAME',
      })),
    });
  } catch (error: any) {
    console.error('❌ Error analyzing final weeks scoring:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to analyze final weeks scoring' },
      { status: 500 }
    );
  }
}



