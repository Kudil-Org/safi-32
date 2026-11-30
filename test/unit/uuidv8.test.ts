import { describe, it, expect } from "vitest";
import { encodeSafiUuidV8, decodeSafiUuidV8, MAX_COUNTER_62, MAX_TIMESTAMP_MS } from "../../src/guid/uuidv8.js";

describe("SOW 022 UUIDv8 bit-field encoding & decoding", () => {
  it("encodes and decodes exact 48-bit timestamp, version 8, reserved 0, variant 2, and 62-bit counter", () => {
    const ts = 1764500000123n;
    const counter = 1n;
    const guid = encodeSafiUuidV8(ts, counter);
    expect(guid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8000-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const decoded = decodeSafiUuidV8(guid);
    expect(decoded.timestampMs).toBe(ts);
    expect(decoded.version).toBe(8);
    expect(decoded.reservedZero).toBe(0);
    expect(decoded.variant).toBe(2);
    expect(decoded.counter).toBe(1n);
  });

  it("handles 62-bit counter values beyond JS Number.MAX_SAFE_INTEGER", () => {
    const bigCounter = (1n << 60n) + 123456789012345n;
    const guid = encodeSafiUuidV8(1000n, bigCounter);
    const decoded = decodeSafiUuidV8(guid);
    expect(decoded.counter).toBe(bigCounter);
  });

  it("refuses counter 0, overflow > 2^62-1, and timestamp out of 48-bit range", () => {
    expect(() => encodeSafiUuidV8(1000n, 0n)).toThrow(RangeError);
    expect(() => encodeSafiUuidV8(1000n, MAX_COUNTER_62 + 1n)).toThrow(RangeError);
    expect(() => encodeSafiUuidV8(-1n, 1n)).toThrow(RangeError);
    expect(() => encodeSafiUuidV8(MAX_TIMESTAMP_MS + 1n, 1n)).toThrow(RangeError);
  });
});
