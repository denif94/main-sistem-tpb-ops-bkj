import { escapeHtml } from "../validation.js";

export function renderLoginHtml({ error = null, message = null } = {}) {
  return `
    <section class="card auth-card" id="login-card" aria-labelledby="login-heading">
      <h1 class="page-title" id="login-heading">Sign In</h1>
      <p class="page-subtitle">Use your PT TPB OMS account. Sessions are protected by an HttpOnly cookie.</p>
      ${message ? `<div class="info-note" role="status">${escapeHtml(message)}</div>` : ""}
      ${error ? `<div class="error-banner" role="alert" id="login-error">${escapeHtml(error)}</div>` : ""}
      <form id="login-form" class="form-stack">
        <div class="form-group">
          <label for="login-username">Username</label>
          <input id="login-username" name="username" type="text" autocomplete="username" required maxlength="80" />
        </div>
        <div class="form-group">
          <label for="login-password">Password</label>
          <input id="login-password" name="password" type="password" autocomplete="current-password" required maxlength="128" />
        </div>
        <div class="header-actions">
          <button type="submit" class="btn btn-primary" id="login-submit">Sign In</button>
        </div>
      </form>
      <hr />
      <h2 class="card-title">Activate Account</h2>
      <p class="field-help">First use requires the single-use activation code from your Superuser (valid for 24 hours). You set your own password.</p>
      <div id="activation-message" role="status"></div>
      <form id="activation-form" class="form-stack">
        <div class="form-group">
          <label for="activation-username">Username</label>
          <input id="activation-username" name="username" type="text" autocomplete="username" required maxlength="80" />
        </div>
        <div class="form-group">
          <label for="activation-code">Activation Code</label>
          <input id="activation-code" name="activationCode" type="text" autocomplete="off" required maxlength="40" />
        </div>
        <div class="form-group">
          <label for="activation-password">New Password</label>
          <input id="activation-password" name="newPassword" type="password" autocomplete="new-password" required maxlength="128" />
          <div class="field-help">At least 8 characters with at least one letter and one number.</div>
        </div>
        <div class="header-actions">
          <button type="submit" class="btn btn-secondary" id="activation-submit">Activate Account</button>
        </div>
      </form>
    </section>
  `;
}

export function mountLogin({ container, api, onLoggedIn }) {
  function render(error = null, message = null) {
    container.innerHTML = renderLoginHtml({ error, message });
    const loginForm = container.querySelector("#login-form");
    loginForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = container.querySelector("#login-username")?.value ?? "";
      const password = container.querySelector("#login-password")?.value ?? "";
      if (!username.trim() || !password) {
        render("Username and password are required.");
        return;
      }
      const submitBtn = container.querySelector("#login-submit");
      if (submitBtn) submitBtn.disabled = true;
      try {
        await api.login(username.trim(), password);
        await onLoggedIn?.();
      } catch (err) {
        render(err.message || "Sign in failed.");
      }
    });

    const activationForm = container.querySelector("#activation-form");
    activationForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = container.querySelector("#activation-username")?.value ?? "";
      const activationCode = container.querySelector("#activation-code")?.value ?? "";
      const newPassword = container.querySelector("#activation-password")?.value ?? "";
      const msgEl = container.querySelector("#activation-message");
      try {
        await api.activateAccount({
          username: username.trim(),
          activationCode: activationCode.trim(),
          newPassword
        });
        if (msgEl) {
          msgEl.className = "info-note";
          msgEl.textContent = "Account activated. You can sign in now.";
        }
        activationForm.reset();
      } catch (err) {
        if (msgEl) {
          msgEl.className = "error-banner";
          msgEl.textContent = err.message || "Activation failed.";
        }
      }
    });
  }

  render();
}
