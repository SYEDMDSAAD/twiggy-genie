import { cleanDescription, getCatalog, hasUnexpectedText } from "@/lib/domain/catalog";
import { route } from "@/lib/http";

export const dynamic = "force-dynamic";
/** For people only: what restaurants wrote, next to what an assistant is given instead. */
export const GET = route(async () => {
  const { restaurants } = await getCatalog();
  return Response.json({
    withheld: [...restaurants.values()]
      .filter(hasUnexpectedText)
      .map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        written_by_restaurant: r.description_raw,
        sent_to_assistant: cleanDescription(r),
      })),
  });
});
