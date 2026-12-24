const encoder = new TextEncoder();
export const firebaseTestProjectId = "pttpb-auth-test-project";
const keyPairPromise = crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: "SHA-256" },
  true,
  ["sign", "verify"]
);
const keyId = "pttpb-test-rsa-key-01";

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
}

export async function getFirebaseTestJwks() {
  const pair = await keyPairPromise;
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { keys: [{ ...jwk, kid: keyId, alg: "RS256", use: "sig" }] };
}

export async function createFirebaseTestToken(subject, {
  claims: claimOverrides = {},
  header: headerOverrides = {},
  nowSeconds = Math.floor(Date.now() / 1000)
} = {}) {
  const pair = await keyPairPromise;
  const header = { alg: "RS256", typ: "JWT", kid: keyId, ...headerOverrides };
  const claims = {
    iss: `https://securetoken.google.com/${firebaseTestProjectId}`,
    aud: firebaseTestProjectId,
    sub: subject,
    user_id: subject,
    auth_time: nowSeconds,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
    ...claimOverrides
  };
  const signingInput = b64url(encoder.encode(JSON.stringify(header))) + "." +
    b64url(encoder.encode(JSON.stringify(claims)));
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5", pair.privateKey, encoder.encode(signingInput)
  );
  return signingInput + "." + b64url(new Uint8Array(signature));
}
