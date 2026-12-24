import { createApiClient, getSelectedDevRole, setSelectedDevRole } from "./api.js";
import { escapeHtml } from "./validation.js";
import { mountBatchDetail } from "./views/batch-detail.js";
import { mountBatchForm } from "./views/batch-form.js";
import { mountBatchList } from "./views/batch-list.js";
import { mountCustomerDetail } from "./views/customer-detail.js";
import { mountCustomerForm } from "./views/customer-form.js";
import { mountCustomerList } from "./views/customer-list.js";
import { mountLocationForm } from "./views/location-form.js";
import { mountTicketDetail } from "./views/ticket-detail.js";
import { mountTicketForm } from "./views/ticket-form.js";
import { mountTicketList } from "./views/ticket-list.js";

const appContainer = document.getElementById("app");
const authBanner = document.getElementById("auth-banner");
const toastRegion = document.getElementById("toast-region");
const confirmEl = document.getElementById("confirm-dialog");
const confirmTitle = document.getElementById("confirm-title");
const confirmMessage = document.getElementById("confirm-message");
const confirmReason = document.getElementById("confirm-reason");
const confirmSubmitBtn = document.getElementById("confirm-submit-btn");

const state = {
  authMode: "UNCONFIGURED_FAIL_CLOSED",
  devAdapterEnabled: false,
  user: null,
  canManageMasterData: false,
  ticketCapabilities: {
    canCreateTicket: false,
    canClaimTicket: false,
    canExecuteTicket: false,
    canVerifyTicket: false,
    canCancelTicket: false,
    canRequestCancellation: false
  },
  batchCapabilities: {
    canViewBatches: false,
    canCreateBatch: false,
    canModifyBatch: false,
    canStartBatch: false,
    canCloseBatch: false,
    canCancelBatch: false,
    canReassignPic: false
  },
  customerSearch: "",
  customerStatusFilter: "ALL",
  batchFilters: { status: "ALL", customerId: "" },
  ticketQueueFilters: { customerId: "" },
  ticketHistoryFilters: { status: "ALL", ticketType: "", customerId: "", q: "" }
};

const api = createApiClient({
  isDevAdapter: () => state.devAdapterEnabled
});

function notify(message, type = "success") {
  const el = document.createElement("div");
  el.className = `toast toast-${type}`;
  el.setAttribute("role", "alert");
  el.textContent = message;
  toastRegion.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, 4500);
}

function confirmDialog({ title, message, confirmLabel = "Confirm", danger = true }) {
  return new Promise((resolve) => {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    confirmReason.value = "";
    confirmSubmitBtn.textContent = confirmLabel;
    confirmSubmitBtn.className = `btn ${danger ? "btn-danger" : "btn-success"}`;

    const onClose = () => {
      confirmEl.removeEventListener("close", onClose);
      resolve({
        confirmed: confirmEl.returnValue === "confirm",
        reason: confirmReason.value.trim()
      });
    };
    confirmEl.addEventListener("close", onClose);
    confirmEl.showModal();
  });
}

function navigate(hash) {
  if (window.location.hash === hash) {
    renderRoute();
  } else {
    window.location.hash = hash;
  }
}

function renderAuthBanner() {
  if (state.devAdapterEnabled) {
    const selected = getSelectedDevRole();
    authBanner.className = "auth-banner";
    authBanner.innerHTML = `
      <div class="auth-banner-inner">
        <span><strong>DEVELOPMENT AUTH ADAPTER ACTIVE</strong> — Local testing only. Does <strong>not</strong> provide production security.</span>
        <div class="dev-role-control">
          <label for="dev-role-select">Dev Role:</label>
          <select id="dev-role-select" aria-label="Select local development role">
            <option value="SUPERUSER" ${selected === "SUPERUSER" ? "selected" : ""}>Superuser (Master Data write, cancel, claim/execute, manage Batches)</option>
            <option value="SUPERVISOR" ${selected === "SUPERVISOR" ? "selected" : ""}>Supervisor (claim/execute, verify, manage Batches, reassign Batch PIC)</option>
            <option value="MANAGER" ${selected === "MANAGER" ? "selected" : ""}>Manager (view-only monitoring/reporting; no claim/execute/verify/Batch changes)</option>
            <option value="TECHNICIAN" ${selected === "TECHNICIAN" ? "selected" : ""}>Technician (claim/execute own Tickets, create Batches, manage own PIC Batches)</option>
          </select>
        </div>
      </div>
    `;
    authBanner.querySelector("#dev-role-select")?.addEventListener("change", async (e) => {
      setSelectedDevRole(e.target.value);
      await loadIdentity();
      renderAuthBanner();
      renderRoute();
    });
    return;
  }

  authBanner.className = "auth-banner auth-banner-error";
  authBanner.innerHTML = `
    <div class="auth-banner-inner">
      <span><strong>Authentication Required:</strong> No production identity provider is configured, and the development identity adapter is disabled by default. Protected API calls are blocked (fail-closed).</span>
    </div>
  `;
}

