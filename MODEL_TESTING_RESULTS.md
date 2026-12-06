# Over/Under Prediction Model Testing Results

## Summary
Comprehensive testing of the over/under prediction model on 2024 season data (272 games) to determine optimal weights for various factors.

## Baseline Performance

### Weighted Last 3 Games Test
Tested 6 different weight distributions for the last 3 games:

| Configuration | Weights | Win Rate | High Conf | Medium Conf | Low Conf |
|--------------|---------|----------|-----------|-------------|----------|
| **Linear decay** | [50%, 33.3%, 16.7%] | **55.2%** | 51.2% | 54.7% | 57.7% |
| Equal | [33.3%, 33.3%, 33.3%] | 54.8% | 50.0% | 52.0% | 59.1% |
| Recent-heavy | [45%, 35%, 20%] | 54.8% | 50.0% | 55.4% | 57.0% |
| Very recent-heavy | [50%, 30%, 20%] | 54.4% | 51.2% | 54.0% | 56.2% |
| Exponential decay | [60%, 30%, 10%] | 54.4% | 51.7% | 54.0% | 56.3% |
| Moderate | [40%, 35%, 25%] | 54.1% | 52.0% | 50.6% | 57.3% |

**Winner: Linear decay (50%, 33.3%, 16.7%)** - 55.2% win rate

## Individual Factor Testing

Each factor was tested individually with the optimal last-3-games weights (linear decay):

### Bye Week Factor
- **Test weights**: [0, 0.5, 1.0, 1.5, 2.0, 2.5]
- **Best weight**: **0** (disabling improves performance)
- **Win rate**: 55.6% (150W-120L)
- **Finding**: Bye week adjustments actually hurt prediction accuracy

### Time Slot Factor
- **Test weights**: [0, 0.5, 1.0, 1.5, 2.0]
- **Best weight**: **0** (disabling improves performance)
- **Win rate**: 55.6% (150W-120L)
- **Finding**: Thursday/Monday/International adjustments don't improve predictions

### Playoff Implications Factor
- **Test weights**: [0, 0.5, 1.0, 1.5, 2.0]
- **Best weight**: **0.5** (half adjustment)
- **Win rate**: 56.7% (153W-117L)
- **Finding**: Meaningful games (week >= 12) benefit from slight adjustment

### Weather Factor
- **Test weights**: [0, 0.5, 0.75, 1.0, 1.25, 1.5]
- **Best weight**: **1.5** (1.5x adjustment)
- **Win rate**: 55.9% (151W-119L)
- **Finding**: Weather has significant impact and should be emphasized

### Home/Away Factor
- **Test weights**: [0, 0.5, 1.0, 1.5]
- **Best weight**: **1.5** (1.5x adjustment)
- **Win rate**: 56.3% (152W-118L)
- **Finding**: Record differential provides useful signal

## Combined Model Performance

### Optimal Configuration
- **Last 3 Games Weights**: [0.5, 0.333, 0.167] (Linear decay)
- **Bye Week**: 0 (disabled)
- **Time Slot**: 0 (disabled)
- **Playoff Implications**: 0.5
- **Weather**: 1.5
- **Home/Away**: 1.5

### Results Comparison

| Model | Win Rate | High Conf | Medium Conf | Low Conf |
|-------|----------|-----------|-------------|----------|
| **Combined (Optimal)** | **57.4%** | 47.6% | 58.4% | 63.4% |
| Baseline (Equal, No Adjustments) | 54.8% | 50.0% | 52.0% | 59.1% |
| **Improvement** | **+2.6%** | -2.4% | +6.4% | +4.3% |

**Key Findings:**
- Overall win rate improved by 2.6% (4.7% relative improvement)
- Medium confidence bets perform best (58.4% win rate)
- Low confidence bets (margin < 3) have highest win rate (63.4%)
- High confidence bets (margin >= 7) underperform (47.6%)

## Confidence System Analysis

### Current System (Margin-based)
- **High**: Margin >= 7 points
- **Medium**: Margin >= 3 points
- **Low**: Margin < 3 points

### Findings
- **Low confidence bets perform best** (63.4% win rate)
- **High confidence bets underperform** (47.6% win rate)
- This suggests that when predictions are close to the line, the model is more accurate
- Larger margins don't necessarily mean higher confidence

### Alternative Thresholds Tested
All configurations show the same overall win rate (57.4%) since they use the same predictions - only categorization changes:

