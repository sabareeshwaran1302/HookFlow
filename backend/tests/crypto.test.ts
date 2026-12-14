import {
  generateEndpointSecret,
  hashPassword,
  signAuthToken,
  signWebhookPayload,
  verifyAuthToken,
  verifyPassword,
  verifyWebhookSignature,
} from "../src/crypto";

describe("crypto utilities", () => {
  it("hashes and verifies passwords", async () => {
    const hash = await hashPassword("super-secret-123");
    expect(hash).not.toBe("super-secret-123");
    expect(await verifyPassword("super-secret-123", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("signs and verifies JWT auth tokens", () => {
    const token = signAuthToken({ sub: "user-123", email: "dev@example.com" });
    const decoded = verifyAuthToken(token);
    expect(decoded.sub).toBe("user-123");
    expect(decoded.email).toBe("dev@example.com");
  });

  it("generates endpoint secrets with whsec_ prefix", () => {
    const secret = generateEndpointSecret();
    expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/);
  });

  it("signs and verifies HMAC webhook signatures", () => {
    const secret = generateEndpointSecret();
    const payload = JSON.stringify({ type: "payment.succeeded", amount: 499 });
    const now = 1_700_000_000;
    const { header } = signWebhookPayload(secret, payload, now);

    expect(verifyWebhookSignature(secret, header, payload, 300, now + 10)).toBe(true);
    expect(verifyWebhookSignature(secret, header, '{"tampered":true}', 300, now + 10)).toBe(false);
    expect(verifyWebhookSignature("whsec_other", header, payload, 300, now + 10)).toBe(false);
    expect(verifyWebhookSignature(secret, header, payload, 300, now + 600)).toBe(false);
  });
});
