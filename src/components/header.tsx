import Link from "next/link";

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-display text-2xl font-bold">
      <svg viewBox="0 0 24 26" className="h-7 w-6" aria-hidden><path d="M2 1h20v23l-3.3-2.6L15.4 24 12 21.4 8.6 24l-3.3-2.6L2 24z" fill="#fff" /><path d="M7 11.5l3.7 3.7 6.6-7.4" stroke="#17713f" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Twiggy Genie
    </span>
  );
}

export function Header({ active, signedIn, children }: { active?: "order" | "trust" | "connect"; signedIn: boolean; children?: React.ReactNode }) {
  const links = [["order", "/", signedIn ? "Order" : "Sign in"], ["trust", "/trust", "Trust Lab"], ["connect", "/connect", "Connect"]] as const;
  return (
    <header className="flex flex-wrap items-center gap-x-6 bg-ink px-4 py-2 text-white sm:px-6">
      <Link href="/" className="py-1"><Logo /></Link>
      <nav className="order-last flex w-full gap-1 sm:order-none sm:w-auto" aria-label="Main">
        {links.map(([key, href, label]) => (
          <Link key={key} href={href} aria-current={active === key ? "page" : undefined}
            className="flex min-h-11 items-center border-b-3 border-transparent px-3 text-white/80 hover:text-white aria-[current]:border-marigold aria-[current]:font-semibold aria-[current]:text-white">{label}</Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </header>
  );
}
