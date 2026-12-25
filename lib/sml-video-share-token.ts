import { createHmac, timingSafeEqual } from "node:crypto";

type SmlVideoShareClaims = { jobId: string; userId: string; expiresAt: number };

function signingSecret() {
  const value = String(process.env.TELEGRAM_WEBHOOK_SECRET || "");
  if (!value) throw new Error("Video link signing is unavailable.");
  return value;
}

function signature(payload: string) {
  return createHmac("sha256", signingSecret()).update(payload).digest("base64url");
}

export function createSmlVideoShareToken(jobId: string, userId: string, ttlSeconds = 7 * 24 * 60 * 60) {
  if (!jobId || !userId) throw new Error("Invalid video share identity.");
  const payload = Buffer.from(JSON.stringify({
    v: 1,
    jobId,
    userId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds
  })).toString("base64url");
  return payload + "." + signature(payload);
}

export function verifySmlVideoShareToken(token: string): SmlVideoShareClaims | null {
  try {
    const [payload, supplied, extra] = String(token || "").split(".");
    if (!payload || !supplied || extra) return null;
    const expected = signature(payload);
    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (data?.v !== 1 || typeof data.jobId !== "string" || typeof data.userId !== "string" ||
        !data.jobId || !data.userId || !Number.isSafeInteger(data.exp) ||
        data.exp <= Math.floor(Date.now() / 1000)) return null;
    return { jobId: data.jobId, userId: data.userId, expiresAt: data.exp };
  } catch {
    return null;
  }
}
