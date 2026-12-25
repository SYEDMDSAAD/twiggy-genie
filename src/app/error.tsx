"use client";
/** Shown if a page itself can't be made, for example while the database restarts. Nothing is ordered by a page. */
export default function Problem({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <h1 className="text-4xl font-bold">That didn't load</h1>
      <p className="mt-2 text-ink-2">Something went wrong on our side. Your cart and your orders are safe.</p>
      <button className="btn-main mt-5" onClick={() => retry()}>
        Try again
      </button>
    </main>
  );
}