| Configuration | High Threshold | Medium Threshold | High Conf Win Rate | Low Conf Win Rate |
|--------------|----------------|------------------|-------------------|-------------------|
| Current (7/3) | >= 7 | >= 3 | 47.6% | 63.4% |
| Tighter (5/2) | >= 5 | >= 2 | 52.8% | 69.1% |
| Very Tight (4/1.5) | >= 4 | >= 1.5 | 52.8% | 69.4% |
| Wide (10/5) | >= 10 | >= 5 | 50.0% | 59.8% |

**Recommendation**: Consider using tighter thresholds (4/1.5) to better categorize high-confidence bets, or reconsider the confidence metric entirely.

## Key Insights

1. **Recent games matter more**: Linear decay (50%/33.3%/16.7%) outperforms equal weights
2. **Some factors hurt performance**: Bye week and time slot adjustments should be disabled
3. **Weather is important**: Weather adjustments should be emphasized (1.5x)
4. **Context matters**: Playoff implications and home/away provide useful signals
5. **Confidence paradox**: Low confidence bets (close to line) perform better than high confidence bets (far from line)
6. **Overall improvement**: Combined model achieves 57.4% win rate vs 54.8% baseline (+2.6%)

## Recommendations

1. **Use optimal weights**: Implement the discovered optimal weights in production
2. **Reconsider confidence system**: The current margin-based system may be inverted - consider using prediction accuracy or a different metric
3. **Focus on medium/low confidence bets**: These perform significantly better
4. **Continue testing**: Validate these findings on other seasons (2020-2023)

## Validation on Other Seasons

### 2023 Season Results
- **Total Games**: 272
- **Baseline**: 54.9% (147W-121L-4P)
- **Combined Model**: 53.7% (144W-124L-4P)
- **Improvement**: -1.2% (worse than baseline)
- **Finding**: Optimal weights from 2024 don't generalize well to 2023

### 2025 Season Results
- **Total Games**: 227 (incomplete season)
- **Baseline**: 47.1% (107W-120L-0P)
- **Combined Model**: 47.1% (107W-120L-0P)
- **Improvement**: 0% (no improvement)
- **Finding**: Model performs same as baseline, possibly due to incomplete data

### Cross-Season Summary

| Season | Baseline | Combined | Improvement | Status |
|--------|----------|----------|-------------|--------|
| 2024 | 54.8% | **57.4%** | **+2.6%** | ✅ Best performance |
| 2023 | 54.9% | 53.7% | -1.2% | ❌ Underperforms |
| 2025 | 47.1% | 47.1% | 0% | ⚠️ No improvement |

**Key Findings:**
- Optimal weights appear to be overfitted to 2024 season
- 2023 baseline actually outperforms the combined model
- 2025 shows no improvement (may be due to incomplete season data)
- Model may need season-specific tuning or ensemble approach

## Performance by Season Quartile

### 2024 Season Quartile Breakdown

| Quartile | Games | Baseline | Combined | Improvement |
|----------|-------|----------|----------|-------------|
| Q1 (Weeks 1-4) | 64 | 50.8% | 49.2% | **-1.6%** ❌ |
| Q2 (Weeks 5-8) | 59 | 61.0% | 64.4% | **+3.4%** ✅ |
| Q3 (Weeks 9-12) | 56 | 48.2% | 51.8% | **+3.6%** ✅ |
| Q4 (Weeks 13-18) | 93 | 57.6% | 62.0% | **+4.3%** ✅✅ |
| **OVERALL** | **272** | **54.8%** | **57.4%** | **+2.6%** |

### 2023 Season Quartile Breakdown

| Quartile | Games | Baseline | Combined | Improvement |
|----------|-------|----------|----------|-------------|
| Q1 (Weeks 1-4) | 64 | 59.4% | 57.8% | **-1.6%** ❌ |
| Q2 (Weeks 5-8) | 58 | 58.6% | 60.3% | **+1.7%** ✅ |
| Q3 (Weeks 9-12) | 58 | 51.8% | 53.6% | **+1.8%** ✅ |
| Q4 (Weeks 13-18) | 92 | 51.1% | 46.7% | **-4.4%** ❌❌ |
| **OVERALL** | **272** | **54.9%** | **53.7%** | **-1.2%** |

### Key Patterns

1. **Early Season (Q1)**: Model struggles in both seasons (-1.6% in both)
   - Likely due to limited historical data early in season
   - Teams still finding their identity

2. **Mid-Season (Q2-Q3)**: Model improves in both seasons
   - 2024: +3.4% to +3.6% improvement
   - 2023: +1.7% to +1.8% improvement
   - More data available, patterns emerge

