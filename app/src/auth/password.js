/**
 * Password hashing and random token helpers using Web Crypto only.
 * PBKDF2-HMAC-SHA256 with per-user random salt. No plaintext password is stored or logged.
 */

export const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bytesToBase64(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function generateRandomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function generateOpaqueToken(bytesLength = 32) {
  return bytesToBase64Url(generateRandomBytes(bytesLength));
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(digest));
}

export async function derivePasswordHash(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(String(password)),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations },
    key,
    HASH_BITS
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashNewPassword(password) {
  const saltBytes = generateRandomBytes(SALT_BYTES);
  const hash = await derivePasswordHash(password, saltBytes, PBKDF2_ITERATIONS);
  return {
    passwordHash: hash,
    passwordSalt: bytesToBase64(saltBytes),
    passwordIterations: PBKDF2_ITERATIONS
  };
}

export function constantTimeEqual(a, b) {
  const left = String(a ?? "");
  const right = String(b ?? "");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(password, saltBase64, expectedHash, iterations) {
  try {
    const saltBytes = base64ToBytes(saltBase64);
    const actual = await derivePasswordHash(password, saltBytes, Number(iterations));
    return constantTimeEqual(actual, expectedHash);
  } catch {
    return false;
  }
}
