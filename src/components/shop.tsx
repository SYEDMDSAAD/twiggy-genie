"use client";
// The first page, for people who like to look around: search, dishes to tap, kitchens and their menus. No AI is needed here. The
// same code as for Genie and for every other assistant decides what is safe, and Genie waits at the bottom of the same screen.
import { useEffect, useState } from "react";
import { api, rupees } from "@/lib/client";
import type { CartView } from "@/lib/domain/cart";
import type { getMenu, searchRestaurants } from "@/lib/domain/catalog";
import { byKind, sizeOf } from "@/lib/domain/dish-name";
import type { Shop as Window } from "@/lib/domain/shop";
import { DishButton, Food, type Send, spiceWord, stepButton, VegMark } from "./food";
import { BackIcon, SearchIcon } from "./icons";
import { Notify } from "./notify";
import { type Profile, rulesInWords } from "./profile-form";

type Found = Awaited<ReturnType<typeof searchRestaurants>>;
type Menu = Awaited<ReturnType<typeof getMenu>>;
type Kitchen = Window["kitchens"][number];
type Place = { id: string; name: string };

export interface Counter {
  bill: CartView;
  busy: boolean;
  onAdd: (dishId: string, from: Place) => void;
  onChange: (dishId: string, quantity: number) => void;
}

const FILTERS: [label: string, fits: (k: Kitchen) => boolean][] = [
  ["Under 30 min", (k) => k.eta_minutes < 30],
  ["Rated 4 and up", (k) => k.rating >= 4],
  ["Dishes under ₹150", (k) => k.from_price < 150],
];

export function Shop({
  user,
  shop,
  kitchen,
  find,
  go,
  counter,
  onSend,
  onRules,
}: {
  user: Profile;
  shop: Window;
  /** What the address of the page asks for: the menu of one kitchen, or a search. */
  kitchen: string | null;
  find: string;
  go: (to: string, replace?: boolean) => void;
  counter: Counter;
  onSend: Send;
  onRules: () => void;
}) {
  if (kitchen) return <KitchenMenu key={kitchen} id={kitchen} user={user} go={go} counter={counter} onSend={onSend} />;
  return (
    <section>
      <h1 className={`text-3xl font-bold sm:text-5xl ${find ? "max-sm:hidden" : ""}`}>
        What are you hungry for{user.name !== "Guest" ? `, ${user.name.split(" ")[0]}` : ""}?
      </h1>
      <button
        onClick={onRules}
        className="mt-3 flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1 py-1 text-left hover:bg-steel-2 sm:w-auto"
      >
        <VegMark type={user.diet === "nonveg" ? "nonveg" : user.diet === "eggetarian" ? "egg" : "veg"} />
        <span className="min-w-0">
          {rulesInWords(user)}, around {rupees(user.budget)}, to {user.address}.{" "}
          <span className="font-semibold whitespace-nowrap underline underline-offset-4">Change</span>
        </span>
      </button>
      <Search find={find} go={go} />
      <Notify only="installed" />
      {find ? (
        <Results find={find} user={user} go={go} counter={counter} onSend={onSend} />
      ) : (
        <>
          <Kinds kinds={shop.kinds} go={go} />
          <Picks user={user} onSend={onSend} />
          <Kitchens shop={shop} go={go} />
          <Together />
        </>
      )}
      <p className="mt-10 text-sm text-ink-2">The pictures are examples made with AI, not photos from these kitchens.</p>
    </section>
  );
}

/** Looks while you type. The words are in the address of the page, so "back" and a reload do what people expect. */
function Search({ find, go }: { find: string; go: (to: string, replace?: boolean) => void }) {
  const [text, setText] = useState(find);
  useEffect(() => {
    const words = text.trim();
    if (words === find || words.length === 1) return;
    const timer = setTimeout(() => go(words ? `/?find=${encodeURIComponent(words)}` : "/", !!find), 200);
    return () => clearTimeout(timer);
  }, [text, find, go]);
  useEffect(() => {
    // "Back", or a tap on a dish: the address has changed, and not because of typing.
    const moved = () => setText(new URLSearchParams(location.search).get("find") ?? "");
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);
  return (
    <form
      role="search"
      className="relative mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur(); // the keyboard of a phone would hide the results
      }}
    >
      <span className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-ink-2">
        <SearchIcon />
      </span>
      <input
        className="field h-13 pr-20 pl-11 text-lg [&::-webkit-search-cancel-button]:hidden"
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={100}
        aria-label="Search dishes and restaurants"
        placeholder="Search a dish or a restaurant"
        autoComplete="off"
        enterKeyHint="search"
      />
      {text && (
        <button
          type="button"
          className="absolute inset-y-0 right-1 min-w-11 px-3 font-semibold text-ink-2 hover:text-ink"
          onClick={() => setText("")}
        >
          Clear
        </button>
      )}
    </form>
  );
}

