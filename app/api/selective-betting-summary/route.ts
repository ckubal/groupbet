import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import {
  simpleBaselinePrediction,
  assignSimpleConfidence,
  determineBet,
  checkBetResult,
} from '@/lib/simple-baseline-model';
import { MatchedGameData } from '@/lib/over-under-model';

const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

function convertToMatchedGameData(data: any, docId: string): MatchedGameData {
  return {
    gameId: data.gameId || docId,
    year: data.year,
    week: data.week,
    espnData: {
      totalScore: data.espnData?.totalScore,
    },
    historicalOdds: {
      overUnder: data.historicalOdds?.overUnder,
    },
    result: {
      wentOver: data.result?.wentOver || false,
      wentUnder: data.result?.wentUnder || false,
      isPush: data.result?.isPush || false,
    },
    context: data.context || {},
  } as MatchedGameData;
}

/**
 * API route to generate a summary of selective betting strategies
 * Shows win rates for different confidence thresholds
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2025');
    const biasCorrection = parseFloat(searchParams.get('biasCorrection') || '3.0');
    const confidenceStrategy = searchParams.get('confidenceStrategy') || 'very_tight';

    console.log(`📊 Generating selective betting summary for ${year}...`);

    const adminDb = await getAdminDb();
    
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
        
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last3Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last3Games;
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (hasTeamPerformance && hasOverUnderLine && hasActualScore) {
          allGames.push(game);
        }
      });
    }

    console.log(`📊 Loaded ${allGames.length} games for ${year}`);

    // Generate predictions and results for all games
    const gameResults = allGames.map((game) => {
      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData!.totalScore!;

      const predictedTotal = simpleBaselinePrediction(game, {
        lastNGames: 3,
        useContextualAdjustments: true,
        adjustByeWeek: false,
        adjustTimeSlot: false,
        adjustPlayoffImplications: true,
        adjustWeather: true,
        factorWeights: {
          playoffImplications: 1.5,
          weather: 0,
          homeAway: 0,
        },
        last3GameWeights: [1, 1, 1],
        biasCorrection,
      });

      const confidence = assignSimpleConfidence(
        predictedTotal,
        overUnderLine,
        confidenceStrategy as 'traditional' | 'tight' | 'very_tight'
      );

      const bet = determineBet(predictedTotal, overUnderLine);
      const won = checkBetResult(bet, actualTotal, overUnderLine);
      const isPush = actualTotal === overUnderLine;

      return {
        confidence,
        won: isPush ? null : won,
        isPush,
      };
    });

    // Calculate win rates for different strategies
    const strategies = [
      { name: 'All Games', filter: () => true },
      { name: 'High + Medium + Low', filter: () => true },
      { name: 'High + Medium Only', filter: (g: typeof gameResults[0]) => g.confidence === 'high' || g.confidence === 'medium' },
      { name: 'High Only', filter: (g: typeof gameResults[0]) => g.confidence === 'high' },
    ];

    const results = strategies.map((strategy) => {
      const filtered = gameResults.filter(strategy.filter);
      const withResults = filtered.filter((g) => g.won !== null);
      const wins = withResults.filter((g) => g.won === true).length;
      const losses = withResults.filter((g) => g.won === false).length;
      const pushes = filtered.filter((g) => g.isPush).length;
      const totalBets = wins + losses;
      const winRate = totalBets > 0 ? (wins / totalBets) * 100 : 0;

      // Count by confidence
      const byConfidence = {
        high: filtered.filter((g) => g.confidence === 'high').length,
        medium: filtered.filter((g) => g.confidence === 'medium').length,
        low: filtered.filter((g) => g.confidence === 'low').length,
      };

      return {
        strategy: strategy.name,
        totalGames: filtered.length,
        bets: totalBets,
        wins,
        losses,
        pushes,
        winRate: Math.round(winRate * 10) / 10,
        byConfidence,
      };
    });

    // Overall stats
    const allBets = gameResults.filter((g) => g.won !== null);
    const overallWinRate = allBets.length > 0
      ? (allBets.filter((g) => g.won === true).length / allBets.length) * 100
      : 0;

    return NextResponse.json({
      success: true,
      year,
      configuration: {
        biasCorrection,
        confidenceStrategy,
      },
      overall: {
        totalGames: allGames.length,
        totalBets: allBets.length,
        winRate: Math.round(overallWinRate * 10) / 10,
      },
      strategies: results,
    });

  } catch (error) {
    console.error('❌ Error generating selective betting summary:', error);
    return NextResponse.json({
      error: 'Failed to generate summary',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



