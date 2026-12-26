import Link from "next/link";
import { Approval } from "./approval";

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-display text-[22px] font-bold sm:text-2xl">
      <svg viewBox="0 0 24 26" className="h-7 w-6 shrink-0" aria-hidden>
        <path d="M2 1h20v23l-3.3-2.6L15.4 24 12 21.4 8.6 24l-3.3-2.6L2 24z" fill="#fff" />
        <path
          d="M7 11.5l3.7 3.7 6.6-7.4"
          stroke="#17713f"
          strokeWidth="3"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Twiggy Genie
    </span>
  );
}

/** "approve" is any page where a person signs in or decides. It has no tab, and nothing there should lead away. */
export type Page = "order" | "orders" | "trust" | "connect" | "approve";
const LINKS = [
  ["order", "/", "Order"],
  ["orders", "/orders", "Your orders"],
  ["trust", "/trust", "Trust Lab"],
  ["connect", "/connect", "Connect"],
] as const;

export function Header({ active, signedIn, children }: { active?: Page; signedIn: boolean; children?: React.ReactNode }) {
  return (
    <>
      <header className="flex flex-wrap items-center gap-x-6 bg-ink px-4 pt-[calc(env(safe-area-inset-top)+0.375rem)] text-white sm:px-6 sm:pb-1.5">
        <Link href="/" className="py-1">
          <Logo />
        </Link>
        <nav className="order-last -mx-3 flex w-[calc(100%+1.5rem)] sm:order-none sm:mx-0 sm:w-auto" aria-label="Main">
          {LINKS.filter(([key]) => signedIn || key !== "orders").map(([key, href, label]) => (
            <Link
              key={key}
              href={href}
              aria-current={active === key ? "page" : undefined}
              className="flex min-h-11 items-center border-b-3 border-transparent px-3 text-white/80 hover:text-white aria-[current]:border-marigold aria-[current]:font-semibold aria-[current]:text-white"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          {children}
          {!signedIn && (active === "trust" || active === "connect") && (
            <Link href="/" className="btn-main px-4">
              Start ordering
            </Link>
          )}
        </div>
      </header>
      {signedIn && active !== "approve" && <Approval />}
    </>
  );
}

/** A button on the dark header. On a phone only the icon shows. */
export function HeaderButton({
  icon,
  label,
  name,
  ...props
}: { icon: React.ReactNode; label: string; name?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      aria-label={name ?? label}
      title={name ?? label}
      className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-lg bg-white/10 px-2.5 hover:bg-white/20 disabled:opacity-50 aria-pressed:bg-marigold aria-pressed:text-ink"
    >
      {icon}
      <span className="hidden max-w-52 truncate sm:inline">{label}</span>
    </button>
  );
}
