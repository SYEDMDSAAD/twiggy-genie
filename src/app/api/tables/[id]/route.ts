import { requireUser } from "@/lib/auth";
import { viewTable } from "@/lib/domain/tables";
import { route } from "@/lib/http";

export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) =>
  Response.json(await viewTable((await params).id, (await requireUser(request)).user)),
);
