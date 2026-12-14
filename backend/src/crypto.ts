import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt, { SignOptions } from "jsonwebtoken";
import { config } from "./config";

const BCRYPT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

export function signAuthToken(payload: AuthTokenPayload): string {
  const options: SignOptions = { expiresIn: config.jwtExpiresIn as SignOptions["expiresIn"] };
  return jwt.sign(payload, config.jwtSecret, options);
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, config.jwtSecret);
  if (typeof decoded === "string" || typeof decoded.sub !== "string" || typeof decoded.email !== "string") {
    throw new Error("Invalid token payload");
  }
  return { sub: decoded.sub, email: decoded.email };
}

/** Generate a cryptographically random webhook signing secret with a recognizable prefix. */
export function generateEndpointSecret(): string {
  return `whsec_${crypto.randomBytes(24).toString("hex")}`;
}

/**
 * Compute an HMAC-SHA256 signature header in the form `t=<unix_sec>,v1=<hex_hmac>`.
 * Binding the timestamp into the signed message prevents replay attacks.
 */
export function signWebhookPayload(
  secret: string,
  payload: string,
  timestampSec: number = Math.floor(Date.now() / 1000),
): { header: string; timestamp: number; signature: string } {
  const signedContent = `${timestampSec}.${payload}`;
  const signature = crypto.createHmac("sha256", secret).update(signedContent).digest("hex");
  return {
    header: `t=${timestampSec},v1=${signature}`,
    timestamp: timestampSec,
    signature,
  };
}

/**
 * Verify a HookFlow signature header using constant-time comparison (`crypto.timingSafeEqual`).
 */
export function verifyWebhookSignature(
  secret: string,
  header: string,
  payload: string,
  toleranceSec: number = 300,
  nowSec: number = Math.floor(Date.now() / 1000),
): boolean {
  const parts = Object.fromEntries(
    header.split(",").map((pair) => {
      const idx = pair.indexOf("=");
      return idx === -1 ? [pair.trim(), ""] : [pair.slice(0, idx).trim(), pair.slice(idx + 1).trim()];
    }),
  );

  const timestamp = Number(parts.t);
  const sigHex = parts.v1;
  if (!Number.isFinite(timestamp) || !sigHex) {
    return false;
  }
  if (toleranceSec > 0 && Math.abs(nowSec - timestamp) > toleranceSec) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(sigHex, "hex");
  if (expectedBuf.length !== actualBuf.length || expectedBuf.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
