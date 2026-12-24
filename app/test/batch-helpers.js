import {
  USERS,
  apiRequest,
  commandBody,
  createCustomer,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  getTicket,
  runCommand
} from "./ticket-helpers.js";

export {
  USERS,
  apiRequest,
  commandBody,
  createCustomer,
  createCustomerWithLocation,
  createLocation,
  createOperationalTicket,
  createReportTicket,
  getTicket
};

export async function createBatch(actor = USERS.tech1, payload) {
  return apiRequest("/api/v1/mobilization-batches", {
    method: "POST",
    actor,
    body: commandBody(payload)
  });
}

export async function createBatchOk(actor = USERS.tech1, payload) {
  const res = await createBatch(actor, payload);
  if (res.status !== 201) {
    throw new Error(`createBatch failed: ${res.status} ${res.text}`);
  }
  return {
    ...res.data.entity,
    entity: res.data.entity,
    batchId: res.data.entity.id,
    commandId: res.data.commandId,
    outcome: res.data.outcome
  };
}

export async function getBatch(batchId, actor = USERS.superuser) {
  const res = await apiRequest(`/api/v1/mobilization-batches/${batchId}`, { actor });
  if (res.status !== 200) throw new Error(`getBatch failed: ${res.status} ${res.text}`);
  return res.data.data;
}

export async function runBatchCommand(batchId, action, payload, actor, expectedVersion) {
  return apiRequest(`/api/v1/mobilization-batches/${batchId}/${action}`, {
    method: "POST",
    actor,
    body: commandBody(payload, { expectedVersion })
  });
}

export async function attachTicket(batchId, ticketId, actor = USERS.tech1, expectedVersion = null) {
  const version = expectedVersion ?? (await getBatch(batchId, actor)).version;
  return apiRequest(`/api/v1/mobilization-batches/${batchId}/tickets`, {
    method: "POST",
    actor,
    body: commandBody({ ticketId }, { expectedVersion: version })
  });
}

export async function detachTicket(batchId, ticketId, actor = USERS.tech1, reasonCode = "", expectedVersion = null) {
  const version = expectedVersion ?? (await getBatch(batchId, actor)).version;
  return apiRequest(`/api/v1/mobilization-batches/${batchId}/tickets/${ticketId}`, {
    method: "DELETE",
    actor,
    body: commandBody(reasonCode ? { reasonCode } : {}, { expectedVersion: version })
  });
}

export async function releaseClaim(ticketId, actor = USERS.tech1) {
  const t = await getTicket(ticketId, actor);
  return runCommand(ticketId, "release", {}, actor, t.version);
}

export async function setupBatchScenario(label = "BAT") {
  const { customer, location } = await createCustomerWithLocation(label);
  const ticket1 = await createOperationalTicket(USERS.tech1, { vehicleId: `${label}-V1` }, { customer, location });
  const ticket2 = await createOperationalTicket(USERS.tech1, { vehicleId: `${label}-V2` }, { customer, location });
  const batch = await createBatchOk(USERS.tech1, {
    customerId: customer.customerId,
    workLocationId: location.workLocationId
  });
  return { customer, location, ticket1, ticket2, batch };
}
