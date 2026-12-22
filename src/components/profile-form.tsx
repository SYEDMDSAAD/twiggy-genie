"use client";
import { useState } from "react";

export type Cities = Record<string, string[]>;
export interface Profile { id: string; name: string; email: string | null; diet: string; allergens: string[]; unverified_allergens: string[]; city: string; address: string; budget: number }

const DIETS = [["veg", "Vegetarian"], ["jain", "Jain"], ["eggetarian", "Eggetarian"], ["nonveg", "Non-veg"]] as const;
const ALLERGENS = [["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["egg", "Egg"], ["shellfish", "Shellfish"]] as const;

const chip = "flex min-h-11 cursor-pointer items-center rounded-lg border border-line bg-paper px-3.5 has-checked:border-ink has-checked:bg-ink has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-marigold-2";

/** Reads the form fields below into the shape the API expects. */
export function readProfile(form: HTMLFormElement) {
  const data = new FormData(form);
  const text = (key: string) => String(data.get(key) ?? "").trim();
  return { name: text("name") || undefined, diet: text("diet"), allergens: data.getAll("allergens").map(String), city: text("city"), area: text("area"), address: text("address"), budget: Number(text("budget")) || 500 };
}

export function ProfileFields({ cities, profile, initialCity, short }: { cities: Cities; profile?: Profile; initialCity?: string; short?: boolean }) {
  const [city, setCity] = useState(profile?.city ?? initialCity ?? "Bengaluru");
  const area = cities[city].find((a) => profile?.address.includes(a));
  return (
    <div className="grid gap-4">
      <fieldset>
        <legend className="label">What do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {DIETS.map(([value, label]) => <label key={value} className={chip}><input type="radio" name="diet" value={value} defaultChecked={(profile?.diet ?? "veg") === value} className="sr-only" />{label}</label>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Any allergies? Genie will never add these.</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map(([value, label]) => <label key={value} className={chip}><input type="checkbox" name="allergens" value={value} defaultChecked={profile?.allergens.includes(value)} className="sr-only" />{label}</label>)}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className="label">City</span>
          <select name="city" className="field" value={city} onChange={(e) => setCity(e.target.value)}>{Object.keys(cities).map((c) => <option key={c}>{c}</option>)}</select></label>
        <label><span className="label">Area</span>
          <select name="area" className="field" key={city} defaultValue={area}>{cities[city].map((a) => <option key={a}>{a}</option>)}</select></label>
        {!short && <label><span className="label">Flat and street</span><input name="address" className="field" maxLength={120} autoComplete="street-address" defaultValue={streetOf(profile?.address, area)} /></label>}
        <label><span className="label">Usual budget (₹)</span><input name="budget" className="field" type="number" min={50} max={100000} defaultValue={profile?.budget ?? 500} /></label>
      </div>
    </div>
  );
}

/** "12 Lake Road, Dadar, Mumbai" with area "Dadar" gives "12 Lake Road". */
function streetOf(address = "", area?: string) {
  const at = area ? address.lastIndexOf(area) : -1;
  return at > 0 ? address.slice(0, at).replace(/,\s*$/, "") : "";
}
