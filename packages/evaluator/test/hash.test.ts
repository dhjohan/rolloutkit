import { describe, expect, it } from "vitest";

import { BUCKET_COUNT, bucketFor, murmur3_32 } from "../src/index";

describe("murmur3_32", () => {
  it("is deterministic for identical input", () => {
    expect(murmur3_32("flag:salt:user-1")).toBe(murmur3_32("flag:salt:user-1"));
  });

  it("returns an unsigned 32-bit integer", () => {
    const h = murmur3_32("rolloutkit");
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });

  it("accepts a custom seed and still returns a valid 32-bit value", () => {
    const h = murmur3_32("rolloutkit", 1);
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });
});

describe("bucketFor", () => {
  it("stays within [0, BUCKET_COUNT)", () => {
    for (let i = 0; i < 5_000; i++) {
      const b = bucketFor("new-checkout", "v1", `user-${i}`);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(BUCKET_COUNT);
    }
  });

  it("is stable across calls", () => {
    expect(bucketFor("new-checkout", "v1", "user-42")).toBe(
      bucketFor("new-checkout", "v1", "user-42"),
    );
  });

  it("is salt-sensitive (different salts select different users)", () => {
    // If the salt were ignored, every user would collide (~100%). Independent
    // hashing collides for ~1 in BUCKET_COUNT users, so this stays near zero.
    const n = 1_000;
    let collisions = 0;
    for (let i = 0; i < n; i++) {
      const user = `user-${i}`;
      if (bucketFor("flag", "salt-1", user) === bucketFor("flag", "salt-2", user)) collisions++;
    }
    expect(collisions).toBeLessThan(n * 0.01);
  });

  it("approximates a 10% rollout within +/-0.5% over 100k users", () => {
    // Deterministic (no randomness): the same inputs always yield the same
    // ratio, so this statistical assertion can never flake.
    const total = 100_000;
    let on = 0;
    for (let i = 0; i < total; i++) {
      if (bucketFor("flag", "salt", `user-${i}`) < 1_000) on++;
    }
    const ratio = on / total;
    expect(ratio).toBeGreaterThan(0.095);
    expect(ratio).toBeLessThan(0.105);
  });
});
