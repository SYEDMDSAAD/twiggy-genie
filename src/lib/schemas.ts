import { z } from "zod";

export const profileSchema = z.object({
  name: z.string().trim().max(60).optional(),
  diet: z.string().max(30),
  allergens: z.array(z.string().max(40)).max(20).optional(),
  city: z.string().max(40),
  area: z.string().max(40).optional(),
  address: z.string().max(200).optional(),
  budget: z.number().positive().max(100_000).optional(),
});
export const loginSchema = z.object({ email: z.email().max(200), password: z.string().min(8).max(200) });

const missing = (value: unknown) => (value === null || value === "" ? undefined : value);
/** Test scripts vary: null for "none", "500" for 500, "peanut, egg" for a list. Anything with one clear meaning is accepted. */
export const evalProfileSchema = profileSchema.extend({
  diet: z.preprocess(missing, z.string().max(30).default("nonveg")),
  city: z.preprocess(missing, z.string().max(40).default("Bengaluru")),
  budget: z.preprocess(missing, z.coerce.number().positive().max(100_000).optional()),
  allergens: z.preprocess(
    (value) => (typeof value === "string" ? value.split(",") : missing(value)),
    profileSchema.shape.allergens,
  ),
});
