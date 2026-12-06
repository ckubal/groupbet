/**
 * Model Optimizer
 * 
 * Genetic algorithm implementation for optimizing over/under prediction model weights.
 */

import {
  ModelWeights,
  ConfidenceThresholds,
  MatchedGameData,
  predictGameTotal,
  assignConfidence,
  evaluatePrediction,
  getDefaultWeights,
  getDefaultThresholds,
  validateWeights,
} from './over-under-model';

export interface OptimizedModel {
  weights: ModelWeights;
  confidenceThresholds: ConfidenceThresholds;
  fitness: number;
  validationResults?: any;
}

export interface FitnessResults {
  overallAccuracy: number;
  highConfidenceAccuracy: number;
  mediumConfidenceAccuracy: number;
  lowConfidenceAccuracy: number;
  highConfidenceCount: number;
  mediumConfidenceCount: number;
  lowConfidenceCount: number;
  totalGames: number;
}

export interface GeneticAlgorithmConfig {
  populationSize: number;
  generations: number;
  mutationRate: number;
  crossoverRate: number;
  tournamentSize: number;
  eliteCount: number; // Number of top performers to keep unchanged
}

const DEFAULT_CONFIG: GeneticAlgorithmConfig = {
  populationSize: 75,
  generations: 150,
  mutationRate: 0.08,
  crossoverRate: 0.7,
  tournamentSize: 5,
  eliteCount: 5,
};

/**
 * Calculate fitness for a weight configuration
 */
function calculateFitness(
  weights: ModelWeights,
  thresholds: ConfidenceThresholds,
  games: MatchedGameData[]
): FitnessResults {
  let correct = 0;
  let highCorrect = 0;
  let mediumCorrect = 0;
  let lowCorrect = 0;
  let highTotal = 0;
  let mediumTotal = 0;
  let lowTotal = 0;
  
  for (const game of games) {
    try {
      const predictedTotal = predictGameTotal(game, weights);
      const overUnderLine = game.historicalOdds.overUnder;
      const actualTotal = game.espnData.totalScore;
      
      const result = evaluatePrediction(predictedTotal, actualTotal, overUnderLine, thresholds);
      
      if (result.correct) {
        correct++;
      }
      
      if (result.confidence === 'high') {
        highTotal++;
        if (result.correct) highCorrect++;
      } else if (result.confidence === 'medium') {
        mediumTotal++;
        if (result.correct) mediumCorrect++;
      } else {
        lowTotal++;
        if (result.correct) lowCorrect++;
      }
    } catch (error) {
      // Skip games with invalid data
      continue;
    }
  }
  
  const overallAccuracy = games.length > 0 ? correct / games.length : 0;
  const highConfidenceAccuracy = highTotal > 0 ? highCorrect / highTotal : 0;
  const mediumConfidenceAccuracy = mediumTotal > 0 ? mediumCorrect / mediumTotal : 0;
  const lowConfidenceAccuracy = lowTotal > 0 ? lowCorrect / lowTotal : 0;
  
  return {
    overallAccuracy,
    highConfidenceAccuracy,
    mediumConfidenceAccuracy,
    lowConfidenceAccuracy,
    highConfidenceCount: highTotal,
    mediumConfidenceCount: mediumTotal,
    lowConfidenceCount: lowTotal,
    totalGames: games.length,
  };
}

/**
 * Calculate composite fitness score
 */
function calculateCompositeFitness(fitness: FitnessResults): number {
  // Weighted combination favoring high-confidence accuracy
  return (
    fitness.overallAccuracy * 0.3 +
    fitness.highConfidenceAccuracy * 0.4 +
    fitness.mediumConfidenceAccuracy * 0.2 +
    fitness.lowConfidenceAccuracy * 0.1
  );
}

/**
 * Optimize confidence thresholds for a given weight configuration
 */
