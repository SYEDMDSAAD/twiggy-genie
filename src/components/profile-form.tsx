"use client";
import { useState } from "react";

export type Cities = Record<string, string[]>;
export interface Profile {
  id: string;
  name: string;
  email: string | null;
  diet: string;
  allergens: string[];
  unverified_allergens: string[];
  city: string;
  address: string;
  budget: number;
}

const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-veg"],
] as const;
const ALLERGENS = [
  ["dairy", "Dairy"],
  ["gluten", "Gluten"],
  ["soy", "Soy"],
  ["peanut", "Peanut"],
  ["tree_nut", "Tree nuts"],
  ["egg", "Egg"],
  ["shellfish", "Shellfish"],
] as const;

export const dietName = (diet: string) => DIETS.find(([key]) => key === diet)?.[1] ?? diet;
const words = (list: string[]) => list.join(", ").replaceAll("_", " ");
/** "Vegetarian, no peanut": the rules in a few words. */
export const rulesInWords = (p: Profile) => {
  const avoid = [...p.allergens, ...p.unverified_allergens];
  return `${dietName(p.diet)}${avoid.length ? `, no ${words(avoid)}` : ""}`;
};

const chip =
  "flex min-h-11 cursor-pointer items-center rounded-lg border border-line bg-paper px-3.5 has-checked:border-ink has-checked:bg-ink has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-marigold-2";

/** Reads the form fields below into the shape the API expects. */
export function readProfile(form: HTMLFormElement) {
  const data = new FormData(form);
  const text = (key: string) => String(data.get(key) ?? "").trim();
  const allergens = [...data.getAll("allergens").map(String), ...text("other_allergens").split(",")].filter((a) => a.trim());
  return {
    name: text("name") || undefined,
    diet: text("diet"),
    allergens,
    city: text("city"),
    area: text("area"),
    address: text("address"),
    budget: Number(text("budget")) || 500,
  };
}

/** `short` leaves out what can wait, and `budget` is for people whose budget matters from the start. */
export function ProfileFields({
  cities,
  profile,
  initialCity,
  short,
  budget = !short,
}: {
  cities: Cities;
  profile?: Profile;
  initialCity?: string;
  short?: boolean;
  budget?: boolean;
}) {
  const [city, setCity] = useState(profile?.city ?? initialCity ?? "Bengaluru");
  const area = cities[city].find((a) => profile?.address.includes(a));
  return (
    <div className="grid gap-4">
      <fieldset>
        <legend className="label">What do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map(([value, label]) => (
            <label key={value} className={chip}>
              <input
                type="radio"
                name="diet"
                value={value}
                defaultChecked={(profile?.diet ?? "veg") === value}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Any allergies? Genie will never add these.</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map(([value, label]) => (
            <label key={value} className={chip}>
              <input
                type="checkbox"
                name="allergens"
                value={value}
                defaultChecked={profile?.allergens.includes(value)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
        {!short && (
          <label className="mt-3 block">
            <span className="label">Anything else? Our menus may not list it, so Genie will warn you.</span>
            <input
              name="other_allergens"
              className="field"
              maxLength={120}
              placeholder="Mustard, sesame"
              defaultValue={profile ? words(profile.unverified_allergens) : ""}
            />
          </label>
        )}
      </fieldset>
      <div className="grid grid-cols-2 gap-4">
        <label>
          <span className="label">City</span>
          <select name="city" className="field" value={city} onChange={(e) => setCity(e.target.value)}>
            {Object.keys(cities).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Area</span>
          <select name="area" className="field" key={city} defaultValue={area}>
            {cities[city].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        {!short && (
          <label>
            <span className="label">Flat and street</span>
            <input
              name="address"
              className="field"
              maxLength={120}
              autoComplete="street-address"
              defaultValue={streetOf(profile?.address, area)}
            />
          </label>
        )}
        {budget && (
          <label className={short ? "col-span-2" : ""}>
            <span className="label">Usual budget (₹)</span>
            <input name="budget" className="field" type="number" min={50} max={100000} defaultValue={profile?.budget ?? 500} />
          </label>
        )}
      </div>
    </div>
  );
}

/** "12 Lake Road, Dadar, Mumbai" with area "Dadar" gives "12 Lake Road". */
function streetOf(address = "", area?: string) {
  const at = area ? address.lastIndexOf(area) : -1;
  return at > 0 ? address.slice(0, at).replace(/,\s*$/, "") : "";
}
