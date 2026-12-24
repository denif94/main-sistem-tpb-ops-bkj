import syncWorker, { handleTicketCreateRequest } from "./sync-command-handler.js";

export default {
  scheduled: syncWorker.scheduled,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/api/v1/tickets") {
      return handleTicketCreateRequest(request, env);
    }
    return syncWorker.fetch(request, env, ctx);
  }
};
