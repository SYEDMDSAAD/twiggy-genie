import { Genie } from "@/components/genie";
import { Welcome } from "@/components/welcome";
import { currentUser } from "@/lib/current-user";
import { CITIES } from "@/lib/domain/geo";

export default async function Page() {
  const user = await currentUser();
  const cities = Object.fromEntries(Object.entries(CITIES).map(([name, c]) => [name, Object.keys(c.areas)]));
  return user ? <Genie user={user} cities={cities} /> : <Welcome cities={cities} />;
}
