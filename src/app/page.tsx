import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { loadConversation } from "@/lib/agent/conversation";
import { currentUser } from "@/lib/current-user";
import { viewCart } from "@/lib/domain/cart";
import { AREAS } from "@/lib/domain/geo";
import { shopWindow } from "@/lib/domain/shop";
import { publicUser } from "@/lib/session";

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const [user, { next }] = await Promise.all([currentUser(), searchParams]);
  if (!user) return <Welcome cities={AREAS} next={typeof next === "string" ? next : undefined} />;
  const [{ timeline }, cart, shop] = await Promise.all([loadConversation(user.id), viewCart(user), shopWindow(user)]);
  return <Genie user={publicUser(user)} cities={AREAS} timeline={timeline} cart={cart} shop={shop} />;
}
