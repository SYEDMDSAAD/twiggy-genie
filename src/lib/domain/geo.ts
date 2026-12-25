import { DomainError } from "./types";

// Localities stand in for a geocoder: the user picks one and we know where it is. Coordinates are approximate.
export const CITIES: Record<string, { lat: number; lng: number; areas: Record<string, [number, number]> }> = {
  Bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    areas: {
      "MG Road": [12.9756, 77.6068],
      Indiranagar: [12.9784, 77.6408],
      Koramangala: [12.9352, 77.6245],
      Jayanagar: [12.925, 77.5938],
      Malleshwaram: [13.0035, 77.5709],
    },
  },
  Mumbai: {
    lat: 19.076,
    lng: 72.8777,
    areas: {
      "Bandra West": [19.0596, 72.8295],
      Dadar: [19.0178, 72.8478],
      "Andheri East": [19.1155, 72.8727],
      Powai: [19.1176, 72.906],
      Chembur: [19.0522, 72.9005],
    },
  },
  Delhi: {
    lat: 28.6139,
    lng: 77.209,
    areas: {
      "Connaught Place": [28.6315, 77.2167],
      "Karol Bagh": [28.6519, 77.1909],
      "Hauz Khas": [28.5494, 77.2001],
      "Lajpat Nagar": [28.5677, 77.2433],
      "Dhaula Kuan": [28.5921, 77.1616],
    },
  },
  Hyderabad: {
    lat: 17.385,
    lng: 78.4867,
    areas: {
      "Banjara Hills": [17.4126, 78.4482],
      Abids: [17.3921, 78.4767],
      Secunderabad: [17.4399, 78.4983],
      Charminar: [17.3616, 78.4747],
      Uppal: [17.4058, 78.5591],
    },
  },
  Chennai: {
    lat: 13.0827,
    lng: 80.2707,
    areas: {
      "T Nagar": [13.0418, 80.2341],
      Mylapore: [13.0339, 80.2707],
      "Anna Nagar": [13.085, 80.2101],
      Egmore: [13.0732, 80.2609],
      Perambur: [13.1143, 80.2329],
    },
  },
  Pune: {
    lat: 18.5204,
    lng: 73.8567,
    areas: {
      "Koregaon Park": [18.5362, 73.894],
      Kothrud: [18.5074, 73.8077],
      Shivajinagar: [18.5308, 73.8475],
      Camp: [18.5122, 73.8798],
      Hadapsar: [18.5089, 73.926],
    },
  },
};
/** The names of the areas in each city, for the forms. */
export const AREAS = Object.fromEntries(Object.entries(CITIES).map(([name, c]) => [name, Object.keys(c.areas)]));

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
  blr: "Bengaluru",
  bombay: "Mumbai",
  newdelhi: "Delhi",
  delhincr: "Delhi",
  madras: "Chennai",
  hyd: "Hyderabad",
  poona: "Pune",
};

export function parseCity(input: string): string {
  const key = input.toLowerCase().replace(/[^a-z]/g, "");
  const city = Object.keys(CITIES).find((name) => name.toLowerCase() === key) ?? CITY_ALIASES[key];
  if (!city)
    throw new DomainError("UNKNOWN_CITY", `Twiggy doesn't deliver in "${input}". Cities: ${Object.keys(CITIES).join(", ")}.`);
  return city;
}

export interface Point {
  lat: number;
  lng: number;
}

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h)); // haversine: distance over the Earth's surface
}

const ROAD_FACTOR = 1.3; // roads are longer than a straight line
const SCOOTER_KMH = 25;

export const travelMinutes = (from: Point, to: Point) =>
  Math.max(2, Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / SCOOTER_KMH) * 60));

/** Delivery ETA = prep time + travel time, as the brief defines it. */
export const etaMinutes = (prep: number, from: Point, to: Point) => prep + travelMinutes(from, to);

/** Minutes since midnight in India. The server clock is UTC, so never use getHours(). */
export function istMinutes(now: Date): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
}

/** Handles hours that cross midnight, such as 18:00-02:00. */
export function withinHours(openHours: string, now: Date): boolean {
  const [open, close] = openHours.split("-").map((time) => {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  });
  const t = istMinutes(now);
  return open < close ? t >= open && t < close : t >= open || t < close;
}