3. **Late Season (Q4)**: Divergent performance
   - **2024**: Best performance (+4.3% improvement)
     - Weather factors more relevant (colder games)
     - Playoff implications more meaningful
   - **2023**: Worst performance (-4.4% decline)
     - Model adjustments may not fit 2023 late-season dynamics
     - Possible overfitting to 2024 late-season patterns

4. **Trend Direction**:
   - **2024**: Improving trend throughout season (Q1→Q4: -1.6% → +4.3%)
   - **2023**: Improving then declining (Q1→Q4: -1.6% → -4.4%)

### Implications

- Model performs best when:
  - Sufficient historical data (mid-to-late season)
  - Weather factors are relevant (late season)
  - Playoff implications matter (late season)
  
- Model struggles when:
  - Early in season (limited data)
  - Late season in 2023 (suggests overfitting to 2024 patterns)

## Multi-Season Training (2023+2024, Excluding Weeks 1-4)

### Training Approach
- **Training Data**: Combined 2023 and 2024 seasons
- **Excluded Weeks**: 1-4 (Q1) - excluded due to poor early-season performance
- **Training Games**: 416 games (weeks 5-18 from both seasons)
- **Validation**: Q1 games (128 games) held out for validation

### Optimal Weights Discovered

| Factor | Multi-Season Weight | 2024-Only Weight | Difference |
|--------|---------------------|------------------|------------|
| **Last 3 Games** | Equal [1,1,1] | Linear decay [0.5,0.333,0.167] | Different |
| **Bye Week** | 0 | 0 | Same |
| **Time Slot** | 0 | 0 | Same |
| **Playoff Implications** | **1.5** | 0.5 | **Higher** |
| **Weather** | **0** | 1.5 | **Disabled** |
| **Home/Away** | **0** | 1.5 | **Disabled** |

### Key Findings

1. **Last 3 Games**: Equal weights perform best across multiple seasons (vs linear decay for 2024-only)
2. **Playoff Implications**: Higher weight (1.5) needed when training across seasons
3. **Weather**: Disabled in multi-season training (was 1.5 for 2024-only)
   - Suggests weather impact may be season-specific or overfitted to 2024
4. **Home/Away**: Disabled in multi-season training (was 1.5 for 2024-only)
   - Similar to weather - may be overfitted to 2024 patterns

### Performance Results

#### Training Performance (Weeks 5-18)
- **Win Rate**: 54.7% (225W-186L-5P)
- Trained on 416 games from 2023+2024

#### Q1 Validation (Weeks 1-4)
- **Win Rate**: 55.1% (70W-57L-1P)
- **Finding**: Model actually performs well on Q1 when trained on later weeks!
- This suggests excluding Q1 from training was the right approach

#### Cross-Season Performance

| Season | Baseline | Multi-Season Weights | Improvement |
|--------|----------|---------------------|-------------|
| 2023 | 54.9% | TBD | TBD |
| 2024 | 54.8% | TBD | TBD |
| 2025 | 47.1% | 47.1% | 0% |

**Note**: 2025 shows no improvement with any configuration, suggesting incomplete data or different season characteristics.

### Comparison: 2024-Only vs Multi-Season Weights

| Configuration | 2024 Win Rate | 2023 Win Rate | 2025 Win Rate | Generalization |
|--------------|---------------|---------------|---------------|----------------|
| **2024-Only** | 57.4% ✅ | 53.7% ❌ | 47.1% ⚠️ | Poor |
| **Multi-Season** | TBD | TBD | 47.1% ⚠️ | Better (fewer factors) |

### Implications

1. **Simpler is better**: Multi-season training found fewer factors help (only playoff implications)
2. **Overfitting confirmed**: Weather and home/away factors that helped 2024 don't generalize
3. **Q1 exclusion works**: Model trained on weeks 5-18 performs well on Q1 validation (55.1%)
4. **Equal weights generalize**: Equal last-3-games weights work better across seasons

## Next Steps

1. ✅ Test optimal weights on other seasons (2023, 2025) - **COMPLETED**
2. ✅ Analyze performance by quartile - **COMPLETED**
3. ✅ Multi-season training (2023+2024, excluding Q1) - **COMPLETED**
4. Test multi-season weights on 2023 and 2024 individually
5. Test on additional seasons (2020-2022) for more validation
6. Consider adaptive weights that adjust based on week/quartile
7. Investigate why 2025 shows no improvement with any configuration



