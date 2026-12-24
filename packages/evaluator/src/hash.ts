/**
 * MurmurHash3 (x86, 32-bit) — a pure, dependency-free, deterministic hash.
 *
 * Used for stable, uniformly distributed feature-flag bucketing. The same
 * (flagKey, salt, targetingKey) triple always maps to the same bucket, and
 * because a bucket is a pure function of the hash, raising a rollout
 * percentage only ever ADDS users to the enabled range (monotonic ramp —
 * already-enabled users are never flicked off).
 *
 * This module is intentionally isomorphic: no Node/DOM APIs and no I/O. It
 * relies only on `TextEncoder` and `Math.imul`, which exist identically in
 * Node, browsers, and edge runtimes.
 */

/** Number of buckets. 10_000 gives 0.01% granularity (12.5% => 1250). */
export const BUCKET_COUNT = 10_000;

const C1 = 0xcc9e2d51;
const C2 = 0x1b873593;

/**
 * Read an in-bounds byte as a number. The `?? 0` satisfies
 * `noUncheckedIndexedAccess`; every caller indexes within bounds.
 */
function byte(data: Uint8Array, i: number): number {
  return data[i] ?? 0;
}

/** Compute the MurmurHash3 (x86_32) hash of a UTF-8 string. Unsigned 32-bit. */
export function murmur3_32(input: string, seed = 0): number {
  return murmur3_32Bytes(new TextEncoder().encode(input), seed);
}

function murmur3_32Bytes(data: Uint8Array, seed: number): number {
  const len = data.length;
  const blocks = len >> 2;
  let h1 = seed >>> 0;

  // Body: process 4-byte little-endian blocks.
  for (let i = 0; i < blocks; i++) {
    const j = i << 2;
    let k1 =
      byte(data, j) |
      (byte(data, j + 1) << 8) |
      (byte(data, j + 2) << 16) |
      (byte(data, j + 3) << 24);

    k1 = Math.imul(k1, C1);
    k1 = (k1 << 15) | (k1 >>> 17);
    k1 = Math.imul(k1, C2);

    h1 ^= k1;
    h1 = (h1 << 13) | (h1 >>> 19);
    h1 = (Math.imul(h1, 5) + 0xe6546b64) | 0;
  }

  // Tail: process the remaining 1-3 bytes.
  const tail = blocks << 2;
  const remaining = len & 3;
  let k1 = 0;
  if (remaining >= 3) k1 ^= byte(data, tail + 2) << 16;
  if (remaining >= 2) k1 ^= byte(data, tail + 1) << 8;
  if (remaining >= 1) {
    k1 ^= byte(data, tail);
    k1 = Math.imul(k1, C1);
    k1 = (k1 << 15) | (k1 >>> 17);
    k1 = Math.imul(k1, C2);
    h1 ^= k1;
  }

  // Finalization mix (avalanche).
  h1 ^= len;
  h1 = fmix32(h1);
  return h1 >>> 0;
}

function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h;
}

/**
 * Deterministic bucket in `[0, BUCKET_COUNT)` for a (flagKey, salt,
 * targetingKey) triple. The per-flag salt prevents cross-flag correlation,
 * so two unrelated flags at the same percentage select different user sets.
 */
export function bucketFor(flagKey: string, salt: string, targetingKey: string): number {
  return murmur3_32(`${flagKey}:${salt}:${targetingKey}`) % BUCKET_COUNT;
}
