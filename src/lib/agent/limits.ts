let today = "";
const used = new Map<string, number>();

/** A daily ceiling, so a busy day or a bot can't spend the whole budget. Counted per server instance. */
export function withinDailyLimit(name: string, limit: number): boolean {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== today) used.clear();
  today = day;
  const count = (used.get(name) ?? 0) + 1;
  used.set(name, count);
  return count <= limit;
}
