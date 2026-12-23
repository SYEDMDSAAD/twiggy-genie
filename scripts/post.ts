// Shared by the eval scripts.
export const network = { reconnects: 0 };

// With these errors the request never left this computer, so sending it again is safe and says nothing about the app.
const NEVER_SENT = new Set(["UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"]);

/** Tries again after a dropped connection only. */
async function steady<T>(send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      const code = ((error as Error).cause as { code?: string } | undefined)?.code ?? "";
      if (!NEVER_SENT.has(code) || attempt === 4) throw error;
      network.reconnects++;
      await new Promise((r) => setTimeout(r, attempt * 2_000));
    }
  }
}

/** What a streamed reply says in the end. Code may have put a price right on the way. */
export const textOf = (events: any[]): string =>
  events.reduce((text, e) => (e.type === "text" ? text + e.delta : e.type === "corrected" ? e.text : text), "");

export const steadyFetch = (url: string | URL, init?: RequestInit) => steady(() => fetch(url, init));

/** The clock restarts with each try, so a bad line isn't counted as a slow app. */
export const post = (url: string, body: object, token?: string) =>
  steady(async () => {
    const started = performance.now();
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    });
    return { response, started };
  });
