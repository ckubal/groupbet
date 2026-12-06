# Selective Betting Guide

## Overview

The selective betting tool allows you to choose which games to bet on based on confidence levels, improving your win rate by focusing on the most promising games.

## Key Findings

### 2025 Season Results

| Strategy | Games | Win Rate | Improvement |
|----------|-------|----------|-------------|
| **All Games** | 227 | 49.3% | Baseline |
| **High + Medium Only** | 64 | 51.6% | +2.3% |
| **High Only** | 29 | **55.2%** | **+5.9%** |

**Key Insight**: By betting only on high confidence games (when model and market strongly agree), you can achieve **55.2% win rate** on **12.8% of games** - a significant improvement over betting everything.

## API Endpoints

### 1. Selective Betting Predictions

**Endpoint**: `/api/selective-betting`

**Parameters**:
- `year` (default: 2025) - Season year
- `biasCorrection` (default: 3.0) - Bias correction points
- `confidenceStrategy` (default: very_tight) - Confidence strategy
- `minConfidence` (default: all) - Filter by confidence: `high`, `medium`, `low`, or `all`
- `includeResults` (default: false) - Include actual results if available

**Example**:
```
GET /api/selective-betting?year=2025&minConfidence=high&includeResults=false
```

**Response**:
```json
{
  "success": true,
  "year": 2025,
  "configuration": {
    "biasCorrection": 3.0,
    "confidenceStrategy": "very_tight",
    "minConfidence": "high"
  },
  "stats": {
    "total": 227,
    "filtered": 29,
    "byConfidence": {
      "high": 29,
      "medium": 35,
      "low": 163
    }
  },
  "predictions": [
    {
      "gameId": "...",
      "year": 2025,
      "week": 2,
      "awayTeam": "Chicago Bears",
      "homeTeam": "Detroit Lions",
      "overUnderLine": 48.5,
      "predictedTotal": 48.5,
      "margin": 0.0,
      "confidence": "high",
      "bet": "under",
      "result": null
    }
  ]
}
```

### 2. Selective Betting Summary

**Endpoint**: `/api/selective-betting-summary`

**Parameters**:
- `year` (default: 2025) - Season year
- `biasCorrection` (default: 3.0) - Bias correction points
- `confidenceStrategy` (default: very_tight) - Confidence strategy

**Example**:
```
GET /api/selective-betting-summary?year=2025
```

**Response**: Summary of win rates for different betting strategies

## Usage Examples

### Get High Confidence Games for Upcoming Week

```bash
curl "http://localhost:3000/api/selective-betting?year=2025&minConfidence=high&includeResults=false" | jq '.predictions[] | select(.week == 10) | {week, awayTeam, homeTeam, overUnderLine, predictedTotal, bet}'
```

### Compare Strategies

```bash
curl "http://localhost:3000/api/selective-betting-summary?year=2025"
```

### Get All Medium+High Confidence Games with Results

```bash
curl "http://localhost:3000/api/selective-betting?year=2025&minConfidence=medium&includeResults=true" | jq '.winRateStats'
```

## Confidence Strategies

### Very Tight (Recommended)
- **High**: margin <= 1 (model and market strongly agree)
- **Medium**: margin <= 2.5
- **Low**: margin > 2.5

**Best for**: Maximum win rate on high confidence bets (55.2% on 2025)

### Tight
- **High**: margin <= 1.5
- **Medium**: margin <= 3
- **Low**: margin > 3

### Traditional
- **High**: margin >= 7
- **Medium**: margin >= 3
- **Low**: margin < 3

**Note**: Traditional strategy is inverted - larger margins indicate disagreement, not confidence.

## Recommendations

### For Maximum Win Rate
1. **Bet only on High Confidence games** (margin <= 1)
   - 55.2% win rate on 12.8% of games
   - Best ROI for selective betting

### For Balanced Approach
1. **Bet on High + Medium Confidence games** (margin <= 2.5)
   - 51.6% win rate on 28.2% of games
   - More betting opportunities with still good win rate

### For Volume Betting
1. **Bet on all games** (if you must)
   - 49.3% win rate on 100% of games
   - Not recommended - better to be selective

## Implementation Tips

1. **Check predictions weekly**: Use the API to get predictions for upcoming games
2. **Filter by confidence**: Only bet on high or medium confidence games
3. **Track results**: Use `includeResults=true` to see how your selective strategy performs
4. **Adjust bias correction**: For 2025 use +3.0, for 2024 use +1.8, for 2023 use +1.3

## Example Workflow

1. **Monday**: Get predictions for upcoming week
   ```bash
   curl "http://localhost:3000/api/selective-betting?year=2025&minConfidence=high&includeResults=false" > predictions.json
   ```

2. **Review**: Filter by week and review high confidence games
   ```bash
   jq '.predictions[] | select(.week == 10)' predictions.json
   ```

3. **Bet**: Place bets only on high confidence games

4. **Track**: After games complete, check results
   ```bash
   curl "http://localhost:3000/api/selective-betting?year=2025&minConfidence=high&includeResults=true" | jq '.winRateStats'
   ```



