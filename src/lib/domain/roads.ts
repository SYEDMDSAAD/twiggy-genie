// Roads as lists of points. Nothing here needs the server, so the map in the browser uses the same code.
export type Spot = [lat: number, lng: number];

/** Google's polyline format: every point as the difference to the one before, in a few letters. */
export function encodeRoad(road: Spot[]): string {
  let out = "";
  let last: Spot = [0, 0];
  for (const spot of road) {
    for (const i of [0, 1] as const) {
      const step = Math.round(spot[i] * 1e5) - Math.round(last[i] * 1e5);
      let n = step < 0 ? ~(step << 1) : step << 1;
      for (; n >= 0x20; n >>= 5) out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      out += String.fromCharCode(n + 63);
    }
    last = spot;
  }
  return out;
}

export function decodeRoad(line: string): Spot[] {
  const road: Spot[] = [];
  const at = [0, 0];
  for (let i = 0; i < line.length;) {
    for (const k of [0, 1]) {
      let n = 0;
      for (let shift = 0, more = true; more; shift += 5) {
        const c = line.charCodeAt(i++) - 63;
        n |= (c & 0x1f) << shift;
        more = c >= 0x20;
      }
      at[k] += n & 1 ? ~(n >> 1) : n >> 1;
    }
    road.push([at[0] / 1e5, at[1] / 1e5]);
  }
  return road;
}

const LAT_METRES = 111_320;
/** Metres between two points. On the scale of one city, a flat map is exact enough. */
function metres(a: Spot, b: Spot): number {
  const x = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180) * LAT_METRES;
  return Math.hypot(x, (b[0] - a[0]) * LAT_METRES);
}
export const roadMetres = (road: Spot[]) => road.reduce((sum, spot, i) => (i ? sum + metres(road[i - 1], spot) : 0), 0);

/** The point after this many metres, and the road that is left from there. */
export function cutRoad(road: Spot[], after: number): Spot[] {
  let left = Math.max(0, after);
  for (let i = 1; i < road.length; i++) {
    const step = metres(road[i - 1], road[i]);
    if (left < step) {
      const share = left / step;
      const [a, b] = [road[i - 1], road[i]];
      return [[a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share], ...road.slice(i)];
    }
    left -= step;
  }
  return road.slice(-1);
}

/** Leaves out points that hardly change the line (Douglas-Peucker), so a road needs about 30 points instead of 300. */
export function simplify(road: Spot[], tolerance: number): Spot[] {
  if (road.length < 3) return road;
  const [a, b] = [road[0], road.at(-1)!];
  const length = metres(a, b);
  let far = 0;
  let at = 0;
  for (let i = 1; i < road.length - 1; i++) {
    const [p, q] = [metres(a, road[i]), metres(b, road[i])];
    const s = (length + p + q) / 2;
    // The height of the triangle, or simply the distance when the line starts and ends in one place.
    const off = length ? (2 * Math.sqrt(Math.max(0, s * (s - length) * (s - p) * (s - q)))) / length : p;
    if (off > far) [far, at] = [off, i];
  }
  if (far <= tolerance) return [a, b];
  return [...simplify(road.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(road.slice(at), tolerance)];
}
