---
todos:
  - id: extract_matching_logic
    content: Extract core matching logic from analyze-historical-over-under into lib/historical-game-matcher.ts as reusable function with full contextual data extraction
    status: pending
  - id: enhance_injury_data
    content: Research ESPN API for historical injury data and add extractInjuryData function (or placeholder structure if not available)
    status: pending
  - id: create_stats_service
    content: Create gameMatchingStatsService in firebase-service.ts with methods to save/retrieve matching statistics and full matched game data
    status: pending
  - id: create_batch_endpoint
    content: Create app/api/analyze-all-historical-games/route.ts endpoint that iterates through all weeks/years (2021-2025) and stores results
    status: pending
  - id: add_rate_limiting
    content: Add rate limiting, error handling, and resume capability to batch endpoint with progress tracking
    status: pending
  - id: refactor_existing_endpoint
    content: Refactor analyze-historical-over-under to use extracted matching logic from historical-game-matcher
    status: pending
  - id: create_summary_endpoint
    content: Create app/api/game-matching-summary/route.ts to aggregate and return overall matching statistics across all years
    status: pending
  - id: ensure_full_context_storage
    content: Ensure all matched games are stored with complete contextual data (weather, venue, records, performance, rest days, injuries) in Firebase
    status: pending
  - id: prepare_predictive_structure
    content: Add prediction and modelValidation placeholder fields to matched game data structure for future predictive modeling
    status: pending
---

# Comprehensive Historical Game Matching Analysis

## Overview
Build a system to analyze and match all regular season NFL games from 2021 to present between ESPN and Odds API, storing comprehensive matching statistics and full contextual data in Firebase. The system must be prepared for predictive modeling with confidence tracking.

## Architecture

The system will:
1. Iterate through all regular season weeks (1-18) for years 2021-2025
2. Reuse existing matching logic from `analyze-historical-over-under` route
3. Store comprehensive matching statistics per week/year in Firebase
4. Store full contextual data for all matched games (weather, venue, records, performance metrics, injuries)
5. Prepare data structure for predictive modeling with confidence levels
6. Handle API rate limiting and allow resumable execution

## Implementation Details

### 1. Create Batch Analysis API Endpoint
**File**: `app/api/analyze-all-historical-games/route.ts`

- Accept parameters: `startYear` (default 2021), `endYear` (default current year), `startWeek` (default 1), `endWeek` (default 18), `resumeFrom` (optional: `{year, week}`)
- Iterate through all week/year combinations
- For each week/year:
  - Call extracted matching logic
  - Collect matching statistics with full contextual data
  - Store results in Firebase
- Return progress and summary statistics
- Handle errors gracefully and allow resuming from last successful week
- Add rate limiting (1-2 second delays between weeks)

### 2. Extract Core Matching Logic
**File**: `lib/historical-game-matcher.ts` (new)

Extract the core matching logic from `app/api/analyze-historical-over-under/route.ts` into a reusable function:
- `matchGamesForWeek(week: number, year: number): Promise<MatchingResult>`
- Returns: matched games with full context, unmatched ESPN games, unmatched Odds API games, summary statistics
- Handles year filtering, Thursday game cross-week matching, team name normalization
- Includes all contextual data extraction (weather, venue, timing, records, performance metrics, rest days)

### 3. Enhance Contextual Data Extraction

**Injury Data** (currently missing):
- Add `extractInjuryData(competition: any, espnEventId: string)` function
- Research ESPN API endpoints for injury data (may require separate API call)
- Store as: `{ awayTeamInjuries: string[], homeTeamInjuries: string[], keyPlayers: string[], notes?: string }`
- If not available historically, store placeholder structure for future integration

**Ensure All Contextual Data is Captured**:
- Venue: name, city, state, isIndoor, isDome
- Weather: temperature, condition, windSpeed, windDirection, humidity, precipitation
- Game Timing: timeSlot (thursday/monday/sunday_early/etc), isInternational
- Team Records: wins, losses, ties, winPercentage, conferenceRecord, divisionRecord, playoffStatus
- Game Importance: playoffImplications, divisionRace, byeWeekRace, eliminationGame, notes
- Rest Days: awayTeam rest days, homeTeam rest days, bye week status
- Team Performance: rolling averages (1-6 games), season averages, weighted averages with decay factor
- Combined Metrics: expectedTotal_last4Games, expectedTotal_seasonAvg, expectedTotal_weighted

### 4. Create Matching Statistics Service
**File**: `lib/firebase-service.ts` (extend)

Add new service methods:
- `gameMatchingStatsService.saveMatchingStats(year, week, stats)` - Store per-week matching statistics
- `gameMatchingStatsService.getMatchingStats(year, week)` - Retrieve stored stats
- `gameMatchingStatsService.saveMatchedGames(year, week, matchedGames)` - Store full matched game data with all context
- `gameMatchingStatsService.getOverallStats(startYear, endYear)` - Aggregate statistics across years

