export const MAX_TIMESTAMP_MS = (1n << 48n) - 1n;
export const MAX_COUNTER_62 = (1n << 62n) - 1n;

const UUIDV8_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-8000-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface DecodedUuidV8 {
  timestampMs: bigint;
  version: number;
  reservedZero: number;
  variant: number;
  counter: bigint;
}

/**
 * Encodes a SOW 022 §5.1 UUIDv8:
 * - 48 bits: UTC Unix milliseconds
 * - 4 bits:  version 0b1000 (8)
 * - 12 bits: reserved zero 0x000
 * - 2 bits:  variant 0b10
 * - 62 bits: global monotonic counter (1 .. 2^62 - 1)
 */
export function encodeSafiUuidV8(timestampMs: bigint, counter: bigint): string {
  if (timestampMs < 0n || timestampMs > MAX_TIMESTAMP_MS) {
    throw new RangeError(`Timestamp out of 48-bit unsigned range: ${timestampMs.toString()}`);
  }
  if (counter < 1n || counter > MAX_COUNTER_62) {
    throw new RangeError(`Counter out of 62-bit [1, 2^62-1] range: ${counter.toString()}`);
  }

  const tsHex = timestampMs.toString(16).padStart(12, "0");
  const timeHigh = tsHex.slice(0, 8);
  const timeLow = tsHex.slice(8, 12);

  // Version = 8 (1000), reserved 12 bits = 000
  const verReserved = "8000";

  // Variant = 0b10 in top 2 bits of 64-bit lower half, followed by 62-bit counter
  const variantAndCounter = (0b10n << 62n) | counter;
  const lowerHex = variantAndCounter.toString(16).padStart(16, "0");
  const clockSeq = lowerHex.slice(0, 4);
  const node = lowerHex.slice(4, 16);

  return `${timeHigh}-${timeLow}-${verReserved}-${clockSeq}-${node}`;
}

/**
 * Decodes and strictly validates a SOW 022 §5.1 UUIDv8 string.
 */
export function decodeSafiUuidV8(guid: string): DecodedUuidV8 {
  const normalized = guid.toLowerCase();
  if (!UUIDV8_REGEX.test(normalized)) {
    throw new Error(`Invalid SOW 022 UUIDv8 format: ${guid}`);
  }

  const hex = normalized.replace(/-/g, "");
  const timestampMs = BigInt("0x" + hex.slice(0, 12));
  const version = Number.parseInt(hex.slice(12, 13), 16);
  const reservedZero = Number.parseInt(hex.slice(13, 16), 16);
  const lower64 = BigInt("0x" + hex.slice(16, 32));
  const variant = Number(lower64 >> 62n);
  const counter = lower64 & MAX_COUNTER_62;

  if (version !== 8 || reservedZero !== 0 || variant !== 2 || counter < 1n) {
    throw new Error(`UUIDv8 bit-field invariant violation: ${guid}`);
  }

  return { timestampMs, version, reservedZero, variant, counter };
}

export function isValidSafiUuidV8(guid: string): boolean {
  try {
    decodeSafiUuidV8(guid);
    return true;
  } catch {
    return false;
  }
}
