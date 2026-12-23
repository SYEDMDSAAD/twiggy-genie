// The order simulator. Status is worked out from the clock, not from a background timer, so it
// survives restarts, works with several servers, and always gives the same answer for the same moment.
export type OrderStatus = "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";

/** Seconds after placing the order when each stage starts. */
const STAGES: [OrderStatus, number][] = [
  ["PLACED", 0],
  ["ACCEPTED", 20],
  ["PREPARING", 45],
  ["OUT_FOR_DELIVERY", 90],
  ["DELIVERED", 150],
];
const speed = () => Number(process.env.SIM_SPEED ?? 1) || 1;

export interface Clocked {
  placed_at: Date;
  cancelled_at: Date | null;
}

export function statusAt(order: Clocked, now: Date): OrderStatus {
  if (order.cancelled_at) return "CANCELLED";
  const elapsed = ((now.getTime() - order.placed_at.getTime()) / 1000) * speed();
  return STAGES.findLast(([, start]) => elapsed >= start)?.[0] ?? "PLACED";
}

export function timeline(order: Clocked, now: Date) {
  const end = order.cancelled_at ?? now;
  const reached = STAGES.map(([status, start]) => ({
    status,
    at: new Date(order.placed_at.getTime() + (start * 1000) / speed()),
  })).filter((s) => s.at <= end || s.status === "PLACED");
  if (order.cancelled_at) reached.push({ status: "CANCELLED", at: order.cancelled_at });
  return reached.map((s) => ({ status: s.status, at: s.at.toISOString() }));
}
