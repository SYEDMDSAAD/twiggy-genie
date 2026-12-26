import { z } from "zod";
import { readReview } from "@/lib/agent/review";
import { requirePerson } from "@/lib/auth";
import { TAG_NAMES } from "@/lib/domain/review-tags";
import { reviewable, saveReview } from "@/lib/domain/reviews";
import { body, rateLimit, route } from "@/lib/http";

type Params = { params: Promise<{ id: string }> };
const said = z.string().trim().max(500);
const stars = z.number().int().min(1).max(5).nullable();

/** Reads the person's words and answers with stars. Nothing is saved yet. */
export const POST = route(async (request, { params }: Params) => {
  const user = await requirePerson(request);
  await reviewable(user, (await params).id);
  rateLimit(request, "review", 10, user.id); // each one costs money
  return Response.json(await readReview((await body(request, z.object({ said: said.min(1) }))).said));
});

/** Saves the stars as the person left them. An assistant can't: a review is the person's own opinion. */
export const PUT = route(async (request, { params }: Params) => {
  const user = await requirePerson(request);
  const form = z.object({ food: stars, delivery: stars, tags: z.array(z.enum(TAG_NAMES)).max(5), said: said.default("") });
  const review = await body(request, form);
  await saveReview(user, (await params).id, review);
  return Response.json(review);
});
