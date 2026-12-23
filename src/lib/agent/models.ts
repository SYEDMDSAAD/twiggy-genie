import { geminiModel } from "./gemini";
import { withinDailyLimit } from "./limits";
import { rulesModel } from "./rules";
import type { Model } from "./types";

/** Tried in order. The rules parser is always last, so a turn never ends without an answer. */
export function models(): Model[] {
  if (process.env.LLM_PROVIDER !== "gemini") return [rulesModel];
  if (!withinDailyLimit("chat", Number(process.env.LLM_DAILY_TURNS ?? 1500))) return [rulesModel];
  // Each model has its own rate limit, so a busy one hands over at once. If all are busy, wait and try the first two again.
  const names = `${process.env.LLM_MODEL ?? ""},${process.env.LLM_FALLBACK_MODEL ?? ""}`
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  return [...names.map((n) => geminiModel(n)), ...names.slice(0, 2).map((n) => geminiModel(n, 1000)), rulesModel];
}
