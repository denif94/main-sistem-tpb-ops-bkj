export class ApiClientError extends Error {
  constructor(status, code, message, fieldErrors = null, correlationId = null) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors ?? {};
    this.correlationId = correlationId;
  }
}

const DEV_ROLE_STORAGE_KEY = "pttpb_dev_role";

const DEV_PERSONAS = Object.freeze({
  SUPERUSER: { userId: "dev-superuser-1", role: "SUPERUSER", displayName: "Dev Superuser (Local)" },
  SUPERVISOR: { userId: "dev-supervisor-1", role: "SUPERVISOR", displayName: "Dev Supervisor (Local)" },
  MANAGER: { userId: "dev-manager-1", role: "MANAGER", displayName: "Dev Manager (Local)" },
  TECHNICIAN: { userId: "dev-technician-1", role: "TECHNICIAN", displayName: "Dev Technician (Local)" }
});

export function getSelectedDevRole() {
  try {
    const saved = window.localStorage.getItem(DEV_ROLE_STORAGE_KEY);
    return saved && DEV_PERSONAS[saved] ? saved : "SUPERUSER";
  } catch {
    return "SUPERUSER";
  }
}

export function setSelectedDevRole(role) {
  if (!DEV_PERSONAS[role]) return;
  try {
    window.localStorage.setItem(DEV_ROLE_STORAGE_KEY, role);
  } catch {
    // ignore storage errors
  }
}

export function createApiClient({ fetchImpl = globalThis.fetch.bind(globalThis), isDevAdapter = () => false } = {}) {
  async function request(path, { method = "GET", body = undefined } = {}) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (isDevAdapter()) {
      const persona = DEV_PERSONAS[getSelectedDevRole()] ?? DEV_PERSONAS.SUPERUSER;
      headers["X-Dev-User-Id"] = persona.userId;
      headers["X-Dev-User-Role"] = persona.role;
      headers["X-Dev-User-Name"] = persona.displayName;
    }

    const response = await fetchImpl(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const correlationId = response.headers.get("X-Correlation-Id");
    let data = null;
    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const errObj = data?.error ?? {};
      throw new ApiClientError(
        response.status,
        errObj.code ?? `HTTP_${response.status}`,
        errObj.message ?? `Request failed (${response.status}).`,
        errObj.fieldErrors ?? null,
        errObj.correlationId ?? correlationId
      );
    }

    return data;
  }

  return {
    getAuthMode: () => request("/api/v1/auth-mode"),
    getMe: () => request("/api/v1/me"),
    listCustomers: ({ q = "", status = "ALL", limit = 50, offset = 0 } = {}) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (status && status !== "ALL") params.set("status", status);
      params.set("limit", String(limit));
      params.set("offset", String(offset));
      return request(`/api/v1/customers?${params.toString()}`);
    },
    getCustomer: (customerId) => request(`/api/v1/customers/${encodeURIComponent(customerId)}`),
    createCustomer: (payload) => request("/api/v1/customers", { method: "POST", body: payload }),
    updateCustomer: (customerId, payload) =>
      request(`/api/v1/customers/${encodeURIComponent(customerId)}`, { method: "PATCH", body: payload }),
    getLocation: (locationId) => request(`/api/v1/locations/${encodeURIComponent(locationId)}`),
    createLocation: (customerId, payload) =>
      request(`/api/v1/customers/${encodeURIComponent(customerId)}/locations`, { method: "POST", body: payload }),
    updateLocation: (locationId, payload) =>
      request(`/api/v1/locations/${encodeURIComponent(locationId)}`, { method: "PATCH", body: payload })
  };
}
