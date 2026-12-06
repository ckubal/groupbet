# Weekly Betting Performance Analysis (Weeks 12-18, 2025)

## Summary

Analysis of selective betting strategy performance from Week 12 through Week 18 of the 2025 NFL season.

## Configuration

- **Year**: 2025
- **Bias Correction**: +3.0 points
- **Confidence Strategy**: Very Tight
- **Weeks Analyzed**: 12-18

## Results by Strategy

### High Confidence Only (Margin <= 1)

| Week | Games | Bets | Wins | Losses | Win Rate |
|------|-------|------|------|--------|----------|
| 12   | 1     | 1    | 1    | 0      | 100%     |
| 13   | 2     | 2    | 0    | 2      | 0%       |
| 14   | 4     | 4    | 2    | 2      | 50%      |
| 15   | 5     | 5    | 3    | 2      | 60%      |
| 16   | 0     | 0    | 0    | 0      | N/A      |
| 17   | 0     | 0    | 0    | 0      | N/A      |
| 18   | 0     | 0    | 0    | 0      | N/A      |
| **TOTAL** | **12** | **12** | **6** | **6** | **50.0%** |

### High + Medium Confidence (Margin <= 2.5)

| Week | Games | Bets | Wins | Losses | Win Rate |
|------|-------|------|------|--------|----------|
| 12   | 2     | 2    | 2    | 0      | 100%     |
| 13   | 3     | 3    | 1    | 2      | 33.3%    |
| 14   | 6     | 6    | 3    | 3      | 50%      |
| 15   | 8     | 8    | 5    | 3      | 62.5%    |
| 16   | 2     | 2    | 1    | 1      | 50%      |
| 17   | 3     | 3    | 1    | 2      | 33.3%    |
| 18   | 3     | 3    | 2    | 1      | 66.7%    |
| **TOTAL** | **27** | **27** | **15** | **12** | **55.6%** |

## Key Findings

1. **High+Medium Strategy Performed Better**: 55.6% win rate vs 50.0% for high only
2. **More Opportunities**: 27 games vs 12 games (2.25x more betting opportunities)
3. **Week 13 was tough**: Both strategies struggled (0% and 33.3% respectively)
4. **Week 15 was best**: 60% (high only) and 62.5% (high+medium)
5. **Late season scarcity**: Weeks 16-18 had fewer high confidence games

## Detailed Game-by-Game Results

### Week 12 (High Confidence Only)
- ✅ **New York Giants @ Detroit Lions**: Line 49.5, Pred 50, Bet OVER, Won (Actual: 61)

### Week 13 (High Confidence Only)
- ❌ **Cincinnati Bengals @ Baltimore Ravens**: Line 50.5, Pred 51.3, Bet OVER, Lost (Actual: 46)
- ❌ **Los Angeles Rams @ Carolina Panthers**: Line 45.5, Pred 44.7, Bet UNDER, Lost (Actual: 59)

### Week 14 (High Confidence Only)
- ❌ **Chicago Bears @ Green Bay Packers**: Line 46.5, Pred 45.7, Bet UNDER, Lost (Actual: 49)
- ❌ **New Orleans Saints @ Tampa Bay Buccaneers**: Line 43.5, Pred 43.2, Bet UNDER, Lost (Actual: 44)
- ✅ **Houston Texans @ Kansas City Chiefs**: Line 43.5, Pred 43.2, Bet UNDER, Won (Actual: 30)
- ✅ **Seattle Seahawks @ Atlanta Falcons**: Line 44.5, Pred 45.2, Bet OVER, Won (Actual: 46)

### Week 15 (High Confidence Only)
- ❌ **Los Angeles Chargers @ Kansas City Chiefs**: Line 44.5, Pred 44.7, Bet OVER, Lost (Actual: 29)
- ✅ **Buffalo Bills @ New England Patriots**: Line 48.5, Pred 48.7, Bet OVER, Won (Actual: 66)
- ✅ **Miami Dolphins @ Pittsburgh Steelers**: Line 43.5, Pred 43.5, Bet UNDER, Won (Actual: 43)
- ✅ **Washington Commanders @ New York Giants**: Line 47.5, Pred 47.8, Bet OVER, Won (Actual: 50)
- ❌ **Atlanta Falcons @ Tampa Bay Buccaneers**: Line 44.5, Pred 43.7, Bet UNDER, Lost (Actual: 57)

## Recommendations

### For Weeks 12-18 Performance:
1. **Use High+Medium Strategy**: 55.6% win rate is better than 50% for high only
2. **More opportunities**: 27 games provides better volume while maintaining quality
3. **Week 13 caution**: Both strategies struggled - consider being more selective that week

### For Future Weeks:
1. **Monitor weekly trends**: Some weeks have more high confidence games than others
2. **Adjust strategy by week**: If few high confidence games, expand to medium
3. **Track performance**: Continue monitoring to see if patterns emerge

## API Usage

To get weekly performance data:

```bash
# High confidence only
curl "http://localhost:3000/api/weekly-betting-performance?year=2025&startWeek=12&endWeek=18&minConfidence=high"

# High + Medium confidence
curl "http://localhost:3000/api/weekly-betting-performance?year=2025&startWeek=12&endWeek=18&minConfidence=medium"

# All games
curl "http://localhost:3000/api/weekly-betting-performance?year=2025&startWeek=12&endWeek=18&minConfidence=all"
```



