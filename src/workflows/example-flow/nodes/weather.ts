import type { WorkflowNodeDefinition } from "../../../engine/types";

type GeocodingResult = {
  name: string;
  country?: string;
  admin1?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
};

type GeocodingResponse = {
  results?: GeocodingResult[];
};

type ForecastResponse = {
  timezone?: string;
  daily_units?: Record<string, string>;
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
    precipitation_sum?: number[];
    wind_speed_10m_max?: number[];
  };
};

const weatherCodeLabels: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow",
  73: "Moderate snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

function extractLocation(input: string) {
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("###"))
    .join(" ")
    .trim();
}

async function fetchJson<T>(url: URL, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });

  if (!response.ok) {
    throw new Error(`Weather lookup failed (${response.status}).`);
  }

  return response.json() as Promise<T>;
}

function formatPlace(place: GeocodingResult) {
  return [place.name, place.admin1, place.country].filter(Boolean).join(", ");
}

function valueAt(values: Array<number | undefined> | undefined, index: number) {
  const value = values?.[index];
  return typeof value === "number" ? value : undefined;
}

function formatNumber(value: number | undefined, digits = 0) {
  return typeof value === "number" ? value.toFixed(digits) : "n/a";
}

function normalizeUnit(unit: string | undefined, fallback: string) {
  return unit === "mp/h" ? "mph" : unit ?? fallback;
}

async function runWeatherLookup(input: string, signal: AbortSignal) {
  const location = extractLocation(input);

  if (!location) {
    throw new Error("Enter a destination before running the weather lookup.");
  }

  const geocodeUrl = new URL("https://geocoding-api.open-meteo.com/v1/search");
  geocodeUrl.searchParams.set("name", location);
  geocodeUrl.searchParams.set("count", "1");
  geocodeUrl.searchParams.set("language", "en");
  geocodeUrl.searchParams.set("format", "json");

  const geocoding = await fetchJson<GeocodingResponse>(geocodeUrl, signal);
  const place = geocoding.results?.[0];

  if (!place) {
    throw new Error(`No weather location match found for "${location}".`);
  }

  const forecastUrl = new URL("https://api.open-meteo.com/v1/forecast");
  forecastUrl.searchParams.set("latitude", String(place.latitude));
  forecastUrl.searchParams.set("longitude", String(place.longitude));
  forecastUrl.searchParams.set(
    "daily",
    [
      "weather_code",
      "temperature_2m_max",
      "temperature_2m_min",
      "precipitation_probability_max",
      "precipitation_sum",
      "wind_speed_10m_max",
    ].join(","),
  );
  forecastUrl.searchParams.set("temperature_unit", "fahrenheit");
  forecastUrl.searchParams.set("wind_speed_unit", "mph");
  forecastUrl.searchParams.set("precipitation_unit", "inch");
  forecastUrl.searchParams.set("forecast_days", "7");
  forecastUrl.searchParams.set("timezone", "auto");

  const forecast = await fetchJson<ForecastResponse>(forecastUrl, signal);
  const daily = forecast.daily;
  const days = daily?.time ?? [];
  const tempUnit = normalizeUnit(forecast.daily_units?.temperature_2m_max, "F");
  const rainUnit = normalizeUnit(
    forecast.daily_units?.precipitation_sum,
    "inch",
  );
  const windUnit = normalizeUnit(
    forecast.daily_units?.wind_speed_10m_max,
    "mph",
  );
  const rows = days.map((date, index) => {
    const code = valueAt(daily?.weather_code, index);
    const condition =
      typeof code === "number" ? weatherCodeLabels[code] ?? `Code ${code}` : "n/a";
    const low = formatNumber(valueAt(daily?.temperature_2m_min, index));
    const high = formatNumber(valueAt(daily?.temperature_2m_max, index));
    const rainChance = formatNumber(
      valueAt(daily?.precipitation_probability_max, index),
    );
    const rain = formatNumber(valueAt(daily?.precipitation_sum, index), 2);
    const wind = formatNumber(valueAt(daily?.wind_speed_10m_max, index));

    return `| ${date} | ${condition} | ${low}-${high} ${tempUnit} | ${rainChance}% | ${rain} ${rainUnit} | ${wind} ${windUnit} |`;
  });

  return `# Live 7-Day Weather Forecast

Source: Open-Meteo forecast API
Fetched: ${new Date().toLocaleString()}
Requested destination: ${location}
Resolved location: ${formatPlace(place)} (${place.latitude}, ${place.longitude})
Forecast timezone: ${forecast.timezone ?? place.timezone ?? "auto"}

| Date | Conditions | Low-High | Rain chance | Rain total | Max wind |
| --- | --- | --- | --- | --- | --- |
${rows.join("\n")}

Use this forecast as the weather input for the itinerary. Verify severe weather, closures, and outdoor reservations close to the travel date.`;
}

export const weatherNode: WorkflowNodeDefinition = {
  id: "weather",
  kind: "tool",
  title: "Weather Outlook",
  role: "Fetch a live seven-day weather forecast for the destination.",
  file: "src/workflows/example-flow/nodes/weather.ts",
  defaultModel: "",
  defaultInputMode: "connected",
  manualInput: "",
  systemPrompt: "",
  position: { x: 1, y: 0 },
  runTool: (input, options) => runWeatherLookup(input, options.signal),
  buildPrompt: (input) =>
    `Fetch a live seven-day forecast for this destination:\n${input}`,
};
