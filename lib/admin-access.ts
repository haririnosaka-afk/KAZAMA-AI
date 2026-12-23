export function isKazamaAdmin(user: { email?: string | null } | null | undefined, profile?: { is_admin?: boolean | null } | null) {
  if (profile?.is_admin === true) return true;
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email) return false;

  // Support both the dedicated admin email setting and the studio allowlist.
  const configuredEmails = [
    process.env.KAZAMA_ADMIN_EMAIL || "",
    process.env.KAZAMA_STUDIO_ALLOWED_EMAILS || "",
  ];
  const allowed = configuredEmails
    .flatMap((value) => value.split(","))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  return allowed.includes(email);
}
