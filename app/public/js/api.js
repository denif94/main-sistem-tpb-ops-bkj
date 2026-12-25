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
  async function request(
    path,
    { method = "GET", body = undefined, rawBody = undefined, contentType = null, uploadToken = null } = {}
  ) {
    const headers = { Accept: "application/json" };
    if (rawBody !== undefined) {
      headers["Content-Type"] = contentType ?? "application/octet-stream";
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (uploadToken) {
      headers["X-Upload-Token"] = uploadToken;
    }
    if (isDevAdapter()) {
      const persona = DEV_PERSONAS[getSelectedDevRole()] ?? DEV_PERSONAS.SUPERUSER;
      headers["X-Dev-User-Id"] = persona.userId;
      headers["X-Dev-User-Role"] = persona.role;
      headers["X-Dev-User-Name"] = persona.displayName;
    }

    let requestBody;
    if (rawBody !== undefined) requestBody = rawBody;
    else if (body !== undefined) requestBody = JSON.stringify(body);

    const response = await fetchImpl(path, {
      method,
      headers,
      body: requestBody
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
      const errObj = data?.error ?? data ?? {};
      throw new ApiClientError(
        response.status,
        errObj.code ?? errObj.errorCode ?? `HTTP_${response.status}`,
        errObj.message ?? `Request failed (${response.status}).`,
        errObj.fieldErrors ?? null,
        errObj.correlationId ?? correlationId
      );
    }

    return data;
  }

  function newCommandId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `cmd-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function ticketCommand(ticketId, action, payload = {}, expectedVersion) {
    const body = {
      commandId: newCommandId(),
      schemaVersion: 1,
      expectedVersion,
      payload
    };
    return request(`/api/v1/tickets/${encodeURIComponent(ticketId)}/${action}`, {
      method: "POST",
      body
    });
  }

  function batchCommand(batchId, action, payload = {}, expectedVersion) {
    const body = {
      commandId: newCommandId(),
      schemaVersion: 1,
      expectedVersion,
      payload
    };
    return request(`/api/v1/mobilization-batches/${encodeURIComponent(batchId)}/${action}`, {
      method: "POST",
      body
    });
  }

  return {
    getAuthMode: () => request("/api/v1/auth-mode"),
    getMe: () => request("/api/v1/me"),
    login: (username, password) =>
      request("/api/v1/auth/login", { method: "POST", body: { username, password } }),
    logout: () => request("/api/v1/auth/logout", { method: "POST", body: {} }),
    activateAccount: (payload) => request("/api/v1/auth/activate", { method: "POST", body: payload }),
    changePassword: (payload) =>
      request("/api/v1/auth/change-password", { method: "POST", body: payload }),

    // Task 04 Admin Users & Location Scopes (Superuser only)
    listUsers: ({ q = "", status = "ALL", role = "ALL", limit = 50, offset = 0 } = {}) => {
      const params = new URLSearchParams();
      if (q.trim()) params.set("q", q.trim());
      if (status && status !== "ALL") params.set("status", status);
      if (role && role !== "ALL") params.set("role", role);
      params.set("limit", String(limit));
      params.set("offset", String(offset));
      return request(`/api/v1/admin/users?${params.toString()}`);
    },
    getUser: (userId) => request(`/api/v1/admin/users/${encodeURIComponent(userId)}`),
    createUser: (payload) => request("/api/v1/admin/users", { method: "POST", body: payload }),
    updateUser: (userId, payload) =>
      request(`/api/v1/admin/users/${encodeURIComponent(userId)}`, { method: "PATCH", body: payload }),
    issueActivationCode: (userId) =>
      request(`/api/v1/admin/users/${encodeURIComponent(userId)}/activation-code`, {
        method: "POST",
        body: {}
      }),
    setUserLocationScopes: (userId, payload) =>
      request(`/api/v1/admin/users/${encodeURIComponent(userId)}/location-scopes`, {
        method: "PUT",
        body: payload
      }),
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
      request(`/api/v1/locations/${encodeURIComponent(locationId)}`, { method: "PATCH", body: payload }),

    // Task 02 Ticketing Core
    listSupervisors: () => request("/api/v1/supervisors"),
    listTickets: ({ customerId = "", cursor = "" } = {}) => {
      const params = new URLSearchParams();
      if (customerId) params.set("customerId", customerId);
      if (cursor) params.set("cursor", cursor);
      const qs = params.toString();
      return request(`/api/v1/tickets${qs ? `?${qs}` : ""}`);
    },
    listMyTickets: () => request("/api/v1/tickets/mine"),
    listTicketHistory: ({ status = "ALL", ticketType = "", customerId = "", workLocationId = "", q = "", limit = 20, offset = 0 } = {}) => {
      const params = new URLSearchParams();
      if (status && status !== "ALL") params.set("status", status);
      if (ticketType) params.set("ticketType", ticketType);
      if (customerId) params.set("customerId", customerId);
      if (workLocationId) params.set("workLocationId", workLocationId);
      if (q.trim()) params.set("q", q.trim());
      params.set("limit", String(limit));
      params.set("offset", String(offset));
      return request(`/api/v1/tickets/history?${params.toString()}`);
    },
    getTicket: (ticketId) => request(`/api/v1/tickets/${encodeURIComponent(ticketId)}`),
    getTicketEvents: (ticketId, { limit = 100, offset = 0 } = {}) =>
      request(`/api/v1/tickets/${encodeURIComponent(ticketId)}/events?limit=${limit}&offset=${offset}`),
    createTicket: (payload) =>
      request("/api/v1/tickets", {
        method: "POST",
        body: { commandId: newCommandId(), schemaVersion: 1, payload }
      }),
    claimTicket: (ticketId, expectedVersion) => ticketCommand(ticketId, "claim", {}, expectedVersion),
    releaseTicket: (ticketId, expectedVersion, reasonCode = "") =>
      ticketCommand(ticketId, "release", reasonCode ? { reasonCode } : {}, expectedVersion),
    startTicket: (ticketId, expectedVersion) => ticketCommand(ticketId, "start", {}, expectedVersion),
    submitPending: (ticketId, expectedVersion, reasonCode) =>
      ticketCommand(ticketId, "pending", { reasonCode }, expectedVersion),
    submitCompletion: (ticketId, expectedVersion, payload) =>
      ticketCommand(ticketId, "completion", payload, expectedVersion),
    verifyTicket: (ticketId, expectedVersion, decision, reasonCode = "") =>
      ticketCommand(
        ticketId,
        "verification",
        decision === "RETURN" ? { decision, reasonCode } : { decision },
        expectedVersion
      ),
    cancelTicket: (ticketId, expectedVersion, reason) =>
      ticketCommand(ticketId, "cancel", { reason }, expectedVersion),
    requestCancellation: (ticketId, expectedVersion, reason) =>
      ticketCommand(ticketId, "cancel-request", { reason }, expectedVersion),

    // Task 05 Work Stage Evidence & Offline Synchronization
    completeWorkStage: (ticketId, expectedVersion, payload) =>
      ticketCommand(ticketId, "work-stages", payload, expectedVersion),
    createAttachmentUploadIntent: (payload) =>
      request("/api/v1/attachments/upload-intents", { method: "POST", body: payload }),
    uploadAttachmentContent: (attachmentId, bytes, { uploadToken = null, contentType = "application/octet-stream" } = {}) =>
      request(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/content`, {
        method: "PUT",
        rawBody: bytes,
        contentType,
        uploadToken
      }),
    confirmAttachment: (attachmentId) =>
      request(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/confirm`, { method: "POST", body: {} }),
    getAttachment: (attachmentId) => request(`/api/v1/attachments/${encodeURIComponent(attachmentId)}`),
    downloadAttachmentContent: async (attachmentId) => {
      const headers = { Accept: "image/jpeg,application/pdf,*/*" };
      if (isDevAdapter()) {
        const persona = DEV_PERSONAS[getSelectedDevRole()] ?? DEV_PERSONAS.SUPERUSER;
        headers["X-Dev-User-Id"] = persona.userId;
        headers["X-Dev-User-Role"] = persona.role;
        headers["X-Dev-User-Name"] = persona.displayName;
      }
      const response = await fetchImpl(`/api/v1/attachments/${encodeURIComponent(attachmentId)}/content`, {
        method: "GET",
        headers
      });
      if (!response.ok) {
        let errObj = {};
        try {
          const data = await response.json();
          errObj = data?.error ?? data ?? {};
        } catch {
          errObj = {};
        }
        throw new ApiClientError(
          response.status,
          errObj.code ?? `HTTP_${response.status}`,
          errObj.message ?? `Could not download evidence (${response.status}).`
        );
      }
      return response.blob();
    },
    syncCommands: (commands) =>
      request("/api/v1/sync/commands", { method: "POST", body: { commands } }),
    getSyncChanges: (cursor = "") => {
      const params = new URLSearchParams();
      if (cursor) params.set("cursor", cursor);
      const qs = params.toString();
      return request(`/api/v1/sync/changes${qs ? `?${qs}` : ""}`);
    },

    // Task 03 Mobilization Batch
    listBatches: ({ status = "ALL", customerId = "", workLocationId = "", limit = 20, offset = 0 } = {}) => {
      const params = new URLSearchParams();
      if (status && status !== "ALL") params.set("status", status);
      if (customerId) params.set("customerId", customerId);
      if (workLocationId) params.set("workLocationId", workLocationId);
      params.set("limit", String(limit));
      params.set("offset", String(offset));
      return request(`/api/v1/mobilization-batches?${params.toString()}`);
    },
    getBatch: (batchId) => request(`/api/v1/mobilization-batches/${encodeURIComponent(batchId)}`),
    createBatch: (payload) =>
      request("/api/v1/mobilization-batches", {
        method: "POST",
        body: { commandId: newCommandId(), schemaVersion: 1, payload }
      }),
    getBatchSuggestionsForTicket: (ticketId) =>
      request(`/api/v1/mobilization-batches/suggestions?ticketId=${encodeURIComponent(ticketId)}`),
    getBatchSuggestions: (batchId) =>
      request(`/api/v1/mobilization-batches/${encodeURIComponent(batchId)}/suggestions`),
    attachTicketToBatch: (batchId, ticketId, expectedVersion) =>
      batchCommand(batchId, "tickets", { ticketId }, expectedVersion),
    detachTicketFromBatch: (batchId, ticketId, expectedVersion, reasonCode = "") =>
      request(`/api/v1/mobilization-batches/${encodeURIComponent(batchId)}/tickets/${encodeURIComponent(ticketId)}`, {
        method: "DELETE",
        body: {
          commandId: newCommandId(),
          schemaVersion: 1,
          expectedVersion,
          payload: reasonCode ? { reasonCode } : {}
        }
      }),
    startBatch: (batchId, expectedVersion, departurePhotoRef) =>
      batchCommand(batchId, "start", { departurePhotoRef }, expectedVersion),
    startBatchReturn: (batchId, expectedVersion, returnPhotoRef) =>
      batchCommand(batchId, "return", { returnPhotoRef }, expectedVersion),
    closeBatch: (batchId, expectedVersion, reason = "") =>
      batchCommand(batchId, "close", reason ? { reason } : {}, expectedVersion),
    cancelBatch: (batchId, expectedVersion, reason) =>
      batchCommand(batchId, "cancel", { reason }, expectedVersion),
    reassignBatchPic: (batchId, expectedVersion, picUserId, reason = "") =>
      batchCommand(batchId, "pic", reason ? { picUserId, reason } : { picUserId }, expectedVersion)
  };
}
