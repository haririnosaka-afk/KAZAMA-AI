"use client";

import { useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

export default function LogoutButton() {
  const [busy, setBusy] = useState(false);
  async function logout() {
    if (busy) return;
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      window.location.assign("/login");
    } catch {
      setBusy(false);
    }
  }
  return <button className="secondary" type="button" onClick={logout} disabled={busy} aria-label="Keluar dari akun">{busy ? "Keluar..." : "Keluar"}</button>;
}
