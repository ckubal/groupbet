import { NextRequest, NextResponse } from 'next/server';
import { oddsApi } from '@/lib/odds-api';
import { espnApi } from '@/lib/espn-api';
import {
  simpleBaselinePrediction,
  assignSimpleConfidence,
  determineBet,
} from '@/lib/simple-baseline-model';
import { MatchedGameData } from '@/lib/over-under-model';

/**
 * Get team's recent games and calculate rolling averages
 */
async function getTeamRecentGames(teamName: string, currentWeek: number, numGames: number = 4) {
  const games: Array<{ week: number; pointsScored: number; pointsAllowed: number }> = [];

  // Fetch games from previous weeks
  for (let week = currentWeek - 1; week >= Math.max(1, currentWeek - 10) && games.length < numGames; week--) {
    try {
      const scoreboard = await espnApi.getScoreboard(week);
      if (!scoreboard || !scoreboard.events) continue;

      for (const event of scoreboard.events) {
        const competition = event.competitions[0];
        if (!competition || !competition.status?.type?.completed) continue;

        const homeComp = competition.competitors.find((c: any) => c.homeAway === 'home');
        const awayComp = competition.competitors.find((c: any) => c.homeAway === 'away');
        if (!homeComp || !awayComp) continue;

        const homeTeam = homeComp.team.displayName;
        const awayTeam = awayComp.team.displayName;
        const homeScore = parseInt(homeComp.score || '0');
        const awayScore = parseInt(awayComp.score || '0');

        if (homeTeam === teamName) {
          games.push({ week, pointsScored: homeScore, pointsAllowed: awayScore });
        } else if (awayTeam === teamName) {
          games.push({ week, pointsScored: awayScore, pointsAllowed: homeScore });
        }

        if (games.length >= numGames) break;
      }
    } catch (error) {
      console.error(`Error fetching Week ${week} for ${teamName}:`, error);
    }
  }

  return games;
}

/**
 * Calculate rolling averages from game data
 */
function calculateRollingAverages(games: Array<{ pointsScored: number; pointsAllowed: number }>) {
  if (games.length === 0) {
    return {
      last1Game: { pointsScored: 0, pointsAllowed: 0 },
      last2Games: { pointsScored: 0, pointsAllowed: 0 },
      last3Games: { pointsScored: 0, pointsAllowed: 0 },
    };
  }

  const last1 = games[0] || { pointsScored: 0, pointsAllowed: 0 };
  const last2 = games.slice(0, 2);
  const last3 = games.slice(0, 3);

  return {
    last1Game: {
      pointsScored: last1.pointsScored,
      pointsAllowed: last1.pointsAllowed,
    },
    last2Games: {
      pointsScored: last2.length > 0 ? last2.reduce((sum, g) => sum + g.pointsScored, 0) / last2.length : 0,
      pointsAllowed: last2.length > 0 ? last2.reduce((sum, g) => sum + g.pointsAllowed, 0) / last2.length : 0,
    },
    last3Games: {
      pointsScored: last3.length > 0 ? last3.reduce((sum, g) => sum + g.pointsScored, 0) / last3.length : 0,
      pointsAllowed: last3.length > 0 ? last3.reduce((sum, g) => sum + g.pointsAllowed, 0) / last3.length : 0,
    },
  };
}

