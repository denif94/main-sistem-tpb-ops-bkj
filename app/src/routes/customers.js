import {
  canAccessCustomer,
  requireAuthenticated,
  requireMasterDataWrite,
  scopeFilter
} from "../auth/authorization.js";
import {
  createCustomer,
  getCustomerDetail,
  getCustomerRowById,
  listCustomers,
  updateCustomer
} from "../db/customer-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import { validateCreateCustomer, validateUpdateCustomer } from "../lib/validation.js";

export async function handleListCustomers(request, env, url, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  const search = url.searchParams.get("q") ?? "";
  const rawStatus = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase();
  const status = ["ACTIVE", "INACTIVE", "ALL"].includes(rawStatus) ? rawStatus : "ALL";
  const limit = url.searchParams.get("limit") ?? "50";
  const offset = url.searchParams.get("offset") ?? "0";

  const result = await listCustomers(env.DB, {
    search,
    status,
    limit,
    offset,
    scope: scopeFilter(actor)
  });
  return jsonResponse(result, 200, correlationId);
}

export async function handleCreateCustomer(request, env, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  requireMasterDataWrite(actor);

  const body = await readJsonBody(request);
  const input = validateCreateCustomer(body);
  const created = await createCustomer(env.DB, input, actor, correlationId);
  return jsonResponse({ data: created }, 201, correlationId);
}

export async function handleGetCustomer(request, env, customerId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  if (!canAccessCustomer(actor, customerId)) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer was not found.");
  }
  const customer = await getCustomerDetail(env.DB, customerId, scopeFilter(actor));
  if (!customer) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer was not found.");
  }
  return jsonResponse({ data: customer }, 200, correlationId);
}

export async function handleUpdateCustomer(request, env, customerId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  requireMasterDataWrite(actor);

  const existingRow = await getCustomerRowById(env.DB, customerId);
  if (!existingRow) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer was not found.");
  }

  const body = await readJsonBody(request);
  const input = validateUpdateCustomer(body, existingRow);
  const updated = await updateCustomer(env.DB, customerId, existingRow, input, actor, correlationId);
  return jsonResponse({ data: updated }, 200, correlationId);
}
