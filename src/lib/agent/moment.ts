// Time of day and weather, for suggestions that fit the moment.
import { searchRestaurants, type SearchInput } from "../domain/catalog";
import { CITIES, istMinutes } from "../domain/geo";
import { roleOf } from "../domain/meal";
import { baseName } from "../domain/pivot";
import { dislikes } from "../domain/reviews";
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

/** An idea, and the searches to try for it in turn, because no city has every kind of kitchen open. */
type Idea = [label: string, ...searches: SearchInput[]];
const FOR_THE_WEATHER: Record<string, Idea> = {
  raining: ["Rainy day bite", { cuisine: "Street Food" }],
  hot: ["Light for the heat", { query: "healthy", max_spice: 2 }],
  cool: ["Something warming", { min_spice: 3 }],
};
const FOR_THE_HOUR: Record<string, Idea> = {
  breakfast: ["Breakfast", { cuisine: "South Indian", max_spice: 2 }, { query: "paratha" }],
  lunch: ["Lunch", { query: "thali" }, { cuisine: "North Indian" }],
  "evening snack": ["Evening snack", { cuisine: "Street Food" }, { query: "vada" }],
  dinner: ["Dinner", { cuisine: "Biryani" }, { cuisine: "North Indian" }],
  "late night": ["Late night bite", { cuisine: "Desserts" }, { cuisine: "Biryani" }],
};
const ANY_TIME: Idea[] = [
  ["Light and healthy", { query: "healthy" }],
  ["Loved nearby", {}],
  ["Fastest to you", { sort_by: "eta" }],
  ["Easy on the wallet", { sort_by: "price", max_price: Infinity }], // so that even a tiny budget gets one idea
];

/** Three different dishes within the user's budget, the most fitting first. Each has passed their own food rules. */
export async function ideasFor(user: User, { part_of_day, weather }: { part_of_day: string; weather: string | null }) {
  const shown = new Set<string>();
  const { dishes: bad, kitchens } = await dislikes(user);
  const find = async (label: string, search: SearchInput) => {
    const { restaurants } = await searchRestaurants(user, { max_price: user.budget, ...search, limit: 5 });
    const dishes = restaurants
      .filter((r) => !kitchens.has(r.id))
      .flatMap((r) => r.matching_dishes.filter((d) => !bad.has(d.id)).map((d) => ({ ...d, restaurant: r.name })));
    // Two sizes of one dish aren't two ideas, and rice on its own isn't a dinner.
    const dish = dishes.find((d) => !shown.has(baseName(d.name)) && (search.query || roleOf(d.name) !== "staple"));
    if (!dish) return undefined;
    shown.add(baseName(dish.name));
    const { id, name, veg_type, restaurant, price, eta_minutes } = dish;
    return { label, dish_id: id, dish: name, veg_type, restaurant, price, eta_minutes };
  };
  const ideas = [];
  for (const [label, ...searches] of [
    FOR_THE_WEATHER[weather?.split(",")[0] ?? ""],
    FOR_THE_HOUR[part_of_day],
    ...ANY_TIME,
  ].filter(Boolean)) {
    let idea: Awaited<ReturnType<typeof find>>;
    for (const search of searches) idea ??= await find(label, search);
    if (idea && ideas.push(idea) === 3) break;
  }
  return ideas;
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
