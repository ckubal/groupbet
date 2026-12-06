# Prediction Error Analysis

## Key Findings

### 1. Scoring Trends Across Seasons

| Season | Avg Actual Points | Avg Over/Under Line | Avg Predicted | Trend |
|--------|------------------|---------------------|---------------|-------|
| 2023 | 43.5 | 43.4 | 42.2 | Baseline |
| 2024 | 45.8 | 44.7 | 44.0 | +2.3 from 2023 |
| 2025 | 46.5 | 45.6 | 43.9 | +3.0 from 2023, +0.7 from 2024 |

**Finding**: Scoring has been increasing year-over-year. 2025 is the highest scoring season.

### 2. Systematic Under-Prediction

All seasons show **negative mean error**, meaning we consistently **under-predict** totals:

| Season | Mean Error | MAE | RMSE | Over-Pred % | Under-Pred % |
|--------|-----------|-----|------|-------------|--------------|
| 2023 | -1.3 | 12.2 | 15.5 | 50.7% | 48.9% |
| 2024 | -1.8 | 11.6 | 15.0 | 47.1% | 52.9% |
| 2025 | **-2.6** | 12.8 | 15.8 | 42.3% | **56.4%** |

**Finding**: 
- We systematically under-predict by 1.3-2.6 points
- 2025 has the worst under-prediction (-2.6 points)
- 2025 has the highest percentage of under-predictions (56.4%)

### 3. Why 2025 Performs Poorly

**Root Cause**: 2025 is the highest scoring season (46.5 avg), but:
- We predict 43.9 (2.6 points too low)
- Betting lines are also low (45.6 vs 46.5 actual)
- This creates a systematic bias that hurts betting performance

**Explanation**: 
- The model was trained on 2023-2024 data (43.5-45.8 avg scoring)
- 2025 has higher scoring (46.5 avg), but model hasn't adapted
- Both our model and betting lines underestimate 2025 scoring

### 4. Betting Lines vs Actual

| Season | Line vs Actual | Finding |
|--------|---------------|---------|
| 2023 | -0.2 | Lines slightly lower than actual |
| 2024 | -1.2 | Lines significantly lower than actual |
| 2025 | -0.8 | Lines lower than actual |

**Finding**: Betting lines are consistently lower than actual scores across all seasons, suggesting bookmakers also underestimate scoring.

## Optimization Approaches

### Betting-Optimized (Maximize Win Rate)
- **Training**: Optimize for betting win rate
- **Optimal Weights**:
  - Last 3 Games: [1,1,1] (Equal)
  - Playoff Implications: 1.5
  - Weather: 0
  - Home/Away: 0
- **Performance**: 54.7% win rate on training data
- **Focus**: Getting the over/under bet right, not exact point total

### Accuracy-Optimized (Minimize Error)
- **Training**: Optimize for prediction accuracy (minimize MAE/RMSE)
- **Optimal Weights**:
  - Last 3 Games: [1,1,1] (Equal)
  - Time Slot: 0.5
  - Weather: 1.5
  - Playoff Implications: 0
  - Home/Away: 0
- **Performance**: 
  - MAE: 11.2
  - RMSE: 14.4
  - Mean Error: -0.5 (much better bias correction)
  - Win Rate: 54.3% (slightly lower)
- **Focus**: Getting the exact point total right, betting performance is secondary

### Key Differences

1. **Bias Correction**: Accuracy-optimized reduces mean error from -1.3 to -0.5
2. **Factor Selection**: 
   - Betting-optimized: Playoff implications matter
   - Accuracy-optimized: Weather and time slot matter
3. **Betting Performance**: Similar (54.3% vs 54.7%), suggesting both approaches are valid

## Recommendations

1. **Add Season Adjustment**: Since scoring trends upward, add a season/year adjustment factor
2. **Bias Correction**: Add a constant adjustment (+1.5 to +2.0 points) to account for systematic under-prediction
3. **Consider Both Approaches**: 
   - Use accuracy-optimized for getting exact totals right
   - Use betting-optimized for maximizing bet win rate
4. **Monitor Scoring Trends**: Track league-wide scoring averages to detect shifts
5. **2025 Specific**: Consider adding a 2025 adjustment factor (+2.0 to +2.5 points) to account for higher scoring

## Accuracy-Optimized vs Betting-Optimized Comparison

### Accuracy-Optimized Weights Performance

| Season | Mean Error | MAE | RMSE | Betting Win Rate |
|--------|-----------|-----|------|------------------|
| 2023 | -1.6 | 12.1 | 15.4 | 53.7% |
| 2024 | -2.1 | 11.5 | 14.9 | 55.6% |
| 2025 | -2.9 | 12.6 | 15.8 | 48.0% |

**Finding**: Accuracy-optimized weights still show systematic under-prediction, and actually perform worse on 2025 (-2.9 vs -2.6 with default weights).

### Betting-Optimized Weights Performance

| Season | Betting Win Rate | Improvement |
|--------|-----------------|-------------|
| 2023 | 55.6% | +0.7% |
| 2024 | 54.1% | -0.7% |
| 2025 | 47.1% | 0% |

## Root Cause Analysis: 2025 Performance

### The Problem
1. **2025 is highest scoring season**: 46.5 avg points (vs 43.5-45.8 in other seasons)
2. **Systematic under-prediction**: We predict 43.9, actual is 46.5 (-2.6 error)
3. **Betting lines also low**: 45.6 vs 46.5 actual (-0.9 error)
4. **Result**: Poor betting performance (47.1%) because both model and lines underestimate

### Why This Happens
- Model trained on 2023-2024 data (lower scoring: 43.5-45.8)
- 2025 has different scoring environment (higher: 46.5)
- No season/year adjustment factor in model
- Both our model and bookmakers haven't adapted to 2025's higher scoring

## Recommendations

### Immediate Fixes
1. **Add Bias Correction**: Add +1.5 to +2.5 points to all predictions to account for systematic under-prediction
2. **Season Adjustment Factor**: Add year-based adjustment (e.g., +0.5 points per year since 2023)
3. **2025 Specific Adjustment**: Add +2.0 to +2.5 points for 2025 predictions

### Long-Term Solutions
1. **Dynamic Scoring Baseline**: Track league-wide scoring average and adjust predictions accordingly
2. **Season-Specific Training**: Train separate models for different scoring environments
3. **Hybrid Approach**: Use accuracy-optimized for bias correction, betting-optimized for factor weights

## Next Steps

1. ✅ Test accuracy-optimized weights on 2023, 2024, 2025 - **COMPLETED**
2. Add season/year adjustment factor to model
3. Test bias correction (adding constant +1.5 to +2.5 points to predictions)
4. Compare accuracy-optimized vs betting-optimized on test seasons
5. Implement dynamic scoring baseline adjustment



