import { MatchedGameData } from './over-under-model';
import { calculateWeatherAdjustment } from './nfl-adjustments';

/**
 * Simple baseline prediction with contextual adjustments:
 * - Base: Last 3 games average
 * - Adjustments for: bye week, playoff implications, eliminated teams, weather, time slot
 */
export function simpleBaselinePrediction(
  game: MatchedGameData, 
  options: {
    lastNGames?: 2 | 3 | 4 | 5;
    useWeighted?: boolean;
    useContextualAdjustments?: boolean;
    // Individual adjustment flags
    adjustByeWeek?: boolean;
    adjustPlayoffImplications?: boolean;
    adjustEliminatedTeams?: boolean;
    adjustWeather?: boolean;
    adjustTimeSlot?: boolean;
    // Factor weights (multipliers for adjustments)
    factorWeights?: {
      byeWeek?: number;
      timeSlot?: number;
      playoffImplications?: number;
      weather?: number;
      homeAway?: number;
    };
    // Weights for last 3 games [game1, game2, game3] where game1 is most recent
    last3GameWeights?: [number, number, number];
    // Bias correction: Add constant to prediction to account for systematic under-prediction
    // Recommended: +1.8 for 2024, +2.5 to +3.0 for 2025
    biasCorrection?: number;
  } = {}
): number {
  const { awayTeam, homeTeam } = game.context.teamPerformance;
  const lastNGames = options.lastNGames || 3;
  const useWeighted = options.useWeighted || false;
  const useAdjustments = options.useContextualAdjustments !== false; // Default to true
  
  // Individual adjustment flags (only true if explicitly set to true)
  const adjustBye = useAdjustments && options.adjustByeWeek === true;
  const adjustPlayoff = useAdjustments && options.adjustPlayoffImplications === true;
  const adjustEliminated = useAdjustments && options.adjustEliminatedTeams === true;
  const adjustWeatherFlag = useAdjustments && options.adjustWeather === true;
  const adjustTimeSlotFlag = useAdjustments && options.adjustTimeSlot === true;
  
  // Get the appropriate rolling average based on lastNGames
  const getRollingAvg = (team: typeof awayTeam) => {
    switch (lastNGames) {
      case 2: return team.rollingAverages.last2Games;
      case 3: return team.rollingAverages.last3Games;
      case 4: return team.rollingAverages.last4Games;
      case 5: return team.rollingAverages.last5Games;
      default: return team.rollingAverages.last3Games;
    }
  };
  
  const awayRolling = getRollingAvg(awayTeam);
  const homeRolling = getRollingAvg(homeTeam);
  
  // Calculate base prediction
  let awayAvg: number;
  let homeAvg: number;
  
  // If lastNGames is 3 and last3GameWeights is provided, use weighted average
  if (lastNGames === 3 && options.last3GameWeights) {
    try {
      const weights = options.last3GameWeights;
      const weightSum = weights[0] + weights[1] + weights[2];
      if (weightSum === 0) {
        // Fallback to standard average if weights sum to 0
        awayAvg = (awayRolling.pointsScored + awayRolling.pointsAllowed) / 2;
        homeAvg = (homeRolling.pointsScored + homeRolling.pointsAllowed) / 2;
      } else {
        const normalizedWeights: [number, number, number] = [
          weights[0] / weightSum,
          weights[1] / weightSum,
          weights[2] / weightSum,
        ];
        
        // Extract individual game values from rolling averages
        // last1Game = game1
        // last2Games = (game1 + game2) / 2, so game2 = last2Games * 2 - game1
        // last3Games = (game1 + game2 + game3) / 3, so game3 = last3Games * 3 - game1 - game2
        const awayGame1Scored = awayTeam.rollingAverages.last1Game.pointsScored;
        const awayGame1Allowed = awayTeam.rollingAverages.last1Game.pointsAllowed;
        const awayGame2Scored = awayTeam.rollingAverages.last2Games.pointsScored * 2 - awayGame1Scored;
        const awayGame2Allowed = awayTeam.rollingAverages.last2Games.pointsAllowed * 2 - awayGame1Allowed;
        const awayGame3Scored = awayTeam.rollingAverages.last3Games.pointsScored * 3 - awayGame1Scored - awayGame2Scored;
        const awayGame3Allowed = awayTeam.rollingAverages.last3Games.pointsAllowed * 3 - awayGame1Allowed - awayGame2Allowed;
        
        const homeGame1Scored = homeTeam.rollingAverages.last1Game.pointsScored;
        const homeGame1Allowed = homeTeam.rollingAverages.last1Game.pointsAllowed;
        const homeGame2Scored = homeTeam.rollingAverages.last2Games.pointsScored * 2 - homeGame1Scored;
        const homeGame2Allowed = homeTeam.rollingAverages.last2Games.pointsAllowed * 2 - homeGame1Allowed;
        const homeGame3Scored = homeTeam.rollingAverages.last3Games.pointsScored * 3 - homeGame1Scored - homeGame2Scored;
        const homeGame3Allowed = homeTeam.rollingAverages.last3Games.pointsAllowed * 3 - homeGame1Allowed - homeGame2Allowed;
        
        // Calculate weighted averages
        const awayScoredWeighted = 
          awayGame1Scored * normalizedWeights[0] +
          awayGame2Scored * normalizedWeights[1] +
          awayGame3Scored * normalizedWeights[2];
        const awayAllowedWeighted = 
          awayGame1Allowed * normalizedWeights[0] +
          awayGame2Allowed * normalizedWeights[1] +
          awayGame3Allowed * normalizedWeights[2];
        
        const homeScoredWeighted = 
          homeGame1Scored * normalizedWeights[0] +
          homeGame2Scored * normalizedWeights[1] +
          homeGame3Scored * normalizedWeights[2];
        const homeAllowedWeighted = 
          homeGame1Allowed * normalizedWeights[0] +
          homeGame2Allowed * normalizedWeights[1] +
          homeGame3Allowed * normalizedWeights[2];
        
        awayAvg = (awayScoredWeighted + awayAllowedWeighted) / 2;
        homeAvg = (homeScoredWeighted + homeAllowedWeighted) / 2;
      }
    } catch (error) {
      // Fallback to standard average if calculation fails
      console.warn('Error calculating weighted last 3 games, falling back to standard average:', error);
      awayAvg = (awayRolling.pointsScored + awayRolling.pointsAllowed) / 2;
      homeAvg = (homeRolling.pointsScored + homeRolling.pointsAllowed) / 2;
    }
  } else {
    // Standard average: average of points scored and points allowed for each team
    awayAvg = (awayRolling.pointsScored + awayRolling.pointsAllowed) / 2;
    homeAvg = (homeRolling.pointsScored + homeRolling.pointsAllowed) / 2;
  }
  
  let predictedTotal = awayAvg + homeAvg;
  
  // Apply contextual adjustments if enabled
  if (useAdjustments) {
    const adjustments: number[] = [];
    const context = game.context as any;
    const factorWeights = options.factorWeights || {};
    
    // Get weight multipliers (default to 1.0 if not specified)
    const byeWeight = factorWeights.byeWeek ?? 1.0;
    const playoffWeight = factorWeights.playoffImplications ?? 1.0;
    const eliminatedWeight = 1.0; // Not in factorWeights yet, keep at 1.0
    const weatherWeight = factorWeights.weather ?? 1.0;
    const timeSlotWeight = factorWeights.timeSlot ?? 1.0;
    const homeAwayWeight = factorWeights.homeAway ?? 1.0;
    
    // 1. Bye week adjustment (teams coming off bye typically score more)
    if (adjustBye) {
      const byeWeek = context.byeWeek;
      if (byeWeek) {
        if (byeWeek.awayTeamHadBye) {
          adjustments.push(1.5 * byeWeight); // Teams off bye score ~1.5 more points
        }
        if (byeWeek.homeTeamHadBye) {
          adjustments.push(1.5 * byeWeight);
        }
      }
    }
    
    // 2. Playoff implications (later in season, meaningful games)
    if (adjustPlayoff) {
      const gameImportance = context.gameImportance;
      const week = game.week;
      if (gameImportance?.playoffImplications && week >= 12) {
        // Later season games with playoff implications tend to be slightly lower scoring
        // Teams play more conservatively in high-stakes games
        adjustments.push(-1.0 * playoffWeight);
      }
    }
    
    // 3. Eliminated teams (teams out of contention may score differently)
    if (adjustEliminated) {
      const awayRecord = context.awayTeamRecord;
      const homeRecord = context.homeTeamRecord;
      if (awayRecord?.playoffStatus === 'eliminated' || awayRecord?.playoffStatus === 'meaningless') {
        // Eliminated teams sometimes score more (less pressure) or less (less motivation)
        // Research suggests slightly higher scoring
        adjustments.push(0.5 * eliminatedWeight);
      }
      if (homeRecord?.playoffStatus === 'eliminated' || homeRecord?.playoffStatus === 'meaningless') {
        adjustments.push(0.5 * eliminatedWeight);
      }
    }
    
    // 4. Weather adjustments (using sophisticated calculation from nfl-adjustments)
    if (adjustWeatherFlag) {
      const weather = context.weather;
      const venue = context.venue;
      if (weather && venue) {
        const weatherAdj = calculateWeatherAdjustment({
          isIndoor: venue.isIndoor,
          temperature: weather.temperature,
          windSpeed: weather.windSpeed,
          precipitation: weather.precipitation,
          condition: weather.condition,
        });
        adjustments.push(weatherAdj.adjustment * weatherWeight);
      }
    }
    
    // 5. Time slot adjustments
    if (adjustTimeSlotFlag) {
      const timeSlot = context.timeSlot;
      const isInternational = context.isInternational;
      
      if (timeSlot === 'thursday') {
        // Thursday night games tend to be lower scoring (short week, less prep)
        adjustments.push(-2.0 * timeSlotWeight);
      } else if (timeSlot === 'monday') {
        // Monday night games can be slightly higher scoring (prime time, teams play up)
        adjustments.push(0.5 * timeSlotWeight);
      } else if (isInternational) {
        // European games (early morning US time) - teams may be off rhythm
        adjustments.push(-1.5 * timeSlotWeight);
      }
    }
    
    // 6. Home/Away factor (using record differential)
    if (homeAwayWeight > 0) {
      const awayRecord = context.awayTeamRecord;
      const homeRecord = context.homeTeamRecord;
      if (awayRecord && homeRecord && awayRecord.winPercentage !== undefined && homeRecord.winPercentage !== undefined) {
        const recordDifferential = homeRecord.winPercentage - awayRecord.winPercentage;
        // If home team has significantly better record (>0.2 difference), apply small adjustment
        if (recordDifferential > 0.2) {
          // Home field advantage for strong home teams might slightly increase scoring
          adjustments.push(0.5 * homeAwayWeight);
        } else if (recordDifferential < -0.2) {
          // Strong away team might slightly increase scoring
          adjustments.push(0.3 * homeAwayWeight);
        }
      }
    }
    
    // Apply all adjustments
    const totalAdjustment = adjustments.reduce((sum, adj) => sum + adj, 0);
    predictedTotal += totalAdjustment;
  }
  
  // Apply bias correction if specified
  if (options.biasCorrection !== undefined) {
    predictedTotal += options.biasCorrection;
  }
  
  // Ensure reasonable bounds
  predictedTotal = Math.max(20, Math.min(70, predictedTotal));
  
  return predictedTotal;
}

