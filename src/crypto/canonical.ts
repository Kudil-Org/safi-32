import { createHash } from "node:crypto";
import canonicalizeModule from "canonicalize";

const canonicalizeFn: (input: unknown) => string | undefined =
  typeof canonicalizeModule === "function"
    ? canonicalizeModule
    : (canonicalizeModule as unknown as { default: (input: unknown) => string | undefined }).default;

/**
 * Produces RFC 8785 (JCS) canonical JSON string.
 */
export function canonicalJson(value: unknown): string {
  const result = canonicalizeFn(value);
  if (result === undefined) {
    throw new Error("Value cannot be represented in RFC 8785 canonical JSON");
  }
  return result;
}

/**
 * Computes lowercase hex SHA-256 over the RFC 8785 canonical JSON representation.
 */
export function canonicalSha256(value: unknown): string {
  const canonical = canonicalJson(value);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Computes lowercase hex SHA-256 over raw UTF-8 text or bytes.
 */
export function rawSha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
