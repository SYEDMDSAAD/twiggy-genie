export type Language = "English" | "Hinglish (Hindi in Latin letters)" | "Hindi in Devanagari script";

// Words that are common in Hinglish and aren't English words or dish names.
const HINGLISH =
  /\b(namaste|namaskar|shukriya|dhanyavaa?d|hai|hain|haan|nahi|nahin|kuch|kya|karo|kardo|kar do|kar dein|karein|chahiye|mujhe|mera|mere|meri|aap|aapka|aapke|bhai|yaar|wala|wali|wale|andar|teekha|theek|thoda|zyada|accha|acha|jaldi|bhookh|khana|dikhao|batao|mangwao|mangwa|mangao|manga|de do|dedo|chaiye|gaya|liye|aur|dhundo|abhi|kitna|kitne|mein|iske|uske|saath|milega|milegi|milta|bhi|koi|yeh|woh|hoga|wahi|lao|bolo)\b/gi;

// These are Hinglish too, but the search needs them: "meetha" is a dessert.
const WISHES =
  /\b(isse|usse|sast[aei]|mehng[aei]|teekh[ei]|meeth[aei]|thand[aei]|halk[aei]|chatpat[aei]|pehl[aei]|d(?:oo|u)sr[aei]|teesr[aei])\b/gi;

export const withoutHinglish = (text: string) => text.replace(HINGLISH, " ");
export const hinglishWords = (text: string) => [HINGLISH, WISHES].flatMap((words) => text.match(words) ?? []).length;

/** The model kept answering English messages in Hinglish, so code picks the language. Short replies like "2" keep the earlier one. */
export function languageOf(messages: string[]): Language {
  for (const text of [...messages].reverse()) {
    if (/\p{Script=Devanagari}/u.test(text)) return "Hindi in Devanagari script";
    if (hinglishWords(text)) return "Hinglish (Hindi in Latin letters)";
    if ((text.match(/[a-z]{2,}/gi)?.length ?? 0) >= 2) return "English";
  }
  return "English";
}
