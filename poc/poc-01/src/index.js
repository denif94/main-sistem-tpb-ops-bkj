import {
  claimGroup, startWork, allocateGroup, allocateTicket, cancelGroup
} from "./operations.js";

function json(data, status = 200) {
  return Response.json(data, { status });
}

export default {
  async fetch(request, env) {
    if (request.method === "GET" && new URL(request.url).pathname === "/health") {
      return json({ ok: true, poc: "POC-01", database: "D1" });
    }
    if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    let body;
    try { body = await request.json(); }
    catch { return json({ error: "INVALID_JSON" }, 400); }

    try {
      const path = new URL(request.url).pathname;
      if (path === "/poc/group/claim") {
        return json(await claimGroup(env.DB, body), 201);
      }
      if (path === "/poc/ticket/start") {
        return json(await startWork(env.DB, body), 201);
      }
      if (path === "/poc/group/cancel") {
        await cancelGroup(env.DB, body);
        return json({ ok: true });
      }
      if (path === "/poc/group/allocate") {
        return json(await allocateGroup(env.DB, body), 201);
      }
      if (path === "/poc/ticket/allocate") {
        return json(await allocateTicket(env.DB, body), 201);
      }
      return json({ error: "NOT_FOUND" }, 404);
    } catch (error) {
      return json({ error: error.code || "POC_OPERATION_FAILED", message: error.message }, 409);
    }
  }
};
