// Genie's voice. The voices built into browsers sound harsh, so replies are read by a soft Gemini voice, streamed as it is made.
import { GoogleGenAI, Modality } from "@google/genai";
import { DomainError } from "../domain/types";
import { withinDailyLimit } from "./limits";

const VOICE = "Callirrhoe"; // the least sharp of six we measured, in English and in Hinglish
const STYLE = "Say this in a soft, warm Indian voice, lightly and conversationally, a little quicker than normal:\n"; // about 145 words a minute
// Each one has its own limit of about ten requests a minute, so a busy one hands over to the next.
const SOURCES = [
  ["gemini-2.5-flash-tts", "global"],
  ["gemini-2.5-flash-preview-tts", "global"],
  ["gemini-2.5-flash-tts", "us-central1"],
] as const;
const FIRST_SOUND_MS = 5_000;

/** The words to say: prices and sizes as a person would read them, and no symbols. */
export const spokenText = (text: string) =>
  text
    .replace(/₹\s?(\d+(?:,\d+)*)/g, (_, amount) => `${amount} ${/\p{Script=Devanagari}/u.test(text) ? "रुपये" : "rupees"}`)
    .replace(/ \(Regular\)/g, "")
    .replace(/\((Large|Combo|Special)\)/g, (_, size) => size.toLowerCase())
    .replace(/(\d) min\b/g, "$1 minutes")
    .replace(/[*_#×]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);

/** Sound as 16-bit samples, 24,000 a second. If no voice is free this throws, and the browser uses its own voice. */
export async function speak(text: string): Promise<ReadableStream<Uint8Array>> {
  if (process.env.LLM_PROVIDER === "gemini" && withinDailyLimit("speech", Number(process.env.LLM_DAILY_TURNS ?? 1500))) {
    for (const [model, location] of SOURCES) {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), FIRST_SOUND_MS);
      try {
        const sound = makeSound(model, location, text, stop.signal);
        const first = await sound.next(); // wait for real sound before promising any
        if (!first.done) {
          return new ReadableStream({
            start: (out) => out.enqueue(first.value),
            async pull(out) {
              const next = await sound.next();
              if (next.done) out.close();
              else out.enqueue(next.value);
            },
            cancel: () => stop.abort(), // the listener pressed stop
          });
        }
      } catch (error) {
        console.error(`Voice ${model} in ${location} failed:`, error instanceof Error ? error.message.slice(0, 200) : error);
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw new DomainError("VOICE_UNAVAILABLE", "Genie's voice is busy.");
}

async function* makeSound(
  model: string,
  location: string,
  text: string,
  abortSignal: AbortSignal,
): AsyncGenerator<Uint8Array, void> {
  const client = process.env.GEMINI_API_KEY
    ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
    : new GoogleGenAI({ vertexai: true, project: process.env.GOOGLE_CLOUD_PROJECT, location });
  const stream = await client.models.generateContentStream({
    model,
    contents: STYLE + spokenText(text),
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
      abortSignal,
    },
  });
  for await (const chunk of stream) {
    for (const part of chunk.candidates?.[0]?.content?.parts ?? [])
      if (part.inlineData?.data) yield Buffer.from(part.inlineData.data, "base64");
  }
}
