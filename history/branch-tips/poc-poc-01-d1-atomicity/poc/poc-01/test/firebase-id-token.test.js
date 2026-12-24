import { describe, expect, it } from "vitest";
import { verifyFirebaseIdToken } from "../src/firebase-id-token.js";
import {
  createFirebaseTestToken,
  firebaseTestProjectId,
  getFirebaseTestJwks
} from "./helpers/firebase-token.js";

const jwks = await getFirebaseTestJwks();
const now = 1_800_000_000;

describe("Firebase ID token verifier — RS256/JWKS", () => {
  it("accepts a valid Firebase token for the configured project", async () => {
    const token = await createFirebaseTestToken("firebase-user-1", { nowSeconds: now });
    const claims = await verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    });
    expect(claims.sub).toBe("firebase-user-1");
    expect(claims.aud).toBe(firebaseTestProjectId);
  });

  it("rejects expired tokens", async () => {
    const token = await createFirebaseTestToken("firebase-user-2", {
      nowSeconds: now - 7200,
      claims: { exp: now - 1, iat: now - 3600, auth_time: now - 3600 }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("INVALID_FIREBASE_CLAIMS");
  });

  it("rejects a token issued for another Firebase project", async () => {
    const token = await createFirebaseTestToken("firebase-user-3", {
      nowSeconds: now, claims: { aud: "another-project" }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("INVALID_FIREBASE_CLAIMS");
  });

  it("rejects an incorrect issuer", async () => {
    const token = await createFirebaseTestToken("firebase-user-4", {
      nowSeconds: now, claims: { iss: "https://attacker.invalid" }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("INVALID_FIREBASE_CLAIMS");
  });

  it("rejects tokens that are not yet valid", async () => {
    const token = await createFirebaseTestToken("firebase-user-5", {
      nowSeconds: now, claims: { nbf: now + 120 }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("INVALID_FIREBASE_CLAIMS");
  });

  it("rejects a modified signature", async () => {
    const token = await createFirebaseTestToken("firebase-user-6", { nowSeconds: now });
    const parts = token.split(".");
    const normalized = parts[2].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    const signature = Uint8Array.from(atob(padded), char => char.charCodeAt(0));
    signature[0] ^= 1;
    let binary = "";
    for (const byte of signature) binary += String.fromCharCode(byte);
    parts[2] = btoa(binary).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
    await expect(verifyFirebaseIdToken(parts.join("."), {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("INVALID_TOKEN_SIGNATURE");
  });

  it("rejects non-RS256 algorithms", async () => {
    const token = await createFirebaseTestToken("firebase-user-7", {
      nowSeconds: now, header: { alg: "HS256" }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("UNSUPPORTED_TOKEN_HEADER");
  });

  it("rejects an unknown signing key ID", async () => {
    const token = await createFirebaseTestToken("firebase-user-8", {
      nowSeconds: now, header: { kid: "unknown-key" }
    });
    await expect(verifyFirebaseIdToken(token, {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("SIGNING_KEY_NOT_FOUND");
  });

  it("rejects malformed token input and missing project configuration", async () => {
    await expect(verifyFirebaseIdToken("not-a-jwt", {
      projectId: firebaseTestProjectId, jwks, nowSeconds: now
    })).rejects.toThrow("MALFORMED_TOKEN");
    await expect(verifyFirebaseIdToken("a.b.c", {
      projectId: "", jwks, nowSeconds: now
    })).rejects.toThrow("FIREBASE_PROJECT_ID_REQUIRED");
  });
});
