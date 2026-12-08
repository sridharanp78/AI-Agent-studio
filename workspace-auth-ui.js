(() => {
  "use strict";

  const SESSION_URL = "/api/auth/session";
  const LOGIN_URL = "/api/auth/login";
  const BOOTSTRAP_URL = "/api/auth/bootstrap";
  const BOOTSTRAP_STATUS_URL = "/api/auth/bootstrap/status";
  const LOGOUT_URL = "/api/auth/logout";
  const html = document.documentElement;
  html.classList.add("workspace-auth-checking");

  const style = document.createElement("style");
  style.id = "workspace-auth-ui-styles";
  style.textContent = `
    html.workspace-auth-checking .app{visibility:hidden!important}
    #workspaceAuthOverlay{position:fixed;inset:0;z-index:100000;display:grid;place-items:center;padding:24px;background:linear-gradient(135deg,#f7f8fc,#eef1f8);color:#182033;font:14px Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}
    #workspaceAuthOverlay *{box-sizing:border-box}
    #workspaceAuthOverlay .auth-card{width:min(100%,440px);background:#fff;border:1px solid #e2e6ef;border-radius:18px;padding:32px;box-shadow:0 24px 80px rgba(28,39,67,.13)}
    #workspaceAuthOverlay .auth-brand{display:flex;align-items:center;gap:11px;margin-bottom:25px}
    #workspaceAuthOverlay .auth-mark{width:38px;height:38px;display:grid;place-items:center;border:1px solid #e5e7ef;border-radius:11px;color:#6d55d9;font-weight:800;font-size:18px}
    #workspaceAuthOverlay .auth-brand strong{font-size:15px;letter-spacing:-.2px}
    #workspaceAuthOverlay h1{font-size:25px;letter-spacing:-.7px;margin:0 0 7px;color:#151b2b}
    #workspaceAuthOverlay .auth-subtitle{margin:0 0 22px;color:#667085;line-height:1.5;font-size:13px}
    #workspaceAuthOverlay .auth-field{margin:14px 0}
    #workspaceAuthOverlay label{display:block;font-size:12px;font-weight:650;color:#3d4659;margin-bottom:7px}
    #workspaceAuthOverlay input,#workspaceAuthOverlay select{width:100%;height:44px;border:1px solid #d8deea;border-radius:9px;background:#fff;padding:0 12px;color:#1b2435;font-size:13px;outline:none}
    #workspaceAuthOverlay input:focus,#workspaceAuthOverlay select:focus{border-color:#8069e9;box-shadow:0 0 0 3px rgba(128,105,233,.12)}
    #workspaceAuthOverlay .auth-submit{width:100%;height:44px;border:0;border-radius:9px;background:#7057df;color:#fff;font-weight:700;font-size:13px;margin-top:10px}
    #workspaceAuthOverlay .auth-submit:disabled{opacity:.6;cursor:wait}
    #workspaceAuthOverlay .auth-link{border:0;background:transparent;color:#6852d3;padding:12px 0 0;font-size:12px;font-weight:650;cursor:pointer}
    #workspaceAuthOverlay .auth-error{min-height:18px;margin:12px 0 0;color:#b42332;font-size:12px;line-height:1.45}
    #workspaceAuthOverlay .auth-note{margin:18px 0 0;padding-top:15px;border-top:1px solid #edf0f5;color:#788196;font-size:11px;line-height:1.5}
    #workspaceAuthOverlay .auth-secondary{height:40px;border:1px solid #d8deea;border-radius:9px;background:#fff;color:#475467;padding:0 13px;font-weight:600}
    #workspaceAuthOverlay .auth-row{display:flex;gap:9px;margin-top:12px}
    #workspaceAuthOverlay .auth-row>*{flex:1}
    #workspaceAuthOverlay [hidden]{display:none!important}
    #workspaceAuthControls{display:flex;align-items:center;gap:8px;margin-left:8px}
    #workspaceAuthControls .auth-account{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    @media(max-width:520px){#workspaceAuthOverlay{padding:14px}#workspaceAuthOverlay .auth-card{padding:24px 20px}#workspaceAuthControls .auth-account{display:none}}
  `;
  document.head.appendChild(style);

  let overlay;
  let pendingLogin = null;

  function makeOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.id = "workspaceAuthOverlay";
    overlay.innerHTML = `
      <main class="auth-card" role="dialog" aria-modal="true" aria-labelledby="workspaceAuthTitle">
        <div class="auth-brand"><div class="auth-mark" aria-hidden="true">A</div><strong>AI Agent Studio</strong></div>
        <h1 id="workspaceAuthTitle">Sign in to your workspace</h1>
        <p class="auth-subtitle">Use your individual account to continue to Agent Studio.</p>
        <section id="workspaceLoginPanel">
          <form id="workspaceLoginForm">
            <div class="auth-field"><label for="workspaceLoginEmail">Email address</label><input id="workspaceLoginEmail" type="email" autocomplete="username" maxlength="254" required></div>
            <div class="auth-field"><label for="workspaceLoginPassword">Password</label><input id="workspaceLoginPassword" type="password" autocomplete="current-password" maxlength="1024" required></div>
            <button class="auth-submit" id="workspaceLoginSubmit" type="submit">Sign in</button>
            <div class="auth-error" id="workspaceLoginError" role="alert" aria-live="polite"></div>
          </form>
          <button class="auth-link" id="workspaceShowBootstrap" type="button">First time here? Set up the initial owner</button>
        </section>
        <section id="workspaceSelectionPanel" hidden>
          <div class="auth-field"><label for="workspaceSelection">Choose a workspace</label><select id="workspaceSelection" required></select></div>
          <button class="auth-submit" id="workspaceContinue" type="button">Continue</button>
          <button class="auth-link" id="workspaceBackToLogin" type="button">Back to sign in</button>
          <div class="auth-error" id="workspaceSelectionError" role="alert" aria-live="polite"></div>
        </section>
        <section id="workspaceBootstrapPanel" hidden>
          <p class="auth-subtitle">Create the first owner account for the reserved workspace. This requires the one-time setup token from your operator.</p>
          <form id="workspaceBootstrapForm">
            <div class="auth-field"><label for="workspaceBootstrapEmail">Owner email</label><input id="workspaceBootstrapEmail" type="email" autocomplete="username" maxlength="254" required></div>
            <div class="auth-field"><label for="workspaceBootstrapPassword">New password</label><input id="workspaceBootstrapPassword" type="password" autocomplete="new-password" minlength="12" maxlength="1024" required></div>
            <div class="auth-field"><label for="workspaceBootstrapToken">One-time setup token</label><input id="workspaceBootstrapToken" type="password" autocomplete="off" minlength="32" maxlength="512" required></div>
            <button class="auth-submit" id="workspaceBootstrapSubmit" type="submit">Create owner account</button>
            <div class="auth-error" id="workspaceBootstrapError" role="alert" aria-live="polite"></div>
          </form>
          <button class="auth-link" id="workspaceBackToLoginFromBootstrap" type="button">Back to sign in</button>
        </section>
        <section id="workspaceServiceError" hidden>
          <div class="auth-error" id="workspaceServiceMessage" role="alert" aria-live="polite">Session service is temporarily unavailable.</div>
          <button class="auth-submit" id="workspaceRetrySession" type="button">Retry</button>
        </section>
        <p class="auth-note">Deployment access protection remains enabled. Your password and setup token are sent only to this application and are never saved in browser storage.</p>
      </main>`;
    document.body.appendChild(overlay);
    bindOverlay();
    return overlay;
  }

  function showPanel(name) {
    const panels = {
      login: "workspaceLoginPanel",
      selection: "workspaceSelectionPanel",
      bootstrap: "workspaceBootstrapPanel",
      service: "workspaceServiceError",
    };
    Object.entries(panels).forEach(([key, id]) => {
      overlay.querySelector("#" + id).hidden = key !== name;
    });
  }

  function setError(id, message) {
    const node = overlay.querySelector("#" + id);
    if (node) node.textContent = message || "";
  }

  async function readJson(response) {
    return response.json().catch(() => ({}));
  }

  async function submitLogin(email, password, workspaceId) {
    const submit = overlay.querySelector("#workspaceLoginSubmit");
    const continueButton = overlay.querySelector("#workspaceContinue");
    if (submit) submit.disabled = true;
    if (continueButton) continueButton.disabled = true;
    setError("workspaceLoginError", "");
    setError("workspaceSelectionError", "");
    try {
      const response = await fetch(LOGIN_URL, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, ...(workspaceId ? { workspaceId } : {}) }),
      });
      const result = await readJson(response);
      if (!response.ok) throw new Error(result.error || "Sign-in failed. Try again.");
      if (result.requiresWorkspaceSelection) {
        pendingLogin = { email, password, workspaces: result.workspaces || [] };
        const select = overlay.querySelector("#workspaceSelection");
        select.replaceChildren();
        pendingLogin.workspaces.forEach(workspace => {
          const option = document.createElement("option");
          option.value = workspace.workspace_id;
          option.textContent = String(workspace.workspace_name || "Workspace") + " · " + String(workspace.role || "member");
          select.appendChild(option);
        });
        if (!pendingLogin.workspaces.length) throw new Error("No active workspaces are available for this account.");
        showPanel("selection");
        return;
      }
      pendingLogin = null;
      password = "";
      overlay.querySelector("#workspaceLoginPassword").value = "";
      window.location.reload();
    } catch (error) {
      setError(workspaceId ? "workspaceSelectionError" : "workspaceLoginError", error.message || "Sign-in failed.");
    } finally {
      if (submit) submit.disabled = false;
      if (continueButton) continueButton.disabled = false;
    }
  }

  async function submitBootstrap() {
    const button = overlay.querySelector("#workspaceBootstrapSubmit");
    button.disabled = true;
    setError("workspaceBootstrapError", "");
    const email = overlay.querySelector("#workspaceBootstrapEmail").value.trim();
    const passwordInput = overlay.querySelector("#workspaceBootstrapPassword");
    const tokenInput = overlay.querySelector("#workspaceBootstrapToken");
    let password = passwordInput.value;
    let bootstrapToken = tokenInput.value;
    try {
      const response = await fetch(BOOTSTRAP_URL, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, bootstrapToken }),
      });
      const result = await readJson(response);
      if (!response.ok) {
        if (response.status === 404) throw new Error("Initial owner setup is not enabled. Ask the operator to configure the one-time setup token.");
        if (response.status === 409) throw new Error("Initial owner setup has already been completed. Sign in with the owner account.");
        throw new Error(result.error || "Owner setup could not be completed.");
      }
      password = "";
      bootstrapToken = "";
      passwordInput.value = "";
      tokenInput.value = "";
      window.location.reload();
    } catch (error) {
      password = "";
      bootstrapToken = "";
      setError("workspaceBootstrapError", error.message || "Owner setup could not be completed.");
    } finally {
      button.disabled = false;
    }
  }

  function bindOverlay() {
    overlay.querySelector("#workspaceLoginForm").addEventListener("submit", event => {
      event.preventDefault();
      const email = overlay.querySelector("#workspaceLoginEmail").value.trim();
      const password = overlay.querySelector("#workspaceLoginPassword").value;
      submitLogin(email, password, "");
    });
    overlay.querySelector("#workspaceContinue").addEventListener("click", () => {
      if (!pendingLogin) return showPanel("login");
      submitLogin(pendingLogin.email, pendingLogin.password, overlay.querySelector("#workspaceSelection").value);
    });
    overlay.querySelector("#workspaceBackToLogin").addEventListener("click", () => {
      pendingLogin = null;
      overlay.querySelector("#workspaceLoginPassword").value = "";
      showPanel("login");
    });
    overlay.querySelector("#workspaceShowBootstrap").addEventListener("click", () => showPanel("bootstrap"));
    overlay.querySelector("#workspaceBackToLoginFromBootstrap").addEventListener("click", () => showPanel("login"));
    overlay.querySelector("#workspaceBootstrapForm").addEventListener("submit", event => {
      event.preventDefault();
      submitBootstrap();
    });
    overlay.querySelector("#workspaceRetrySession").addEventListener("click", checkSession);
  }

  function installAccountControls(user, workspace) {
    const topActions = document.querySelector(".top-actions");
    if (!topActions || document.getElementById("workspaceAuthControls")) return;
    const controls = document.createElement("div");
    controls.id = "workspaceAuthControls";
    const account = document.createElement("span");
    account.className = "pill auth-account";
    account.textContent = String(user?.email || "Signed in") + " · " + String(workspace?.role || "member");
    const logout = document.createElement("button");
    logout.className = "btn ghost";
    logout.type = "button";
    logout.textContent = "Sign out";
    logout.addEventListener("click", async () => {
      logout.disabled = true;
      try {
        const response = await fetch(LOGOUT_URL, { method: "POST", credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("Sign-out could not be completed. Try again.");
        window.location.reload();
      } catch (error) {
        logout.disabled = false;
        logout.title = error.message || "Sign-out failed";
      }
    });
    controls.append(account, logout);
    topActions.appendChild(controls);
  }

  async function updateBootstrapAvailability() {
    const link = overlay.querySelector("#workspaceShowBootstrap");
    try {
      const response = await fetch(BOOTSTRAP_STATUS_URL, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      const result = await readJson(response);
      link.hidden = !response.ok || result.available !== true;
    } catch {
      link.hidden = true;
    }
  }

  async function checkSession() {
    makeOverlay();
    showPanel("service");
    try {
      const response = await fetch(SESSION_URL, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      if (response.status === 404) {
        overlay.remove();
        overlay = null;
        html.classList.remove("workspace-auth-checking");
        return;
      }
      const result = await readJson(response);
      if (response.ok && result.authenticated) {
        overlay.remove();
        overlay = null;
        html.classList.remove("workspace-auth-checking");
        installAccountControls(result.user, result.workspace);
        return;
      }
      if (response.status === 401) {
        showPanel("login");
        await updateBootstrapAvailability();
        html.classList.remove("workspace-auth-checking");
        return;
      }
      throw new Error(result.error || "Session service is temporarily unavailable.");
    } catch (error) {
      setError("workspaceServiceMessage", error.message || "Session service is temporarily unavailable.");
      showPanel("service");
      html.classList.remove("workspace-auth-checking");
    }
  }

  checkSession();
})();
