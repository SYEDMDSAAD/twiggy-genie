// Shared by the eval scripts.
export const network = { reconnects: 0 };

// With these errors the request never left this computer, so sending it again is safe and says nothing about the app.
const NEVER_SENT = new Set(["UND_ERR_CONNECT_TIMEOUT", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"]);

/** POST with a retry for a dropped connection only. The clock restarts, so a bad line isn't counted as a slow app. */
export async function post(url: string, body: object, token?: string): Promise<{ response: Response; started: number }> {
  for (let attempt = 1; ; attempt++) {
    const started = performance.now();
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
      });
      return { response, started };
    } catch (error) {
      const code = ((error as Error).cause as { code?: string } | undefined)?.code ?? "";
      if (!NEVER_SENT.has(code) || attempt === 4) throw error;
      network.reconnects++;
      await new Promise((r) => setTimeout(r, attempt * 2_000));
    }
  }
}