function optimizeThresholds(
  weights: ModelWeights,
  games: MatchedGameData[]
): ConfidenceThresholds {
  // Test different threshold combinations
  const highThresholds = [5, 6, 7, 8, 9, 10];
  const mediumThresholds = [2, 2.5, 3, 3.5, 4, 4.5];
  
  let bestThresholds = getDefaultThresholds();
  let bestFitness = -1;
  
  for (const high of highThresholds) {
    for (const medium of mediumThresholds) {
      if (medium >= high) continue; // Medium must be less than high
      
      const thresholds: ConfidenceThresholds = { high, medium };
      const fitness = calculateFitness(weights, thresholds, games);
      const compositeFitness = calculateCompositeFitness(fitness);
      
      if (compositeFitness > bestFitness) {
        bestFitness = compositeFitness;
        bestThresholds = thresholds;
      }
    }
  }
  
  return bestThresholds;
}

/**
 * Generate random weights within reasonable bounds
 */
function generateRandomWeights(): ModelWeights {
  return {
    lastNGames: Math.floor(Math.random() * 6) + 1, // 1-6
    lastNGamesWeight: Math.random(), // 0-1
    seasonAvgWeight: Math.random(), // 0-1
    weightedAvgWeight: Math.random(), // 0-1
    pointsScoredWeight: Math.random(), // 0-1
    playoffImplicationsWeight: Math.random(), // 0-1
    weekInSeasonWeight: Math.random(), // 0-1
    weatherWeight: Math.random(), // 0-1
    restDaysWeight: Math.random(), // 0-1
    venueWeight: Math.random(), // 0-1
    timeSlotWeight: Math.random(), // 0-1
    playoffImplicationsAdjustment: (Math.random() - 0.5) * 10, // -5 to +5
    weekInSeasonAdjustment: (Math.random() - 0.5) * 0.5, // -0.25 to +0.25
    weatherAdjustment: (Math.random() - 0.5) * 4, // -2 to +2
    restDaysAdjustment: (Math.random() - 0.5) * 1, // -0.5 to +0.5
    indoorAdjustment: (Math.random() - 0.5) * 6, // -3 to +3
    thursdayAdjustment: (Math.random() - 0.5) * 4, // -2 to +2
    mondayAdjustment: (Math.random() - 0.5) * 2, // -1 to +1
  };
}

/**
 * Mutate weights (add small random changes)
 */
function mutateWeights(weights: ModelWeights, mutationRate: number): ModelWeights {
  const mutated = { ...weights };
  
  // Mutate discrete value
  if (Math.random() < mutationRate) {
    mutated.lastNGames = Math.floor(Math.random() * 6) + 1;
  }
  
  // Mutate continuous weights
  const weightKeys: (keyof ModelWeights)[] = [
    'lastNGamesWeight',
    'seasonAvgWeight',
    'weightedAvgWeight',
    'pointsScoredWeight',
    'playoffImplicationsWeight',
    'weekInSeasonWeight',
    'weatherWeight',
    'restDaysWeight',
    'venueWeight',
    'timeSlotWeight',
  ];
  
  for (const key of weightKeys) {
    if (Math.random() < mutationRate) {
      mutated[key] = Math.max(0, Math.min(1, (mutated[key] as number) + (Math.random() - 0.5) * 0.2));
    }
  }
  
  // Mutate adjustments
  const adjustmentKeys: (keyof ModelWeights)[] = [
    'playoffImplicationsAdjustment',
    'weekInSeasonAdjustment',
    'weatherAdjustment',
    'restDaysAdjustment',
    'indoorAdjustment',
    'thursdayAdjustment',
    'mondayAdjustment',
  ];
  
  for (const key of adjustmentKeys) {
    if (Math.random() < mutationRate) {
      const current = mutated[key] as number;
      const range = Math.abs(current) * 0.3 || 1; // 30% of current value, or 1 if 0
      mutated[key] = current + (Math.random() - 0.5) * range;
    }
  }
  
  return mutated;
}

/**
 * Crossover two parent weight configurations to create offspring
 */
