import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase-server";

export default async function StudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/studio");
  return <>{children}</>;
}
