import { z } from "zod";

export const profileSchema = z.object({
  name: z.string().trim().max(60).optional(), diet: z.string().max(30), allergens: z.array(z.string().max(40)).max(20).optional(),
  city: z.string().max(40), area: z.string().max(40).optional(), address: z.string().max(200).optional(),
  budget: z.number().positive().max(100_000).optional(),
});
export const loginSchema = z.object({ email: z.email().max(200), password: z.string().min(8).max(200) });
