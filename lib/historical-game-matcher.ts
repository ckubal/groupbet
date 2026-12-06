/**
 * Historical Game Matcher
 * 
 * Extracted matching logic for historical NFL games between ESPN and Odds API.
 * Includes full contextual data extraction for predictive modeling.
 */

import { getNFLWeekBoundaries } from '@/lib/utils';
import { generateGameId, generateReadableGameId, doGamesMatch, normalizeTeamName } from '@/lib/game-id-generator';
import { getTimeSlot } from '@/lib/time-slot-utils';
import { espnApi } from '@/lib/espn-api';

// Helper function to extract weather data from ESPN competition
function extractWeatherData(competition: any): {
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
} {
  const venue = competition.venue || {};
  const venueData = {
    name: venue.fullName || 'Unknown',
    city: venue.address?.city || 'Unknown',
    state: venue.address?.state,
    isIndoor: venue.indoor || false,
    isDome: venue.dome || false,
  };

  const weatherData = competition.weather;
  if (!weatherData) {
    return { venue: venueData };
  }

  let precipitation: 'None' | 'Rain' | 'Snow' | 'Other' = 'None';
  if (weatherData.displayValue || weatherData.shortDisplayValue) {
    const condition = (weatherData.displayValue || weatherData.shortDisplayValue).toLowerCase();
    if (condition.includes('snow') || condition.includes('snowy')) {
      precipitation = 'Snow';
    } else if (condition.includes('rain') || condition.includes('rainy') || condition.includes('shower')) {
      precipitation = 'Rain';
    } else if (condition.includes('clear') || condition.includes('sunny')) {
      precipitation = 'None';
    } else {
      precipitation = 'Other';
    }
  }

  return {
    venue: venueData,
    weather: {
      temperature: weatherData.temperature,
      condition: weatherData.displayValue || weatherData.shortDisplayValue,
      windSpeed: weatherData.windSpeed,
      windDirection: weatherData.windDirection,
      humidity: weatherData.humidity,
      precipitation,
    },
  };
}

// Helper function to extract game timing
function extractGameTiming(gameTime: Date, competition: any): {
  timeSlot: 'thursday' | 'sunday_early' | 'sunday_afternoon' | 'sunday_night' | 'monday' | 'saturday';
  isInternational: boolean;
} {
  const timeSlot = getTimeSlot(gameTime, false);
  
  // Check for international games
  const venue = competition.venue || {};
  const venueName = (venue.fullName || '').toLowerCase();
  const venueCity = (venue.address?.city || '').toLowerCase();
  const isInternational = 
    venueName.includes('london') ||
    venueName.includes('tottenham') ||
    venueName.includes('wembley') ||
    venueName.includes('frankfurt') ||
    venueName.includes('munich') ||
    venueName.includes('germany') ||
    venueCity.includes('london') ||
    venueCity.includes('frankfurt') ||
    venueCity.includes('munich') ||
    (competition.notes && competition.notes.some((note: any) => 
      note.type === 'event' && (note.headline?.toLowerCase().includes('london') || 
      note.headline?.toLowerCase().includes('germany'))
    ));

  return {
    timeSlot: timeSlot as any,
    isInternational,
  };
}

// Helper function to extract team records
function extractTeamRecords(competitor: any, week: number, year: number): {
  wins: number;
  losses: number;
  ties: number;
  winPercentage: number;
  conferenceRecord?: string;
  divisionRecord?: string;
  playoffStatus: 'in_contention' | 'clinched_playoffs' | 'clinched_division' | 'clinched_bye' | 'eliminated' | 'meaningless';
} {
  const records = competitor.records || [];
  const totalRecord = records.find((r: any) => r.type === 'total') || records[0] || {};
  
  const wins = parseInt(totalRecord.summary?.split('-')[0] || '0');
  const losses = parseInt(totalRecord.summary?.split('-')[1] || '0');
  const ties = parseInt(totalRecord.summary?.split('-')[2] || '0') || 0;
  const totalGames = wins + losses + ties;
  const winPercentage = totalGames > 0 ? wins / totalGames : 0;

  // Find conference and division records
  const conferenceRecord = records.find((r: any) => r.type === 'vsconf')?.summary;
  const divisionRecord = records.find((r: any) => r.type === 'vsdiv')?.summary;

  // Determine playoff status
  let playoffStatus: 'in_contention' | 'clinched_playoffs' | 'clinched_division' | 'clinched_bye' | 'eliminated' | 'meaningless' = 'in_contention';
  
  if (week <= 10) {
    // Very early in season, almost everyone in contention
    if (wins === 0 && losses >= 8) {
      playoffStatus = 'eliminated'; // Mathematically eliminated
    } else {
      playoffStatus = 'in_contention';
    }
  } else if (week >= 15) {
    // Later in season, check for clinched/eliminated
    if (wins >= 11) {
      playoffStatus = 'clinched_playoffs';
    } else if (losses >= 8) {
      playoffStatus = 'eliminated';
    }
  }

  return {
    wins,
    losses,
    ties,
    winPercentage,
    conferenceRecord,
    divisionRecord,
    playoffStatus,
  };
}