async function loadIdentity() {
  try {
    const me = await api.getMe();
    state.user = me.user;
    state.canManageMasterData = Boolean(me.canManageMasterData);
    state.ticketCapabilities = me.ticketCapabilities ?? state.ticketCapabilities;
    state.batchCapabilities = me.batchCapabilities ?? state.batchCapabilities;
  } catch {
    state.user = null;
    state.canManageMasterData = false;
    state.ticketCapabilities = {
      canCreateTicket: false,
      canClaimTicket: false,
      canExecuteTicket: false,
      canVerifyTicket: false,
      canCancelTicket: false,
      canRequestCancellation: false
    };
    state.batchCapabilities = {
      canViewBatches: false,
      canCreateBatch: false,
      canModifyBatch: false,
      canStartBatch: false,
      canCloseBatch: false,
      canCancelBatch: false,
      canReassignPic: false
    };
  }
}

function parseRoute() {
  const hash = window.location.hash || "#/customers";
  const rawPath = hash.replace(/^#/, "");
  const [path, queryString = ""] = rawPath.split("?");
  const query = new URLSearchParams(queryString);

  if (path === "/" || path === "/customers") {
    return { view: "customer-list" };
  }
  if (path === "/tickets") {
    return { view: "ticket-list" };
  }
  if (path === "/tickets/mine") {
    return { view: "ticket-mine" };
  }
  if (path === "/tickets/history") {
    return { view: "ticket-history" };
  }
  if (path === "/tickets/new") {
    const kind = query.get("kind") === "REPORT" ? "REPORT" : "OPERATIONAL";
    return { view: "ticket-create", kind };
  }
  const ticketDetailMatch = path.match(/^\/tickets\/([^/]+)$/);
  if (ticketDetailMatch) {
    return { view: "ticket-detail", ticketId: decodeURIComponent(ticketDetailMatch[1]) };
  }
  if (path === "/batches") {
    return { view: "batch-list" };
  }
  if (path === "/batches/new") {
    return { view: "batch-create", ticketId: query.get("ticketId") || null };
  }
  const batchDetailMatch = path.match(/^\/batches\/([^/]+)$/);
  if (batchDetailMatch) {
    return { view: "batch-detail", batchId: decodeURIComponent(batchDetailMatch[1]) };
  }
  if (path === "/customers/new") {
    return { view: "customer-create" };
  }
  const custEditMatch = path.match(/^\/customers\/([^/]+)\/edit$/);
  if (custEditMatch) {
    return { view: "customer-edit", customerId: decodeURIComponent(custEditMatch[1]) };
  }
  const locNewMatch = path.match(/^\/customers\/([^/]+)\/locations\/new$/);
  if (locNewMatch) {
    return { view: "location-create", customerId: decodeURIComponent(locNewMatch[1]) };
  }
  const custDetailMatch = path.match(/^\/customers\/([^/]+)$/);
  if (custDetailMatch) {
    return { view: "customer-detail", customerId: decodeURIComponent(custDetailMatch[1]) };
  }
  const locEditMatch = path.match(/^\/locations\/([^/]+)\/edit$/);
  if (locEditMatch) {
    return { view: "location-edit", locationId: decodeURIComponent(locEditMatch[1]) };
  }

  return { view: "not-found" };
}

function renderRoute() {
  if (!state.devAdapterEnabled && !state.user) {
    appContainer.innerHTML = `
      <div class="card">
        <div class="state-card">
          <h2>Authentication Not Configured</h2>
          <p>The server is running in fail-closed mode. Production identity provider integration (e.g., Firebase Authentication candidate) has not been approved yet.</p>
          <p class="field-help">For local development testing only, start the Worker with <code>npm run dev</code> (enables the opt-in local development identity adapter).</p>
        </div>
      </div>
    `;
    return;
  }

  const route = parseRoute();
  const navCustomers = document.getElementById("nav-customers");
  const navTickets = document.getElementById("nav-tickets");
  const navBatches = document.getElementById("nav-batches");
  const isTicketRoute = route.view.startsWith("ticket-");
  const isBatchRoute = route.view.startsWith("batch-");
  const isCustomerRoute = !isTicketRoute && !isBatchRoute;
  navCustomers?.classList.toggle("active", isCustomerRoute);
  navTickets?.classList.toggle("active", isTicketRoute);
  navBatches?.classList.toggle("active", isBatchRoute);
  switch (route.view) {
    case "customer-list":
      return mountCustomerList({
        container: appContainer,
        api,
        canWrite: state.canManageMasterData,
        state,
        onNavigate: navigate
      });
    case "customer-create":
      return mountCustomerForm({
        container: appContainer,
        api,
        mode: "create",
        canWrite: state.canManageMasterData,
        notify,
        onNavigate: navigate
      });
    case "customer-edit":
      return mountCustomerForm({
        container: appContainer,
        api,
        mode: "edit",
        customerId: route.customerId,
        canWrite: state.canManageMasterData,
        notify,
        onNavigate: navigate
      });
    case "customer-detail":
      return mountCustomerDetail({
        container: appContainer,
        api,
        customerId: route.customerId,
        canWrite: state.canManageMasterData,
        confirmDialog,
        notify
      });
    case "location-create":
      return mountLocationForm({
        container: appContainer,
        api,
        mode: "create",
        customerId: route.customerId,
        canWrite: state.canManageMasterData,
        confirmDialog,
        notify,
        onNavigate: navigate
      });
    case "location-edit":
      return mountLocationForm({
        container: appContainer,
        api,
        mode: "edit",
        locationId: route.locationId,
        canWrite: state.canManageMasterData,
        confirmDialog,
        notify,
        onNavigate: navigate
      });
    case "ticket-list":
      return mountTicketList({
        container: appContainer,
        api,
        mode: "queue",
        state,
        canCreate: state.ticketCapabilities.canCreateTicket,
        onNavigate: navigate
      });
    case "ticket-mine":
      return mountTicketList({
        container: appContainer,
        api,
        mode: "mine",
        state,
        canCreate: state.ticketCapabilities.canCreateTicket,
        onNavigate: navigate
      });
    case "ticket-history":
      return mountTicketList({
        container: appContainer,
        api,
        mode: "history",
        state,
        canCreate: state.ticketCapabilities.canCreateTicket,
        onNavigate: navigate
      });
    case "ticket-create":
      return mountTicketForm({
        container: appContainer,
        api,
        kind: route.kind,
        notify,
        onNavigate: navigate,
        actorUserId: state.user?.userId ?? null
      });
    case "ticket-detail":
      return mountTicketDetail({
        container: appContainer,
        api,
        ticketId: route.ticketId,
        notify
      });
    case "batch-list":
      return mountBatchList({
        container: appContainer,
        api,
        state,
        canCreate: state.batchCapabilities.canCreateBatch
      });
    case "batch-create":
      return mountBatchForm({
        container: appContainer,
        api,
        notify,
        onNavigate: navigate,
        actorUserId: state.user?.userId ?? null,
        initialTicketId: route.ticketId
      });
    case "batch-detail":
      return mountBatchDetail({
        container: appContainer,
        api,
        batchId: route.batchId,
        notify
      });
    default:
      appContainer.innerHTML = `
        <div class="state-card">
          <h2>Page Not Found</h2>
          <p><a href="#/customers" class="btn btn-primary">Return to Customer Master</a></p>
        </div>
      `;
  }
}

async function bootstrap() {
  try {
    const authInfo = await api.getAuthMode();
    state.authMode = authInfo.authMode;
    state.devAdapterEnabled = Boolean(authInfo.devAdapterEnabled);
    if (state.devAdapterEnabled) {
      await loadIdentity();
    }
    renderAuthBanner();
    renderRoute();
  } catch (err) {
    authBanner.className = "auth-banner auth-banner-error";
    authBanner.innerHTML = `<div class="auth-banner-inner"><span><strong>Server Error:</strong> ${escapeHtml(err.message)}</span></div>`;
    appContainer.innerHTML = `
      <div class="error-banner" role="alert">
        <strong>Could not connect to backend API:</strong> ${escapeHtml(err.message)}
      </div>
    `;
  }
}

window.addEventListener("hashchange", renderRoute);
bootstrap();
