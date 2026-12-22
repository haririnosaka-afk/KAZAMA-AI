import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const authClient = await createSupabaseServerClient();
  const { data: auth, error: authError } = await authClient.auth.getUser();
  if (authError || !auth.user) return NextResponse.json({ ok: false, error: "Silakan masuk kembali." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ ok: false, error: "Panel admin belum siap." }, { status: 503 });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile } = await db.from("profiles").select("is_admin").eq("user_id", auth.user.id).maybeSingle();
  if (!profile?.is_admin) return NextResponse.json({ ok: false, error: "Akses ditolak." }, { status: 403 });

  const [users, jobs, topups] = await Promise.all([
    db.from("profiles").select("user_id,display_name,email,balance,created_at").order("created_at", { ascending: false }).limit(100),
    db.from("generation_jobs").select("id,user_id,model,status,source,customer_price_idr,created_at,result_url,error_message").order("created_at", { ascending: false }).limit(100),
    db.from("topup_requests").select("id,user_id,amount_idr,payment_method,proof_url,status,admin_note,created_at").order("created_at", { ascending: false }).limit(100)
  ]);
  if (users.error || jobs.error || topups.error) return NextResponse.json({ ok: false, error: "Data panel belum dapat dimuat." }, { status: 500 });
  return NextResponse.json({ ok: true, users: users.data, jobs: jobs.data, topups: topups.data });
}
