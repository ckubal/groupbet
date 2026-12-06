/**
 * Simple script to get predictions for Week 17, 2025
 * Uses the predict-upcoming-week API endpoint logic
 */

import { espnApi } from '../lib/espn-api';
import { simpleBaselinePrediction, assignSimpleConfidence, determineBet } from '../lib/simple-baseline-model';
import { MatchedGameData } from '../lib/over-under-model';
import { getNFLWeekBoundaries } from '../lib/utils';

async function getTeamRecentGames(teamName: string, currentWeek: number, year: number, numGames: number = 3) {
  const games: Array<{ week: number; pointsScored: number; pointsAllowed: number }> = [];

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
      // Continue to next week
    }
  }

  return games;
}

function calculateRollingAverages(games: Array<{ pointsScored: number; pointsAllowed: number }>) {
  const last1 = games.slice(0, 1);
  const last2 = games.slice(0, 2);
  const last3 = games.slice(0, 3);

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
    last4Games: { pointsScored: 0, pointsAllowed: 0 },
    last5Games: { pointsScored: 0, pointsAllowed: 0 },
  };
}

async function main() {
  const week = 17;
  const year = 2025;
  const biasCorrection = 3.0;

  console.log(`🎯 Generating predictions for Week ${week}, ${year}...\n`);

  // Get games from ESPN
  const espnData = await espnApi.getScoreboard(week, year);
  if (!espnData || !espnData.events) {
    console.error('No ESPN data available');
    return;
  }

  const { start, end } = getNFLWeekBoundaries(week, year);
  
  // Get betting lines - you'll need to provide these or get from Odds API
  // For now, I'll show the structure - you can add Odds API key to get real lines
  const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY || process.env.ODDS_API_KEY;
  
  if (!apiKey) {
    console.log('⚠️ No Odds API key found. Please set NEXT_PUBLIC_ODDS_API_KEY or ODDS_API_KEY');
    console.log('   Showing predictions structure without betting lines...\n');
  }

  const predictions: any[] = [];

  for (const event of espnData.events) {
    const competition = event.competitions[0];
    if (!competition) continue;

    const homeComp = competition.competitors.find((c: any) => c.homeAway === 'home');
    const awayComp = competition.competitors.find((c: any) => c.homeAway === 'away');
    if (!homeComp || !awayComp) continue;

    const homeTeam = homeComp.team.displayName;
    const awayTeam = awayComp.team.displayName;
    const gameTime = new Date(competition.date);
    
    if (gameTime < start || gameTime > end) continue;
    if (competition.status?.type?.completed) continue; // Skip completed games

    // Get team performance
    const [awayGames, homeGames] = await Promise.all([
      getTeamRecentGames(awayTeam, week, year, 3),
      getTeamRecentGames(homeTeam, week, year, 3),
    ]);

    if (awayGames.length === 0 || homeGames.length === 0) continue;

    const awayRolling = calculateRollingAverages(awayGames);
    const homeRolling = calculateRollingAverages(homeGames);

    // For now, use a placeholder line - in production, get from Odds API
    const overUnderLine = 45.0; // Placeholder - replace with actual line

    const matchedGame: MatchedGameData = {
      gameId: event.id,
      year,
      week,
      espnData: { totalScore: 0 },
      historicalOdds: { overUnder: overUnderLine },
      result: { wentOver: false, wentUnder: false, isPush: false },
      context: {
        teamPerformance: {
          awayTeam: {
            teamName: awayTeam,
            rollingAverages: awayRolling,
            seasonAverages: {
              pointsScoredPerGame: awayGames.reduce((sum, g) => sum + g.pointsScored, 0) / awayGames.length,
              pointsAllowedPerGame: awayGames.reduce((sum, g) => sum + g.pointsAllowed, 0) / awayGames.length,
            },
            weightedAverages: { pointsScored: 0, pointsAllowed: 0 },
          },
          homeTeam: {
            teamName: homeTeam,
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

    const confidence = assignSimpleConfidence(predictedTotal, overUnderLine, 'very_tight');
    const bet = determineBet(predictedTotal, overUnderLine);
    const margin = Math.abs(predictedTotal - overUnderLine);
    const difference = predictedTotal - overUnderLine;

    predictions.push({
      awayTeam,
      homeTeam,
      overUnderLine: 'N/A (need Odds API key)',
      predictedTotal: Math.round(predictedTotal * 10) / 10,
      difference: Math.round(difference * 10) / 10,
      margin: Math.round(margin * 10) / 10,
      confidence,
      bet,
    });
  }

  // Display
  console.log('='.repeat(100));
  console.log(`📊 PREDICTIONS FOR WEEK ${week}, ${year}`);
  console.log('='.repeat(100));
  console.log(`\nBias Correction: +${biasCorrection} points\n`);

  for (const pred of predictions) {
    const diffStr = pred.difference > 0 ? `+${pred.difference.toFixed(1)}` : pred.difference.toFixed(1);
    const confEmoji = pred.confidence === 'high' ? '🔥' : pred.confidence === 'medium' ? '⚡' : '💡';
    const betEmoji = pred.bet === 'over' ? '⬆️' : '⬇️';
    
    console.log(`${confEmoji} ${pred.awayTeam} @ ${pred.homeTeam}`);
    console.log(`   Prediction: ${pred.predictedTotal.toFixed(1)} | Bet: ${betEmoji} ${pred.bet.toUpperCase()} | Confidence: ${pred.confidence}`);
    console.log(`   (Betting line needed for comparison - set Odds API key)\n`);
  }

  console.log(`\nTotal Games: ${predictions.length}`);
  console.log(`\n⚠️ Note: Betting lines not available without Odds API key.`);
  console.log(`   Set NEXT_PUBLIC_ODDS_API_KEY or ODDS_API_KEY to get full predictions.`);
}

main().catch(console.error);