/** Steel plates to tap. Each one is a dish that some open kitchen here has, and that this person can eat. */
function Kinds({ kinds, go }: { kinds: string[]; go: (to: string) => void }) {
  return (
    <ul
      className="-mx-4 mt-5 flex snap-x gap-1 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:grid sm:grid-cols-6 sm:gap-y-3 sm:px-0 xl:grid-cols-9"
      aria-label="Dishes"
    >
      {kinds.map((name, i) => (
        <li key={name} className="shrink-0 snap-start scroll-ml-3">
          <button
            className="group w-24 rounded-lg px-1 py-1.5 text-center text-[15px] leading-tight font-semibold sm:w-full"
            onClick={() => {
              go(`/?find=${encodeURIComponent(name)}`);
              dispatchEvent(new PopStateEvent("popstate")); // so the search field shows it too
            }}
          >
            <Food
              name={name}
              className="mx-auto mb-1.5 h-20 w-20 rounded-full shadow-md transition-transform group-hover:-rotate-6 sm:h-22 sm:w-22"
              first={i < 6}
            />
            {name}
          </button>
        </li>
      ))}
    </ul>
  );
}

interface Ideas {
  moment?: { time: string; weather: string | null };
  usual: { dish_id: string; name: string; restaurant_name: string; price: number; veg_type: string; eta_minutes: number } | null;
  ideas: {
    label: string;
    dish_id: string;
    dish: string;
    veg_type: string;
    restaurant: string;
    price: number;
    eta_minutes: number;
  }[];
  /** Things to say. Each one finds food in this city right now. */
  examples: string[];
}
/** The page works without the ideas, so if they can't be loaded it still says what to ask. */
const NO_IDEAS: Ideas = { usual: null, ideas: [], examples: ["Something spicy under ₹300", "Kuch meetha, jaldi"] };

