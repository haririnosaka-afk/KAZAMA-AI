import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function supabaseServer() {
  const jar = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error("Konfigurasi akun belum tersedia.");
  return createServerClient(url, anon, {
    cookies: {
      getAll() { return jar.getAll(); },
      setAll(values: Array<{ name: string; value: string; options?: any }>) {
        try {
          values.forEach(({ name, value, options }) => jar.set(name, value, options));
        } catch {
          // Cookie writes can be unavailable in Server Components.
        }
      }
    }
  });
}
