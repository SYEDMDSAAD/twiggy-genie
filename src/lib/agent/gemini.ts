import { GoogleGenAI, ThinkingLevel, type Content, type Part } from "@google/genai";
import { systemPrompt } from "./prompt";
import type { Message, Model, ToolCall } from "./types";

let client: GoogleGenAI | undefined;
export function getClient() {
  // With a key we use the Gemini API. Without one, Vertex AI signs in as the Cloud Run service account.
  return (client ??= process.env.GEMINI_API_KEY
    ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
    : new GoogleGenAI({
        vertexai: true,
        project: process.env.GOOGLE_CLOUD_PROJECT,
        location: process.env.GOOGLE_CLOUD_LOCATION ?? "global",
      }));
}

const slowUntil = new Map<string, number>();
/** A model that was silent is asked last for five minutes, so the next messages don't wait for it again. */
export const isSlow = (model: string) => (slowUntil.get(model) ?? 0) > Date.now();

/**
 * `patience` is how long a model may stay silent before the next one is asked. Usually it starts to answer in 1.0 to 1.5 seconds.
 * `pause` is a wait before asking, which is usually enough for a rate limit to clear.
 */
export function geminiModel(model: string, { patience = 3_000, pause = 0 } = {}): Model {
  return {
    name: model,
    async generate({ context, history, tools, onText, signal }) {
      if (pause) await new Promise((r) => setTimeout(r, pause + Math.random() * pause));
      const stall = new AbortController();
      const timer = setTimeout(() => {
        slowUntil.set(model, Date.now() + 5 * 60_000);
        stall.abort();
      }, patience);
      try {
        const stream = await getClient().models.generateContentStream({
          model,
          contents: toContents(history, model),
          config: {
            systemInstruction: systemPrompt(context),
            tools: [
              {
                functionDeclarations: tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parametersJsonSchema: t.inputSchema,
                })),
              },
            ],
            temperature: 0.2,
            maxOutputTokens: 2048,
            abortSignal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, // the tools do the hard checks, so speed matters more
            httpOptions: { timeout: 20_000 },
          },
        });
        const parts: Part[] = [];
        let usage = { input: 0, output: 0 };
        for await (const chunk of stream) {
          clearTimeout(timer);
          for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
            parts.push(part);
            if (part.text && !part.thought) onText(part.text);
          }
          const u = chunk.usageMetadata;
          if (u) usage = { input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
        }
        const calls: ToolCall[] = parts
          .filter((p) => p.functionCall)
          .map((p, i) => ({
            id: p.functionCall!.id ?? `call_${Date.now()}_${i}`,
            name: p.functionCall!.name!,
            args: p.functionCall!.args ?? {},
          }));
        const text = parts
          .filter((p) => p.text && !p.thought)
          .map((p) => p.text)
          .join("");
        if (!text && !calls.length) throw new Error("Empty reply from the model");
        return { text, calls, usage, model, raw: { model, parts } };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function toContents(history: Message[], model: string): Content[] {
  const contents: Content[] = [];
  const push = (role: string, parts: Part[]) => {
    const last = contents.at(-1);
    if (last?.role === role) last.parts!.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };
  for (const m of history) {
    if (m.role === "user") push("user", [{ text: m.text }]);
    else if (m.role === "tool")
      push("user", [{ functionResponse: { id: m.id, name: m.name, response: m.ok ? { output: m.data } : { error: m.data } } }]);
    // Gemini signs its own parts and wants them back unchanged. For parts from another model, use its documented placeholder.
    else if (m.raw?.model === model) push("model", m.raw.parts as Part[]);
    else
      push("model", [
        ...(m.text ? [{ text: m.text }] : []),
        ...m.calls.map((c) => ({
          functionCall: { id: c.id, name: c.name, args: c.args },
          thoughtSignature: "skip_thought_signature_validator",
        })),
      ]);
  }
  return contents;
}
