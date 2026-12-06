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
 * API route to analyze week-by-week betting performance
 * Shows how selective betting strategy would have performed each week
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2025');
    const startWeek = parseInt(searchParams.get('startWeek') || '12');
    const endWeek = parseInt(searchParams.get('endWeek') || '18');
    const biasCorrection = parseFloat(searchParams.get('biasCorrection') || '3.0');
    const confidenceStrategy = searchParams.get('confidenceStrategy') || 'very_tight';
    const minConfidence = searchParams.get('minConfidence') || 'high'; // 'high', 'medium', 'all'

    console.log(`📊 Analyzing weekly betting performance for ${year}, weeks ${startWeek}-${endWeek}...`);

    const adminDb = await getAdminDb();
    
    // Load games for specified weeks
    const weeklyGames: Map<number, MatchedGameData[]> = new Map();
    
    for (let week = startWeek; week <= endWeek; week++) {
      const snapshot = await adminDb
        .collection(HISTORICAL_MATCHED_GAMES)
        .where('year', '==', year)
        .where('week', '==', week)
        .get();

      const games: MatchedGameData[] = [];
      snapshot.forEach((doc) => {
        const data = doc.data();
        const game = convertToMatchedGameData(data, doc.id);
        
        const hasTeamPerformance = 
          game.context?.teamPerformance?.awayTeam?.rollingAverages?.last3Games &&
          game.context?.teamPerformance?.homeTeam?.rollingAverages?.last3Games;
        const hasOverUnderLine = game.historicalOdds?.overUnder;
        const hasActualScore = game.espnData?.totalScore;

        if (hasTeamPerformance && hasOverUnderLine && hasActualScore) {
          // Store raw data for team name extraction
          (game as any).rawData = data;
          games.push(game);
        }
      });
      
      weeklyGames.set(week, games);
    }

    // Analyze each week
    const weeklyResults = [];
    
    for (let week = startWeek; week <= endWeek; week++) {
      const games = weeklyGames.get(week) || [];
      
      if (games.length === 0) {
        weeklyResults.push({
          week,
          totalGames: 0,
          filteredGames: 0,
          bets: 0,
          wins: 0,
          losses: 0,
          pushes: 0,
          winRate: 0,
          byConfidence: { high: 0, medium: 0, low: 0 },
        });
        continue;
      }

      // Generate predictions for all games
      const predictions = games.map((game) => {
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

        // Get team names
        const rawData = (game as any).rawData || {};
        const awayTeam = game.context?.teamPerformance?.awayTeam?.teamName || 
                        game.context?.teamPerformance?.awayTeam?.team || 
                        game.context?.awayTeamRecord?.teamName || 
                        game.context?.awayTeamRecord?.team ||
                        rawData.awayTeam || 
                        'Away Team';
        const homeTeam = game.context?.teamPerformance?.homeTeam?.teamName || 
                        game.context?.teamPerformance?.homeTeam?.team || 
                        game.context?.homeTeamRecord?.teamName || 
                        game.context?.homeTeamRecord?.team ||
                        rawData.homeTeam || 
                        'Home Team';

        return {
          gameId: game.gameId,
          awayTeam,
          homeTeam,
          overUnderLine,
          predictedTotal: Math.round(predictedTotal * 10) / 10,
          margin: Math.round(Math.abs(predictedTotal - overUnderLine) * 10) / 10,
          confidence,
          bet,
          won: isPush ? null : won,
          isPush,
          actualTotal,
        };
      });

      // Filter by confidence
      let filteredPredictions = predictions;
      if (minConfidence !== 'all') {
        const confidenceOrder = { high: 3, medium: 2, low: 1 };
        const minLevel = confidenceOrder[minConfidence as keyof typeof confidenceOrder] || 1;
        filteredPredictions = predictions.filter(
          (p) => confidenceOrder[p.confidence] >= minLevel
        );
      }

      // Calculate results
      const withResults = filteredPredictions.filter((p) => p.won !== null);
      const wins = withResults.filter((p) => p.won === true).length;
      const losses = withResults.filter((p) => p.won === false).length;
      const pushes = filteredPredictions.filter((p) => p.isPush).length;
      const totalBets = wins + losses;
      const winRate = totalBets > 0 ? (wins / totalBets) * 100 : 0;

      // Count by confidence
      const byConfidence = {
        high: filteredPredictions.filter((p) => p.confidence === 'high').length,
        medium: filteredPredictions.filter((p) => p.confidence === 'medium').length,
        low: filteredPredictions.filter((p) => p.confidence === 'low').length,
      };

      weeklyResults.push({
        week,
        totalGames: games.length,
        filteredGames: filteredPredictions.length,
        bets: totalBets,
        wins,
        losses,
        pushes,
        winRate: Math.round(winRate * 10) / 10,
        byConfidence,
        games: filteredPredictions.map((p) => ({
          awayTeam: p.awayTeam,
          homeTeam: p.homeTeam,
          overUnderLine: p.overUnderLine,
          predictedTotal: p.predictedTotal,
          margin: p.margin,
          confidence: p.confidence,
          bet: p.bet,
          won: p.won,
          actualTotal: p.actualTotal,
        })),
      });
    }

    // Calculate totals
    const totals = weeklyResults.reduce(
      (acc, week) => ({
        totalGames: acc.totalGames + week.totalGames,
        filteredGames: acc.filteredGames + week.filteredGames,
        bets: acc.bets + week.bets,
        wins: acc.wins + week.wins,
        losses: acc.losses + week.losses,
        pushes: acc.pushes + week.pushes,
      }),
      { totalGames: 0, filteredGames: 0, bets: 0, wins: 0, losses: 0, pushes: 0 }
    );

    const overallWinRate = totals.bets > 0 ? (totals.wins / totals.bets) * 100 : 0;

    return NextResponse.json({
      success: true,
      year,
      weeks: `${startWeek}-${endWeek}`,
      configuration: {
        biasCorrection,
        confidenceStrategy,
        minConfidence,
      },
      totals: {
        ...totals,
        winRate: Math.round(overallWinRate * 10) / 10,
      },
      weeklyResults,
    });

  } catch (error) {
    console.error('❌ Error analyzing weekly betting performance:', error);
    return NextResponse.json({
      error: 'Failed to analyze weekly performance',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



