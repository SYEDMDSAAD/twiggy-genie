"use client";
import { useCallback, useEffect, useRef, useState } from "react";

const RATE = 24_000; // samples a second, as /api/speech sends them

let sound: AudioContext | undefined;
/** Browsers allow sound only after a tap, so this runs inside the tap on the microphone or the speaker button. */
function allowSound() {
  sound ??= new AudioContext({ sampleRate: RATE });
  void sound.resume();
}

/** Plays Genie's last reply while it is still arriving, and finishes when the last word has been said. */
async function playReply(signal: AbortSignal) {
  const response = await fetch("/api/speech", { signal });
  if (!response.ok || !response.body || !sound) throw new Error("No voice");
  const volume = sound.createGain();
  volume.connect(sound.destination);
  signal.addEventListener("abort", () => volume.disconnect());

  const reader = response.body.getReader();
  let waiting = new Uint8Array(0);
  let startAt = sound.currentTime + 0.05;
  for (let done = false; !done;) {
    const next = await reader.read();
    done = next.done;
    if (next.value) {
      const joined = new Uint8Array(waiting.length + next.value.length);
      joined.set(waiting);
      joined.set(next.value, waiting.length);
      waiting = joined;
    }
    if (!done && waiting.length < RATE / 2) continue; // play a quarter of a second at a time: very short pieces click
    const samples = new Int16Array(waiting.slice(0, waiting.length - (waiting.length % 2)).buffer);
    waiting = waiting.slice(samples.byteLength);
    if (!samples.length) continue;
    const piece = sound.createBufferSource();
    piece.buffer = sound.createBuffer(1, samples.length, RATE);
    piece.buffer.copyToChannel(
      Float32Array.from(samples, (s) => s / 32_768),
      0,
    );
    piece.connect(volume);
    startAt = Math.max(startAt, sound.currentTime);
    piece.start(startAt);
    startAt += piece.buffer.duration;
  }
  await new Promise((resolve) => setTimeout(resolve, (startAt - sound!.currentTime) * 1000));
}

/** The browser's own voice, only for when ours is busy. A calmer Indian voice is chosen if there is one. */
const browserVoice = (text: string) =>
  new Promise<void>((resolve) => {
    if (!window.speechSynthesis) return resolve(); // some in-app browsers have none
    const words = new SpeechSynthesisUtterance(text.replace(/₹(\d+(?:,\d+)*)/g, "$1 rupees"));
    words.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-") === words.lang);
    words.voice = voices.find((v) => /natural|neerja|swara|heera|google/i.test(v.name)) ?? voices[0] ?? null;
    words.rate = 0.95;
    words.volume = 0.85;
    words.onend = words.onerror = () => resolve();
    speechSynthesis.speak(words);
  });

const PROBLEMS: Record<string, string> = {
  "not-allowed": "Twiggy can't use the microphone. Allow it in your browser's address bar, then tap the microphone again.",
  // iPhones say this if dictation is switched off, and in some apps and Home Screen sites.
  "service-not-allowed":
    "Voice typing isn't available here. On an iPhone, open Twiggy in Safari and check that Dictation is on in Settings, or tap the microphone on your keyboard.",
  "audio-capture": "No microphone found. You can type instead.",
  network: "Voice typing needs an internet connection. You can type instead.",
};

/** Talking to Genie. `onWords` gets the words while they are being spoken, and `onHeard` the finished sentence. */
export function useVoice({ onWords, onHeard }: { onWords: (text: string) => void; onHeard: (text: string) => void }) {
  const [canListen, setCanListen] = useState(false);
  const [state, setState] = useState<"quiet" | "listening" | "speaking">("quiet");
  const [aloud, setAloud] = useState(false); // read replies aloud
  const [problem, setProblem] = useState("");
  const microphone = useRef<any>(null);
  const speaking = useRef<AbortController>(null);
  const byVoice = useRef(false); // the last message was spoken, so listen again after the reply
  const tapped = useRef(false); // iPhones allow the microphone only after a tap, so listening again by ourselves may fail. That's no problem to report
  const handlers = useRef({ onWords, onHeard });
  handlers.current = { onWords, onHeard };
  const wantsSound = useRef(aloud);
  wantsSound.current = aloud;

  const hush = useCallback(() => {
    speaking.current?.abort();
    window.speechSynthesis?.cancel();
    setState((s) => (s === "speaking" ? "quiet" : s));
  }, []);
  const listen = useCallback(() => {
    hush();
    setProblem("");
    try {
      microphone.current.start();
      setState("listening");
    } catch {
      /* already listening */
    }
  }, [hush]);

  useEffect(() => {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return;
    const r = new Recognition();
    r.lang = "en-IN"; // understands Indian English and most Hinglish
    r.interimResults = true;
    r.onresult = (e: any) => {
      const words = Array.from(e.results as any[], (part) => part[0].transcript).join("");
      if (!e.results[e.results.length - 1].isFinal) return handlers.current.onWords(words);
      byVoice.current = true;
      setAloud(true); // someone who speaks wants to hear the answer
      handlers.current.onHeard(words);
    };
    r.onerror = (e: any) => setProblem((tapped.current && PROBLEMS[e.error]) || "");
    r.onend = () => setState((s) => (s === "listening" ? "quiet" : s));
    microphone.current = r;
    setCanListen(true);
    return () => {
      r.abort();
      speaking.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  return {
    canListen,
    state,
    aloud,
    problem,
    hush,
    /** Stops talking and listening, because the user did something else. */
    stop: () => {
      hush();
      microphone.current?.abort();
    },
    toggleListening: () => {
      allowSound();
      tapped.current = true;
      if (state === "listening") microphone.current.stop();
      else listen();
    },
    toggleAloud: () => {
      allowSound();
      if (aloud) hush();
      setAloud(!aloud);
    },
    /** Reads the reply that has just finished. After a spoken message it then listens again, so a whole order needs one tap. */
    say: async (text: string, { listenAfter = true } = {}) => {
      const spoken = byVoice.current;
      byVoice.current = false;
      if (!(wantsSound.current || spoken) || !text) return;
      hush();
      const mine = (speaking.current = new AbortController());
      setState("speaking");
      await playReply(mine.signal).catch(() => (mine.signal.aborted ? undefined : browserVoice(text)));
      if (mine.signal.aborted) return;
      setState("quiet");
      tapped.current = false;
      if (spoken && listenAfter) listen();
    },
  };
}