// Helper function to determine game importance
function determineGameImportance(
  awayRecord: ReturnType<typeof extractTeamRecords>,
  homeRecord: ReturnType<typeof extractTeamRecords>,
  week: number
): {
  playoffImplications: boolean;
  hasNoPlayoffImplications: boolean; // NEW: True when BOTH teams have nothing to play for
  divisionRace: boolean;
  byeWeekRace: boolean;
  eliminationGame: boolean;
  notes?: string;
} {
  const bothInContention = 
    awayRecord.playoffStatus === 'in_contention' && 
    homeRecord.playoffStatus === 'in_contention';
  
  // Check if teams are eliminated, clinched, or meaningless
  const awayEliminated = awayRecord.playoffStatus === 'eliminated';
  const homeEliminated = homeRecord.playoffStatus === 'eliminated';
  const awayMeaningless = awayRecord.playoffStatus === 'meaningless';
  const homeMeaningless = homeRecord.playoffStatus === 'meaningless';
  
  // IMPORTANT: Distinguish between different levels of "clinched"
  // - clinched_playoffs: Clinched a playoff spot, but may still need division title, bye, or seeding
  // - clinched_division: Clinched division, but may still need bye or seeding
  // - clinched_bye: Clinched #1 seed and bye week - truly nothing left to play for (for themselves)
  const awayClinchedBye = awayRecord.playoffStatus === 'clinched_bye';
  const homeClinchedBye = homeRecord.playoffStatus === 'clinched_bye';
  
  // Game has NO playoff implications ONLY when:
  // 1. BOTH teams are eliminated (neither can make playoffs)
  // 2. BOTH teams have clinched bye week (both have #1 seed, nothing left to play for)
  // 3. BOTH teams are meaningless
  // 
  // NOTE: We do NOT flag games as "no implications" when:
  // - One team clinched_playoffs vs eliminated (clinched team may still need division/bye/seeding)
  // - One team clinched_division vs eliminated (clinched team may still need bye/seeding)
  // - One team clinched_bye vs eliminated (even if bye team has nothing to play for, 
  //   the game could affect other teams' playoff chances through tiebreakers, strength of schedule, etc.)
  const bothEliminated = awayEliminated && homeEliminated;
  const bothClinchedBye = awayClinchedBye && homeClinchedBye;
  const bothMeaningless = awayMeaningless && homeMeaningless;
  
  // Only flag as "no implications" when BOTH teams truly have nothing to play for
  const hasNoPlayoffImplications = bothEliminated || 
                                   bothClinchedBye || 
                                   bothMeaningless;
  
  // Game HAS playoff implications if at least one team is in contention
  const playoffImplications = !hasNoPlayoffImplications && (
    bothInContention || 
    awayRecord.playoffStatus === 'in_contention' || 
    homeRecord.playoffStatus === 'in_contention'
  );

  // Simplified logic - would need division info for accurate division race
  const divisionRace = false; // Would need to check if teams are in same division
  
  const byeWeekRace = week >= 15 && 
    (awayRecord.playoffStatus === 'clinched_playoffs' || homeRecord.playoffStatus === 'clinched_playoffs');
  
  const eliminationGame = week >= 12 && 
    (awayRecord.playoffStatus === 'in_contention' || homeRecord.playoffStatus === 'in_contention');

  let notes: string | undefined;
  if (hasNoPlayoffImplications) {
    if (bothEliminated) {
      notes = 'Both teams eliminated - no playoff implications';
    } else if (bothClinchedBye) {
      notes = 'Both teams clinched bye week (#1 seed) - no playoff implications';
    } else if (bothMeaningless) {
      notes = 'Both teams meaningless - no playoff implications';
    }
  } else if (week <= 10) {
    notes = 'Early season - most games have playoff implications';
  } else if (bothInContention) {
    notes = 'Both teams in playoff contention';
  } else {
    // Provide context about what teams are playing for
    const awayStatus = awayRecord.playoffStatus;
    const homeStatus = homeRecord.playoffStatus;
    if (awayStatus === 'clinched_playoffs' || awayStatus === 'clinched_division') {
      notes = `Away team has clinched playoff spot/division but may still be playing for bye week or seeding`;
    } else if (homeStatus === 'clinched_playoffs' || homeStatus === 'clinched_division') {
      notes = `Home team has clinched playoff spot/division but may still be playing for bye week or seeding`;
    }
  }

  return {
    playoffImplications,
    hasNoPlayoffImplications,
    divisionRace,
    byeWeekRace,
    eliminationGame,
    notes,
  };
}

// Helper function to calculate rest days
async function calculateRestDays(
  teamName: string,
  gameTime: Date,
  week: number,
  year: number
): Promise<{ restDays: number; hadByeWeek: boolean }> {
  try {
    // Fetch previous weeks to find last game
    for (let prevWeek = week - 1; prevWeek >= Math.max(1, week - 4); prevWeek--) {
      const scoreboard = await espnApi.getScoreboard(prevWeek, year);
      if (!scoreboard?.events) continue;

      for (const event of scoreboard.events) {
        const competition = event.competitions?.[0];
        if (!competition) continue;

        const homeCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'home');
        const awayCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'away');

        if (!homeCompetitor || !awayCompetitor) continue;

        const homeTeam = homeCompetitor.team.displayName;
        const awayTeam = awayCompetitor.team.displayName;

        // Check if this team played in this game
        if (homeTeam === teamName || awayTeam === teamName) {
          // Only count completed games
          if (competition.status?.type?.completed) {
            const lastGameTime = new Date(event.date);
            const restDays = Math.floor((gameTime.getTime() - lastGameTime.getTime()) / (1000 * 60 * 60 * 24));
            return { restDays, hadByeWeek: false };
          }
        }
      }
    }

    // If no previous game found, check if it's after a bye week
    if (week > 1) {
      const hadByeWeek = true; // Simplified - would need to check all previous weeks
      // Estimate rest days based on week
      const estimatedRestDays = (week - 1) * 7; // Rough estimate
      return { restDays: estimatedRestDays, hadByeWeek };
    }

    return { restDays: 7, hadByeWeek: false }; // Default to 7 days
  } catch (error) {
    console.warn(`⚠️ Error calculating rest days for ${teamName}:`, error);
    return { restDays: 7, hadByeWeek: false };
  }
}

// Helper function to calculate team performance metrics
async function calculateTeamPerformanceMetrics(
  teamName: string,
  gameTime: Date,
  week: number,
  year: number
): Promise<{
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
}> {
  const recentGames: Array<{
    week: number;
    opponent: string;
    pointsScored: number;
    pointsAllowed: number;
    isHome: boolean;
    daysAgo: number;
  }> = [];

  const seasonPointsScored: number[] = [];
  const seasonPointsAllowed: number[] = [];

  // Fetch last 6 games (going back through previous weeks)
  for (let prevWeek = week - 1; prevWeek >= Math.max(1, week - 10) && recentGames.length < 6; prevWeek--) {
    try {
      const scoreboard = await espnApi.getScoreboard(prevWeek, year);
      if (!scoreboard?.events) continue;

      for (const event of scoreboard.events) {
        const competition = event.competitions?.[0];
        if (!competition) continue;

        const homeCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'home');
        const awayCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'away');

        if (!homeCompetitor || !awayCompetitor) continue;

        const homeTeam = homeCompetitor.team.displayName;
        const awayTeam = awayCompetitor.team.displayName;
        const homeScore = parseInt(homeCompetitor.score || '0');
        const awayScore = parseInt(awayCompetitor.score || '0');

        // Only include completed games
        if (!competition.status?.type?.completed) continue;

        // Check if this team played in this game
        if (homeTeam === teamName) {
          const lastGameTime = new Date(event.date);
          const daysAgo = Math.floor((gameTime.getTime() - lastGameTime.getTime()) / (1000 * 60 * 60 * 24));
          
          recentGames.push({
            week: prevWeek,
            opponent: awayTeam,
            pointsScored: homeScore,
            pointsAllowed: awayScore,
            isHome: true,
            daysAgo,
          });

          seasonPointsScored.push(homeScore);
          seasonPointsAllowed.push(awayScore);
        } else if (awayTeam === teamName) {
          const lastGameTime = new Date(event.date);
          const daysAgo = Math.floor((gameTime.getTime() - lastGameTime.getTime()) / (1000 * 60 * 60 * 24));
          
          recentGames.push({
            week: prevWeek,
            opponent: homeTeam,
            pointsScored: awayScore,
            pointsAllowed: homeScore,
            isHome: false,
            daysAgo,
          });

          seasonPointsScored.push(awayScore);
          seasonPointsAllowed.push(homeScore);
        }

        if (recentGames.length >= 6) break;
      }
    } catch (error) {
      console.warn(`⚠️ Error fetching Week ${prevWeek} for ${teamName}:`, error);
    }
  }

  // Sort by most recent first
  recentGames.sort((a, b) => b.week - a.week || b.daysAgo - a.daysAgo);

  // Calculate rolling averages
  const calculateRollingAvg = (n: number) => {
    const games = recentGames.slice(0, n);
    if (games.length === 0) return { pointsScored: 0, pointsAllowed: 0 };
    
    const avgScored = games.reduce((sum, g) => sum + g.pointsScored, 0) / games.length;
    const avgAllowed = games.reduce((sum, g) => sum + g.pointsAllowed, 0) / games.length;
    return { pointsScored: avgScored, pointsAllowed: avgAllowed };
  };

  const rollingAverages = {
    last1Game: calculateRollingAvg(1),
    last2Games: calculateRollingAvg(2),
    last3Games: calculateRollingAvg(3),
    last4Games: calculateRollingAvg(4),
    last5Games: calculateRollingAvg(5),
    last6Games: calculateRollingAvg(6),
  };

  // Calculate season averages
  const gamesPlayed = seasonPointsScored.length;
  const seasonAverages = {
    gamesPlayed,
    pointsScored: seasonPointsScored.reduce((sum, p) => sum + p, 0),
    pointsAllowed: seasonPointsAllowed.reduce((sum, p) => sum + p, 0),
    pointsScoredPerGame: gamesPlayed > 0 
      ? seasonPointsScored.reduce((sum, p) => sum + p, 0) / gamesPlayed 
      : 0,
    pointsAllowedPerGame: gamesPlayed > 0
      ? seasonPointsAllowed.reduce((sum, p) => sum + p, 0) / gamesPlayed
      : 0,
  };

  // Calculate weighted averages with exponential decay (decayFactor = 0.8)
  const decayFactor = 0.8;
  let weightedScoredSum = 0;
  let weightedAllowedSum = 0;
  let weightSum = 0;

  recentGames.forEach((game, index) => {
    const weight = Math.pow(decayFactor, index);
    weightedScoredSum += game.pointsScored * weight;
    weightedAllowedSum += game.pointsAllowed * weight;
    weightSum += weight;
  });

  const weightedAverages = {
    decayFactor,
    pointsScored: weightSum > 0 ? weightedScoredSum / weightSum : 0,
    pointsAllowed: weightSum > 0 ? weightedAllowedSum / weightSum : 0,
  };

  return {
    recentGames,
    rollingAverages,
    seasonAverages,
    weightedAverages,
  };
}

