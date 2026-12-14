import request from "supertest";
import { createApp } from "../src/app";

describe("GET /health and /version", () => {
  it("returns status ok on /health", async () => {
    const res = await request(createApp({ rateLimiter: null })).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("returns app version on /version", async () => {
    const res = await request(createApp({ rateLimiter: null })).get("/version");
    expect(res.status).toBe(200);
    expect(res.body.version).toBe("0.1.0");
  });

  it("returns 404 for unknown routes", async () => {
    const res = await request(createApp({ rateLimiter: null })).get("/nope");
    expect(res.status).toBe(404);
  });
});
