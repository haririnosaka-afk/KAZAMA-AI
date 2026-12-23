export function isKazamaAdmin(user: { email?: string | null } | null | undefined, profile?: { is_admin?: boolean | null } | null) {
  if (profile?.is_admin === true) return true;
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email) return false;
  const allowed = String(process.env.KAZAMA_STUDIO_ALLOWED_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email);
}
