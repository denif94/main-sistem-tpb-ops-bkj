/**
 * Cryptographically strong opaque ID generator using Web Crypto API.
 * Uses crypto.randomUUID() (never Math.random()).
 */
export function generateId(prefix) {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function nowUtcMs() {
  return Date.now();
}

export function generateCorrelationId(request) {
  const incoming = request?.headers?.get("X-Correlation-Id")?.trim();
  if (incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return `req-${crypto.randomUUID()}`;
}
