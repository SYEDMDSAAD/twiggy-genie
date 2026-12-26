// Collects the road from every restaurant to every place we deliver to, once, and saves it as data/roads.json. The app reads only
// that file, so the map keeps working when the road service doesn't. Run again only if restaurants or areas change.
// Roads: OSRM (project-osrm.org) on OpenStreetMap data, © OpenStreetMap contributors, ODbL. Its demo server allows one request a second.
import { readFileSync, writeFileSync } from "node:fs";
import { CITIES } from "../src/lib/domain/geo";
import { decodeRoad, encodeRoad, simplify, type Spot } from "../src/lib/domain/roads";

const restaurants: { id: string; city: string; lat: number; lng: number }[] = JSON.parse(
  readFileSync("data/restaurants.json", "utf8"),
);
const at = ([lat, lng]: readonly [number, number]) => `${lng},${lat}`;

const roads: Record<string, Record<string, string>> = {};
for (const r of restaurants) {
  const city = CITIES[r.city];
  // The last one, without a name, is the middle of the city. People who only named their city live there.
  const places: [string, readonly [number, number]][] = [...Object.entries(city.areas), ["", [city.lat, city.lng]]];
  const kitchen = at([r.lat, r.lng]);
  // One round trip: kitchen, first area, kitchen, second area, and so on. Every second leg is a delivery.
  const stops = places.flatMap(([, spot]) => [kitchen, at(spot)]).join(";");
  const started = Date.now();
  const response = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${stops}?overview=false&steps=true&geometries=polyline`,
    { headers: { "User-Agent": "food-demo-road-builder/1.0" }, signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) throw new Error(`${r.id}: ${response.status} ${await response.text()}`);
  const { routes } = (await response.json()) as { routes: { legs: { steps: { geometry: string }[] }[] }[] };
  roads[r.id] = Object.fromEntries(
    places.map(([name], i) => {
      const all = routes[0].legs[i * 2].steps.flatMap((s) => decodeRoad(s.geometry));
      const road = all.filter((spot, j) => !j || spot[0] !== all[j - 1][0] || spot[1] !== all[j - 1][1]);
      return [name, encodeRoad(simplify(road as Spot[], 12))];
    }),
  );
  process.stdout.write(`\r${Object.keys(roads).length} of ${restaurants.length}`);
  await new Promise((done) => setTimeout(done, Math.max(0, 1_050 - (Date.now() - started))));
}
writeFileSync("data/roads.json", `${JSON.stringify(roads, null, 1)}\n`);
console.log("\nSaved data/roads.json");