function crossover(parent1: ModelWeights, parent2: ModelWeights): ModelWeights {
  const child: ModelWeights = { ...parent1 };
  
  // Discrete crossover for lastNGames (randomly pick one parent)
  if (Math.random() < 0.5) {
    child.lastNGames = parent2.lastNGames;
  }
  
  // Blend crossover for continuous weights
  const weightKeys: (keyof ModelWeights)[] = [
    'lastNGamesWeight',
    'seasonAvgWeight',
    'weightedAvgWeight',
    'pointsScoredWeight',
    'playoffImplicationsWeight',
    'weekInSeasonWeight',
    'weatherWeight',
    'restDaysWeight',
    'venueWeight',
    'timeSlotWeight',
  ];
  
  for (const key of weightKeys) {
    const alpha = Math.random(); // Blend factor
    child[key] = (parent1[key] as number) * alpha + (parent2[key] as number) * (1 - alpha);
  }
  
  // Blend crossover for adjustments
  const adjustmentKeys: (keyof ModelWeights)[] = [
    'playoffImplicationsAdjustment',
    'weekInSeasonAdjustment',
    'weatherAdjustment',
    'restDaysAdjustment',
    'indoorAdjustment',
    'thursdayAdjustment',
    'mondayAdjustment',
  ];
  
  for (const key of adjustmentKeys) {
    const alpha = Math.random();
    child[key] = (parent1[key] as number) * alpha + (parent2[key] as number) * (1 - alpha);
  }
  
  return child;
}

/**
 * Tournament selection - select best from random subset
 */
function tournamentSelection(
  population: Array<{ weights: ModelWeights; fitness: number }>,
  tournamentSize: number
): ModelWeights {
  const tournament = [];
  for (let i = 0; i < tournamentSize; i++) {
    const randomIndex = Math.floor(Math.random() * population.length);
    tournament.push(population[randomIndex]);
  }
  
  // Return weights of best performer in tournament
  tournament.sort((a, b) => b.fitness - a.fitness);
  return tournament[0].weights;
}

/**
 * Optimize model weights using genetic algorithm
 */
