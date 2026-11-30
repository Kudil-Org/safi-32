import { describe, it, expect } from "vitest";
import { canonicalJson, canonicalSha256 } from "../../src/crypto/canonical.js";

describe("RFC 8785 Canonical JSON & SHA-256", () => {
  it("produces identical canonical JSON and SHA-256 regardless of key insertion order", () => {
    const a = { b: 2, a: 1, nested: { z: true, a: "x" } };
    const b = { nested: { a: "x", z: true }, a: 1, b: 2 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(canonicalSha256(a)).toBe(canonicalSha256(b));
  });
});