/** What Genie suggests for this hour, this weather and this person, and things to say to it. */
function Picks({ user, onSend }: { user: Profile; onSend: Send }) {
  const [now, setNow] = useState<Ideas | null>(null);
  useEffect(() => {
    let current = true;
    setNow(null); // ideas for the old food rules may break the new ones
    api<Ideas>("/api/suggestions")
      .catch(() => NO_IDEAS)
      .then((ideas) => current && setNow(ideas));
    return () => {
      current = false;
    };
  }, [user]);
  return (
    <section className="mt-5">
      {now !== NO_IDEAS && (
        <>
          <h2 className="text-2xl font-bold">Genie's picks for right now</h2>
          <p className="min-h-7 text-ink-2">
            {now?.moment && `${now.moment.time} in ${user.city}${now.moment.weather ? `, ${now.moment.weather}` : ""}`}
          </p>
        </>
      )}
      <ul className="mt-2 grid gap-2 sm:grid-cols-3 sm:gap-3">
        {now?.usual && (
          <li className="sm:col-span-3">
            <DishButton
              label="Your usual"
              dish={{ ...now.usual, restaurant: now.usual.restaurant_name }}
              onClick={() => onSend("My usual, please", { dish_id: now.usual!.dish_id })}
              wide
            />
          </li>
        )}
        {!now && [1, 2, 3].map((i) => <li key={i} className="working h-22 rounded-lg bg-steel-2 sm:h-64" />)}
        {now?.ideas.map((i) => (
          <li key={i.dish_id}>
            <DishButton
              label={i.label}
              dish={{ ...i, name: i.dish }}
              onClick={() => onSend(`${i.dish} from ${i.restaurant}, please`, { dish_id: i.dish_id })}
            />
          </li>
        ))}
      </ul>
      <h3 className="mt-5 font-semibold">Or just ask Genie, by typing or speaking</h3>
      <ul className="mt-2 flex flex-wrap gap-2">
        {!now &&
          ["w-72", "w-56", "w-40"].map((width) => <li key={width} className={`working h-11 rounded-lg bg-steel-2 ${width}`} />)}
        {now?.examples.map((e) => (
          <li key={e}>
            <button className="btn-quiet px-4 text-left" onClick={() => onSend(e)}>
              {e}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const Rating = ({ of }: { of: number }) => (
  <span className="rounded bg-leaf px-1.5 text-[15px] font-semibold text-white tabular-nums">
    <span aria-hidden>★ </span>
    <span className="sr-only">Rated </span>
    {of.toFixed(1)}
  </span>
);
const dishCount = (n: number) => `${n} ${n === 1 ? "dish" : "dishes"} safe for you`;

function Kitchens({ shop, go }: { shop: Window; go: (to: string) => void }) {
  const [on, setOn] = useState<string[]>([]);
  const cuisines = [...new Set(shop.kitchens.map((k) => k.cuisine))].sort();
  const press = (label: string) =>
    setOn((old) =>
      old.includes(label)
        ? old.filter((x) => x !== label)
        : [...old.filter((x) => !(cuisines.includes(label) && cuisines.includes(x))), label],
    );
  const list = shop.kitchens.filter(
    (k) =>
      FILTERS.every(([label, fits]) => !on.includes(label) || fits(k)) &&
      cuisines.every((c) => !on.includes(c) || k.cuisine === c),
  );
  return (
    <section className="mt-8">
      <h2 className="text-2xl font-bold">Restaurants near you</h2>
      <div
        className="-mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
        role="group"
        aria-label="Show only"
      >
        {[...FILTERS.map(([label]) => label), ...cuisines].map((label) => (
          <button
            key={label}
            className="btn-quiet shrink-0 px-3.5 aria-pressed:border-ink aria-pressed:bg-ink aria-pressed:text-white"
            aria-pressed={on.includes(label)}
            onClick={() => press(label)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="sr-only" role="status">
        {list.length} of {shop.kitchens.length} restaurants
      </p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
        {list.map((k) => (
          <li key={k.id}>
            <KitchenCard kitchen={k} onOpen={() => go(`/?kitchen=${k.id}`)} />
          </li>
        ))}
      </ul>
      {!list.length && (
        <p className="mt-3">
          No restaurant has all of that.{" "}
          <button className="min-h-11 font-semibold underline underline-offset-4" onClick={() => setOn([])}>
            Show all
          </button>
        </p>
      )}
      {shop.nothing_here > 0 && (
        <p className="mt-4 text-ink-2">
          {shop.nothing_here === 1 ? "1 more restaurant has" : `${shop.nothing_here} more restaurants have`} nothing that fits
          your food rules.
        </p>
      )}
    </section>
  );
}

function KitchenCard({ kitchen: k, onOpen }: { kitchen: Kitchen; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className={`group flex h-full w-full gap-3 overflow-hidden rounded-xl border border-line bg-paper p-2.5 text-left transition-colors hover:border-ink sm:flex-col sm:gap-0 sm:p-0 ${k.is_open ? "" : "opacity-65"}`}
    >
      <span className="block h-24 w-24 shrink-0 overflow-hidden rounded-lg sm:h-40 sm:w-full sm:rounded-none">
        <Food
          name={k.picture}
          className="h-full w-full transition-transform duration-300 group-hover:scale-105"
          sizes="(min-width: 640px) 480px, 96px"
        />
      </span>
      <span className="min-w-0 flex-1 sm:p-3.5">
        <span className="block font-display text-xl leading-tight font-bold">{k.name}</span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2 text-[15px]">
          <Rating of={k.rating} />
          {k.is_open ? (
            <span className="font-semibold">{k.eta_minutes} min</span>
          ) : (
            <span className="font-semibold text-chilli">Closed now</span>
          )}
          <span className="text-ink-2">{k.distance_km} km</span>
        </span>
        <span className="mt-1 block truncate text-[15px] text-ink-2">
          {k.cuisine}, from {rupees(k.from_price)}
        </span>
        <span className="block truncate text-[15px] font-semibold text-leaf">{dishCount(k.dishes.length)}</span>
      </span>
    </button>
  );
}

function Results({
  find,
  user,
  go,
  counter,
  onSend,
}: {
  find: string;
  user: Profile;
  go: (to: string) => void;
  counter: Counter;
  onSend: Send;
}) {
  const [found, setFound] = useState<Found | null>(null); // while new words are looked up, the old results stay
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    api<Found>(`/api/restaurants?limit=20&query=${encodeURIComponent(find)}`).then(
      (data) => {
        if (!current) return;
        setError("");
        setFound(data);
      },
      (e) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [find, user]);
  if (error)
    return (
      <p role="alert" className="mt-6 font-semibold text-chilli">
        {error}
      </p>
    );
  if (!found) return <div className="working mt-6 h-40 rounded-xl bg-steel-2" />;
  const { restaurants, alternatives, note } = found;
  return (
    <div className="mt-6">
      <h2 className="text-2xl font-bold" aria-live="polite">
        {restaurants.length
          ? `${restaurants.length} ${restaurants.length === 1 ? "restaurant has" : "restaurants have"} this for you`
          : "Nothing with that name for you"}
      </h2>
      {note && <p className="mt-1 max-w-[62ch] text-ink-2">{note.replace(/ Safe dishes that come close:.*$/, "")}</p>}
      {!restaurants.length && alternatives.length > 0 && (
        <>
          <h3 className="mt-5 font-semibold">These come close, and all of them are safe for you</h3>
          <ul className="mt-2 grid gap-2 sm:grid-cols-3 sm:gap-3">
            {alternatives.map((a) => (
              <li key={a.dish_id}>
                <DishButton
                  dish={{ ...a, name: a.dish_name, restaurant: a.restaurant_name }}
                  note={a.trade_offs.join("; ")}
                  onClick={() => counter.onAdd(a.dish_id, { id: a.restaurant_id, name: a.restaurant_name })}
                  disabled={counter.busy}
                  add
                />
              </li>
            ))}
          </ul>
        </>
      )}
      <ul className="mt-3 grid gap-4 lg:grid-cols-2">
        {restaurants.map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-paper p-3 pb-0 sm:px-4">
            <button
              className="flex min-h-11 w-full flex-wrap items-center gap-x-2.5 text-left"
              onClick={() => go(`/?kitchen=${r.id}`)}
            >
              <span className="font-display text-xl font-bold underline-offset-4 hover:underline">{r.name}</span>
              <span className="flex items-center gap-2 text-[15px]">
                <Rating of={r.rating} />
                <span className="font-semibold">{r.eta_minutes} min</span>
              </span>
            </button>
            <DishRows dishes={r.matching_dishes} from={r} counter={counter} />
          </li>
        ))}
      </ul>
      <p className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-ink-2">Not what you meant?</span>
        <button className="btn-quiet max-w-full" onClick={() => onSend(find)}>
          <span className="truncate">Ask Genie for “{find}”</span>
        </button>
      </p>
    </div>
  );
}

type Row = {
  id: string;
  name: string;
  price: number;
  rating: number;
  veg_type: string;
  spice_level: number;
  eta_minutes: number;
};
/** One row for each kind of dish, and a button for each size. In the bill already? Then the button counts. */
function DishRows({
  dishes,
  from,
  counter,
  wide,
}: {
  dishes: Row[];
  from: Place & { is_open: boolean };
  counter: Counter;
  /** Two columns, where there is room for them. */
  wide?: boolean;
}) {
  const { bill, busy, onAdd, onChange } = counter;
  return (
    <ul className={wide ? "lg:grid lg:grid-cols-2 lg:gap-x-8" : ""}>
      {byKind(dishes).map(({ name, sizes }) => (
        <li key={name} className="flex gap-3 border-t border-line py-3.5 sm:gap-3.5">
          <Food name={name} className="h-18 w-18 rounded-full sm:h-22 sm:w-22" />
          <div className="min-w-0 flex-1">
            <p className="flex gap-1.5 text-lg leading-snug font-semibold">
              <span className="mt-1">
                <VegMark type={sizes[0].veg_type} />
              </span>
              {name}
            </p>
            <p className="text-[15px] text-ink-2">
              <span aria-hidden>★ </span>
              <span className="sr-only">Rated </span>
              {sizes[0].rating.toFixed(1)}, {spiceWord(sizes[0].spice_level)}, {sizes[0].eta_minutes} min
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5 sm:gap-2">
              {sizes.map((d, i) => {
                const n = bill.items.find((x) => x.dish_id === d.id)?.quantity ?? 0;
                const label = `${sizes.length > 1 || sizeOf(d.name) !== "Regular" ? `${sizeOf(d.name)} ` : ""}${rupees(d.price)}`;
                if (n)
                  return (
                    <span key={d.id} className="flex min-h-11 items-center gap-1 rounded-lg border border-leaf bg-paper px-1">
                      <button
                        className={stepButton}
                        disabled={busy}
                        aria-label={`One less ${d.name}`}
                        onClick={() => onChange(d.id, n - 1)}
                      >
                        −
                      </button>
                      <span className="min-w-6 text-center font-semibold tabular-nums">{n}</span>
                      <button
                        className={stepButton}
                        disabled={busy}
                        aria-label={`One more ${d.name}`}
                        onClick={() => onChange(d.id, n + 1)}
                      >
                        +
                      </button>
                      <span className="pr-1.5 text-[15px] text-ink-2">{label}</span>
                    </span>
                  );
                return (
                  <button
                    key={d.id}
                    className={`${i ? "btn-quiet" : "btn-main"} px-2.5 text-[15px] tabular-nums sm:px-3.5 sm:text-base`}
                    disabled={busy || !from.is_open}
                    aria-label={`Add ${d.name}, ${rupees(d.price)}`}
                    onClick={() => onAdd(d.id, from)}
                  >
                    {i ? label : `Add ${label}`}
                  </button>
                );
              })}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The menu of one restaurant. What this person can't have is there too, with the reason, so nothing seems to be missing. */
function KitchenMenu({
  id,
  user,
  go,
  counter,
  onSend,
}: {
  id: string;
  user: Profile;
  go: (to: string) => void;
  counter: Counter;
  onSend: Send;
}) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    api<Menu>(`/api/restaurants/${encodeURIComponent(id)}/menu`).then(
      (data) => current && setMenu(data),
      (e) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [id, user]);
  const back = (
    <button
      className="-ml-1 flex min-h-11 items-center gap-2 px-1 font-semibold"
      // Whoever came from the list goes back to where they were in it. Whoever opened this page directly gets the list.
      onClick={() => (history.state?.inside ? history.back() : go("/"))}
    >
      <BackIcon />
      All restaurants
    </button>
  );
  if (!menu)
    return (
      <section>
        {back}
        {error ? (
          <p role="alert" className="mt-4 font-semibold text-chilli">
            {error}
          </p>
        ) : (
          <div className="working mt-4 h-72 rounded-xl bg-steel-2" />
        )}
      </section>
    );
  const { restaurant: r, dishes } = menu;
  const safe = dishes.filter((d) => !d.blocked_because.length);
  const blocked = byKind(dishes.filter((d) => d.blocked_because.length));
  return (
    <section>
      {back}
      <h1 className="mt-2 text-4xl font-bold sm:text-5xl">{r.name}</h1>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Rating of={r.rating} />
        <span>{r.cuisine}</span>
        <span>{r.distance_km} km away</span>
        {!r.is_open && <span className="font-semibold text-chilli">Closed now, so it can't take orders</span>}
      </p>
      {r.is_open && safe.length > 0 && (
        <button className="btn-quiet mt-4" onClick={() => onSend(`Pick something good for me from ${r.name}`)}>
          Let Genie pick for me
        </button>
      )}
      <div className="mt-6 rounded-xl border border-line bg-paper p-3 pb-1 sm:p-4">
        <h2 className="mb-3 text-2xl font-bold">
          {safe.length ? dishCount(byKind(safe).length) : "Nothing here fits your food rules"}
        </h2>
        <DishRows dishes={safe} from={r} counter={counter} wide />
      </div>
      {blocked.length > 0 && (
        <details className="mt-4 rounded-xl border border-line p-4">
          <summary className="min-h-7 font-semibold">
            {blocked.length} {blocked.length === 1 ? "dish isn't" : "dishes aren't"} for you
          </summary>
          <ul className="mt-2">
            {blocked.map(({ name, sizes: [d] }) => (
              <li key={name} className="flex items-center gap-3 border-t border-line py-2.5">
                <Food name={name} className="h-13 w-13 rounded-full opacity-60 grayscale" />
                <span className="min-w-0">
                  <span className="flex gap-1.5 font-semibold">
                    <VegMark type={d.veg_type} />
                    {name}
                  </span>
                  <span className="block text-[15px] text-ink-2">{d.blocked_because.join(" ").replaceAll(d.name, "It")}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function Together() {
  const [error, setError] = useState("");
  const start = async () => {
    try {
      location.href = `/table/${(await api("/api/tables", { method: "POST" })).id}`;
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="text-2xl font-bold">Eating together?</h2>
        <p className="text-ink-2">
          Share a link. Everyone picks food that is safe for them, and it comes as one order with one bill.
        </p>
        {error && (
          <p role="alert" className="text-chilli">
            {error}
          </p>
        )}
      </div>
      <button className="btn-quiet" onClick={start}>
        Start a Family Order
      </button>
    </div>
  );
}
