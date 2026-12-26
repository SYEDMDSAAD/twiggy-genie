// One delivery is two roads and five times. Where the rider is follows from the clock, like the order's status. So nobody has to
// send positions: the server, the map in the browser and an assistant use this same code and always agree.
import { cutRoad, decodeRoad, roadMetres } from "./roads";

export const RIDE_STEPS = ["TO_KITCHEN", "AT_KITCHEN", "TO_YOU", "NEAR", "DELIVERED"] as const;
export type RideStep = (typeof RIDE_STEPS)[number];

export interface Ride {
  rider: string;
  kitchen: string;
  to_kitchen: string;
  to_you: string;
  /** When each step starts, in milliseconds. */
  starts: Record<RideStep, number>;
}

/** The last stretch takes longer, because the streets near a home are small. */
const roadDone = (time: number) => (time < 0.75 ? (time / 0.75) * 0.88 : 0.88 + ((time - 0.75) / 0.25) * 0.12);

export const inWords = (metres: number) =>
  metres < 950 ? `${Math.max(50, Math.round(metres / 50) * 50)} m` : `${(metres / 1000).toFixed(1)} km`;

// Facts come from code. An AI that words them could say "delivered" while the food is still on the road.
const SAY: Record<RideStep, (ride: Ride, far: string) => string> = {
  TO_KITCHEN: (ride, far) => `${ride.rider} is on the way to ${ride.kitchen}, ${far} to go.`,
  AT_KITCHEN: (ride) => `${ride.rider} is at ${ride.kitchen}, waiting for your food.`,
  TO_YOU: (ride, far) => `${ride.rider} has your food and is ${far} away.`,
  NEAR: (ride, far) => `Almost there: ${ride.rider} is ${far} away.`,
  DELIVERED: (ride) => `${ride.rider} delivered your food.`,
};

export function rideAt(ride: Ride, now: number) {
  const { starts } = ride;
  const step = RIDE_STEPS.findLast((s) => now >= starts[s]) ?? "TO_KITCHEN";
  const collecting = step === "TO_KITCHEN" || step === "AT_KITCHEN";
  const road = decodeRoad(collecting ? ride.to_kitchen : ride.to_you);
  const [from, to] = collecting ? [starts.TO_KITCHEN, starts.AT_KITCHEN] : [starts.TO_YOU, starts.DELIVERED];
  const time = Math.min(1, Math.max(0, (now - from) / (to - from)));
  const left = cutRoad(road, roadMetres(road) * roadDone(time));
  const metres = roadMetres(left);
  return { step, collecting, left, at: left[0], metres, message: SAY[step](ride, inWords(metres)) };
}
