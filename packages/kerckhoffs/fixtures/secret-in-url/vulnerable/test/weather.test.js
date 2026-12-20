// Kerckhoffs fixture. Local only, never deployed, never installed.
const url = `https://api.weather.example/v1/forecast?city=x&api_key=${process.env.WEATHER_API_KEY}`;
export default url;
