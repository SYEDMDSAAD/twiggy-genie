"use client";
import { useState } from "react";

/** Copies `text`, and says so for a moment. */
export function Copy({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="min-h-11 px-2 underline underline-offset-4"
      aria-label={copied ? undefined : label}
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