// Helper function to extract injury data (placeholder - research ESPN API for historical availability)
async function extractInjuryData(competition: any, espnEventId: string): Promise<{
  awayTeamInjuries?: string[];
  homeTeamInjuries?: string[];
  keyPlayers?: string[];
  notes?: string;
}> {
  // TODO: Research ESPN API endpoints for historical injury data
  // For now, return placeholder structure
  // ESPN may have injury data in a separate endpoint or within the competition data
  // Check: competition.injuries, competition.athletes, or separate API call
  
  // Placeholder structure for future implementation
  return {
    awayTeamInjuries: [],
    homeTeamInjuries: [],
    keyPlayers: [],
    notes: 'Injury data not yet implemented. Research ESPN API for historical injury availability.',
  };
}

// Helper function to fetch historical odds for a date range with Firebase caching
export async function fetchHistoricalOddsForDateRange(
  dates: string[],
  apiKey: string
): Promise<Array<{ game: any; snapshotTimestamp: string }>> {
  const allOdds: Array<{ game: any; snapshotTimestamp: string }> = [];
  
  // Import Firebase Admin SDK for server-side caching
  const { getAdminDb } = await import('./firebase-admin');
  const db = await getAdminDb();
  const { Timestamp } = await import('firebase-admin/firestore');
  
  const HISTORICAL_ODDS_CACHE = 'historical_odds_cache';
  
  for (const dateStr of dates) {
    try {
      // Convert date to default timestamp (18:00 UTC)
      const date = new Date(`${dateStr}T18:00:00Z`);
      const minutes = date.getMinutes();
      const roundedMinutes = Math.floor(minutes / 5) * 5;
      date.setMinutes(roundedMinutes);
      date.setSeconds(0);
      date.setMilliseconds(0);
      const defaultTimestamp = date.toISOString().replace(/\.\d{3}Z$/, 'Z');
      
      // CRITICAL: Check Firebase cache FIRST before making API call
      const cacheDocId = `odds_${dateStr.replace(/-/g, '_')}`;
      const cacheRef = db.collection(HISTORICAL_ODDS_CACHE).doc(cacheDocId);
      const cacheDoc = await cacheRef.get();
      
      // Check if cached data has totals markets
      let useCache = false;
      if (cacheDoc.exists) {
        const cachedData = cacheDoc.data();
        if (cachedData && cachedData.games && Array.isArray(cachedData.games) && cachedData.games.length > 0) {
          // Check if any game has totals market
          const hasTotals = cachedData.games.some((game: any) => 
            game.bookmakers?.some((b: any) => 
              b.markets?.some((m: any) => m.key === 'totals')
            )
          );
          
          if (hasTotals) {
            console.log(`💾 Using cached historical odds for ${dateStr} (${cachedData.games.length} games with totals from Firebase)`);
            cachedData.games.forEach((game: any) => {
              allOdds.push({ 
                game, 
                snapshotTimestamp: cachedData.snapshotTimestamp || defaultTimestamp 
              });
            });
            useCache = true;
          } else {
            console.log(`⚠️ Cached data for ${dateStr} exists but has no totals markets - will try fresh API call`);
          }
        }
      }
      
      if (useCache) {
        continue; // Skip API call - use cached data
      }
      
      // Try multiple timestamps to find one with totals data
      // Historical snapshots are at 5-minute intervals, try different times of day
      // Try timestamps throughout the day: 00:00, 06:00, 12:00, 15:00, 18:00, 21:00 UTC
      const timeOffsets = [0, 6, 12, 15, 18, 21];
      const timestampsToTry = timeOffsets.map(hour => {
        const tryDate = new Date(`${dateStr}T${String(hour).padStart(2, '0')}:00:00Z`);
        const roundedMinutes = Math.floor(tryDate.getMinutes() / 5) * 5;
        tryDate.setMinutes(roundedMinutes);
        tryDate.setSeconds(0);
        tryDate.setMilliseconds(0);
        return tryDate.toISOString().replace(/\.\d{3}Z$/, 'Z');
      });
      
      // Ensure defaultTimestamp is included
      if (!timestampsToTry.includes(defaultTimestamp)) {
        timestampsToTry.unshift(defaultTimestamp);
      }
      
      let bestData: any[] = [];
      let bestTimestamp = defaultTimestamp;
      let bestSnapshotTimestamp = defaultTimestamp;
      
      for (const tryTimestamp of timestampsToTry) {
        console.log(`🌐 Trying historical odds API for ${dateStr} at ${tryTimestamp}...`);
        const response = await fetch(
          `https://api.the-odds-api.com/v4/historical/sports/americanfootball_nfl/odds?${new URLSearchParams({
            apiKey,
            regions: 'us',
            markets: 'spreads,totals,h2h',
            oddsFormat: 'american',
            bookmakers: 'bovada,draftkings,fanduel',
            date: tryTimestamp,
          })}`
        );

        if (response.ok) {
          const responseData = await response.json();
          const snapshotTimestamp = responseData.timestamp || tryTimestamp;
          const data = responseData.data || responseData;
          
          if (Array.isArray(data) && data.length > 0) {
            // Check if this response has totals markets
            const hasTotals = data.some((game: any) => 
              game.bookmakers?.some((b: any) => 
                b.markets?.some((m: any) => m.key === 'totals')
              )
            );
            
            if (hasTotals) {
              console.log(`✅ Found historical odds with totals for ${dateStr} at ${tryTimestamp}`);
              bestData = data;
              bestTimestamp = tryTimestamp;
              bestSnapshotTimestamp = snapshotTimestamp;
              break; // Found good data, stop trying
            } else if (bestData.length === 0) {
              // Keep first response as fallback even without totals
              bestData = data;
              bestTimestamp = tryTimestamp;
              bestSnapshotTimestamp = snapshotTimestamp;
            }
          }
        } else if (response.status === 404) {
          // Continue trying other timestamps
          continue;
        }
      }
      
      if (bestData.length > 0) {
        // Store each game with its snapshot timestamp
        bestData.forEach((game: any) => {
          allOdds.push({ game, snapshotTimestamp: bestSnapshotTimestamp });
        });
        
        // CRITICAL: Save to Firebase cache to avoid future API calls
        try {
          await cacheRef.set({
            date: dateStr,
            timestamp: bestTimestamp,
            snapshotTimestamp: bestSnapshotTimestamp,
            games: bestData,
            cachedAt: Timestamp.now(),
            gameCount: bestData.length
          });
          console.log(`💾 Cached ${bestData.length} historical odds games for ${dateStr} to Firebase`);
        } catch (cacheError) {
          console.warn(`⚠️ Failed to cache historical odds for ${dateStr}:`, cacheError);
        }
      } else {
        // No games found - cache empty result to avoid repeated API calls
        try {
          await cacheRef.set({
            date: dateStr,
            timestamp: defaultTimestamp,
            snapshotTimestamp: defaultTimestamp,
            games: [],
            cachedAt: Timestamp.now(),
            gameCount: 0
          });
          console.log(`💾 Cached empty result for ${dateStr} to avoid future API calls`);
        } catch (cacheError) {
          console.warn(`⚠️ Failed to cache empty result for ${dateStr}:`, cacheError);
        }
      }
    } catch (error) {
      console.warn(`⚠️ Error fetching historical odds for ${dateStr}:`, error);
    }
  }

  return allOdds;
}

