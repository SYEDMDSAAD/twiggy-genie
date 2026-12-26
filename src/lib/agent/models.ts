import { geminiModel, isSlow } from "./gemini";
import { withinDailyLimit } from "./limits";
import { rulesModel } from "./rules";
import type { Model } from "./types";

/** The models to ask, one that was silent lately last. */
export const modelNames = () =>
  `${process.env.LLM_MODEL ?? ""},${process.env.LLM_FALLBACK_MODEL ?? ""}`
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean)
    .sort((a, b) => Number(isSlow(a)) - Number(isSlow(b)));

/** Tried in order. The rules parser is always last, so a turn never ends without an answer. */
export function models(): Model[] {
  if (process.env.LLM_PROVIDER !== "gemini") return [rulesModel];
  if (!withinDailyLimit("chat", Number(process.env.LLM_DAILY_TURNS ?? 1500))) return [rulesModel];
  // Each model has its own rate limit, so a busy or silent one hands over. If all fail, wait and try the first two again.
  const names = modelNames();
  return [
    ...names.map((n) => geminiModel(n)),
    ...names.slice(0, 2).map((n) => geminiModel(n, { pause: 1_000, patience: 6_000 })),
    rulesModel,
  ];
}
