"use strict";
/**
 * Script to add weather data to all 2024 weeks and save to Firebase
 * Processes weeks 1-18 for 2024
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const historical_game_matcher_1 = require("../lib/historical-game-matcher");
const firebase_admin_1 = require("../lib/firebase-admin");
const HISTORICAL_MATCHED_GAMES = 'historical_matched_games';
const HISTORICAL_OVER_UNDER_ANALYSIS = 'historical_over_under_analysis';
async function main() {
    const year = 2024;
    const startWeek = 1;
    const endWeek = 18;
    console.log(`🌤️  Adding weather data to ${year} Weeks ${startWeek}-${endWeek}...\n`);
    const apiKey = process.env.NEXT_PUBLIC_ODDS_API_KEY;
    if (!apiKey) {
        console.error('❌ NEXT_PUBLIC_ODDS_API_KEY not found in environment variables');
        process.exit(1);
    }
    const adminDb = await (0, firebase_admin_1.getAdminDb)();
    const { Timestamp: AdminTimestamp } = await Promise.resolve().then(() => __importStar(require('firebase-admin/firestore')));
    const results = [];
    for (let week = startWeek; week <= endWeek; week++) {
        try {
            console.log(`\n${'='.repeat(60)}`);
            console.log(`📊 Processing ${year} Week ${week}...`);
            console.log(`${'='.repeat(60)}`);
            // Match games (this will fetch weather data via historical-weather-api)
            const matchingResult = await (0, historical_game_matcher_1.matchGamesForWeek)(week, year, apiKey);
            // Count games with weather data
            let gamesWithWeather = 0;
            let outdoorGames = 0;
            for (const game of matchingResult.matchedGames) {
                if (game.context?.venue && !game.context.venue.isIndoor) {
                    outdoorGames++;
                }
                if (game.context?.weather) {
                    gamesWithWeather++;
                }
            }
            console.log(`\n📈 Week ${week} Stats:`);
            console.log(`   Total matched games: ${matchingResult.matchedGames.length}`);
            console.log(`   Outdoor games: ${outdoorGames}`);
            console.log(`   Games with weather: ${gamesWithWeather}`);
            console.log(`   Weather coverage: ${outdoorGames > 0 ? ((gamesWithWeather / outdoorGames) * 100).toFixed(1) + '%' : 'N/A'}`);
            // Save matched games to Firebase
            console.log(`\n💾 Saving ${matchingResult.matchedGames.length} games to Firebase...`);
            const batchPromises = matchingResult.matchedGames.map(async (game) => {
                const gameDocRef = adminDb.collection(HISTORICAL_MATCHED_GAMES).doc(game.gameId);
                // Convert Date objects to Admin Timestamps
                const cleanGame = {
                    ...game,
                    year,
                    week,
                    gameTime: game.gameTime instanceof Date
                        ? AdminTimestamp.fromDate(game.gameTime)
                        : typeof game.gameTime === 'string'
                            ? AdminTimestamp.fromDate(new Date(game.gameTime))
                            : game.gameTime,
                };
                // Remove undefined values (necessary for Firebase compatibility)
                const cleanData = JSON.parse(JSON.stringify(cleanGame));
                await gameDocRef.set(cleanData, { merge: true });
            });
            await Promise.all(batchPromises);
            console.log(`✅ Saved all games to Firebase`);
            // Save analysis summary
            const analysisData = {
                year,
                week,
                totalGames: matchingResult.matchedGames.length,
                matchedGames: matchingResult.matchedGames.length,
                unmatchedEspnGames: matchingResult.unmatchedEspnGames.length,
                unmatchedOddsGames: matchingResult.unmatchedOddsGames.length,
                gamesWithWeather,
                outdoorGames,
                games: matchingResult.matchedGames
                    .map((g) => ({
                    gameId: g.gameId,
                    awayTeam: g.awayTeam,
                    homeTeam: g.homeTeam,
                    overUnder: g.historicalOdds?.overUnder ?? null,
                    hasWeather: !!g.context?.weather,
                    isOutdoor: !g.context?.venue?.isIndoor,
                    weather: g.context?.weather ? {
                        temperature: g.context.weather.temperature,
                        windSpeed: g.context.weather.windSpeed,
                        precipitation: g.context.weather.precipitation,
                        condition: g.context.weather.condition,
                    } : null,
                }))
                    .filter((g) => g.gameId), // Remove any entries without gameId
            };
            // Remove undefined values before saving
            const cleanAnalysisData = JSON.parse(JSON.stringify({
                ...analysisData,
                analyzedAt: AdminTimestamp.now(),
            }));
            await adminDb
                .collection(HISTORICAL_OVER_UNDER_ANALYSIS)
                .doc(`${year}-week-${week}`)
                .set(cleanAnalysisData, { merge: true });
            console.log(`✅ Saved analysis summary to Firebase`);
            console.log(`\n✅ Week ${week} Complete: ${matchingResult.matchedGames.length} games matched, ${gamesWithWeather}/${outdoorGames} outdoor games with weather`);
            results.push({
                week,
                success: true,
                matchedGames: matchingResult.matchedGames.length,
                gamesWithWeather,
                outdoorGames,
            });
            // Small delay to avoid rate limiting
            if (week < endWeek) {
                console.log(`\n⏳ Waiting 2 seconds before next week...`);
                await new Promise((resolve) => setTimeout(resolve, 2000));
            }
        }
        catch (error) {
            console.error(`\n❌ Error processing ${year} Week ${week}:`, error);
            results.push({
                week,
                success: false,
                matchedGames: 0,
                gamesWithWeather: 0,
                outdoorGames: 0,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
    // Summary
    console.log(`\n\n${'='.repeat(60)}`);
    console.log(`📊 FINAL SUMMARY`);
    console.log(`${'='.repeat(60)}`);
    const successful = results.filter((r) => r.success);
    const failed = results.filter((r) => !r.success);
    const totalGames = results.reduce((sum, r) => sum + r.matchedGames, 0);
    const totalWithWeather = results.reduce((sum, r) => sum + r.gamesWithWeather, 0);
    const totalOutdoor = results.reduce((sum, r) => sum + r.outdoorGames, 0);
    console.log(`\n✅ Successful weeks: ${successful.length}/${results.length}`);
    console.log(`❌ Failed weeks: ${failed.length}/${results.length}`);
    if (failed.length > 0) {
        console.log(`   Failed weeks: ${failed.map(r => r.week).join(', ')}`);
    }
    console.log(`\n📈 Overall Statistics:`);
    console.log(`   Total games processed: ${totalGames}`);
    console.log(`   Total outdoor games: ${totalOutdoor}`);
    console.log(`   Games with weather data: ${totalWithWeather}`);
    console.log(`   Weather coverage: ${totalOutdoor > 0 ? ((totalWithWeather / totalOutdoor) * 100).toFixed(1) + '%' : '0%'}`);
    console.log(`\n📋 Week-by-week breakdown:`);
    results.forEach(r => {
        const status = r.success ? '✅' : '❌';
        const coverage = r.outdoorGames > 0
            ? ` (${r.gamesWithWeather}/${r.outdoorGames} outdoor with weather)`
            : '';
        console.log(`   ${status} Week ${r.week}: ${r.matchedGames} games${coverage}`);
        if (r.error) {
            console.log(`      Error: ${r.error}`);
        }
    });
    console.log(`\n✅ Weather data processing complete!`);
}
main().catch((error) => {
    console.error('❌ Fatal error:', error);
    process.exit(1);
});
