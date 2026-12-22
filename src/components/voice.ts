"use client";
import { useEffect, useRef, useState } from "react";

/** Speech in and out, using what the browser already has. No audio passes through our server. */
export function useVoice(onHeard: (text: string) => void) {
  const [canListen, setCanListen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false); // read replies aloud
  const recognition = useRef<any>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;

  useEffect(() => {
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) return;
    const r = new Recognition();
    r.lang = "en-IN"; // understands Indian English and most Hinglish
    r.onresult = (e: any) => { setSpeaking(true); heard.current(e.results[0][0].transcript); };
    r.onend = r.onerror = () => setListening(false);
    recognition.current = r;
    setCanListen(true);
    return () => { r.abort(); speechSynthesis.cancel(); };
  }, []);

  return {
    canListen, listening, speaking,
    toggleSpeaking: () => setSpeaking((on) => { if (on) speechSynthesis.cancel(); return !on; }),
    toggleListening: () => {
      if (listening) return recognition.current.stop();
      speechSynthesis.cancel();
      try { recognition.current.start(); setListening(true); } catch { /* already starting */ }
    },
    say: (text: string) => {
      if (!speaking || !text) return;
      const utterance = new SpeechSynthesisUtterance(text.replace(/₹\s?([\d,]+)/g, "$1 rupees"));
      utterance.lang = /[\u0900-\u097F]/.test(text) ? "hi-IN" : "en-IN";
      speechSynthesis.cancel();
      speechSynthesis.speak(utterance);
    },
  };
}
