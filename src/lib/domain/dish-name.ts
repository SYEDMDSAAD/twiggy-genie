/** "Quinoa Salad (Large)" and "Quinoa Salad" are one dish to a hungry person. Used by the server and the browser. */
export const baseName = (name: string) => name.replace(/ \((Combo|Large|Regular|Special)\)$/, "");
/** On the menus the ordinary size often has no name. */
export const sizeOf = (name: string) => name.match(/ \((Combo|Large|Special)\)$/)?.[1] ?? "Regular";

/** Each kind of dish has one picture. Gemini made them all once, so they cost nothing now and no kitchen has to upload any. */
export const pictureOf = (name: string, folder = "/food/") =>
  `${folder}${baseName(name)
    .toLowerCase()
    .replace(/[^a-z]+/g, "-")
    .replace(/-$/, "")}.webp`;

/** One entry for each kind of dish, with its sizes. If a menu has the same size twice, the cheaper one, then the better rated. */
export function byKind<D extends { name: string; price: number; rating: number }>(dishes: D[]): { name: string; sizes: D[] }[] {
  const kinds = new Map<string, D[]>();
  for (const dish of dishes) kinds.set(baseName(dish.name), [...(kinds.get(baseName(dish.name)) ?? []), dish]);
  return [...kinds].map(([name, all]) => {
    const sizes = new Map<string, D>();
    for (const d of all.sort((a, b) => a.price - b.price || b.rating - a.rating))
      if (!sizes.has(sizeOf(d.name))) sizes.set(sizeOf(d.name), d);
    return { name, sizes: [...sizes.values()] };
  });
}