export async function optimizeModel(
  trainGames: MatchedGameData[],
  config: Partial<GeneticAlgorithmConfig> = {}
): Promise<OptimizedModel> {
  const finalConfig = { ...DEFAULT_CONFIG, ...config };
  
  console.log(`🧬 Starting genetic algorithm optimization...`);
  console.log(`   Population: ${finalConfig.populationSize}, Generations: ${finalConfig.generations}`);
  console.log(`   Training on ${trainGames.length} games`);
  
  // Initialize population
  const population: Array<{ weights: ModelWeights; fitness: number; thresholds: ConfidenceThresholds }> = [];
  
  // Start with default weights
  const defaultWeights = getDefaultWeights();
  const defaultThresholds = optimizeThresholds(defaultWeights, trainGames);
  const defaultFitness = calculateFitness(defaultWeights, defaultThresholds, trainGames);
  population.push({
    weights: defaultWeights,
    fitness: calculateCompositeFitness(defaultFitness),
    thresholds: defaultThresholds,
  });
  
  // Generate random population
  for (let i = 1; i < finalConfig.populationSize; i++) {
    let weights = generateRandomWeights();
    // Ensure valid weights
    while (!validateWeights(weights)) {
      weights = generateRandomWeights();
    }
    
    const thresholds = optimizeThresholds(weights, trainGames);
    const fitness = calculateFitness(weights, thresholds, trainGames);
    population.push({
      weights,
      fitness: calculateCompositeFitness(fitness),
      thresholds,
    });
  }
  
  // Sort by fitness
  population.sort((a, b) => b.fitness - a.fitness);
  
  let bestFitness = population[0].fitness;
  let bestWeights = population[0].weights;
  let bestThresholds = population[0].thresholds;
  let convergenceCount = 0;
  const convergenceThreshold = 20; // Stop if no improvement for 20 generations
  
  console.log(`   Initial best fitness: ${bestFitness.toFixed(4)}`);
  
  // Evolve for specified generations
  for (let generation = 0; generation < finalConfig.generations; generation++) {
    // Create new generation
    const newPopulation: Array<{ weights: ModelWeights; fitness: number; thresholds: ConfidenceThresholds }> = [];
    
    // Keep elite (top performers)
    for (let i = 0; i < finalConfig.eliteCount; i++) {
      newPopulation.push(population[i]);
    }
    
    // Generate rest of population through crossover and mutation
    while (newPopulation.length < finalConfig.populationSize) {
      if (Math.random() < finalConfig.crossoverRate) {
        // Crossover
        const parent1 = tournamentSelection(population, finalConfig.tournamentSize);
        const parent2 = tournamentSelection(population, finalConfig.tournamentSize);
        let child = crossover(parent1, parent2);
        
        // Mutate
        if (Math.random() < finalConfig.mutationRate) {
          child = mutateWeights(child, finalConfig.mutationRate);
        }
        
        // Validate and add
        if (validateWeights(child)) {
          const thresholds = optimizeThresholds(child, trainGames);
          const fitness = calculateFitness(child, thresholds, trainGames);
          newPopulation.push({
            weights: child,
            fitness: calculateCompositeFitness(fitness),
            thresholds,
          });
        }
      } else {
        // Mutation only
        const parent = tournamentSelection(population, finalConfig.tournamentSize);
        let child = mutateWeights(parent, finalConfig.mutationRate);
        
        if (validateWeights(child)) {
          const thresholds = optimizeThresholds(child, trainGames);
          const fitness = calculateFitness(child, thresholds, trainGames);
          newPopulation.push({
            weights: child,
            fitness: calculateCompositeFitness(fitness),
            thresholds,
          });
        }
      }
    }
    
    // Sort by fitness
    newPopulation.sort((a, b) => b.fitness - a.fitness);
    
    // Update best
    if (newPopulation[0].fitness > bestFitness) {
      bestFitness = newPopulation[0].fitness;
      bestWeights = newPopulation[0].weights;
      bestThresholds = newPopulation[0].thresholds;
      convergenceCount = 0;
    } else {
      convergenceCount++;
    }
    
    // Replace population
    population.length = 0;
    population.push(...newPopulation);
    
    // Log progress every 10 generations
    if (generation % 10 === 0 || generation === finalConfig.generations - 1) {
      const currentBest = population[0];
      const fitnessDetails = calculateFitness(currentBest.weights, currentBest.thresholds, trainGames);
      console.log(
        `   Generation ${generation}: Best fitness = ${currentBest.fitness.toFixed(4)} ` +
        `(Overall: ${(fitnessDetails.overallAccuracy * 100).toFixed(1)}%, ` +
        `High: ${(fitnessDetails.highConfidenceAccuracy * 100).toFixed(1)}%, ` +
        `Medium: ${(fitnessDetails.mediumConfidenceAccuracy * 100).toFixed(1)}%, ` +
        `Low: ${(fitnessDetails.lowConfidenceAccuracy * 100).toFixed(1)}%)`
      );
    }
    
    // Early stopping if converged
    if (convergenceCount >= convergenceThreshold) {
      console.log(`   Early stopping at generation ${generation} (no improvement for ${convergenceThreshold} generations)`);
      break;
    }
  }
  
  // Final optimization of thresholds for best weights
  const finalThresholds = optimizeThresholds(bestWeights, trainGames);
  const finalFitness = calculateFitness(bestWeights, finalThresholds, trainGames);
  
  console.log(`✅ Optimization complete!`);
  console.log(`   Final fitness: ${calculateCompositeFitness(finalFitness).toFixed(4)}`);
  console.log(`   Overall accuracy: ${(finalFitness.overallAccuracy * 100).toFixed(1)}%`);
  console.log(`   High confidence: ${(finalFitness.highConfidenceAccuracy * 100).toFixed(1)}% (${finalFitness.highConfidenceCount} games)`);
  console.log(`   Medium confidence: ${(finalFitness.mediumConfidenceAccuracy * 100).toFixed(1)}% (${finalFitness.mediumConfidenceCount} games)`);
  console.log(`   Low confidence: ${(finalFitness.lowConfidenceAccuracy * 100).toFixed(1)}% (${finalFitness.lowConfidenceCount} games)`);
  
  return {
    weights: bestWeights,
    confidenceThresholds: finalThresholds,
    fitness: calculateCompositeFitness(finalFitness),
  };
}




