import {
  canAccessCustomer,
  canAccessLocation,
  requireAuthenticated,
  requireMasterDataWrite,
  scopeFilter
} from "../auth/authorization.js";
import { getCustomerRowById } from "../db/customer-repository.js";
import {
  createLocation,
  getLocationById,
  getLocationRowById,
  listLocationsByCustomer,
  updateLocation
} from "../db/location-repository.js";
import { ApiError, ERROR_CODES } from "../lib/errors.js";
import { jsonResponse, readJsonBody } from "../lib/response.js";
import { validateCreateLocation, validateUpdateLocation } from "../lib/validation.js";

export async function handleListCustomerLocations(request, env, customerId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  if (!canAccessCustomer(actor, customerId)) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer was not found.");
  }
  const customer = await getCustomerRowById(env.DB, customerId);
  if (!customer) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Customer was not found.");
  }

  const items = await listLocationsByCustomer(env.DB, customerId, scopeFilter(actor));
  return jsonResponse({ items, customerId }, 200, correlationId);
}

export async function handleCreateLocation(request, env, customerId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  requireMasterDataWrite(actor);

  const customer = await getCustomerRowById(env.DB, customerId);
  if (!customer) {
    throw new ApiError(404, ERROR_CODES.CUSTOMER_NOT_FOUND, "Referenced Customer does not exist.");
  }

  const body = await readJsonBody(request);
  const input = validateCreateLocation(body);
  const created = await createLocation(env.DB, customerId, input, actor, correlationId);
  return jsonResponse({ data: created }, 201, correlationId);
}

export async function handleGetLocation(request, env, locationId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  if (!canAccessLocation(actor, locationId)) {
    throw new ApiError(404, ERROR_CODES.LOCATION_NOT_FOUND, "Work Location was not found.");
  }
  const location = await getLocationById(env.DB, locationId);
  if (!location) {
    throw new ApiError(404, ERROR_CODES.LOCATION_NOT_FOUND, "Work Location was not found.");
  }
  return jsonResponse({ data: location }, 200, correlationId);
}

export async function handleUpdateLocation(request, env, locationId, correlationId, authAdapter) {
  const actor = await requireAuthenticated(request, env, authAdapter);
  requireMasterDataWrite(actor);

  const existingRow = await getLocationRowById(env.DB, locationId);
  if (!existingRow) {
    throw new ApiError(404, ERROR_CODES.LOCATION_NOT_FOUND, "Work Location was not found.");
  }

  const body = await readJsonBody(request);
  const input = validateUpdateLocation(body, existingRow);
  const updated = await updateLocation(env.DB, locationId, existingRow, input, actor, correlationId);
  return jsonResponse({ data: updated }, 200, correlationId);
}
