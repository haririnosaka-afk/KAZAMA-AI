import { createHmac, timingSafeEqual } from "node:crypto";

const SHARE_TTL_SECONDS = 7 * 24 * 60 * 60;

function secret() {
  return String(process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
}

function signature(value: string, key: string) {
  return createHmac("sha256", key).update(value).digest("base64url");
}

export function createVideoShareToken(jobId: string, userId: string) {
  const key = secret();
  if (!key || !jobId || !userId) throw new Error("Secure video sharing is unavailable");
  const payload = Buffer.from(JSON.stringify({
    id: jobId,
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + SHARE_TTL_SECONDS
  })).toString("base64url");
  return payload + "." + signature(payload, key);
}

export function verifyVideoShareToken(token: string) {
  const key = secret();
  if (!key || !token || token.length > 2048) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const expected = Buffer.from(signature(parts[0], key));
  const actual = Buffer.from(parts[1]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!payload || typeof payload.id !== "string" || typeof payload.uid !== "string") return null;
    if (!Number.isSafeInteger(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return { id: payload.id, userId: payload.uid };
  } catch {
    return null;
  }
}