export interface MatchingResult {
  matchedGames: Array<{
    gameId: string;
    readableId: string;
    espnId: string;
    oddsApiId: string;
    year: number;
    week: number;
    awayTeam: string;
    homeTeam: string;
    gameTime: string;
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
    context: {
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
      timeSlot: 'thursday' | 'sunday_early' | 'sunday_afternoon' | 'sunday_night' | 'monday' | 'saturday';
      isInternational: boolean;
      awayTeamRecord: ReturnType<typeof extractTeamRecords>;
      homeTeamRecord: ReturnType<typeof extractTeamRecords>;
      gameImportance: ReturnType<typeof determineGameImportance>;
      restDays: {
        awayTeam: number;
        homeTeam: number;
      };
      byeWeek: {
        awayTeamHadBye: boolean;
        homeTeamHadBye: boolean;
      };
      teamPerformance: {
        awayTeam: Awaited<ReturnType<typeof calculateTeamPerformanceMetrics>>;
        homeTeam: Awaited<ReturnType<typeof calculateTeamPerformanceMetrics>>;
        combinedMetrics: {
          expectedTotal_last4Games: number;
          expectedTotal_seasonAvg: number;
          expectedTotal_weighted: number;
        };
      };
      injuries?: Awaited<ReturnType<typeof extractInjuryData>>;
    };
    matchConfidence: 'high';
    // Placeholder for predictive modeling
    prediction?: {
      predictedTotal: number;
      confidence: 'high' | 'medium' | 'low';
      confidenceScore: number;
      factors: Record<string, number>;
    };
    modelValidation?: {
      predictionCorrect: boolean;
      actualResult: 'over' | 'under' | 'push';
      predictedResult: 'over' | 'under' | 'push';
      margin: number;
    };
  }>;
  unmatchedEspnGames: Array<{
    espnId: string;
    awayTeam: string;
    homeTeam: string;
    gameTime: string;
    awayScore?: number;
    homeScore?: number;
    matchFailureReason: string;
    closestMatch?: any;
    timeSlot: string;
    isMonday?: boolean;
    isThursday?: boolean;
    teamNameMatchesCount?: number;
    status?: string;
  }>;
  unmatchedOddsGames: Array<{
    oddsApiId: string;
    awayTeam: string;
    homeTeam: string;
    commenceTime: string;
    gameDate: string;
    isInWeek: boolean;
    daysFromWeekStart: number;
  }>;
  summary: {
    totalEspnGames: number;
    totalOddsGames: number;
    matchedGames: number;
    unmatchedEspnGames: number;
    unmatchedOddsGames: number;
    matchRate: number;
    overCount: number;
    underCount: number;
    pushCount: number;
    filteredOutWrongYear: number;
  };
}

/**
 * Match games for a specific week and year
 * Returns matched games with full contextual data, unmatched games, and summary statistics
 */
