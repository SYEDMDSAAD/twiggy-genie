// The confirmation gate. The model can ask to place an order, but this code decides whether the user said yes.
import { asksToOrder } from "./obvious";
import type { GenieReply, Pending } from "./types";

const YES =
  /^(y|yes+|yep|yeah|yup|ya|ok|okay|sure|confirm(ed)?|proceed|done|absolutely|please do|go ahead|go for it|do it|place it|place (the )?order|order it|order (kar|kr) ?do|sounds good|looks good|perfect|haa*n*|ha+|han ?ji|haa?n ?ji|ji|ji haa?n|bilkul|sahi hai|theek hai|thik hai|kar ?do|kardo|mangwa ?do|manga ?do|हाँ|हां|जी|जी हाँ|ठीक है|कर दो|मंगा दो)\b/iu;
// Any sign of a change or a doubt means it isn't a plain yes.
const NOT_YES =
  /\b(no|not|don'?t|do not|never|wait|stop|cancel|but|instead|change|swap|replace|remove|add|make it|less|more|except|without|hold on|later|nahi+n?|nah|mat|ruko|lekin|badal|hata|which|why|how|tell me|show me|suggest|recommend|along with|goes with|can i|can you|could|what (?:can|should|else|is|are|about|goes)|kya|kaun ?sa|kitna|batao|dikhao|other|another|first|second|third|pehl[aiey]|doosr[aiey]|dusr[aiey]|teesr[aiey])\b|नहीं|मत|रुको|लेकिन|पहल[ाीे]|दूसर[ाीे]|तीसर[ाीे]|\?/iu;

export function isYes(message: string): boolean {
  const text = message.trim().replace(/^[\s,.!👍]+/u, "");
  if (/^👍/u.test(message.trim()) && !text) return true;
  if (text.split(/\s+/).length > 12 || NOT_YES.test(text)) return false;
  // \b doesn't work after Devanagari letters, so test those separately.
  return YES.test(text) || /^(हाँ|हां|जी|ठीक है|कर दो|मंगा दो)/u.test(text);
}

/**
 * The message as an answer to a bill. "Yes, that first" is a plain yes to "shall I place the first order now?". Anywhere else, "first"
 * can mean the first card.
 */
export const asAnswer = (message: string, last?: LastReply) =>
  last?.second
    ? message.replace(
        /\b(?:that|this|it) first\b|\b(?:the )?first (?:order|one)\b|\bpehla (?:order|wala)\b|\bpehle (?:yeh?|woh?|wahi)\b|पहला (?:ऑर्डर|वाला)|पहले (?:यह|ये|वह|वो|वही)/giu,
        " ",
      )
    : message;

export type Gate = { allow: true; args: Record<string, unknown> } | { allow: false; code: string; message: string };

const base = (name: string) =>
  name
    .replace(/ \((Combo|Large|Regular|Special)\)$/, "")
    .toLowerCase()
    .replace(/chill?[iy]/g, "chilli");
/**
 * "Ok, Kadai Paneer is good" is a yes only if Kadai Paneer is what's waiting. If the user names any other dish,
 * they are asking for that dish, not agreeing to this order.
 */
export function namesOtherDish(message: string, waiting: string[], allDishes: string[]): boolean {
  let text = base(message);
  const mine = new Set(waiting.map(base));
  // Longest first, so "Mysore Masala Dosa" isn't taken for "Masala Dosa".
  for (const name of [...new Set([...allDishes.map(base), ...mine])].sort((a, b) => b.length - a.length)) {
    if (!text.includes(name)) continue;
    if (!mine.has(name)) return true;
    text = text.replaceAll(name, " ");
  }
  return false;
}

type LastReply = Partial<Pick<GenieReply, "text" | "options" | "ask_again" | "second">>;
// The first is also what the button on the bill says.
const THE_BILL = /\b(?:place|confirm) (?:the|my|this) order\b|\border what(?: i have|'s in (?:my|the) cart)\b/i;
const ORDERS_IT = /\b(?:place|confirm) (?:it|order)\b|\border (?:it|this|that|what|now|please|kar|kr|place|de)\b|[ऑआ]र्डर/i;

/**
 * Is a yes meant for the bill? Two of three signs settle it: Genie just asked for the order, the message itself says "order it",
 * and nothing else is on offer. A bare "yes" to "Shall I add rice?" has only the last one.
 */
export function yesIsForTheBill(message: string, last?: LastReply): boolean {
  if (THE_BILL.test(message)) return true;
  if (!last) return false;
  const signs = [asksToOrder(last.text ?? "") || !!last.ask_again, ORDERS_IT.test(message), !last.options];
  return signs.filter(Boolean).length >= 2;
}

/**
 * `pending` is the preview from an earlier turn, because one made in this turn hasn't been answered yet. The model's own
 * arguments are never used: the id and the second yes both come from what really happened.
 */
export function gatePlaceOrder(
  pending: Pending | null,
  message: string,
  last?: LastReply,
  waiting: string[] = [],
  allDishes: string[] = [],
): Gate {
  if (!pending)
    return {
      allow: false,
      code: "PREVIEW_NOT_SEEN",
      message: "The user hasn't answered a preview yet. Show the preview and wait for their reply.",
    };
  if (!isYes(message) || namesOtherDish(message, waiting, allDishes) || !yesIsForTheBill(message, last))
    return {
      allow: false,
      code: "NO_CLEAR_YES",
      message:
        "That isn't a clear yes to this order. If they agreed to something else, do that. If not, ask whether to place it.",
    };
  return {
    allow: true,
    args: { confirmation_id: pending.confirmation_id, ...(pending.stage === "second" && { confirm_high_value: true }) },
  };
}
