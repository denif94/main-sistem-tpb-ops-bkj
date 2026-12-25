import { createApiClient, getSelectedDevRole, setSelectedDevRole } from "./api.js";
import { escapeHtml } from "./validation.js";
import { mountBatchDetail } from "./views/batch-detail.js";
import { mountBatchForm } from "./views/batch-form.js";
import { mountBatchList } from "./views/batch-list.js";
import { mountCustomerDetail } from "./views/customer-detail.js";
import { mountCustomerForm } from "./views/customer-form.js";
import { mountCustomerList } from "./views/customer-list.js";
import { mountLocationForm } from "./views/location-form.js";
import { mountLogin } from "./views/login.js";
import { mountProfile } from "./views/profile.js";
import { mountTicketDetail } from "./views/ticket-detail.js";
import { mountTicketForm } from "./views/ticket-form.js";
import { mountTicketList } from "./views/ticket-list.js";
import { mountSyncView } from "./views/sync.js";
import { openOfflineDatabase } from "./offline-store.js";
import { synchronizeQueue } from "./sync-engine.js";
import { mountUserDetail } from "./views/user-detail.js";
import { mountUserForm } from "./views/user-form.js";
import { mountUserList } from "./views/user-list.js";

const appContainer = document.getElementById("app");
const authBanner = document.getElementById("auth-banner");
const toastRegion = document.getElementById("toast-region");
const confirmEl = document.getElementById("confirm-dialog");
const confirmTitle = document.getElementById("confirm-title");
const confirmMessage = document.getElementById("confirm-message");
const confirmReason = document.getElementById("confirm-reason");
const confirmSubmitBtn = document.getElementById("confirm-submit-btn");

const EMPTY_TICKET_CAPS = {
  canCreateTicket: false,
  canClaimTicket: false,
  canExecuteTicket: false,
  canVerifyTicket: false,
  canCancelTicket: false,
  canRequestCancellation: false
};
const EMPTY_BATCH_CAPS = {
  canViewBatches: false,
  canCreateBatch: false,
  canModifyBatch: false,
  canStartBatch: false,
  canCloseBatch: false,
  canCancelBatch: false,
  canReassignPic: false
};

const state = {
  authMode: "LOCAL_CREDENTIAL_SESSION",
  devAdapterEnabled: false,
  authenticated: false,
  authSource: null,
  user: null,
  canManageMasterData: false,
  canManageUsers: false,
  ticketCapabilities: { ...EMPTY_TICKET_CAPS },
  batchCapabilities: { ...EMPTY_BATCH_CAPS },
  customerSearch: "",
  customerStatusFilter: "ALL",
  batchFilters: { status: "ALL", customerId: "" },
  ticketQueueFilters: { customerId: "" },
  ticketHistoryFilters: { status: "ALL", ticketType: "", customerId: "", q: "" },
  userFilters: { q: "", role: "ALL", status: "ALL" }
};

const api = createApiClient({
  isDevAdapter: () => state.devAdapterEnabled
});

function syncOwnerId() {
  return state.user?.userId ?? null;
}

let backgroundSyncTimer = null;
let syncInFlight = null;

async function runBackgroundSync() {
  const ownerUserId = syncOwnerId();
  if (!state.authenticated || !ownerUserId || navigator.onLine === false) return null;
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    try {
      const db = await openOfflineDatabase();
      try {
        const summary = await synchronizeQueue({
          db,
          api,
          ownerUserId,
          online: navigator.onLine !== false,
          now: () => Date.now()
        });
        if (summary.accepted || summary.needsReview || summary.failed) {
          window.dispatchEvent(new CustomEvent("pttpb:sync-updated"));
          if (summary.needsReview > 0 || summary.failed > 0) {
            notify(
              `Offline sync: ${summary.accepted} accepted, ${summary.needsReview} need review, ${summary.failed} failed.`,
              "info"
            );
          } else {
            notify(`Offline sync complete: ${summary.accepted} operation(s) accepted by server.`, "success");
          }
        }
        return summary;
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn("Offline sync failed temporarily:", err?.code ?? err?.name ?? "error");
      return null;
    } finally {
      syncInFlight = null;
    }
  })();
  return syncInFlight;
}

function startBackgroundSync() {
  if (backgroundSyncTimer) return;
  backgroundSyncTimer = window.setInterval(() => {
    if (state.authenticated) runBackgroundSync();
  }, 15000);
  window.addEventListener("online", () => {
    runBackgroundSync();
    window.dispatchEvent(new CustomEvent("pttpb:sync-updated"));
  });
  window.addEventListener("offline", () => window.dispatchEvent(new CustomEvent("pttpb:sync-updated")));
}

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