/**
 * API route to generate predictions for upcoming games in a specific week
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const year = parseInt(searchParams.get('year') || '2025');
    const week = parseInt(searchParams.get('week') || '16');
    const biasCorrection = parseFloat(searchParams.get('biasCorrection') || '3.0');
    const confidenceStrategy = searchParams.get('confidenceStrategy') || 'very_tight';
    const minConfidence = searchParams.get('minConfidence') || 'medium';

    console.log(`🎯 Generating predictions for Week ${week}, ${year}...`);

    // Get games for the week - fetch directly from Odds API to avoid Firebase issues
    let games: any[] = [];
    
    // Try to get from oddsApi first (might work if Firebase is configured)
    try {
      games = await oddsApi.getNFLGames(week, false, true);
      console.log(`✅ Got ${games.length} games from oddsApi`);
    } catch (error: any) {
      console.log('oddsApi failed, fetching directly from Odds API...');
      // Fetch directly from Odds API
      const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
      if (apiKey) {
        try {
          const oddsResponse = await fetch(
            `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?${new URLSearchParams({
              apiKey,
              regions: 'us',
              markets: 'spreads,totals,h2h',
              oddsFormat: 'american',
              bookmakers: 'bovada,draftkings,fanduel',
            })}`
          );
          
          if (oddsResponse.ok) {
            const oddsData = await oddsResponse.json();
            const { getNFLWeekBoundaries } = await import('@/lib/utils');
            const { start, end } = getNFLWeekBoundaries(week, year);
            
            games = oddsData
              .filter((oddsGame: any) => {
                const gameTime = new Date(oddsGame.commence_time);
                return gameTime >= start && gameTime < end;
              })
              .map((oddsGame: any) => {
                const totals = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
                const spreads = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'spreads');
                const h2h = oddsGame.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'h2h');
                
                return {
                  id: oddsGame.id,
                  awayTeam: oddsGame.away_team,
                  homeTeam: oddsGame.home_team,
                  status: 'upcoming',
                  gameTime: new Date(oddsGame.commence_time),
                  overUnder: totals?.outcomes?.[0]?.point,
                  overUnderOdds: totals?.outcomes?.[0]?.price,
                  spread: spreads?.outcomes?.[0]?.point,
                  spreadOdds: spreads?.outcomes?.[0]?.price,
                  homeMoneyline: h2h?.outcomes?.find((o: any) => o.name === oddsGame.home_team)?.price,
                  awayMoneyline: h2h?.outcomes?.find((o: any) => o.name === oddsGame.away_team)?.price,
                };
              });
            console.log(`✅ Got ${games.length} games directly from Odds API`);
          }
        } catch (fetchError) {
          console.error('Error fetching from Odds API:', fetchError);
        }
      }
    }
    
    console.log(`📊 Found ${games.length} total games for Week ${week}`);
    
    // Filter for upcoming games with betting lines
    const upcomingGames = games.filter(g => 
      g.status !== 'final' && 
      g.status !== 'live' &&
      g.overUnder !== undefined &&
      g.overUnder !== null
    );
    
    console.log(`📊 Found ${upcomingGames.length} upcoming games with betting lines`);

    if (upcomingGames.length === 0) {
      // Try to get games directly from ESPN if oddsApi didn't return any
      console.log('No games from oddsApi, trying direct ESPN fetch...');
      try {
        const scoreboard = await espnApi.getScoreboard(week);
        if (scoreboard?.events) {
          const espnGames = scoreboard.events
            .filter((event: any) => {
              const comp = event.competitions?.[0];
              return comp && comp.status?.type?.completed !== true && comp.status?.type?.state !== 'in';
            })
            .map((event: any) => {
              const comp = event.competitions?.[0];
              const home = comp?.competitors?.find((c: any) => c.homeAway === 'home');
              const away = comp?.competitors?.find((c: any) => c.homeAway === 'away');
              return {
                id: event.id,
                awayTeam: away?.team?.displayName || '',
                homeTeam: home?.team?.displayName || '',
                status: 'upcoming',
                gameTime: new Date(event.date),
                overUnder: undefined, // Will try to get from odds API
              };
            });
          
          if (espnGames.length > 0) {
            console.log(`Found ${espnGames.length} upcoming games from ESPN, fetching betting lines...`);
            // Try to get betting lines from Odds API
            const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
            if (apiKey) {
              try {
                const oddsResponse = await fetch(
                  `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?${new URLSearchParams({
                    apiKey: apiKey,
                    regions: 'us',
                    markets: 'totals',
                    oddsFormat: 'american',
                  })}`
                );
                
                if (oddsResponse.ok) {
                  const allOdds = await oddsResponse.json();
                  // Match ESPN games with odds
                  for (const espnGame of espnGames) {
                    const matchingOdds = allOdds.find((oddsGame: any) => {
                      const oddsHome = oddsGame.home_team.toLowerCase();
                      const oddsAway = oddsGame.away_team.toLowerCase();
                      const espnHome = espnGame.homeTeam.toLowerCase();
                      const espnAway = espnGame.awayTeam.toLowerCase();
                      return (
                        (oddsHome.includes(espnHome) || espnHome.includes(oddsHome)) &&
                        (oddsAway.includes(espnAway) || espnAway.includes(oddsAway))
                      );
                    });
                    
                    if (matchingOdds?.bookmakers?.[0]) {
                      const totals = matchingOdds.bookmakers[0].markets?.find((m: any) => m.key === 'totals');
                      if (totals?.outcomes?.[0]) {
                        espnGame.overUnder = totals.outcomes[0].point;
                        espnGame.overUnderOdds = totals.outcomes[0].price;
                      }
                    }
                  }
                }
              } catch (oddsError) {
                console.error('Error fetching odds:', oddsError);
              }
            }
            
            // Filter to only games with betting lines
            const gamesWithLines = espnGames.filter((g: any) => g.overUnder !== undefined);
            if (gamesWithLines.length > 0) {
              // Use these games instead - replace the games array
              games = gamesWithLines;
              console.log(`✅ Found ${gamesWithLines.length} games with betting lines from Odds API`);
            } else {
              console.log(`⚠️ Found ${espnGames.length} games from ESPN but no betting lines available`);
              // Continue - we'll filter them out below
            }
          }
        }
      } catch (espnError) {
        console.error('Error fetching from ESPN:', espnError);
      }
      
      return NextResponse.json({
        success: true,
        year,
        week,
        message: 'No upcoming games found for this week',
        predictions: [],
      });
    }

    // Generate predictions for each upcoming game
    const predictions = [];

    for (const game of upcomingGames) {
      try {
        // Get team performance data
        const [awayGames, homeGames] = await Promise.all([
          getTeamRecentGames(game.awayTeam, week, 3),
          getTeamRecentGames(game.homeTeam, week, 3),
        ]);

        if (awayGames.length === 0 || homeGames.length === 0) {
          console.log(`⚠️ Insufficient game data for ${game.awayTeam} @ ${game.homeTeam}`);
          continue;
        }

        // Calculate rolling averages
        const awayRolling = calculateRollingAverages(awayGames);
        const homeRolling = calculateRollingAverages(homeGames);

        // Build MatchedGameData structure
        const matchedGame: MatchedGameData = {
          gameId: game.id,
          year,
          week,
          espnData: { totalScore: 0 },
          historicalOdds: { overUnder: game.overUnder! },
          result: { wentOver: false, wentUnder: false, isPush: false },
          context: {
            teamPerformance: {
              awayTeam: {
                teamName: game.awayTeam,
                rollingAverages: awayRolling,
                seasonAverages: {
                  pointsScoredPerGame: awayGames.reduce((sum, g) => sum + g.pointsScored, 0) / awayGames.length,
                  pointsAllowedPerGame: awayGames.reduce((sum, g) => sum + g.pointsAllowed, 0) / awayGames.length,
                },
                weightedAverages: { pointsScored: 0, pointsAllowed: 0 },
              },
              homeTeam: {
                teamName: game.homeTeam,
                rollingAverages: homeRolling,
                seasonAverages: {
                  pointsScoredPerGame: homeGames.reduce((sum, g) => sum + g.pointsScored, 0) / homeGames.length,
                  pointsAllowedPerGame: homeGames.reduce((sum, g) => sum + g.pointsAllowed, 0) / homeGames.length,
                },
                weightedAverages: { pointsScored: 0, pointsAllowed: 0 },
              },
            },
            venue: { isIndoor: false },
            timeSlot: 'sunday_afternoon',
            gameImportance: { playoffImplications: false },
          },
        } as MatchedGameData;

        const overUnderLine = game.overUnder!;

        // Generate prediction
        const predictedTotal = simpleBaselinePrediction(matchedGame, {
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

        predictions.push({
          gameId: game.id,
          awayTeam: game.awayTeam,
          homeTeam: game.homeTeam,
          gameTime: game.gameTime || game.date,
          overUnderLine,
          predictedTotal: Math.round(predictedTotal * 10) / 10,
          margin: Math.round(margin * 10) / 10,
          confidence,
          bet,
          status: game.status,
        });
      } catch (error) {
        console.error(`Error processing ${game.awayTeam} @ ${game.homeTeam}:`, error);
        continue;
      }
    }

    // Filter by confidence if specified
    let filteredPredictions = predictions;
    if (minConfidence !== 'all') {
      const confidenceOrder = { high: 3, medium: 2, low: 1 };
      const minLevel = confidenceOrder[minConfidence as keyof typeof confidenceOrder] || 1;
      filteredPredictions = predictions.filter(
        (p) => confidenceOrder[p.confidence] >= minLevel
      );
    }

    // Sort by confidence (high first), then by margin
    filteredPredictions.sort((a, b) => {
      const confOrder = { high: 3, medium: 2, low: 1 };
      if (confOrder[a.confidence] !== confOrder[b.confidence]) {
        return confOrder[b.confidence] - confOrder[a.confidence];
      }
      return a.margin - b.margin;
    });

    // Count by confidence
    const byConfidence = {
      high: predictions.filter((p) => p.confidence === 'high').length,
      medium: predictions.filter((p) => p.confidence === 'medium').length,
      low: predictions.filter((p) => p.confidence === 'low').length,
    };

    return NextResponse.json({
      success: true,
      year,
      week,
      configuration: {
        biasCorrection,
        confidenceStrategy,
        minConfidence,
      },
      stats: {
        totalUpcomingGames: upcomingGames.length,
        gamesWithPredictions: predictions.length,
        filtered: filteredPredictions.length,
        byConfidence,
      },
      predictions: filteredPredictions,
    });

  } catch (error) {
    console.error('❌ Error generating predictions for upcoming week:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    
    // Check if it's a Firebase auth error
    if (errorMessage.includes('Firebase') || errorMessage.includes('auth/invalid-api-key')) {
      return NextResponse.json({
        error: 'Firebase configuration error',
        details: 'Firebase Admin SDK is not properly configured. Please check your Firebase credentials.',
        suggestion: 'This route requires Firebase to be configured. Check your .env file for Firebase credentials.',
      }, { status: 500 });
    }
    
    return NextResponse.json({
      error: 'Failed to generate predictions',
      details: errorMessage,
    }, { status: 500 });
  }
}