**Firebase Collections**:
1. `game_matching_stats` - Per-week summary statistics
   - Document ID: `{year}-week-{week}`
   - Fields: `year`, `week`, `totalEspnGames`, `totalOddsGames`, `matchedGames`, `unmatchedEspnGames`, `unmatchedOddsGames`, `matchRate`, `analyzedAt`

2. `historical_matched_games` - Full game data with all context
   - Document ID: `{gameId}` (MD5 hash)
   - Fields: All contextual data, game results, performance metrics, ready for predictive modeling

### 5. Enhanced Matching Statistics Structure

```typescript
interface MatchingStats {
  year: number;
  week: number;
  totalEspnGames: number;
  totalOddsGames: number;
  matchedGames: number;
  unmatchedEspnGames: number;
  unmatchedOddsGames: number;
  matchRate: number; // matchedGames / totalEspnGames
  unmatchedEspnDetails: Array<{
    gameId: string;
    awayTeam: string;
    homeTeam: string;
    gameTime: string;
    matchFailureReason: string;
    closestMatch?: any;
    timeSlot: string;
  }>;
  unmatchedOddsDetails: Array<{
    oddsApiId: string;
    awayTeam: string;
    homeTeam: string;
    commenceTime: string;
    isInWeek: boolean;
    daysFromWeekStart: number;
  }>;
  analyzedAt: Timestamp;
}
```

### 6. Full Matched Game Data Structure (for Predictive Modeling)

```typescript
interface MatchedGameData {
  // Core identifiers
  gameId: string;
  readableId: string;
  espnId: string;
  oddsApiId: string;
  year: number;
  week: number;
  
  // Teams and timing
  awayTeam: string;
  homeTeam: string;
  gameTime: string;
  
  // Results
  espnData: {
    awayScore: number;
    homeScore: number;
    totalScore: number;
  };
  historicalOdds: {
    overUnder: number;
    overUnderOdds: number;
    bookmaker: string;
    snapshotTimestamp: string;
  };
  result: {
    wentOver: boolean;
    wentUnder: boolean;
    margin: number;
    isPush: boolean;
  };
  
  // Full contextual data
  context: {
    // Venue & Weather
    venue: {
      name: string;
      city: string;
      state?: string;
      isIndoor: boolean;
      isDome: boolean;
    };
    weather?: {
      temperature?: number;
      condition?: string;
      windSpeed?: number;
      windDirection?: string;
      humidity?: number;
      precipitation?: 'None' | 'Rain' | 'Snow' | 'Other';
    };
    
    // Game timing
    timeSlot: 'thursday' | 'sunday_early' | 'sunday_afternoon' | 'sunday_night' | 'monday' | 'saturday';
    isInternational: boolean;
    
    // Team records
    awayTeamRecord: {
      wins: number;
      losses: number;
      ties: number;
      winPercentage: number;
      conferenceRecord?: string;
      divisionRecord?: string;
      playoffStatus: 'in_contention' | 'clinched_playoffs' | 'clinched_division' | 'clinched_bye' | 'eliminated' | 'meaningless';
    };
    homeTeamRecord: {
      wins: number;
      losses: number;
      ties: number;
      winPercentage: number;
      conferenceRecord?: string;
      divisionRecord?: string;
      playoffStatus: 'in_contention' | 'clinched_playoffs' | 'clinched_division' | 'clinched_bye' | 'eliminated' | 'meaningless';
    };
    
    // Game importance
    gameImportance: {
      playoffImplications: boolean;
      divisionRace: boolean;
      byeWeekRace: boolean;
      eliminationGame: boolean;
      notes?: string;
    };
    
    // Rest days
    restDays: {
      awayTeam: number;
      homeTeam: number;
    };
    byeWeek: {
      awayTeamHadBye: boolean;
      homeTeamHadBye: boolean;
    };
    
    // Team performance metrics
    teamPerformance: {
      awayTeam: {
        recentGames: Array<{
          week: number;
          opponent: string;
          pointsScored: number;
          pointsAllowed: number;
          isHome: boolean;
          daysAgo: number;
        }>;
        rollingAverages: {
          last1Game: { pointsScored: number; pointsAllowed: number };
          last2Games: { pointsScored: number; pointsAllowed: number };
          last3Games: { pointsScored: number; pointsAllowed: number };
          last4Games: { pointsScored: number; pointsAllowed: number };
          last5Games: { pointsScored: number; pointsAllowed: number };
          last6Games: { pointsScored: number; pointsAllowed: number };
        };
        seasonAverages: {
          gamesPlayed: number;
          pointsScored: number;
          pointsAllowed: number;
          pointsScoredPerGame: number;
          pointsAllowedPerGame: number;
        };
        weightedAverages: {
          decayFactor: number;
          pointsScored: number;
          pointsAllowed: number;
        };
      };
      homeTeam: {
        // Same structure as awayTeam
      };
      combinedMetrics: {
        expectedTotal_last4Games: number;
        expectedTotal_seasonAvg: number;
        expectedTotal_weighted: number;
      };
    };
    
    // Injuries (if available)
    injuries?: {
      awayTeamInjuries?: string[];
      homeTeamInjuries?: string[];
      keyPlayers?: string[];
      notes?: string;
    };
  };
  
  // Predictive modeling fields (to be populated later)
  prediction?: {
    predictedTotal: number;
    confidence: 'high' | 'medium' | 'low';
    confidenceScore: number; // 0-1, based on margin between predicted and O/U line
    factors: {
      last4GamesWeight?: number;
      seasonAvgWeight?: number;
      weightedAvgWeight?: number;
      weatherImpact?: number;
      playoffImplicationsWeight?: number;
      restDaysWeight?: number;
      // ... other weighted factors
    };
  };
  
  // Model validation (to be populated during backwards testing)
  modelValidation?: {
    predictionCorrect: boolean; // Did the model predict correctly?
    actualResult: 'over' | 'under' | 'push';
    predictedResult: 'over' | 'under' | 'push';
    margin: number; // Difference between predicted and actual
  };
}
```