function updateNav() {
  const navUsers = document.getElementById("nav-users");
  const navProfile = document.getElementById("nav-profile");
  const navLogin = document.getElementById("nav-login");
  const navSync = document.getElementById("nav-sync");
  navUsers?.classList.toggle("hidden", !(state.authenticated && state.canManageUsers));
  navProfile?.classList.toggle("hidden", !state.authenticated);
  navLogin?.classList.toggle("hidden", state.authenticated);
  navSync?.classList.toggle("hidden", !state.authenticated);
}

function renderAuthBanner() {
  if (!state.authenticated) {
    if (state.devAdapterEnabled) {
      const selected = getSelectedDevRole();
      authBanner.className = "auth-banner";
      authBanner.innerHTML = `
        <div class="auth-banner-inner">
          <span><strong>DEVELOPMENT AUTH ADAPTER ACTIVE</strong> — Local testing only. Does <strong>not</strong> provide production security.</span>
          <div class="dev-role-control">
            <label for="dev-role-select">Dev Role:</label>
            <select id="dev-role-select" aria-label="Select local development role">
              <option value="SUPERUSER" ${selected === "SUPERUSER" ? "selected" : ""}>Superuser</option>
              <option value="SUPERVISOR" ${selected === "SUPERVISOR" ? "selected" : ""}>Supervisor</option>
              <option value="MANAGER" ${selected === "MANAGER" ? "selected" : ""}>Manager</option>
              <option value="TECHNICIAN" ${selected === "TECHNICIAN" ? "selected" : ""}>Technician</option>
            </select>
          </div>
        </div>
      `;
      authBanner.querySelector("#dev-role-select")?.addEventListener("change", async (e) => {
        setSelectedDevRole(e.target.value);
        await loadIdentity();
        updateNav();
        renderAuthBanner();
        renderRoute();
      });
      return;
    }
    authBanner.className = "auth-banner";
    authBanner.innerHTML = `
      <div class="auth-banner-inner">
        <span><strong>Not signed in.</strong> Sign in with your account to continue.</span>
      </div>
    `;
    return;
  }

  const u = state.user;
  const scopeNote = u.scopeAll
    ? "Global scope"
    : `${(u.assignedLocations ?? []).length} assigned Work Location(s)`;
  authBanner.className = "auth-banner";
  authBanner.innerHTML = `
    <div class="auth-banner-inner">
      <span>
        <strong>${escapeHtml(u.displayName)}</strong> · ${escapeHtml(u.role)} · ${escapeHtml(scopeNote)}
        ${state.devAdapterEnabled && state.authSource !== "SESSION" ? " · DEV ADAPTER" : ""}
      </span>
      <div class="dev-role-control">
        ${
          state.devAdapterEnabled && state.authSource !== "SESSION"
            ? `<label for="dev-role-select">Dev Role:</label>
               <select id="dev-role-select" aria-label="Select local development role">
                 ${["SUPERUSER", "SUPERVISOR", "MANAGER", "TECHNICIAN"]
                   .map(
                     (r) =>
                       `<option value="${r}" ${getSelectedDevRole() === r ? "selected" : ""}>${r}</option>`
                   )
                   .join("")}
               </select>`
            : ""
        }
        <button type="button" class="btn btn-secondary btn-sm" id="btn-logout">Logout</button>
      </div>
    </div>
  `;
  authBanner.querySelector("#dev-role-select")?.addEventListener("change", async (e) => {
    setSelectedDevRole(e.target.value);
    await loadIdentity();
    updateNav();
    renderAuthBanner();
    renderRoute();
  });
  authBanner.querySelector("#btn-logout")?.addEventListener("click", async () => {
    try {
      await api.logout();
    } catch {
      // ignore logout transport errors; clear local state anyway
    }
    clearSessionState();
    if (state.devAdapterEnabled) {
      await loadIdentity();
    }
    updateNav();
    renderAuthBanner();
    navigate("#/login");
    renderRoute();
  });
}

function clearSessionState() {
  state.authenticated = false;
  state.authSource = null;
  state.user = null;
  state.canManageMasterData = false;
  state.canManageUsers = false;
  state.ticketCapabilities = { ...EMPTY_TICKET_CAPS };
  state.batchCapabilities = { ...EMPTY_BATCH_CAPS };
}

