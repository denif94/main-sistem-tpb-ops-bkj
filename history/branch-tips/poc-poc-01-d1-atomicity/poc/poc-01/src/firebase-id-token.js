const encoder = new TextEncoder();
const FIREBASE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const jwksCache = new Map();

function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("INVALID_BASE64URL");
  }
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

function decodeJsonSegment(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function loadJwks(url, fetchImpl, force = false) {
  const now = Date.now();
  const cached = jwksCache.get(url);
  if (!force && cached && cached.expiresAt > now) return cached.value;

  const response = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("JWKS_FETCH_FAILED");
  const value = await response.json();
  if (!value || !Array.isArray(value.keys) || value.keys.length < 1) {
    throw new Error("INVALID_JWKS_DOCUMENT");
  }
  const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=([0-9]+)/i)?.[1] ?? 300);
  const ttlMs = Math.max(60, Math.min(Number.isFinite(maxAge) ? maxAge : 300, 3600)) * 1000;
  jwksCache.set(url, { value, expiresAt: now + ttlMs });
  return value;
}

function validateClaims(claims, projectId, nowSeconds) {
  const issuer = `https://securetoken.google.com/${projectId}`;
  if (claims.iss !== issuer || claims.aud !== projectId ||
      typeof claims.sub !== "string" || !claims.sub.trim() || claims.sub.length > 128 ||
      (claims.user_id !== undefined && claims.user_id !== claims.sub) ||
      !Number.isSafeInteger(claims.exp) || claims.exp <= nowSeconds ||
      !Number.isSafeInteger(claims.iat) || claims.iat > nowSeconds + 60 ||
      !Number.isSafeInteger(claims.auth_time) || claims.auth_time > nowSeconds + 60 ||
      claims.auth_time > claims.iat + 60 || claims.exp <= claims.iat ||
      (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > nowSeconds + 60))) {
    throw new Error("INVALID_FIREBASE_CLAIMS");
  }
  return claims;
}

/**
 * Verify a Firebase Authentication ID token.
 * Production uses Google's published Secure Token JWKS. Tests may inject a
 * synthetic JWKS directly; the Worker only enables that path in test mode.
 */
export async function verifyFirebaseIdToken(token, {
  projectId,
  jwks,
  jwksUrl = FIREBASE_JWKS_URL,
  fetchImpl = fetch,
  nowSeconds = Math.floor(Date.now() / 1000)
} = {}) {
  if (typeof projectId !== "string" || !/^[a-z0-9-]{3,128}$/.test(projectId)) {
    throw new Error("FIREBASE_PROJECT_ID_REQUIRED");
  }
  if (typeof token !== "string" || token.length > 12000) throw new Error("INVALID_TOKEN");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("MALFORMED_TOKEN");

  const header = decodeJsonSegment(parts[0]);
  const claims = decodeJsonSegment(parts[1]);
  if (header.alg !== "RS256" || header.typ !== "JWT" ||
      typeof header.kid !== "string" || !header.kid || header.crit !== undefined) {
    throw new Error("UNSUPPORTED_TOKEN_HEADER");
  }
  validateClaims(claims, projectId, nowSeconds);

  let keySet = jwks || await loadJwks(jwksUrl, fetchImpl);
  let jwk = keySet.keys.find(key => key.kid === header.kid);
  if (!jwk && !jwks) {
    keySet = await loadJwks(jwksUrl, fetchImpl, true);
    jwk = keySet.keys.find(key => key.kid === header.kid);
  }
  if (!jwk || jwk.kty !== "RSA" || jwk.use && jwk.use !== "sig" ||
      jwk.alg && jwk.alg !== "RS256") {
    throw new Error("SIGNING_KEY_NOT_FOUND");
  }

  const publicKey = await crypto.subtle.importKey(
    "jwk", jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false, ["verify"]
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    publicKey,
    decodeBase64Url(parts[2]),
    encoder.encode(parts[0] + "." + parts[1])
  );
  if (!valid) throw new Error("INVALID_TOKEN_SIGNATURE");
  return claims;
}