/**
 * Assign confidence based on margin between prediction and line
 * 
 * Strategy options:
 * - 'traditional': Larger margin = higher confidence (margin >= 7 high, >= 3 medium)
 * - 'tight': Smaller margin = higher confidence (model and market agree)
 * - 'very_tight': Very small margin = high confidence (margin <= 1 high, <= 2.5 medium)
 */
export function assignSimpleConfidence(
  predictedTotal: number,
  overUnderLine: number,
  strategy: 'traditional' | 'tight' | 'very_tight' = 'traditional'
): 'high' | 'medium' | 'low' {
  const margin = Math.abs(predictedTotal - overUnderLine);
  
  if (strategy === 'very_tight') {
    // Very tight: High confidence when model and market strongly agree (very close)
    if (margin <= 1) {
      return 'high';
    } else if (margin <= 2.5) {
      return 'medium';
    } else {
      return 'low';
    }
  } else if (strategy === 'tight') {
    // Tight: High confidence when model and market agree (close)
    if (margin <= 1.5) {
      return 'high';
    } else if (margin <= 3) {
      return 'medium';
    } else {
      return 'low';
    }
  } else {
    // Traditional: Larger margin = higher confidence
    if (margin >= 7) {
      return 'high';
    } else if (margin >= 3) {
      return 'medium';
    } else {
      return 'low';
    }
  }
}

/**
 * Determine if we'd bet over or under
 */
export function determineBet(
  predictedTotal: number,
  overUnderLine: number
): 'over' | 'under' {
  return predictedTotal > overUnderLine ? 'over' : 'under';
}

/**
 * Check if bet would have won
 */
export function checkBetResult(
  bet: 'over' | 'under',
  actualTotal: number,
  overUnderLine: number
): boolean {
  if (bet === 'over') {
    return actualTotal > overUnderLine;
  } else {
    return actualTotal < overUnderLine;
  }
}
