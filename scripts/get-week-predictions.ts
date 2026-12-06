/**
 * Standalone script to get predictions for a specific week
 * Usage: npx tsx scripts/get-week-predictions.ts [week] [year]
 */

import { espnApi } from '../lib/espn-api';
import { oddsApi } from '../lib/odds-api';
import { simpleBaselinePrediction, assignSimpleConfidence, determineBet } from '../lib/simple-baseline-model';
import { MatchedGameData } from '../lib/over-under-model';
import { getNFLWeekBoundaries } from '../lib/utils';
import { getAdminDb } from '../lib/firebase-admin';

const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';

/**
 * Get team's recent games and calculate rolling averages
 */
async function getTeamRecentGames(teamName: string, currentWeek: number, year: number, numGames: number = 4) {
  const games: Array<{ week: number; pointsScored: number; pointsAllowed: number }> = [];

  // Fetch games from previous weeks
  for (let week = currentWeek - 1; week >= Math.max(1, currentWeek - 10) && games.length < numGames; week--) {
    try {
      const scoreboard = await espnApi.getScoreboard(week, year);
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
  const last1 = games.slice(0, 1);
  const last2 = games.slice(0, 2);
  const last3 = games.slice(0, 3);
  const last4 = games.slice(0, 4);
  const last5 = games.slice(0, 5);

  return {
    last1Game: {
      pointsScored: last1.length > 0 ? last1[0].pointsScored : 0,
      pointsAllowed: last1.length > 0 ? last1[0].pointsAllowed : 0,
    },
    last2Games: {
      pointsScored: last2.length > 0 ? last2.reduce((sum, g) => sum + g.pointsScored, 0) / last2.length : 0,
      pointsAllowed: last2.length > 0 ? last2.reduce((sum, g) => sum + g.pointsAllowed, 0) / last2.length : 0,
    },
    last3Games: {
      pointsScored: last3.length > 0 ? last3.reduce((sum, g) => sum + g.pointsScored, 0) / last3.length : 0,
      pointsAllowed: last3.length > 0 ? last3.reduce((sum, g) => sum + g.pointsAllowed, 0) / last3.length : 0,
    },
    last4Games: {
      pointsScored: last4.length > 0 ? last4.reduce((sum, g) => sum + g.pointsScored, 0) / last4.length : 0,
      pointsAllowed: last4.length > 0 ? last4.reduce((sum, g) => sum + g.pointsAllowed, 0) / last4.length : 0,
    },
    last5Games: {
      pointsScored: last5.length > 0 ? last5.reduce((sum, g) => sum + g.pointsScored, 0) / last5.length : 0,
      pointsAllowed: last5.length > 0 ? last5.reduce((sum, g) => sum + g.pointsAllowed, 0) / last5.length : 0,
    },
  };
}

async function getWeekPredictions(week: number, year: number = 2024, biasCorrection: number = 2.0) {
  console.log(`🎯 Generating predictions for Week ${week}, ${year}...\n`);

  // Get games from Odds API (for upcoming games)
  let games: any[] = [];
  
  // Try Firebase first only if it's configured (for historical data)
  let useFirebaseData = false;
  try {
    const adminDb = await getAdminDb();
    const snapshot = await adminDb
      .collection(HISTORICAL_MATCHED_GAMES)
      .where('year', '==', year)
      .where('week', '==', week)
      .get();

    if (!snapshot.empty) {
      console.log(`✅ Found ${snapshot.size} games in Firebase historical data\n`);
      useFirebaseData = true;
      
      snapshot.forEach((doc) => {
        const data = doc.data();
        const game: any = {
          id: doc.id,
          awayTeam: data.context?.teamPerformance?.awayTeam?.teamName || 
                   data.context?.teamPerformance?.awayTeam?.team || 
                   data.context?.awayTeamRecord?.teamName || 
                   'Away Team',
          homeTeam: data.context?.teamPerformance?.homeTeam?.teamName ||
                   data.context?.teamPerformance?.homeTeam?.team ||
                   data.context?.homeTeamRecord?.teamName ||
                   'Home Team',
          overUnder: data.historicalOdds?.overUnder,
          status: data.espnData?.totalScore !== undefined ? 'final' : 'scheduled',
          matchedGameData: {
            gameId: doc.id,
            year: data.year,
            week: data.week,
            espnData: data.espnData,
            historicalOdds: data.historicalOdds,
            context: data.context,
            result: data.result,
          } as MatchedGameData,
        };
        
        if (game.overUnder !== undefined && game.overUnder !== null) {
          games.push(game);
        }
      });
    }
  } catch (firebaseError) {
    // Firebase not configured or no data - that's okay, we'll use Odds API
  }

  // Get games from Odds API if Firebase doesn't have data
  if (games.length === 0) {
    try {
      // Try using oddsApi service first (handles API key internally)
      console.log('📊 Fetching games from Odds API service...');
      try {
        const oddsGames = await oddsApi.getNFLGames(week, false, true);
        if (oddsGames && oddsGames.length > 0) {
          games = oddsGames.map((g: any) => ({
            id: g.id,
            awayTeam: g.awayTeam,
            homeTeam: g.homeTeam,
            gameTime: g.gameTime,
            overUnder: g.overUnder,
            status: g.status,
          }));
          console.log(`✅ Found ${games.length} games from Odds API service\n`);
        }
      } catch (oddsApiError) {
        console.log('⚠️ Odds API service failed, trying direct API call...');
      }
      
      // Fallback: Get ESPN games and try direct API
      if (games.length === 0) {
        // First get ESPN games
        const espnData = await espnApi.getScoreboard(week, year);
    if (!espnData || !espnData.events) {
      console.error('No ESPN data available');
      return;
    }

    // Get week boundaries
    const { start, end } = getNFLWeekBoundaries(week, year);
    
    // Fetch odds directly from Odds API
    // Try multiple env var names
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY || process.env.ODDS_API_KEY;
    if (!apiKey) {
      console.log('⚠️ No Odds API key found in environment variables.');
      console.log('   Looking for NEXT_PUBLIC_ODDS_API_KEY or ODDS_API_KEY');
      console.log('   Will try to get lines from ESPN data only.');
    } else {
      console.log('✅ Found Odds API key, fetching betting lines...');
      try {
        const oddsResponse = await fetch(
          `https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?${new URLSearchParams({
            apiKey,
            regions: 'us',
            markets: 'totals',
            oddsFormat: 'american',
          })}`
        );
        
        if (oddsResponse.ok) {
          const allOdds = await oddsResponse.json();
          
          // Match ESPN games with odds
          for (const event of espnData.events) {
            const competition = event.competitions[0];
            if (!competition) continue;
            
            const homeComp = competition.competitors.find((c: any) => c.homeAway === 'home');
            const awayComp = competition.competitors.find((c: any) => c.homeAway === 'away');
            if (!homeComp || !awayComp) continue;
            
            const homeTeam = homeComp.team.displayName;
            const awayTeam = awayComp.team.displayName;
            const gameTime = new Date(competition.date);
            
            // Check if game is in the right week
            if (gameTime < start || gameTime > end) continue;
            
            // Find matching odds
            const matchingOdds = allOdds.find((oddsGame: any) => {
              const oddsHome = oddsGame.home_team?.toLowerCase() || '';
              const oddsAway = oddsGame.away_team?.toLowerCase() || '';
              const espnHome = homeTeam.toLowerCase();
              const espnAway = awayTeam.toLowerCase();
              return (
                (oddsHome.includes(espnHome) || espnHome.includes(oddsHome)) &&
                (oddsAway.includes(espnAway) || espnAway.includes(oddsAway))
              );
            });
            
            const totals = matchingOdds?.bookmakers?.[0]?.markets?.find((m: any) => m.key === 'totals');
            const overUnder = totals?.outcomes?.[0]?.point;
            
            if (overUnder !== undefined) {
              games.push({
                id: event.id,
                awayTeam,
                homeTeam,
                gameTime,
                overUnder,
                status: competition.status?.type?.completed ? 'final' : 'scheduled',
              });
            }
          }
        }
      } catch (oddsError) {
        console.error('Error fetching odds:', oddsError);
      }
    }
    
    console.log(`✅ Found ${games.length} games with betting lines\n`);
    } catch (error: any) {
      console.error('Error getting games:', error);
      return;
    }
  }

  // Filter to games with betting lines (include completed if no upcoming)
  const upcomingGames = games.filter(
    (g) => g.status !== 'final' && g.overUnder !== undefined && g.overUnder !== null
  );
  
  const completedGames = games.filter(
    (g) => g.status === 'final' && g.overUnder !== undefined && g.overUnder !== null
  );

  const gamesToPredict = upcomingGames.length > 0 ? upcomingGames : completedGames;

  if (gamesToPredict.length === 0) {
    console.log('⚠️ No games with betting lines found for this week');
    console.log(`   Total games found: ${games.length}`);
    return;
  }

  if (upcomingGames.length > 0) {
    console.log(`📊 Found ${upcomingGames.length} upcoming games with betting lines\n`);
  } else {
    console.log(`📊 Found ${completedGames.length} completed games with betting lines (showing predictions)\n`);
  }

  // Generate predictions
  const predictions = [];

  for (const game of gamesToPredict) {
    try {
      let matchedGame: MatchedGameData;
      
      // If we have matched game data from Firebase, use it
      if (game.matchedGameData && game.matchedGameData.context?.teamPerformance) {
        matchedGame = game.matchedGameData;
      } else {
        // Otherwise, fetch team performance data
        const [awayGames, homeGames] = await Promise.all([
          getTeamRecentGames(game.awayTeam, week, year, 3),
          getTeamRecentGames(game.homeTeam, week, year, 3),
        ]);

        if (awayGames.length === 0 || homeGames.length === 0) {
          console.log(`⚠️ Insufficient game data for ${game.awayTeam} @ ${game.homeTeam}`);
          continue;
        }

        // Calculate rolling averages
        const awayRolling = calculateRollingAverages(awayGames);
        const homeRolling = calculateRollingAverages(homeGames);

        // Build MatchedGameData structure
        matchedGame = {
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
      }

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
        'very_tight'
      );

      const bet = determineBet(predictedTotal, overUnderLine);
      const margin = Math.abs(predictedTotal - overUnderLine);
      const difference = predictedTotal - overUnderLine;

      predictions.push({
        awayTeam: game.awayTeam,
        homeTeam: game.homeTeam,
        overUnderLine,
        predictedTotal: Math.round(predictedTotal * 10) / 10,
        difference: Math.round(difference * 10) / 10,
        margin: Math.round(margin * 10) / 10,
        confidence,
        bet,
      });
    } catch (error) {
      console.error(`Error processing ${game.awayTeam} @ ${game.homeTeam}:`, error);
      continue;
    }
  }

  // Sort by confidence (high first), then by margin
  predictions.sort((a, b) => {
    const confOrder = { high: 3, medium: 2, low: 1 };
    if (confOrder[a.confidence] !== confOrder[b.confidence]) {
      return confOrder[b.confidence] - confOrder[a.confidence];
    }
    return a.margin - b.margin;
  });

  // Display results
  console.log('='.repeat(100));
  console.log(`📊 PREDICTIONS FOR WEEK ${week}, ${year}`);
  console.log('='.repeat(100));
  console.log(`\nBias Correction: +${biasCorrection} points\n`);

  for (const pred of predictions) {
    const diffStr = pred.difference > 0 ? `+${pred.difference.toFixed(1)}` : pred.difference.toFixed(1);
    const confEmoji = pred.confidence === 'high' ? '🔥' : pred.confidence === 'medium' ? '⚡' : '💡';
    const betEmoji = pred.bet === 'over' ? '⬆️' : '⬇️';
    
    console.log(`${confEmoji} ${pred.awayTeam} @ ${pred.homeTeam}`);
    console.log(`   Line: ${pred.overUnderLine} | Prediction: ${pred.predictedTotal.toFixed(1)} | Difference: ${diffStr} | Bet: ${betEmoji} ${pred.bet.toUpperCase()}`);
    console.log(`   Margin: ${pred.margin.toFixed(1)} | Confidence: ${pred.confidence}\n`);
  }

  // Summary
  const byConfidence = {
    high: predictions.filter((p) => p.confidence === 'high').length,
    medium: predictions.filter((p) => p.confidence === 'medium').length,
    low: predictions.filter((p) => p.confidence === 'low').length,
  };

  console.log('='.repeat(100));
  console.log('📈 SUMMARY');
  console.log('='.repeat(100));
  console.log(`Total Games: ${predictions.length}`);
  console.log(`High Confidence: ${byConfidence.high}`);
  console.log(`Medium Confidence: ${byConfidence.medium}`);
  console.log(`Low Confidence: ${byConfidence.low}`);
  console.log(`Average Margin: ${(predictions.reduce((sum, p) => sum + p.margin, 0) / predictions.length).toFixed(1)}`);
}

// Main
const week = process.argv[2] ? parseInt(process.argv[2]) : 17;
const year = process.argv[3] ? parseInt(process.argv[3]) : 2024;
const biasCorrection = process.argv[4] ? parseFloat(process.argv[4]) : 2.0;

getWeekPredictions(week, year, biasCorrection)
  .then(() => {
    console.log('\n✅ Done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('❌ Error:', error);
    process.exit(1);
  });

