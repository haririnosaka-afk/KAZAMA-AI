"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
export default function AdminLogoutButton() {
  const router = useRouter(); const [busy,setBusy] = useState(false);
  async function logout() {
    if(busy)return; setBusy(true);
    try { await createSupabaseBrowserClient().auth.signOut(); }
    finally { router.replace("/admin/login"); router.refresh(); }
  }
  return <button type="button" className="textButton" onClick={logout} disabled={busy}>{busy?"Keluar...":"Keluar"}</button>;
}
