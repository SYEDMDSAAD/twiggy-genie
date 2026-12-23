import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { loadConversation } from "@/lib/agent/conversation";
import { currentUser } from "@/lib/current-user";
import { viewCart } from "@/lib/domain/cart";
import { CITIES } from "@/lib/domain/geo";
import { publicUser } from "@/lib/session";

export default async function Page() {
  const user = await currentUser();
  const cities = Object.fromEntries(Object.entries(CITIES).map(([name, c]) => [name, Object.keys(c.areas)]));
  if (!user) return <Welcome cities={cities} />;
  const [{ timeline }, cart] = await Promise.all([loadConversation(user.id), viewCart(user)]);
  return <Genie user={publicUser(user)} cities={cities} timeline={timeline} cart={cart} />;
}