async function loadIdentity() {
  try {
    const me = await api.getMe();
    state.authenticated = Boolean(me.authenticated);
    state.authSource = me.authSource ?? null;
    state.user = me.user ?? null;
    state.canManageMasterData = Boolean(me.canManageMasterData);
    state.canManageUsers = Boolean(me.canManageUsers);
    state.ticketCapabilities = me.ticketCapabilities ?? { ...EMPTY_TICKET_CAPS };
    state.batchCapabilities = me.batchCapabilities ?? { ...EMPTY_BATCH_CAPS };
  } catch {
    clearSessionState();
  }
}

function parseRoute() {
  const hash = window.location.hash || "#/customers";
  const rawPath = hash.replace(/^#/, "");
  const [path, queryString = ""] = rawPath.split("?");
  const query = new URLSearchParams(queryString);

  if (path === "/login") return { view: "login" };
  if (path === "/profile") return { view: "profile" };
  if (path === "/sync") return { view: "sync" };
  if (path === "/admin/users") return { view: "user-list" };
  if (path === "/admin/users/new") return { view: "user-create" };
  const userEditMatch = path.match(/^\/admin\/users\/([^/]+)\/edit$/);
  if (userEditMatch) return { view: "user-edit", userId: decodeURIComponent(userEditMatch[1]) };
  const userDetailMatch = path.match(/^\/admin\/users\/([^/]+)$/);
  if (userDetailMatch) return { view: "user-detail", userId: decodeURIComponent(userDetailMatch[1]) };

  if (path === "/" || path === "/customers") return { view: "customer-list" };
  if (path === "/tickets") return { view: "ticket-list" };
  if (path === "/tickets/mine") return { view: "ticket-mine" };
  if (path === "/tickets/history") return { view: "ticket-history" };
  if (path === "/tickets/new") {
    const kind = query.get("kind") === "REPORT" ? "REPORT" : "OPERATIONAL";
    return { view: "ticket-create", kind };
  }
  const ticketDetailMatch = path.match(/^\/tickets\/([^/]+)$/);
  if (ticketDetailMatch) return { view: "ticket-detail", ticketId: decodeURIComponent(ticketDetailMatch[1]) };
  if (path === "/batches") return { view: "batch-list" };
  if (path === "/batches/new") return { view: "batch-create", ticketId: query.get("ticketId") || null };
  const batchDetailMatch = path.match(/^\/batches\/([^/]+)$/);
  if (batchDetailMatch) return { view: "batch-detail", batchId: decodeURIComponent(batchDetailMatch[1]) };
  if (path === "/customers/new") return { view: "customer-create" };
  const custEditMatch = path.match(/^\/customers\/([^/]+)\/edit$/);
  if (custEditMatch) return { view: "customer-edit", customerId: decodeURIComponent(custEditMatch[1]) };
  const locNewMatch = path.match(/^\/customers\/([^/]+)\/locations\/new$/);
  if (locNewMatch) return { view: "location-create", customerId: decodeURIComponent(locNewMatch[1]) };
  const custDetailMatch = path.match(/^\/customers\/([^/]+)$/);
  if (custDetailMatch) return { view: "customer-detail", customerId: decodeURIComponent(custDetailMatch[1]) };
  const locEditMatch = path.match(/^\/locations\/([^/]+)\/edit$/);
  if (locEditMatch) return { view: "location-edit", locationId: decodeURIComponent(locEditMatch[1]) };
  return { view: "not-found" };
}

function renderAccessDenied() {
  appContainer.innerHTML = `
    <div class="state-card" id="access-denied-state">
      <h2>Access Denied</h2>
      <p>Your account does not have permission to open this page.</p>
      <p><a href="#/customers" class="btn btn-secondary">Return to Customer Master</a></p>
    </div>
  `;
}

function renderRoute() {
  updateNav();
  const route = parseRoute();

  if (!state.authenticated) {
    mountLogin({
      container: appContainer,
      api,
      onLoggedIn: async () => {
        await loadIdentity();
        updateNav();
        renderAuthBanner();
        startBackgroundSync();
        runBackgroundSync();
        navigate("#/customers");
        renderRoute();
      }
    });
    return;
  }

  if (route.view === "login") {
    navigate("#/customers");
    renderRoute();
    return;
  }

  const navCustomers = document.getElementById("nav-customers");
  const navTickets = document.getElementById("nav-tickets");
  const navBatches = document.getElementById("nav-batches");
  const navUsers = document.getElementById("nav-users");
  const navProfile = document.getElementById("nav-profile");
  const navSync = document.getElementById("nav-sync");
  const isTicketRoute = route.view.startsWith("ticket-");
  const isBatchRoute = route.view.startsWith("batch-");
  const isUserRoute = route.view.startsWith("user-");
  const isProfileRoute = route.view === "profile";
  const isSyncRoute = route.view === "sync";
  const isCustomerRoute = !isTicketRoute && !isBatchRoute && !isUserRoute && !isProfileRoute && !isSyncRoute;
  navCustomers?.classList.toggle("active", isCustomerRoute);
  navTickets?.classList.toggle("active", isTicketRoute);
  navBatches?.classList.toggle("active", isBatchRoute);
  navUsers?.classList.toggle("active", isUserRoute);
  navProfile?.classList.toggle("active", isProfileRoute);
  navSync?.classList.toggle("active", isSyncRoute);

  switch (route.view) {
    case "profile":
      return mountProfile({ container: appContainer, api, user: state.user });
    case "sync":
      return mountSyncView({
        container: appContainer,
        api,
        ownerUserId: syncOwnerId(),
        notify
      });
    case "user-list":
      return mountUserList({ container: appContainer, api, allowed: state.canManageUsers, state });
    case "user-create":
      return mountUserForm({
        container: appContainer,
        api,
        mode: "create",
        allowed: state.canManageUsers,
        notify,
        onNavigate: navigate
      });
    case "user-edit":
      return mountUserForm({
        container: appContainer,
        api,
        mode: "edit",
        userId: route.userId,
        allowed: state.canManageUsers,
        notify,
        onNavigate: navigate
      });
    case "user-detail":
      return mountUserDetail({
        container: appContainer,
        api,
        userId: route.userId,
        allowed: state.canManageUsers,
        notify
      });
    case "customer-list":
      return mountCustomerList({ container: appContainer, api, canWrite: state.canManageMasterData, state, onNavigate: navigate });
    case "customer-create":
      return state.canManageMasterData
        ? mountCustomerForm({ container: appContainer, api, mode: "create", canWrite: true, notify, onNavigate: navigate })
        : renderAccessDenied();
    case "customer-edit":
      return state.canManageMasterData
        ? mountCustomerForm({ container: appContainer, api, mode: "edit", customerId: route.customerId, canWrite: true, notify, onNavigate: navigate })
        : renderAccessDenied();
    case "customer-detail":
      return mountCustomerDetail({ container: appContainer, api, customerId: route.customerId, canWrite: state.canManageMasterData, confirmDialog, notify });
    case "location-create":
      return state.canManageMasterData
        ? mountLocationForm({ container: appContainer, api, mode: "create", customerId: route.customerId, canWrite: true, confirmDialog, notify, onNavigate: navigate })
        : renderAccessDenied();
    case "location-edit":
      return state.canManageMasterData
        ? mountLocationForm({ container: appContainer, api, mode: "edit", locationId: route.locationId, canWrite: true, confirmDialog, notify, onNavigate: navigate })
        : renderAccessDenied();
    case "ticket-list":
      return mountTicketList({ container: appContainer, api, mode: "queue", state, canCreate: state.ticketCapabilities.canCreateTicket, onNavigate: navigate });
    case "ticket-mine":
      return mountTicketList({ container: appContainer, api, mode: "mine", state, canCreate: state.ticketCapabilities.canCreateTicket, onNavigate: navigate });
    case "ticket-history":
      return mountTicketList({ container: appContainer, api, mode: "history", state, canCreate: state.ticketCapabilities.canCreateTicket, onNavigate: navigate });
    case "ticket-create":
      return mountTicketForm({ container: appContainer, api, kind: route.kind, notify, onNavigate: navigate, actorUserId: state.user?.userId ?? null });
    case "ticket-detail":
      return mountTicketDetail({ container: appContainer, api, ticketId: route.ticketId, notify, ownerUserId: syncOwnerId() });
    case "batch-list":
      return mountBatchList({ container: appContainer, api, state, canCreate: state.batchCapabilities.canCreateBatch });
    case "batch-create":
      return mountBatchForm({ container: appContainer, api, notify, onNavigate: navigate, actorUserId: state.user?.userId ?? null, initialTicketId: route.ticketId });
    case "batch-detail":
      return mountBatchDetail({ container: appContainer, api, batchId: route.batchId, notify });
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
    await loadIdentity();
    updateNav();
    renderAuthBanner();
    renderRoute();
    startBackgroundSync();
    if (state.authenticated) runBackgroundSync();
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
