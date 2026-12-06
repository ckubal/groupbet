/**
 * Optimal Factor Weights
 * 
 * This file stores the optimal weights discovered through testing on historical data.
 * These weights are determined by testing each factor individually on the 2024 season
 * and finding the weight that maximizes win rate.
 * 
 * Update these values after running tests on each factor.
 */

export interface OptimalWeights {
  last3GameWeights: [number, number, number]; // [game1, game2, game3] where game1 is most recent
  factorWeights: {
    byeWeek: number;
    timeSlot: number;
    playoffImplications: number;
    weather: number;
    homeAway: number;
  };
}

/**
 * Optimal weights discovered through multi-season training (2023+2024, excluding weeks 1-4)
 * Updated: Based on combined training across multiple seasons
 */
export const DEFAULT_OPTIMAL_WEIGHTS: OptimalWeights = {
  // Equal weights: [1, 1, 1] (33.3% each)
  // Multi-season training found equal weights perform best across 2023+2024
  // This differs from 2024-only training which found linear decay optimal
  last3GameWeights: [1, 1, 1],
  factorWeights: {
    // Bye week: Weight 0 (disabling improves win rate)
    // Testing across multiple seasons confirms bye week adjustments hurt performance
    byeWeek: 0,
    // Time slot: Weight 0 (disabling improves win rate)
    // Thursday/Monday/International adjustments don't improve predictions across seasons
    timeSlot: 0,
    // Playoff implications: Weight 1.5 (1.5x adjustment)
    // Multi-season training found higher weight (1.5) than 2024-only (0.5)
    // Meaningful games (week >= 12) benefit from stronger adjustment
    playoffImplications: 1.5,
    // Weather: Weight 0 (disabling improves win rate)
    // Multi-season training found weather adjustments don't help across 2023+2024
    // This differs from 2024-only training which found weather helpful (1.5)
    weather: 0,
    // Home/Away: Weight 0 (disabling improves win rate)
    // Multi-season training found home/away adjustments don't help
    // This differs from 2024-only training which found it helpful (1.5)
    homeAway: 0,
  },
};

/**
 * 2024-only optimal weights (for reference)
 * These weights achieved 57.4% on 2024 but don't generalize well to other seasons
 */
export const WEIGHTS_2024_ONLY: OptimalWeights = {
  last3GameWeights: [0.5, 0.333, 0.167], // Linear decay
  factorWeights: {
    byeWeek: 0,
    timeSlot: 0,
    playoffImplications: 0.5,
    weather: 1.5,
    homeAway: 1.5,
  },
};

/**
 * Test configurations for last 3 games weights
 */
export const LAST3_GAMES_WEIGHT_CONFIGS: Array<{ name: string; weights: [number, number, number] }> = [
  { name: 'Equal', weights: [1, 1, 1] }, // 33.3% each
  { name: 'Recent-heavy', weights: [0.45, 0.35, 0.20] }, // 45%/35%/20%
  { name: 'Very recent-heavy', weights: [0.50, 0.30, 0.20] }, // 50%/30%/20%
  { name: 'Moderate', weights: [0.40, 0.35, 0.25] }, // 40%/35%/25%
  { name: 'Linear decay', weights: [0.50, 0.333, 0.167] }, // 50%/33.3%/16.7%
  { name: 'Exponential decay', weights: [0.60, 0.30, 0.10] }, // 60%/30%/10%
];

/**
 * Test weight ranges for each factor
 */
export const FACTOR_WEIGHT_RANGES: Record<string, number[]> = {
  byeWeek: [0, 0.5, 1.0, 1.5, 2.0, 2.5],
  timeSlot: [0, 0.5, 1.0, 1.5, 2.0],
  playoffImplications: [0, 0.5, 1.0, 1.5, 2.0],
  weather: [0, 0.5, 0.75, 1.0, 1.25, 1.5],
  homeAway: [0, 0.5, 1.0, 1.5],
};

/**
 * Update optimal weights after testing
 * Call this function to update the optimal weights based on test results
 */
export function updateOptimalWeights(weights: Partial<OptimalWeights>): OptimalWeights {
  return {
    last3GameWeights: weights.last3GameWeights || DEFAULT_OPTIMAL_WEIGHTS.last3GameWeights,
    factorWeights: {
      ...DEFAULT_OPTIMAL_WEIGHTS.factorWeights,
      ...weights.factorWeights,
    },
  };
}



