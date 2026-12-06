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
 * API route to generate predictions for selective betting
 * Returns all games with predictions, confidence levels, and allows filtering
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2025');
    const biasCorrection = parseFloat(searchParams.get('biasCorrection') || '3.0');
    const confidenceStrategy = searchParams.get('confidenceStrategy') || 'very_tight';
    const minConfidence = searchParams.get('minConfidence') || 'all'; // 'high', 'medium', 'low', 'all'
    const includeResults = searchParams.get('includeResults') === 'true'; // Show actual results if available

    console.log(`🎯 Generating selective betting predictions for ${year}...`);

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

        if (hasTeamPerformance && hasOverUnderLine) {
          // Store raw data for team name extraction
          (game as any).rawData = data;
          allGames.push(game);
        }
      });
    }

    console.log(`📊 Loaded ${allGames.length} games for ${year}`);

    // Generate predictions for all games
    const predictions = allGames.map((game) => {
      const overUnderLine = game.historicalOdds!.overUnder!;
      const actualTotal = game.espnData?.totalScore;

      // Generate prediction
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
      const margin = Math.abs(predictedTotal - overUnderLine);

      // Calculate result if game has been played
      let result = null;
      if (includeResults && actualTotal !== undefined) {
        const won = checkBetResult(bet, actualTotal, overUnderLine);
        const isPush = actualTotal === overUnderLine;
        result = {
          actualTotal,
          won: isPush ? null : won,
          isPush,
        };
      }

      // Get team names if available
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
        year: game.year,
        week: game.week,
        awayTeam,
        homeTeam,
        overUnderLine,
        predictedTotal: Math.round(predictedTotal * 10) / 10,
        margin: Math.round(margin * 10) / 10,
        confidence,
        bet, // 'over' or 'under'
        result,
      };
    });

    // Filter by confidence if specified
    let filteredPredictions = predictions;
    if (minConfidence !== 'all') {
      const confidenceOrder = { high: 3, medium: 2, low: 1 };
      const minLevel = confidenceOrder[minConfidence as keyof typeof confidenceOrder] || 1;
      filteredPredictions = predictions.filter(
        (p) => confidenceOrder[p.confidence] >= minLevel
      );
    }

    // Sort by confidence (high first), then by margin (smaller margin = higher confidence)
    filteredPredictions.sort((a, b) => {
      const confOrder = { high: 3, medium: 2, low: 1 };
      if (confOrder[a.confidence] !== confOrder[b.confidence]) {
        return confOrder[b.confidence] - confOrder[a.confidence];
      }
      return a.margin - b.margin; // Smaller margin = better
    });

    // Calculate statistics
    const stats = {
      total: predictions.length,
      filtered: filteredPredictions.length,
      byConfidence: {
        high: predictions.filter((p) => p.confidence === 'high').length,
        medium: predictions.filter((p) => p.confidence === 'medium').length,
        low: predictions.filter((p) => p.confidence === 'low').length,
      },
    };

    // If results are included, calculate win rates
    let winRateStats = null;
    if (includeResults) {
      const withResults = filteredPredictions.filter((p) => p.result && !p.result.isPush);
      const wins = withResults.filter((p) => p.result?.won === true).length;
      const losses = withResults.filter((p) => p.result?.won === false).length;
      const totalBets = wins + losses;
      
      winRateStats = {
        totalBets,
        wins,
        losses,
        winRate: totalBets > 0 ? Math.round((wins / totalBets) * 100 * 10) / 10 : 0,
        byConfidence: {
          high: (() => {
            const highGames = filteredPredictions.filter((p) => p.confidence === 'high' && p.result && !p.result.isPush);
            const highWins = highGames.filter((p) => p.result?.won === true).length;
            const highTotal = highGames.length;
            return {
              total: highTotal,
              wins: highWins,
              winRate: highTotal > 0 ? Math.round((highWins / highTotal) * 100 * 10) / 10 : 0,
            };
          })(),
          medium: (() => {
            const medGames = filteredPredictions.filter((p) => p.confidence === 'medium' && p.result && !p.result.isPush);
            const medWins = medGames.filter((p) => p.result?.won === true).length;
            const medTotal = medGames.length;
            return {
              total: medTotal,
              wins: medWins,
              winRate: medTotal > 0 ? Math.round((medWins / medTotal) * 100 * 10) / 10 : 0,
            };
          })(),
          low: (() => {
            const lowGames = filteredPredictions.filter((p) => p.confidence === 'low' && p.result && !p.result.isPush);
            const lowWins = lowGames.filter((p) => p.result?.won === true).length;
            const lowTotal = lowGames.length;
            return {
              total: lowTotal,
              wins: lowWins,
              winRate: lowTotal > 0 ? Math.round((lowWins / lowTotal) * 100 * 10) / 10 : 0,
            };
          })(),
        },
      };
    }

    return NextResponse.json({
      success: true,
      year,
      configuration: {
        biasCorrection,
        confidenceStrategy,
        minConfidence,
      },
      stats,
      winRateStats,
      predictions: filteredPredictions,
    });

  } catch (error) {
    console.error('❌ Error generating selective betting predictions:', error);
    return NextResponse.json({
      error: 'Failed to generate predictions',
      details: error instanceof Error ? error.message : String(error),
    }, { status: 500 });
  }
}



