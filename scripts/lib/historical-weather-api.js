"use strict";
/**
 * Historical Weather API Service
 * Fetches historical weather data for NFL games using Open-Meteo API
 *
 * Open-Meteo provides free historical weather data without API key
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchHistoricalWeather = fetchHistoricalWeather;
// NFL Stadium coordinates (major outdoor stadiums)
const STADIUM_COORDINATES = {
    // AFC East
    'Gillette Stadium': { lat: 42.0909, lon: -71.2643 },
    'Highmark Stadium': { lat: 42.7738, lon: -78.7869 },
    'Hard Rock Stadium': { lat: 25.9580, lon: -80.2389 },
    'MetLife Stadium': { lat: 40.8136, lon: -74.0744 },
    // AFC North
    'M&T Bank Stadium': { lat: 39.2780, lon: -76.6227 },
    'Paycor Stadium': { lat: 39.0954, lon: -84.5160 },
    'FirstEnergy Stadium': { lat: 41.5061, lon: -81.6996 },
    'Acrisure Stadium': { lat: 40.4466, lon: -80.0158 },
    // AFC South
    'NRG Stadium': { lat: 29.6847, lon: -95.4107 },
    'TIAA Bank Field': { lat: 30.3239, lon: -81.6373 },
    'Nissan Stadium': { lat: 36.1665, lon: -86.7713 },
    // AFC West
    'Empower Field at Mile High': { lat: 39.7439, lon: -105.0200 },
    'Arrowhead Stadium': { lat: 39.0489, lon: -94.4839 },
    // NFC East
    'FedExField': { lat: 38.9078, lon: -76.8644 },
    'Lincoln Financial Field': { lat: 39.9008, lon: -75.1675 },
    'Lumen Field': { lat: 47.5952, lon: -122.3316 },
    // NFC North
    'Soldier Field': { lat: 41.8625, lon: -87.6167 },
    'Lambeau Field': { lat: 44.5013, lon: -88.0622 },
    'Huntington Bank Field': { lat: 44.5013, lon: -88.0622 },
    // NFC South
    'Bank of America Stadium': { lat: 35.2258, lon: -80.8528 },
    'Raymond James Stadium': { lat: 27.9759, lon: -82.5033 },
    // NFC West
    'Levi\'s Stadium': { lat: 37.4030, lon: -121.9700 },
    'L.A. Memorial Coliseum': { lat: 34.0141, lon: -118.2879 },
};
function getVenueCoordinates(venue) {
    if (STADIUM_COORDINATES[venue.name]) {
        return STADIUM_COORDINATES[venue.name];
    }
    for (const [stadiumName, coords] of Object.entries(STADIUM_COORDINATES)) {
        if (venue.name.includes(stadiumName) || stadiumName.includes(venue.name)) {
            return coords;
        }
    }
    console.warn(`⚠️ No coordinates found for venue: ${venue.name} in ${venue.city}, ${venue.state}`);
    return null;
}
function getWeatherCondition(code) {
    if (code >= 0 && code <= 3)
        return 'Clear';
    if (code >= 45 && code <= 49)
        return 'Foggy';
    if (code >= 51 && code <= 67)
        return 'Rainy';
    if (code >= 71 && code <= 77)
        return 'Snowy';
    if (code >= 80 && code <= 99)
        return 'Rainy';
    return 'Unknown';
}
async function fetchHistoricalWeather(date, venue) {
    if (venue.isIndoor) {
        return null;
    }
    const coords = getVenueCoordinates(venue);
    if (!coords) {
        console.warn(`⚠️ Cannot fetch weather: no coordinates for ${venue.name}`);
        return null;
    }
    try {
        const dateStr = date.toISOString().split('T')[0];
        const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${coords.lat}&longitude=${coords.lon}&start_date=${dateStr}&end_date=${dateStr}&hourly=temperature_2m,precipitation,windspeed_10m,weathercode&timezone=America/New_York`;
        console.log(`🌤️ Fetching historical weather for ${venue.name} on ${dateStr}...`);
        const response = await fetch(url);
        if (!response.ok) {
            console.warn(`⚠️ Weather API error: ${response.status} ${response.statusText}`);
            return null;
        }
        const data = await response.json();
        if (!data.hourly || !data.hourly.time || data.hourly.time.length === 0) {
            console.warn(`⚠️ No weather data returned for ${dateStr}`);
            return null;
        }
        const gameHour = date.getHours();
        const targetHour = gameHour >= 12 && gameHour < 17 ? 13 : gameHour >= 17 && gameHour < 20 ? 17 : 20;
        let closestIndex = 0;
        let minDiff = Infinity;
        data.hourly.time.forEach((timeStr, idx) => {
            const time = new Date(timeStr);
            const hour = time.getHours();
            const diff = Math.abs(hour - targetHour);
            if (diff < minDiff) {
                minDiff = diff;
                closestIndex = idx;
            }
        });
        const temperature = data.hourly.temperature_2m?.[closestIndex];
        const windSpeed = data.hourly.windspeed_10m?.[closestIndex];
        const precipitation = data.hourly.precipitation?.[closestIndex];
        const weatherCode = data.hourly.weathercode?.[closestIndex];
        let precipType = 'None';
        if (precipitation && precipitation > 0) {
            if (weatherCode >= 71 && weatherCode <= 77) {
                precipType = 'Snow';
            }
            else if (weatherCode >= 61 && weatherCode <= 67 || weatherCode >= 80 && weatherCode <= 99) {
                // Rain: codes 61-67 (rain) and 80-99 (showers/thunderstorms)
                precipType = 'Rain';
            }
            else {
                precipType = 'Other';
            }
        }
        const tempF = temperature !== undefined ? (temperature * 9 / 5) + 32 : undefined;
        const windMph = windSpeed !== undefined ? windSpeed * 0.621371 : undefined;
        const weather = {
            temperature: tempF,
            windSpeed: windMph,
            precipitation: precipType,
            condition: weatherCode ? getWeatherCondition(weatherCode) : undefined,
        };
        console.log(`✅ Weather data: ${tempF?.toFixed(1)}°F, ${windMph?.toFixed(1)} mph wind, ${precipType}`);
        return weather;
    }
    catch (error) {
        console.error(`❌ Error fetching historical weather:`, error);
        return null;
    }
}
