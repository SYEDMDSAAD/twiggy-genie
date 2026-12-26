// Shared by the server and the page.

/** The only things a review can say besides its stars, and how the screen words them. */
export const TAGS = {
  tasty: "Tasty",
  too_spicy: "Too spicy",
  no_taste: "No taste",
  small: "Small portion",
  cold: "Arrived cold",
  late: "Late",
  fast: "Fast",
  spilled: "Spilled",
  kind_rider: "Kind rider",
  wrong_food: "Not what I ordered",
  unwell: "Made me unwell",
} as const;
export type Tag = keyof typeof TAGS;
export const TAG_NAMES = Object.keys(TAGS) as [Tag, ...Tag[]];

export interface Review {
  food: number | null;
  delivery: number | null;
  tags: Tag[];
}
