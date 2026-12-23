const used = new Map<string, number>();

/** A daily ceiling, so a busy day or a bot can't spend the whole budget. Counted per server instance. */
export function withinDailyLimit(name: string, limit: number): boolean {
  const key = `${name} ${new Date().toISOString().slice(0, 10)}`;
  if (!used.has(key)) used.clear(); // a new day
  const count = (used.get(key) ?? 0) + 1;
  used.set(key, count);
  return count <= limit;
}
