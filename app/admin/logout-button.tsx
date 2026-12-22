"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";

export default function AdminLogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.signOut();
      if (error) throw error;
      router.replace("/login?next=/admin");
      router.refresh();
    } catch {
      setBusy(false);
    }
  }

  return <button type="button" className="textButton" onClick={logout} disabled={busy}>{busy ? "Keluar..." : "Keluar"}</button>;
}