export async function matchGamesForWeek(
  week: number,
  year: number,
  apiKey: string
): Promise<MatchingResult> {
  // Calculate week boundaries
  const { start, end } = getNFLWeekBoundaries(week, year);
  console.log(`📅 Week ${week} ${year} boundaries: ${start.toISOString()} to ${end.toISOString()}`);

  // Fetch ESPN scoreboard
  console.log(`📺 Fetching ESPN scoreboard for ${year} Week ${week}...`);
  const espnData = await espnApi.getScoreboard(week, year);
  
  if (!espnData || !espnData.events) {
    throw new Error(`No ESPN data available for ${year} Week ${week}`);
  }

  console.log(`✅ Found ${espnData.events.length} ESPN games`);
  console.log(`📊 ESPN API Response: Season ${espnData.season?.year}, Week ${espnData.week?.number} (Requested: ${year} Week ${week})`);
  
  // CRITICAL: Verify the ESPN API actually returned data for the requested year
  // ESPN API sometimes ignores the year parameter and returns current year data
  const responseYear = espnData.season?.year;
  if (responseYear && responseYear !== year) {
    console.warn(`⚠️ ESPN API returned year ${responseYear} but we requested ${year}! This is a known ESPN API issue.`);
    console.warn(`⚠️ We will proceed but dates may need correction.`);
  }
  
  // Note: ESPN API may return season.year as current year even for historical requests
  // We trust the year/week parameters we passed to the API and use all returned events
  // Only filter out games that are clearly from wrong week (safety check)
  const filteredEspnEvents = espnData.events.filter((event: any) => {
    // Only filter if week number is clearly wrong (more than 1 week off)
    const eventWeek = event.week?.number;
    if (eventWeek !== undefined && Math.abs(eventWeek - week) > 1) {
      return false;
    }
    return true;
  });
  
  console.log(`✅ Using ${filteredEspnEvents.length} ESPN games for ${year} Week ${week} (requested year/week: ${year}/${week}, ESPN response year: ${responseYear})`);
  
  if (filteredEspnEvents.length === 0) {
    throw new Error(`No ESPN games found for ${year} Week ${week}`);
  }

  // Extract unique dates from actual ESPN game dates
  const gameDates = new Set<string>();
  const thursdayGames: Array<{ date: Date; awayTeam: string; homeTeam: string }> = [];
  
  filteredEspnEvents.forEach(event => {
    const gameDate = new Date(event.date);
    // CRITICAL: Correct the year - ESPN API returns wrong year
    // For Week 18, games are in January of the following year (e.g., Week 18 of 2023 is Jan 2024)
    // If the game date is in January and we're in Week 18, use year+1
    const gameMonth = gameDate.getMonth(); // 0 = January
    const correctedYear = (week === 18 && gameMonth === 0) ? year + 1 : year;
    gameDate.setFullYear(correctedYear);
    gameDates.add(gameDate.toISOString().split('T')[0]);
    
    // Track Thursday games - they might be in a different week in Odds API
    const timeSlot = getTimeSlot(gameDate, false);
    if (timeSlot === 'thursday') {
      const competition = event.competitions?.[0];
      const homeCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'home');
      const awayCompetitor = competition?.competitors?.find((c: any) => c.homeAway === 'away');
      if (homeCompetitor && awayCompetitor) {
        thursdayGames.push({
          date: gameDate,
          awayTeam: awayCompetitor.team.displayName,
          homeTeam: homeCompetitor.team.displayName,
        });
      }
    }
  });
  
  // Also add dates from week boundaries
  const currentDate = new Date(start);
  while (currentDate <= end) {
    gameDates.add(currentDate.toISOString().split('T')[0]);
    currentDate.setDate(currentDate.getDate() + 1);
  }
  
  // For Thursday games, also check previous and next week's dates
  // AND add the next day for each Thursday game (timezone issue: Thursday 8:20 PM ET = Friday 1:20 AM UTC)
  if (thursdayGames.length > 0) {
    console.log(`📅 Found ${thursdayGames.length} Thursday game(s) - will also check adjacent weeks and next day (timezone)`);
    thursdayGames.forEach(tg => {
      // Add the next day for this Thursday game (timezone shift: Thursday night US = Friday morning UTC)
      const thursdayDate = new Date(tg.date);
      const nextDay = new Date(thursdayDate);
      nextDay.setDate(nextDay.getDate() + 1);
      gameDates.add(nextDay.toISOString().split('T')[0]);
      
      // Add dates from previous week
      const prevWeekStart = new Date(start);
      prevWeekStart.setDate(prevWeekStart.getDate() - 7);
      const prevWeekEnd = new Date(end);
      prevWeekEnd.setDate(prevWeekEnd.getDate() - 7);
      let prevDate = new Date(prevWeekStart);
      while (prevDate <= prevWeekEnd) {
        gameDates.add(prevDate.toISOString().split('T')[0]);
        prevDate.setDate(prevDate.getDate() + 1);
      }
      
      // Add dates from next week
      const nextWeekStart = new Date(start);
      nextWeekStart.setDate(nextWeekStart.getDate() + 7);
      const nextWeekEnd = new Date(end);
      nextWeekEnd.setDate(nextWeekEnd.getDate() + 7);
      let nextDate = new Date(nextWeekStart);
      while (nextDate <= nextWeekEnd) {
        gameDates.add(nextDate.toISOString().split('T')[0]);
        nextDate.setDate(nextDate.getDate() + 1);
      }
    });
  }
  
  const dates = Array.from(gameDates).sort();
  console.log(`📅 Extracted ${dates.length} unique dates from games and week boundaries`);

  // Fetch historical odds
  console.log(`📜 Fetching historical odds for ${dates.length} dates...`);
  const historicalOddsWithTimestamps = await fetchHistoricalOddsForDateRange(dates, apiKey);
  console.log(`✅ Found ${historicalOddsWithTimestamps.length} historical odds games`);

  // Match games and build analysis
  const matchedGames: MatchingResult['matchedGames'] = [];
  const unmatchedEspnGames: MatchingResult['unmatchedEspnGames'] = [];
  const unmatchedOddsGames: MatchingResult['unmatchedOddsGames'] = [];
  
  // Filter unmatched odds games to only include those within reasonable range AND correct year
  historicalOddsWithTimestamps.forEach((entry: any) => {
    const oddsGame = entry.game;
    const oddsGameTime = new Date(oddsGame.commence_time);
    const oddsGameYear = oddsGameTime.getFullYear();
    
    // First check year - must match requested year
    if (oddsGameYear !== year) {
      return; // Skip games from wrong year
    }
    
    // Check if this game is within the target week boundaries
    const isInTargetWeek = oddsGameTime >= start && oddsGameTime <= end;
    
    // Also check if it's within 3 days of week boundaries (for Thursday games that might be on edges)
    const daysBeforeWeek = (start.getTime() - oddsGameTime.getTime()) / (1000 * 60 * 60 * 24);
    const daysAfterWeek = (oddsGameTime.getTime() - end.getTime()) / (1000 * 60 * 60 * 24);
    const isNearWeek = daysBeforeWeek >= 0 && daysBeforeWeek <= 3 || daysAfterWeek >= 0 && daysAfterWeek <= 3;
    
    // Only include in unmatched list if it's in or near the target week
    if (isInTargetWeek || isNearWeek) {
      const gameTime = new Date(oddsGame.commence_time);
      const gameDate = gameTime.toISOString().split('T')[0];
      const daysFromWeekStart = Math.floor((gameTime.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
      
      unmatchedOddsGames.push({
        oddsApiId: oddsGame.id,
        awayTeam: oddsGame.away_team,
        homeTeam: oddsGame.home_team,
        commenceTime: oddsGame.commence_time,
        gameDate,
        isInWeek: isInTargetWeek,
        daysFromWeekStart,
      });
    }
  });
  
  console.log(`📊 Filtered unmatched Odds API games: ${unmatchedOddsGames.length} within/near week and year ${year} (out of ${historicalOddsWithTimestamps.length} total)`);

  for (const event of filteredEspnEvents) {
    const competition = event.competitions?.[0];
    if (!competition) continue;

    const homeCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'home');
    const awayCompetitor = competition.competitors?.find((c: any) => c.homeAway === 'away');

    if (!homeCompetitor || !awayCompetitor) continue;

    const homeTeam = homeCompetitor.team.displayName;
    const awayTeam = awayCompetitor.team.displayName;
    const homeScore = parseInt(homeCompetitor.score || '0');
    const awayScore = parseInt(awayCompetitor.score || '0');
    const totalScore = homeScore + awayScore;

    // Only process completed games
    if (!competition.status?.type?.completed) {
      let incompleteGameTime = new Date(event.date);
      incompleteGameTime.setFullYear(year); // Correct the year
      unmatchedEspnGames.push({
        espnId: event.id,
        awayTeam,
        homeTeam,
        gameTime: incompleteGameTime.toISOString(), // Use corrected gameTime
        status: 'not_completed',
        matchFailureReason: 'not_completed',
        timeSlot: getTimeSlot(incompleteGameTime, false),
      });
      continue;
    }

    let gameTime = new Date(event.date);
    // CRITICAL: Correct the year - ESPN API returns wrong year
    // For Week 18, games are in January of the following year (e.g., Week 18 of 2023 is Jan 2024)
    const gameMonth = gameTime.getMonth(); // 0 = January
    const correctedYear = (week === 18 && gameMonth === 0) ? year + 1 : year;
    gameTime.setFullYear(correctedYear);
    const gameId = generateGameId(gameTime, awayTeam, homeTeam);
    const readableId = generateReadableGameId(gameTime, awayTeam, homeTeam);

    // Check if this is a Thursday game (might be in different week in Odds API)
    const timeSlot = getTimeSlot(gameTime, false);
    const isThursday = timeSlot === 'thursday';
    
    // Find matching historical odds - try to find one with totals first
    // First, find all potential matches
    const potentialMatches = historicalOddsWithTimestamps.filter((entry: any) => {
      const oddsGame = entry.game;
      return doGamesMatch(
        {
          gameTime,
          awayTeam,
          homeTeam,
        },
        {
          gameTime: oddsGame.commence_time,
          awayTeam: oddsGame.away_team,
          homeTeam: oddsGame.home_team,
        },
        true, // strict time check (2 hours)
        false // debug off for performance
      );
    });
    
    // Prefer matches that have totals markets
    let matchingOddsEntry = potentialMatches.find((entry: any) => {
      const game = entry.game;
      return game.bookmakers?.some((b: any) => 
        b.markets?.some((m: any) => m.key === 'totals' && 
          m.outcomes?.some((o: any) => o.name === 'Over' && o.point !== undefined)
        )
      );
    });
    
    // If no match with totals, use first match
    if (!matchingOddsEntry && potentialMatches.length > 0) {
      matchingOddsEntry = potentialMatches[0];
    }
    
    // If no match with strict time check, try with relaxed time check (same day only)
    if (!matchingOddsEntry) {
      const relaxedMatches = historicalOddsWithTimestamps.filter((entry: any) => {
        const oddsGame = entry.game;
        return doGamesMatch(
          {
            gameTime,
            awayTeam,
            homeTeam,
          },
          {
            gameTime: oddsGame.commence_time,
            awayTeam: oddsGame.away_team,
            homeTeam: oddsGame.home_team,
          },
          false // relaxed time check - only check same day
        );
      });
      
      // Prefer relaxed matches with totals
      matchingOddsEntry = relaxedMatches.find((entry: any) => {
        const game = entry.game;
        return game.bookmakers?.some((b: any) => 
          b.markets?.some((m: any) => m.key === 'totals' && 
            m.outcomes?.some((o: any) => o.name === 'Over' && o.point !== undefined)
          )
        );
      });
      
      // If still no match with totals, use first relaxed match
      if (!matchingOddsEntry && relaxedMatches.length > 0) {
        matchingOddsEntry = relaxedMatches[0];
      }
    }
    
    // Try fuzzy matching before giving up (handles "Las Vegas Raiders" vs "Oakland Raiders" vs "Raiders")
    if (!matchingOddsEntry) {
      // Extract core team name (e.g., "raiders" from "Las Vegas Raiders" or "Oakland Raiders")
      const getCoreTeamName = (team: string): string => {
        const normalized = normalizeTeamName(team);
        // List of city prefixes that might appear before team names
        const cityPrefixes = [
          'lasvegas', 'oakland', 'sandiego', 'stlouis', 'newyork', 'losangeles', 
          'sanfrancisco', 'tampabay', 'greenbay', 'kansascity', 'newengland', 
          'neworleans', 'washington', 'philadelphia', 'pittsburgh', 'baltimore',
          'cincinnati', 'cleveland', 'detroit', 'chicago', 'minneapolis', 'atlanta',
          'carolina', 'jacksonville', 'miami', 'buffalo', 'boston', 'arizona',
          'seattle', 'denver', 'houston', 'dallas', 'indianapolis', 'tennessee'
        ];
        
        // Try to remove city prefix
        for (const city of cityPrefixes) {
          if (normalized.startsWith(city)) {
            return normalized.substring(city.length);
          }
        }
        
        // If no city prefix found, return normalized name as-is
        return normalized;
      };
      
      const espnAwayCore = getCoreTeamName(awayTeam);
      const espnHomeCore = getCoreTeamName(homeTeam);
      
      // Find fuzzy matches by core team name
      const fuzzyMatches = historicalOddsWithTimestamps.filter((entry: any) => {
        const oddsGame = entry.game;
        const oddsGameTime = new Date(oddsGame.commence_time);
        
        // Must be same year
        if (oddsGameTime.getFullYear() !== year) return false;
        
        // Must be within same week (allow 3 days buffer for Thursday games)
        const daysDiff = Math.abs((gameTime.getTime() - oddsGameTime.getTime()) / (1000 * 60 * 60 * 24));
        if (daysDiff > 7) return false; // Not in same week
        
        const oddsAwayCore = getCoreTeamName(oddsGame.away_team);
        const oddsHomeCore = getCoreTeamName(oddsGame.home_team);
        
        // Check if core team names match (either order)
        return (
          (espnAwayCore === oddsAwayCore && espnHomeCore === oddsHomeCore) ||
          (espnAwayCore === oddsHomeCore && espnHomeCore === oddsAwayCore)
        );
      });
      
      // If fuzzy match found, try to match it with relaxed time check
      if (fuzzyMatches.length > 0) {
        console.log(`🔍 Found ${fuzzyMatches.length} fuzzy team name matches for ${awayTeam} @ ${homeTeam}, trying relaxed matching...`);
        
        matchingOddsEntry = fuzzyMatches.find((entry: any) => {
          const oddsGame = entry.game;
          const oddsGameTime = new Date(oddsGame.commence_time);
          const timeDiff = Math.abs(gameTime.getTime() - oddsGameTime.getTime());
          const hoursDiff = timeDiff / (1000 * 60 * 60);
          
          // For fuzzy matches, allow up to 6 hours difference (for Thursday games that might be on different days)
          if (hoursDiff > 6) return false;
          
          // Must be same day or adjacent day (for Thursday games)
          const sameDay = gameTime.toISOString().split('T')[0] === oddsGameTime.toISOString().split('T')[0];
          const dayDiff = Math.abs((gameTime.getTime() - oddsGameTime.getTime()) / (1000 * 60 * 60 * 24));
          if (!sameDay && dayDiff > 1) return false;
          
          return true;
        });
        
        if (matchingOddsEntry) {
          console.log(`✅ Matched using fuzzy team name matching: ${awayTeam} @ ${homeTeam} with ${matchingOddsEntry.game.away_team} @ ${matchingOddsEntry.game.home_team}`);
        }
      }
    }
    
    // Special handling for Thursday games: if still no match, try fetching from adjacent weeks
    if (!matchingOddsEntry && isThursday) {
      console.log(`🔍 Thursday game not matched in current week - checking adjacent weeks for ${awayTeam} @ ${homeTeam}`);
      
      // Try previous week
      const prevWeekStart = new Date(start);
      prevWeekStart.setDate(prevWeekStart.getDate() - 7);
      const prevWeekEnd = new Date(end);
      prevWeekEnd.setDate(prevWeekEnd.getDate() - 7);
      const prevWeekDates: string[] = [];
      let prevDate = new Date(prevWeekStart);
      while (prevDate <= prevWeekEnd) {
        prevWeekDates.push(prevDate.toISOString().split('T')[0]);
        prevDate.setDate(prevDate.getDate() + 1);
      }
      
      // Try next week
      const nextWeekStart = new Date(start);
      nextWeekStart.setDate(nextWeekStart.getDate() + 7);
      const nextWeekEnd = new Date(end);
      nextWeekEnd.setDate(nextWeekEnd.getDate() + 7);
      const nextWeekDates: string[] = [];
      let nextDate = new Date(nextWeekStart);
      while (nextDate <= nextWeekEnd) {
        nextWeekDates.push(nextDate.toISOString().split('T')[0]);
        nextDate.setDate(nextDate.getDate() + 1);
      }
      
      // Fetch odds for adjacent weeks
      const adjacentWeekOdds = await fetchHistoricalOddsForDateRange([...prevWeekDates, ...nextWeekDates], apiKey);
      console.log(`📜 Found ${adjacentWeekOdds.length} odds games in adjacent weeks for Thursday game`);
      
      // Try matching against adjacent week odds with fuzzy matching
      matchingOddsEntry = adjacentWeekOdds.find((entry: any) => {
        const oddsGame = entry.game;
        const oddsGameTime = new Date(oddsGame.commence_time);
        // Only match if year matches
        if (oddsGameTime.getFullYear() !== year) return false;
        
        // Use fuzzy matching for adjacent weeks
        const getCoreTeamName = (team: string): string => {
          const normalized = normalizeTeamName(team);
          const cityPrefixes = [
            'lasvegas', 'oakland', 'sandiego', 'stlouis', 'newyork', 'losangeles', 
            'sanfrancisco', 'tampabay', 'greenbay', 'kansascity', 'newengland', 
            'neworleans', 'washington', 'philadelphia', 'pittsburgh', 'baltimore',
            'cincinnati', 'cleveland', 'detroit', 'chicago', 'minneapolis', 'atlanta',
            'carolina', 'jacksonville', 'miami', 'buffalo', 'boston', 'arizona',
            'seattle', 'denver', 'houston', 'dallas', 'indianapolis', 'tennessee'
          ];
          for (const city of cityPrefixes) {
            if (normalized.startsWith(city)) {
              return normalized.substring(city.length);
            }
          }
          return normalized;
        };
        
        const espnAwayCore = getCoreTeamName(awayTeam);
        const espnHomeCore = getCoreTeamName(homeTeam);
        const oddsAwayCore = getCoreTeamName(oddsGame.away_team);
        const oddsHomeCore = getCoreTeamName(oddsGame.home_team);
        
        // Check if core team names match
        const teamsMatch = (
          (espnAwayCore === oddsAwayCore && espnHomeCore === oddsHomeCore) ||
          (espnAwayCore === oddsHomeCore && espnHomeCore === oddsAwayCore)
        );
        
        if (!teamsMatch) return false;
        
        // Relaxed time check for cross-week matching
        const timeDiff = Math.abs(gameTime.getTime() - oddsGameTime.getTime());
        const hoursDiff = timeDiff / (1000 * 60 * 60);
        return hoursDiff <= 6; // Allow up to 6 hours difference
      });
      
      if (matchingOddsEntry) {
        console.log(`✅ Matched Thursday game from adjacent week with fuzzy matching: ${awayTeam} @ ${homeTeam}`);
        // Add to our main odds list so it's included
        historicalOddsWithTimestamps.push(matchingOddsEntry);
      }
    }
    
    // Analyze why game didn't match and store details
    if (!matchingOddsEntry) {
      // Try to find closest match by team names only (for debugging)
      const teamNameMatches = historicalOddsWithTimestamps.filter((entry: any) => {
        const oddsGame = entry.game;
        const away1 = normalizeTeamName(awayTeam);
        const home1 = normalizeTeamName(homeTeam);
        const away2 = normalizeTeamName(oddsGame.away_team);
        const home2 = normalizeTeamName(oddsGame.home_team);
        return (away1 === away2 && home1 === home2) || (away1 === home2 && home1 === away2);
      });
      
      // Determine why it didn't match
      let matchFailureReason = 'unknown';
      let closestMatch: any = null;
      
      if (teamNameMatches.length > 0) {
        closestMatch = teamNameMatches[0];
        const espnTime = new Date(gameTime);
        const oddsTime = new Date(closestMatch.game.commence_time);
        const hoursDiff = Math.abs(espnTime.getTime() - oddsTime.getTime()) / (1000 * 60 * 60);
        const sameDay = espnTime.toISOString().split('T')[0] === oddsTime.toISOString().split('T')[0];
        
        if (!sameDay) {
          matchFailureReason = 'different_day';
        } else if (hoursDiff > 2) {
          matchFailureReason = `time_difference_${hoursDiff.toFixed(1)}h`;
        } else {
          matchFailureReason = 'time_zone_or_other';
        }
      } else {
        matchFailureReason = 'team_name_mismatch';
      }
      
      unmatchedEspnGames.push({
        espnId: event.id,
        awayTeam,
        homeTeam,
        gameTime: gameTime.toISOString(), // Use corrected gameTime, not event.date
        awayScore,
        homeScore,
        matchFailureReason,
        closestMatch: closestMatch ? {
          awayTeam: closestMatch.game.away_team,
          homeTeam: closestMatch.game.home_team,
          commenceTime: closestMatch.game.commence_time,
          timeDifference: (Math.abs(gameTime.getTime() - new Date(closestMatch.game.commence_time).getTime()) / (1000 * 60 * 60)).toFixed(1) + 'h',
        } : undefined,
        timeSlot,
        isMonday: timeSlot === 'monday',
        isThursday: timeSlot === 'thursday',
        teamNameMatchesCount: teamNameMatches.length,
      });
      continue;
    }

    const matchingOdds = matchingOddsEntry.game;
    const snapshotTimestamp = matchingOddsEntry.snapshotTimestamp;

    // Remove from unmatched list
    const oddsIndex = unmatchedOddsGames.findIndex((entry) => entry.oddsApiId === matchingOdds.id);
    if (oddsIndex >= 0) {
      unmatchedOddsGames.splice(oddsIndex, 1);
    }

    // Extract over/under from odds
    // Try to find a bookmaker with totals market
    const preferredBookmakers = ['bovada', 'draftkings', 'fanduel'];
    let preferredBookmaker: any = null;
    let totalsMarket: any = null;
    let overOutcome: any = null;
    
    // Try each preferred bookmaker until we find one with totals
    for (const bookmakerKey of preferredBookmakers) {
      const bookmaker = matchingOdds.bookmakers?.find((b: any) => b.key === bookmakerKey);
      if (bookmaker) {
        const market = bookmaker.markets?.find((m: any) => m.key === 'totals');
        if (market) {
          const outcome = market.outcomes?.find((o: any) => o.name === 'Over' && o.point !== undefined);
          if (outcome) {
            preferredBookmaker = bookmaker;
            totalsMarket = market;
            overOutcome = outcome;
            break; // Found a bookmaker with valid totals
          }
        }
      }
    }
    
    // If no preferred bookmaker has totals, try any bookmaker
    if (!preferredBookmaker && matchingOdds.bookmakers) {
      for (const bookmaker of matchingOdds.bookmakers) {
        const market = bookmaker.markets?.find((m: any) => m.key === 'totals');
        if (market) {
          const outcome = market.outcomes?.find((o: any) => o.name === 'Over' && o.point !== undefined);
          if (outcome) {
            preferredBookmaker = bookmaker;
            totalsMarket = market;
            overOutcome = outcome;
            break;
          }
        }
      }
    }
    
    // Fallback to first bookmaker if none found
    if (!preferredBookmaker) {
      preferredBookmaker = matchingOdds.bookmakers?.[0];
    }

    if (!preferredBookmaker) {
      unmatchedEspnGames.push({
        espnId: event.id,
        awayTeam,
        homeTeam,
        gameTime: event.date,
        awayScore,
        homeScore,
        matchFailureReason: 'no_bookmaker',
        timeSlot,
      });
      continue;
    }

    const overUnder = overOutcome?.point;
    const overUnderOdds = overOutcome?.price;

    if (!overUnder) {
      // Enhanced debugging for no_over_under failures
      const allBookmakers = matchingOdds.bookmakers?.map((b: any) => ({
        key: b.key,
        hasTotals: !!b.markets?.find((m: any) => m.key === 'totals'),
        markets: b.markets?.map((m: any) => m.key) || [],
      })) || [];
      
      console.warn(`⚠️ No over/under line found for ${awayTeam} @ ${homeTeam}`);
      console.warn(`   Tried bookmakers: ${JSON.stringify(allBookmakers)}`);
      
      unmatchedEspnGames.push({
        espnId: event.id,
        awayTeam,
        homeTeam,
        gameTime: event.date,
        awayScore,
        homeScore,
        matchFailureReason: 'no_over_under',
        timeSlot,
        debugInfo: {
          bookmaker: preferredBookmaker.key,
          allBookmakers,
        },
      });
      continue;
    }

    // Calculate result
    const wentOver = totalScore > overUnder;
    const wentUnder = totalScore < overUnder;
    const isPush = totalScore === overUnder;
    const margin = totalScore - overUnder;

    // Extract contextual data
    let weatherData = extractWeatherData(competition);
    
    // If ESPN doesn't have weather data, try to fetch from historical weather API
    if (!weatherData.weather && weatherData.venue && !weatherData.venue.isIndoor) {
      try {
        const { fetchHistoricalWeather } = await import('./historical-weather-api');
        const historicalWeather = await fetchHistoricalWeather(
          gameTime,
          {
            name: weatherData.venue.name,
            city: weatherData.venue.city,
            state: weatherData.venue.state,
            isIndoor: weatherData.venue.isIndoor,
          }
        );
        
        if (historicalWeather) {
          // Merge historical weather into weatherData
          weatherData.weather = {
            temperature: historicalWeather.temperature,
            windSpeed: historicalWeather.windSpeed,
            precipitation: historicalWeather.precipitation,
            condition: historicalWeather.condition,
          };
          console.log(`✅ Added historical weather data for ${awayTeam} @ ${homeTeam}`);
        }
      } catch (error) {
        console.warn(`⚠️ Failed to fetch historical weather:`, error);
        // Continue without weather data
      }
    }
    
    const timingData = extractGameTiming(gameTime, competition);
    const awayRecord = extractTeamRecords(awayCompetitor, week, year);
    const homeRecord = extractTeamRecords(homeCompetitor, week, year);
    const gameImportance = determineGameImportance(awayRecord, homeRecord, week);

    // Calculate rest days
    const awayRestDays = await calculateRestDays(awayTeam, gameTime, week, year);
    const homeRestDays = await calculateRestDays(homeTeam, gameTime, week, year);

    // Calculate team performance metrics
    console.log(`📊 Calculating performance metrics for ${awayTeam} and ${homeTeam}...`);
    const awayPerformance = await calculateTeamPerformanceMetrics(awayTeam, gameTime, week, year);
    const homePerformance = await calculateTeamPerformanceMetrics(homeTeam, gameTime, week, year);

    // Calculate combined metrics
    const expectedTotal_last4Games = 
      (awayPerformance.rollingAverages.last4Games.pointsScored +
       homePerformance.rollingAverages.last4Games.pointsScored +
       awayPerformance.rollingAverages.last4Games.pointsAllowed +
       homePerformance.rollingAverages.last4Games.pointsAllowed) / 2;

    const expectedTotal_seasonAvg =
      (awayPerformance.seasonAverages.pointsScoredPerGame +
       homePerformance.seasonAverages.pointsScoredPerGame +
       awayPerformance.seasonAverages.pointsAllowedPerGame +
       homePerformance.seasonAverages.pointsAllowedPerGame) / 2;

    const expectedTotal_weighted =
      (awayPerformance.weightedAverages.pointsScored +
       homePerformance.weightedAverages.pointsScored +
       awayPerformance.weightedAverages.pointsAllowed +
       homePerformance.weightedAverages.pointsAllowed) / 2;

    // Extract injury data
    const injuries = await extractInjuryData(competition, event.id);

    const matchedGame: MatchingResult['matchedGames'][0] = {
      gameId,
      readableId,
      espnId: event.id,
      oddsApiId: matchingOdds.id,
      year,
      week,
      awayTeam,
      homeTeam,
      gameTime: gameTime.toISOString(),
      espnData: {
        awayScore,
        homeScore,
        totalScore,
      },
      historicalOdds: {
        overUnder,
        overUnderOdds,
        bookmaker: preferredBookmaker.key,
        snapshotTimestamp,
      },
      result: {
        wentOver,
        wentUnder,
        margin,
        isPush,
      },
      context: {
        ...weatherData,
        ...timingData,
        awayTeamRecord: awayRecord,
        homeTeamRecord: homeRecord,
        gameImportance,
        restDays: {
          awayTeam: awayRestDays.restDays,
          homeTeam: homeRestDays.restDays,
        },
        byeWeek: {
          awayTeamHadBye: awayRestDays.hadByeWeek,
          homeTeamHadBye: homeRestDays.hadByeWeek,
        },
        teamPerformance: {
          awayTeam: awayPerformance,
          homeTeam: homePerformance,
          combinedMetrics: {
            expectedTotal_last4Games,
            expectedTotal_seasonAvg,
            expectedTotal_weighted,
          },
        },
        injuries,
      },
      matchConfidence: 'high',
    };

    matchedGames.push(matchedGame);
  }

  // Calculate summary
  const summary: MatchingResult['summary'] = {
    totalEspnGames: filteredEspnEvents.length,
    totalOddsGames: historicalOddsWithTimestamps.length,
    matchedGames: matchedGames.length,
    unmatchedEspnGames: unmatchedEspnGames.length,
    unmatchedOddsGames: unmatchedOddsGames.length,
    matchRate: filteredEspnEvents.length > 0 ? matchedGames.length / filteredEspnEvents.length : 0,
    overCount: matchedGames.filter(g => g.result.wentOver).length,
    underCount: matchedGames.filter(g => g.result.wentUnder).length,
    pushCount: matchedGames.filter(g => g.result.isPush).length,
    filteredOutWrongYear: espnData.events.length - filteredEspnEvents.length,
  };

  return {
    matchedGames,
    unmatchedEspnGames,
    unmatchedOddsGames,
    summary,
  };
}




