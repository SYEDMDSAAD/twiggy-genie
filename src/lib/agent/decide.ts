import { ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { getClient } from "./gemini";
import { withinDailyLimit } from "./limits";
import { modelNames } from "./models";

/**
 * Asks the AI one small question that has to be answered on a form. Null means no usable answer: too slow, too busy, or not on
 * the form. So whoever asks must always have an answer of their own.
 */
export async function decide<T>(rules: string, facts: unknown, form: z.ZodType<T>, patience = 5_000): Promise<T | null> {
  if (process.env.LLM_PROVIDER !== "gemini" || !withinDailyLimit("decide", 1500)) return null;
  const { $schema, ...schema } = z.toJSONSchema(form) as Record<string, unknown>;
  const timeUp = AbortSignal.timeout(patience);
  for (const model of modelNames().slice(0, 2)) {
    try {
      const { text } = await getClient().models.generateContent({
        model,
        contents: JSON.stringify(facts),
        config: {
          systemInstruction: rules,
          responseMimeType: "application/json",
          responseJsonSchema: schema,
          temperature: 0,
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: timeUp,
        },
      });
      return form.parse(JSON.parse(text ?? ""));
    } catch (e) {
      console.error(`${model} gave no usable answer:`, e instanceof Error ? e.message.slice(0, 200) : e);
      if (timeUp.aborted) return null;
    }
  }
  return null;
}
export type Decide = typeof decide;
