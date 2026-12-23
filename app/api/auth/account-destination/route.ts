import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase-server";
import { isKazamaAdmin } from "@/lib/admin-access";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = await supabaseServer();
    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) {
      return NextResponse.json({ destination: "/studio" }, { status: 401 });
    }

    let admin = isKazamaAdmin(user, null);
    if (!admin) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("is_admin")
        .eq("id", user.id)
        .maybeSingle();
      if (profileError) {
        return NextResponse.json({ destination: "/studio" }, { status: 200 });
      }
      admin = isKazamaAdmin(user, profile);
    }

    return NextResponse.json({ destination: admin ? "/admin" : "/studio" });
  } catch {
    return NextResponse.json({ destination: "/studio" }, { status: 200 });
  }
}