### 7. Batch Processing Features

- **Progress Tracking**: Log progress after each week, store last completed week/year in Firebase
- **Rate Limiting**: Add delays between API calls (1-2 seconds) to respect rate limits
- **Error Handling**: Continue processing even if individual weeks fail, log errors with details
- **Resume Capability**: Allow resuming from a specific week/year (stored in Firebase)
- **Incremental Updates**: Update Firebase as each week completes (not just at end)
- **Year Validation**: Ensure all games are filtered by requested year (both ESPN and Odds API)

### 8. Summary Statistics Endpoint
**File**: `app/api/game-matching-summary/route.ts` (new)

- Query Firebase for all stored matching statistics
- Aggregate across years/weeks
- Return overall match rates, trends over time, common failure reasons
- Show unmatched games by failure reason type
- Provide counts: total games analyzed, total matched, overall match rate

### 9. Prepare for Predictive Modeling

**Data Structure Preparation**:
- Store all matched games with full context in `historical_matched_games` collection
- Each game document includes all contextual data needed for modeling
- Add placeholder fields for `prediction` and `modelValidation` that will be populated later

**Future Model Requirements** (structure ready, implementation later):
- Model will use weighted factors:
  - Last N games average (configurable N: 1-6)
  - Season average
  - Weighted average with decay factor
  - Weather impact
  - Playoff implications
  - Rest days
  - Time slot (Thursday/Monday impact)
  - International game impact
- Confidence calculation based on margin between predicted total and O/U line
- Track model performance by confidence level (high/medium/low)

## Data Flow

```
Batch Analysis Endpoint
  ↓
For each year (2021-2025)
  ↓
  For each week (1-18)
    ↓
    Extract matching logic
      ↓
      Fetch ESPN data (with year filtering)
      ↓
      Fetch Odds API data (with year filtering + adjacent weeks for Thursday)
      ↓
      Match games (with Thursday cross-week logic)
      ↓
      Extract full contextual data:
        - Weather & Venue
        - Game Timing
        - Team Records & Playoff Status
        - Game Importance
        - Rest Days & Bye Weeks
        - Team Performance Metrics (rolling, season, weighted)
        - Injuries (if available)
      ↓
      Calculate statistics
      ↓
      Store in Firebase:
        - Per-week summary stats
        - Full matched game data with all context
    ↓
  Continue to next week
↓
Return overall summary
```

## Key Considerations

1. **API Rate Limits**: Add delays between requests (1-2 seconds between weeks)
2. **Error Recovery**: If a week fails, log error and continue to next week
3. **Year Validation**: Ensure ESPN and Odds API games are filtered by requested year
4. **Thursday Games**: Continue using cross-week matching for Thursday games
5. **Regular Season Only**: Only process weeks 1-18 (skip playoffs)
6. **Incremental Storage**: Store results as each week completes
7. **Full Context Storage**: Store complete contextual data for all matched games (not just summaries)
8. **Injury Data**: Research and implement if available historically, otherwise store placeholder structure
9. **Predictive Modeling Prep**: Data structure must support future model training and validation

## Files to Create/Modify

1. **New Files**:
   - `app/api/analyze-all-historical-games/route.ts` - Batch analysis endpoint
   - `lib/historical-game-matcher.ts` - Extracted matching logic with full context extraction
   - `app/api/game-matching-summary/route.ts` - Summary statistics endpoint

2. **Modified Files**:
   - `lib/firebase-service.ts` - Add `gameMatchingStatsService` with methods for stats and full game data storage
   - `app/api/analyze-historical-over-under/route.ts` - Refactor to use extracted matching logic
   - Add injury data extraction function (research ESPN API for historical injury data availability)

## Success Criteria

- All regular season weeks from 2021-2025 are analyzed
- Matching statistics stored in Firebase for each week
- Full contextual data stored for all matched games
- Unmatched games catalogued with failure reasons
- Overall match rate calculated and stored
- System can resume from any point if interrupted
- Data structure ready for predictive modeling with confidence tracking
- All requested contextual data captured (weather, venue, timing, records, importance, rest days, performance metrics, injuries if available)

