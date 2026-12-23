// Time of day and weather, for suggestions that fit the moment.
import { searchRestaurants } from "../domain/catalog";
import { CITIES, istMinutes } from "../domain/geo";
import type { User } from "../domain/types";
import { parseRequest } from "./request";

const cache = new Map<string, { at: number; weather: Promise<string | null> }>();

/** Open-Meteo is free and needs no key. We send only the city's coordinates, never the user's address. */
async function fetchWeather(city: string): Promise<string | null> {
  try {
    const { lat, lng } = CITIES[city];
    const response = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`,
      { signal: AbortSignal.timeout(2500) },
    );
    if (!response.ok) return null;
    const { current } = (await response.json()) as {
      current: { temperature_2m: number; precipitation: number; weather_code: number };
    };
    const rain = current.precipitation > 0 || current.weather_code >= 51;
    const feel = rain ? "raining" : current.temperature_2m >= 32 ? "hot" : current.temperature_2m <= 18 ? "cool" : "pleasant";
    return `${feel}, ${Math.round(current.temperature_2m)}°C`;
  } catch {
    return null; // weather is a nicety, so ordering never waits on it
  }
}

export async function getMoment(city: string, now = new Date()) {
  let hit = cache.get(city);
  if (!hit || Date.now() - hit.at > 30 * 60_000) cache.set(city, (hit = { at: Date.now(), weather: fetchWeather(city) }));
  const minutes = istMinutes(now);
  const hour = Math.floor(minutes / 60);
  const part =
    hour < 5
      ? "late night"
      : hour < 11
        ? "breakfast"
        : hour < 16
          ? "lunch"
          : hour < 19
            ? "evening snack"
            : hour < 23
              ? "dinner"
              : "late night";
  return {
    time: `${String(hour).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")} IST`,
    part_of_day: part,
    weather: await hit.weather,
  };
}

interface Idea {
  label: string;
  search: { cuisine?: string; min_spice?: number; max_spice?: number; sort_by?: "eta" | "price" };
}
/** Search filters that suit the moment, best first. The start screen shows the first three that find a dish. */
export function ideasFor(moment: { part_of_day: string; weather: string | null }): Idea[] {
  const ideas: Idea[] = [];
  if (moment.weather?.startsWith("raining")) ideas.push({ label: "Rainy day bite", search: { cuisine: "Street Food" } });
  else if (moment.weather?.startsWith("hot"))
    ideas.push({ label: "Light for the heat", search: { cuisine: "Healthy", max_spice: 2 } });
  else if (moment.weather?.startsWith("cool")) ideas.push({ label: "Something warming", search: { min_spice: 3 } });
  const byTime: Record<string, Idea> = {
    breakfast: { label: "Breakfast", search: { cuisine: "South Indian", max_spice: 2 } },
    lunch: { label: "Lunch", search: { cuisine: "North Indian" } },
    "evening snack": { label: "Evening snack", search: { cuisine: "Street Food" } },
    dinner: { label: "Dinner", search: { cuisine: "Biryani" } },
    "late night": { label: "Late night sweet", search: { cuisine: "Desserts" } },
  };
  return [
    ...ideas,
    byTime[moment.part_of_day],
    { label: "Quick and healthy", search: { cuisine: "Healthy" } },
    { label: "Loved nearby", search: {} },
    { label: "Fastest to you", search: { sort_by: "eta" } },
    { label: "Easy on the wallet", search: { sort_by: "price" } },
  ]; // the last two always find something
}

/** Things to say on the start screen, each tried on the menus first: of every line, the first one that finds food right now. */
export async function examplesFor(user: User, part_of_day: string): Promise<string[]> {
  const meal = ["breakfast", "lunch", "dinner"].includes(part_of_day) ? part_of_day : "khana";
  const lines = [
    ["Something spicy under ₹300 in 30 minutes", "Something spicy under ₹500"],
    [`Kuch halka sa ${meal}, jaldi`, "Kuch meetha, jaldi"],
    ["Biryani for two", "Kadai paneer for two", "Masala dosa for two", "Idli sambar for two"],
  ];
  const works = async (words: string) =>
    (await searchRestaurants(user, { ...parseRequest(words).search, limit: 1 })).total_matches > 0;
  const examples: string[] = [];
  for (const line of lines)
    for (const words of line)
      if (await works(words)) {
        examples.push(words);
        break;
      }
  return examples;
}
