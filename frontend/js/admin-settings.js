const API_URL = "http://localhost:5000/api/system-settings";
const CALENDAR_API_URL =
  "http://localhost:5000/api/integrations/google-calendar";

document.addEventListener("DOMContentLoaded", () => {
  const googleAuthToggle = document.getElementById("googleAuthToggle");
  const recaptchaToggle = document.getElementById("recaptchaToggle");
  const emailToggle = document.getElementById("emailToggle");
  const uploadThingToggle = document.getElementById("uploadThingToggle");
  const googleCalendarToggle = document.getElementById("googleCalendarToggle");
  const googleCalendarStatus = document.getElementById("googleCalendarStatus");
  const googleSheetsToggle = document.getElementById("googleSheetsToggle");
  const googleSheetsStatus = document.getElementById("googleSheetsStatus");
  const googleAccountStatus = document.getElementById("googleAccountStatus");
  const googleAccountWarning = document.getElementById("googleAccountWarning");
  const googleAccountNotice = document.getElementById("googleAccountNotice");
  const googleAccountConnectBtn = document.getElementById(
    "googleAccountConnectBtn",
  );
  const googleAccountDisconnectBtn = document.getElementById(
    "googleAccountDisconnectBtn",
  );
  const settingsMessage = document.getElementById("settingsMessage");
  const encryptionNotice = document.getElementById(
    "integrationEncryptionNotice",
  );

  const token =
    localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");

  // Last settings known to be stored, used to roll back a failed save.
  let savedSettings = {
    googleAuthEnabled: false,
    recaptchaEnabled: false,
    emailEnabled: true,
    googleCalendarEnabled: true,
    googleSheetsEnabled: true,
    uploadThingEnabled: true,
  };

  // Shared Google connection status, including per-service authorization.
  let googleStatus = null;

  // Saving requires INTEGRATION_ENCRYPTION_KEY; the API reports whether it is set.
  let encryptionConfigured = true;

  function showMessage(message, isError = false) {
    if (!settingsMessage) return;

    settingsMessage.textContent = message;
    settingsMessage.style.color = isError ? "#dc2626" : "#16803c";
  }

  function renderEncryptionNotice() {
    if (encryptionNotice) encryptionNotice.hidden = encryptionConfigured;
    integrationState.forEach((_, card) => updateCardControls(card));
  }

  function statusText(label, status) {
    if (!googleStatus || !googleStatus.configured) {
      return "Not configured on the server.";
    }

    if (!status) return `${label} status is unavailable.`;

    if (status.needsReconnect) {
      return (
        status.reconnectReason ||
        "The saved Google connection expired or was revoked. Reconnect the Google account to resume."
      );
    }

    if (status.connected) {
      return status.accountEmail
        ? `Connected as ${status.accountEmail}.`
        : "Connected to Google.";
    }

    if (status.accountEmail) {
      return `Signed in as ${status.accountEmail}, but ${label} access was not granted. Reconnect Google and approve the request.`;
    }

    return "No Google account connected.";
  }

  function renderServiceStatus(element, label, status) {
    if (!element) return;
    element.textContent = statusText(label, status);
    if (element === googleSheetsStatus && status?.connected) {
      element.textContent += " Select Validate to check the Google Sheets API without creating a spreadsheet.";
    }
  }

  function missingScopeWarning() {
    const calendar = googleStatus && googleStatus.calendar;
    const sheets = googleStatus && googleStatus.sheets;
    const missing = [];

    if (calendar && !calendar.authorized) missing.push("Google Calendar");
    if (sheets && !sheets.authorized) missing.push("Google Sheets");

    if (!missing.length) return "";
    if (missing.length === 2) {
      return "Google Calendar and Google Sheets access is missing.";
    }

    return `${missing[0]} access is missing.`;
  }

  // One shared Google account backs both services, so the header control
  // reports the account, not the individual integrations.
  function renderGoogleAccount() {
    const configured = Boolean(googleStatus && googleStatus.configured);
    const accountConnected = Boolean(
      googleStatus && googleStatus.accountConnected,
    );
    const needsReconnect = Boolean(googleStatus && googleStatus.needsReconnect);
    const envManaged = Boolean(
      googleStatus && googleStatus.source === "environment",
    );
    const email = (googleStatus && googleStatus.accountEmail) || "";

    let text = "No Google account connected.";

    if (!configured) {
      text = "Google isn't configured on the server.";
    } else if (needsReconnect) {
      text =
        "The saved Google connection expired or was revoked. Reconnect to resume.";
    } else if (accountConnected) {
      text = email ? `Connected as ${email}` : "Connected to Google";

      if (envManaged) text += " (managed by the server)";
    }

    if (googleAccountStatus) googleAccountStatus.textContent = text;

    const warning =
      accountConnected && !needsReconnect && !envManaged
        ? missingScopeWarning()
        : "";

    if (googleAccountWarning) {
      googleAccountWarning.textContent = warning;
      googleAccountWarning.hidden = !warning;
    }

    let notice = "";

    if (!encryptionConfigured) {
      notice =
        "Connecting a Google account is disabled until server encryption is configured.";
    } else if (envManaged) {
      notice =
        "This connection comes from the server's GOOGLE_CALENDAR_REFRESH_TOKEN. Remove it on the server to disconnect.";
    }

    if (googleAccountNotice) {
      googleAccountNotice.textContent = notice;
      googleAccountNotice.hidden = !notice;
    }

    if (googleAccountConnectBtn) {
      const reconnect = accountConnected || needsReconnect;

      googleAccountConnectBtn.hidden = !configured || envManaged;
      googleAccountConnectBtn.disabled = !encryptionConfigured;
      googleAccountConnectBtn.textContent = reconnect
        ? "Reconnect"
        : "Connect Google account";
      googleAccountConnectBtn.setAttribute(
        "aria-label",
        reconnect ? "Reconnect Google account" : "Connect Google account",
      );
    }

    if (googleAccountDisconnectBtn) {
      googleAccountDisconnectBtn.hidden =
        !configured || !accountConnected || needsReconnect || envManaged;
      googleAccountDisconnectBtn.disabled = !encryptionConfigured;
    }
  }

  function renderGoogleStatus() {
    renderServiceStatus(
      googleCalendarStatus,
      "Google Calendar",
      googleStatus && googleStatus.calendar,
    );
    renderServiceStatus(
      googleSheetsStatus,
      "Google Sheets",
      googleStatus && googleStatus.sheets,
    );
    renderGoogleAccount();
  }

  async function loadGoogleStatus() {
    if (!googleCalendarStatus && !googleSheetsStatus && !googleAccountStatus) {
      return;
    }

    try {
      const response = await fetch(`${CALENDAR_API_URL}/status`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.message || "Google integration status is unavailable.",
        );
      }

      googleStatus = data;

      if (typeof data.encryptionConfigured === "boolean") {
        encryptionConfigured = data.encryptionConfigured;
        renderEncryptionNotice();
      }

      renderGoogleStatus();
    } catch (error) {
      console.error("Google integration status error:", error);
      googleStatus = null;

      if (googleCalendarStatus) {
        googleCalendarStatus.textContent =
          "Google integration status is unavailable right now.";
      }

      if (googleSheetsStatus) {
        googleSheetsStatus.textContent =
          "Google integration status is unavailable right now.";
      }

      if (googleAccountStatus) {
        googleAccountStatus.textContent =
          "Google connection status is unavailable.";
      }

      if (googleAccountWarning) googleAccountWarning.hidden = true;
      if (googleAccountNotice) googleAccountNotice.hidden = true;
      if (googleAccountConnectBtn) googleAccountConnectBtn.hidden = true;
      if (googleAccountDisconnectBtn) googleAccountDisconnectBtn.hidden = true;
    }
  }

  // One consent screen authorizes Calendar, Sheets and the account email.
  // The backend stores the refresh token; only an authorization URL reaches
  // the browser.
  async function startGoogleConnect() {
    const button = googleAccountConnectBtn;

    if (!button) return;

    if (googleStatus && googleStatus.accountConnected) {
      const proceed = await window.EDTSP.confirmDestructive({
        title: "Switch Google account?",
        message:
          "Both Calendar and Sheets will use whichever Google account you choose next.",
        action: "Continue",
      });

      if (!proceed) return;
    }

    const originalLabel = button.textContent;

    button.disabled = true;
    button.textContent = "Opening Google…";

    try {
      const returnTo = new URL(window.location.href);

      returnTo.hash = "";
      returnTo.search = "";

      const response = await fetch(
        `${CALENDAR_API_URL}/connect?version=${encodeURIComponent(googleStatus?.version)}&returnTo=${encodeURIComponent(returnTo.toString())}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      const data = await response.json();

      if (!response.ok || !data.authUrl) {
        if (data.code === "encryption_not_configured") {
          encryptionConfigured = false;
          renderEncryptionNotice();
        }

        throw new Error(
          data.message || "Google authorization could not be started.",
        );
      }

      window.location.href = data.authUrl;
    } catch (error) {
      console.error("Google connect error:", error);
      button.disabled = !encryptionConfigured;
      button.textContent = originalLabel;
      renderGoogleAccount();
      showMessage(error.message, true);
    }
  }

  // Load saved settings from MongoDB
  async function loadSettings() {
    try {
      const response = await fetch(API_URL, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load settings.");
      }

      encryptionConfigured = data.encryptionConfigured !== false;
      renderEncryptionNotice();
      renderGoogleAccount();

      savedSettings = {
        version: data.settings.version,
        googleAuthEnabled: Boolean(data.settings.googleAuthEnabled),
        recaptchaEnabled: Boolean(data.settings.recaptchaEnabled),
        emailEnabled: data.settings.emailEnabled !== false,
        googleCalendarEnabled: data.settings.googleCalendarEnabled !== false,
        googleSheetsEnabled: data.settings.googleSheetsEnabled !== false,
        uploadThingEnabled: data.settings.uploadThingEnabled !== false,
      };

      googleAuthToggle.checked = savedSettings.googleAuthEnabled;
      recaptchaToggle.checked = savedSettings.recaptchaEnabled;
      emailToggle.checked = savedSettings.emailEnabled;
      googleCalendarToggle.checked = savedSettings.googleCalendarEnabled;
      googleSheetsToggle.checked = savedSettings.googleSheetsEnabled;
      uploadThingToggle.checked = savedSettings.uploadThingEnabled;

      if (data.integrations) {
        applyIntegrationMetadata(data.integrations);
      }

      showMessage("Settings loaded successfully.");
    } catch (error) {
      console.error("Load settings error:", error);
      showMessage(error.message, true);
    }
  }

  async function saveSettings(connectService = "") {
    const nextSettings = {
      googleAuthEnabled: googleAuthToggle.checked,
      recaptchaEnabled: recaptchaToggle.checked,
      emailEnabled: emailToggle.checked,
      googleCalendarEnabled: googleCalendarToggle.checked,
      googleSheetsEnabled: googleSheetsToggle.checked,
      uploadThingEnabled: uploadThingToggle.checked,
    };

    let saved = false;

    try {
      googleAuthToggle.disabled = true;
      recaptchaToggle.disabled = true;
      emailToggle.disabled = true;
      googleCalendarToggle.disabled = true;
      googleSheetsToggle.disabled = true;
      uploadThingToggle.disabled = true;

      showMessage("Saving settings...");

      const response = await fetch(API_URL, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          version: savedSettings.version,
          googleAuthEnabled: nextSettings.googleAuthEnabled,
          recaptchaEnabled: nextSettings.recaptchaEnabled,
          emailEnabled: nextSettings.emailEnabled,
          googleCalendarEnabled: nextSettings.googleCalendarEnabled,
          googleSheetsEnabled: nextSettings.googleSheetsEnabled,
          uploadThingEnabled: nextSettings.uploadThingEnabled,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to save settings.");
      }

      savedSettings = { ...nextSettings, version: data.settings.version };
      saved = true;
      showMessage("Settings saved successfully.");
    } catch (error) {
      console.error("Save settings error:", error);

      // Restore the values that are actually stored on the server
      googleAuthToggle.checked = savedSettings.googleAuthEnabled;
      recaptchaToggle.checked = savedSettings.recaptchaEnabled;
      emailToggle.checked = savedSettings.emailEnabled;
      googleCalendarToggle.checked = savedSettings.googleCalendarEnabled;
      googleSheetsToggle.checked = savedSettings.googleSheetsEnabled;
      uploadThingToggle.checked = savedSettings.uploadThingEnabled;

      showMessage(error.message, true);
    } finally {
      googleAuthToggle.disabled = false;
      recaptchaToggle.disabled = false;
      emailToggle.disabled = false;
      googleCalendarToggle.disabled = false;
      googleSheetsToggle.disabled = false;
      uploadThingToggle.disabled = false;
    }

    if (!saved || !connectService) return;

    const enabled =
      connectService === "sheets"
        ? googleSheetsToggle.checked
        : googleCalendarToggle.checked;

    if (!enabled) return;

    // Enabling a service never redirects on its own; the account control in
    // the page header is the only place that starts consent.
    if (!googleStatus || !googleStatus.accountConnected) {
      showMessage(
        "No Google account connected. Use Connect Google account in the page header.",
      );
      return;
    }

    const serviceStatus = googleStatus[connectService];

    if (serviceStatus && !serviceStatus.authorized) {
      showMessage(
        `${
          connectService === "sheets" ? "Google Sheets" : "Google Calendar"
        } access is missing. Use Reconnect in the page header.`,
      );
    }
  }

  function handleGoogleReturn() {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("google") || params.get("calendar");

    if (!result) return;

    if (result === "connected") {
      showMessage(
        "Google connected. Calendar events and Sheets exports will use this account.",
      );
    } else {
      showMessage(
        params.get("googleReason") ||
          params.get("calendarReason") ||
          "Google could not be connected. Please try again.",
        true,
      );
    }

    params.delete("google");
    params.delete("calendar");
    params.delete("googleReason");
    params.delete("calendarReason");

    const query = params.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ""}`;

    window.history.replaceState({}, "", cleanUrl);
  }

  if (!token) {
    showMessage("Please log in as an administrator.", true);
    return;
  }

  googleAuthToggle.addEventListener("change", () => saveSettings());
  recaptchaToggle.addEventListener("change", () => saveSettings());
  emailToggle.addEventListener("change", () => saveSettings());
  googleCalendarToggle.addEventListener("change", () =>
    saveSettings("calendar"),
  );
  googleSheetsToggle.addEventListener("change", () => saveSettings("sheets"));
  uploadThingToggle.addEventListener("change", () => saveSettings());

  if (googleAccountConnectBtn) {
    googleAccountConnectBtn.addEventListener("click", () =>
      startGoogleConnect(),
    );
  }

  async function disconnectGoogleAccount() {
    const button = googleAccountDisconnectBtn;
    const version = googleStatus?.version;

    if (!button) return;

    if (!(await window.EDTSP.confirmDestructive({
      title: "Disconnect Google account?",
      message:
        "Calendar events and Sheets exports will stop immediately, and both services will need this account reconnected.",
      action: "Disconnect",
    }))) return;

    const originalLabel = button.textContent;

    button.disabled = true;
    button.textContent = "Disconnecting…";

    try {
      const response = await fetch(`${CALENDAR_API_URL}/disconnect`, {
        // Express reads the version from the JSON request body.
        method: "POST",
        body: new Blob([JSON.stringify({ version })], { type: 'application/json' }),
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (!response.ok) {
        if (data.code === "encryption_not_configured") {
          encryptionConfigured = false;
          renderEncryptionNotice();
        }

        throw new Error(
          data.message || "Unable to disconnect the Google account.",
        );
      }

      showMessage(data.message);
      await loadGoogleStatus();
    } catch (error) {
      console.error("Google disconnect error:", error);
      showMessage(error.message, true);
    } finally {
      button.textContent = originalLabel;
      renderGoogleAccount();
    }
  }

  if (googleAccountDisconnectBtn) {
    googleAccountDisconnectBtn.addEventListener("click", () =>
      disconnectGoogleAccount(),
    );
  }

  /* ---------- Integration credentials ---------- */

  const INTEGRATION_LABELS = {
    "google-auth": "Google Authentication",
    brevo: "Brevo",
    "google-calendar": "Google Calendar",
    "google-sheets": "Google Sheets",
    recaptcha: "reCAPTCHA",
    uploadthing: "UploadThing",
  };

  const integrationState = new Map();
  let pendingClearCard = null;
  let clearReturnFocus = null;

  const clearModal = document.getElementById("integrationClearModal");
  const clearTitle = document.getElementById("integrationClearTitle");
  const clearCopy = document.getElementById("integrationClearCopy");
  const clearConfirm = document.getElementById("integrationClearConfirm");
  const clearCancel = document.getElementById("integrationClearCancel");
  const clearClose = document.getElementById("integrationClearClose");

  function getState(card) {
    return integrationState.get(card);
  }

  function relativeTime(value) {
    if (!value) return "unknown time";

    const diff = Date.now() - new Date(value).getTime();
    const minutes = Math.round(diff / 60000);

    if (!Number.isFinite(minutes)) return "unknown time";
    if (Math.abs(minutes) < 1) return "just now";
    if (Math.abs(minutes) < 60) return `${minutes} min ago`;

    const hours = Math.round(minutes / 60);

    if (Math.abs(hours) < 24) return `${hours} hr ago`;

    const days = Math.round(hours / 24);

    if (Math.abs(days) < 30)
      return `${days} day${Math.abs(days) === 1 ? "" : "s"} ago`;

    return new Date(value).toLocaleDateString();
  }

  function setCardBusy(card, action) {
    const state = getState(card);

    if (!state) return;

    state.busy = action;
    renderCard(card);
  }

  function updateCardControls(card) {
    const state = getState(card);

    if (!state || !state.root) return;

    const rateLimited = Date.now() < state.rateLimitedUntil;
    const disabled = Boolean(state.busy) || rateLimited;
    const actions = state.root.querySelectorAll("[data-action]");
    const inputs = state.root.querySelectorAll("[data-secret-input], [data-setting-input]");

    actions.forEach((button) => {
      button.disabled = disabled;
    });
    inputs.forEach((input) => {
      input.disabled = Boolean(state.busy);
    });

    const testButton = state.root.querySelector('[data-action="test"]');
    const saveButton = state.root.querySelector('[data-action="save"]');
    const clearButton = state.root.querySelector('[data-action="clear"]');

    const hasDraft = Object.keys(readFields(card)).length > 0;
    if (testButton) {
      testButton.disabled = disabled || (!hasDraft && !state.metadata?.fields?.some(
        (field) => field.source === "database" || field.source === "environment",
      ));
      testButton.textContent =
        state.busy === "test" ? "Validating…" : "Validate";
    }
    if (saveButton) {
      saveButton.disabled = disabled || !encryptionConfigured || state.localResult?.valid !== true;
      saveButton.title = state.localResult?.valid ? "Save the validated configuration to the database." : "Validate the current or replacement credentials before saving.";
      saveButton.textContent =
        state.busy === "save" ? "Saving…" : "Save";
    }
    if (clearButton) {
      clearButton.disabled = disabled || !encryptionConfigured;
      clearButton.textContent =
        state.busy === "clear" ? "Clearing…" : state.defaults.clear;
    }
  }

  function clearCardError(card) {
    const state = getState(card);

    if (!state) return;

    state.error = null;

    if (state.errorEl) {
      state.errorEl.textContent = "";
      state.errorEl.hidden = true;
    }

    state.root.querySelectorAll("[data-field]").forEach((fieldEl) => {
      const input = fieldEl.querySelector("[data-secret-input], [data-setting-input]");
      const help = fieldEl.querySelector(".integration-field__help");

      if (input) input.removeAttribute("aria-invalid");
      if (help && help.dataset.originalHelp !== undefined) {
        help.textContent = help.dataset.originalHelp;
      }
    });
  }

  function showCardError(card, error) {
    const state = getState(card);

    if (!state) return;

    state.error = error;

    if (state.errorEl) {
      state.errorEl.textContent = error.message;
      state.errorEl.hidden = false;
    }

    if (error.field) {
      const fieldEl = state.root.querySelector(`[data-field="${error.field}"]`);

      if (fieldEl) {
        const input = fieldEl.querySelector("[data-secret-input], [data-setting-input]");
        const help = fieldEl.querySelector(".integration-field__help");

        if (help) {
          if (help.dataset.originalHelp === undefined) {
            help.dataset.originalHelp = help.textContent;
          }
          help.textContent = error.message;
        }
        if (input) {
          input.setAttribute("aria-invalid", "true");
          input.focus();
        }
      }
    }
  }

  function renderStatus(card) {
    const state = getState(card);

    if (!state || !state.statusEl) return;

    let text = "Not validated yet.";
    let statusState = "unverified";

    const feedback = state.feedbackEl;
    const result = state.localResult;
    feedback.hidden = !state.busy && !result;
    feedback.textContent = state.busy
      ? { test: "Testing…", save: "Validating and saving…", clear: "Clearing…" }[state.busy]
      : result?.message || "";
    feedback.dataset.state = state.busy ? "busy" : result?.state === "awaiting_connection" ? "awaiting" : result?.state || "unverified";

    if (!state.metadata) {
      text = "Credential status is unavailable.";
    } else if (state.metadata.lastValidation) {
      const last = state.metadata.lastValidation;
      const at = last.checkedAt ? relativeTime(last.checkedAt) : "";

      if (card === "google-sheets" && last.state === "valid" && last.message?.includes("Google Drive")) {
        text = "The previous check tested Drive, not Sheets. Validate again to check the Google Sheets API.";
      } else if (last.state === "valid") {
        text = `Validated ${at}. ${last.message || ""}`.trim();
        statusState = "valid";
      } else if (last.state === "invalid") {
        text = `Last check failed ${at}. ${last.message || ""}`.trim();
        statusState = "invalid";
      } else if (last.state === "awaiting_connection") {
        text =
          "Awaiting Google connection. Connect Google to finish validation.";
        statusState = "awaiting";
      } else if (last.state === "unreadable_credential") {
        text = "Saved credential could not be read. Re-enter it or clear it.";
        statusState = "unreadable";
      } else if (last.state === "unverified") {
        text = "Not validated yet.";
        statusState = "unverified";
      } else {
        text = last.message || "Not validated yet.";
        statusState = "unverified";
      }

      if (last.stale && last.state === "valid") {
        text = "Credentials changed since this check — validate again.";
        statusState = "stale";
      }
    }

    state.statusEl.textContent = `Current configuration: ${text}`;
    state.statusEl.dataset.state = statusState;
  }

  function renderCard(card) {
    const state = getState(card);

    if (!state || !state.root) return;

    const metadata = state.metadata;
    const fieldMetadata = new Map(
      metadata && Array.isArray(metadata.fields)
        ? metadata.fields.map((field) => [field.name, field])
        : [],
    );

    state.root.querySelectorAll("[data-field]").forEach((fieldEl) => {
      const name = fieldEl.dataset.field;
      const field = fieldMetadata.get(name);
      const badge = fieldEl.querySelector("[data-source]");
      const input = fieldEl.querySelector("[data-secret-input], [data-setting-input]");
      const source = field ? field.source : state.metadata ? "none" : "unknown";

      if (badge) {
        badge.dataset.source = source;
        badge.textContent =
          source === "database"
            ? "Saved in portal · ••••••••"
            : source === "environment"
              ? "Server environment · ••••••••"
              : source === "unknown" ? "Source unavailable" : "Not configured";
      }

      if (input?.matches("[data-setting-input]")) return;

      if (input && !input.value) {
        const label = (badge ? badge.parentElement.textContent : name)
          .replace(badge?.textContent || "", "")
          .trim();

        input.placeholder =
          source === "database"
            ? "Saved — enter a new value to replace"
            : source === "environment"
              ? "Using server env — enter a value to override"
              : `Enter a new ${label || "value"}`;
      }

      if (input) {
        fieldEl.classList.toggle(
          "integration-field--dirty",
          Boolean(input.value.trim()),
        );
      }
    });

    const clearButton = state.root.querySelector('[data-action="clear"]');

    if (clearButton) {
      clearButton.hidden = !Array.from(fieldMetadata.values()).some(
        (field) => field.source === "database",
      );
    }

    renderStatus(card);
    updateCardControls(card);
  }

  function renderUploadThingStatus(card, metadata) {
    if (card !== "uploadthing") return;
    const status = document.getElementById("uploadThingConfiguredStatus");
    if (!status) return;
    const tokenField = metadata.fields?.find(field => field.name === "token");
    const aclField = metadata.fields?.find(field => field.name === "fileAcl");
    const configured = Boolean(metadata.configured && tokenField?.configured);
    const visibility = aclField?.value === "private" ? "Private" : "Public";
    status.textContent = configured ? `Configured · ${visibility} files` : "Not configured";
    status.dataset.source = configured ? tokenField.source : "none";
  }

  function applyMetadata(card, metadata) {
    const state = getState(card);

    if (!state || !metadata) return;

    state.metadata = metadata;
    if (card === "uploadthing") {
      const select = document.getElementById("integration-uploadthing-fileAcl");
      const configured = metadata.fields?.find(field => field.name === "fileAcl");
      if (select) select.value = configured?.value || "public-read";
    }
    renderUploadThingStatus(card, metadata);
    state.localResult = null;
    clearCardError(card);
    renderCard(card);
  }

  function applyIntegrationMetadata(metadataMap) {
    if (!metadataMap) return;

    Object.entries(metadataMap).forEach(([card, metadata]) => {
      if (!Object.keys(readFields(card)).length) applyMetadata(card, metadata);
    });
  }

  function readFields(card) {
    const state = getState(card);
    const fields = {};

    if (!state) return fields;

    state.root.querySelectorAll("[data-field]").forEach((fieldEl) => {
      const input = fieldEl.querySelector("[data-secret-input], [data-setting-input]");

      if (!input) return;

      const value = input.value.trim();
      if (input.matches("[data-setting-input]")) {
        const saved = state.metadata?.fields?.find(
          field => field.name === fieldEl.dataset.field,
        );
        if (value && value !== saved?.value) fields[fieldEl.dataset.field] = value;
        return;
      }

      if (value) fields[fieldEl.dataset.field] = value;
    });

    return fields;
  }

  function clearFields(card) {
    const state = getState(card);

    if (!state) return;

    state.root.querySelectorAll("[data-secret-input]").forEach((input) => {
      input.value = "";
      input.type = "password";

      const control = input.closest(".integration-field__control");
      const toggle =
        control && control.querySelector("[data-toggle-visibility]");

      if (toggle) {
        toggle.textContent = "Show";
        toggle.setAttribute("aria-label", `Show ${input.name}`);
        toggle.setAttribute("aria-pressed", "false");
      }
    });
  }

  async function integrationFetch(path, { method = "GET", fields, version } = {}) {
    const response = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${token}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify({ fields, version }),
    });
    let data = {};

    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }

    return {
      ok: response.ok,
      status: response.status,
      data,
      retryAfter: Number(response.headers.get("Retry-After")) || 60,
    };
  }

  function collectError(result, fallback) {
    return {
      status: result.status,
      code: result.data.code || "provider_error",
      message: result.data.message || fallback,
      field: result.data.field,
      retryAfter: result.retryAfter,
    };
  }

  function handleAuthExpired() {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");
    window.location.href = "../login.html";
  }

  function applyRequestError(card, error) {
    if (error.status === 401) {
      showCardError(card, {
        code: "unauthorized",
        message: "Your session expired. Sign in again.",
      });
      handleAuthExpired();
      return;
    }

    if (error.code === "encryption_not_configured") {
      encryptionConfigured = false;
      renderEncryptionNotice();
      showCardError(card, {
        ...error,
        message:
          "Server encryption is not configured, so nothing was saved. Add a 32-byte INTEGRATION_ENCRYPTION_KEY to backend/.env, restart the backend, then try again. Testing credentials still works.",
      });
      return;
    }

    if (error.status === 429) {
      const state = getState(card);

      if (state) {
        state.rateLimitedUntil = Date.now() + error.retryAfter * 1000;

        window.setTimeout(() => {
          state.rateLimitedUntil = 0;
          clearCardError(card);
          updateCardControls(card);
        }, error.retryAfter * 1000);
      }
    }

    showCardError(card, error);
  }

  async function refreshIntegrationMetadata() {
    try {
      const result = await integrationFetch("");

      if (!result.ok || !result.data) return;

      encryptionConfigured = result.data.encryptionConfigured !== false;
      renderEncryptionNotice();

      if (result.data.integrations) {
        applyIntegrationMetadata(result.data.integrations);
      }
    } catch (error) {
      console.error("Integration metadata refresh error:", error);
    }
  }

  async function testCard(card) {
    const state = getState(card);

    if (!state || state.busy || Date.now() < state.rateLimitedUntil) return;

    state.localResult = null;
    clearCardError(card);
    setCardBusy(card, "test");

    try {
      const result = await integrationFetch(
        `/integrations/${encodeURIComponent(card)}/test`,
        { method: "POST", fields: readFields(card) },
      );

      if (!result.ok) {
        applyRequestError(
          card,
          collectError(result, "The integration could not be tested."),
        );
        return;
      }

      state.localResult = {
        ...result.data,

        message: `${Object.keys(readFields(card)).length ? "Replacement test" : "Current credentials test"} (nothing saved): ${result.data.message || "Validation finished."}`,
      };
    } catch (error) {
      applyRequestError(card, {
        code: "network_error",
        message:
          "The server could not be reached. Check your connection and try again.",
      });
    } finally {
      setCardBusy(card, null);
      refreshAuditIfOpen();
    }
  }

  /* ---------- Two-step credential verification ---------- */

  const verifyModal = document.getElementById("integrationVerifyModal");
  const verifyTitle = document.getElementById("integrationVerifyTitle");
  const verifyCopy = document.getElementById("integrationVerifyCopy");
  const verifyPinField = document.getElementById("integrationVerifyPinField");
  const verifyPin = document.getElementById("integrationVerifyPin");
  const verifyPinHelp = document.getElementById("integrationVerifyPinHelp");
  const verifyCodeField = document.getElementById(
    "integrationVerifyCodeField",
  );
  const verifyCode = document.getElementById("integrationVerifyCode");
  const verifyCodeHelp = document.getElementById("integrationVerifyCodeHelp");
  const verifyError = document.getElementById("integrationVerifyError");
  const verifySubmit = document.getElementById("integrationVerifySubmit");
  const verifyCancel = document.getElementById("integrationVerifyCancel");
  const verifyClose = document.getElementById("integrationVerifyClose");

  const verifyState = {
    card: null,
    step: "pin",
    challengeId: null,
    busy: false,
    returnFocus: null,
  };

  function setVerificationError(message) {
    if (!verifyError) return;

    verifyError.textContent = message || "";
    verifyError.hidden = !message;
  }

  function setVerificationBusy(busy) {
    verifyState.busy = busy;

    if (verifyPin) verifyPin.disabled = busy;
    if (verifyCode) verifyCode.disabled = busy;
    if (verifyCancel) verifyCancel.disabled = busy;
    if (verifyClose) verifyClose.disabled = busy;
    if (verifySubmit) {
      verifySubmit.disabled = busy;
      verifySubmit.textContent = busy
        ? verifyState.step === "pin"
          ? "Sending…"
          : "Confirming…"
        : verifyState.step === "pin"
          ? "Send code"
          : "Confirm and save";
    }
  }

  function showVerificationPinStep(message) {
    verifyState.step = "pin";
    verifyState.challengeId = null;

    if (verifyCopy) {
      verifyCopy.textContent =
        "Two-step verification is required. Current credentials stay active until the new ones are confirmed.";
    }
    if (verifyPinField) verifyPinField.hidden = false;
    if (verifyCodeField) verifyCodeField.hidden = true;
    if (verifyPin) verifyPin.value = "";
    if (verifyCode) verifyCode.value = "";
    if (verifyPinHelp) {
      verifyPinHelp.textContent =
        "Enter the PIN from the server environment.";
    }
    if (verifyPin) verifyPin.focus();
    setVerificationError(message || "");
  }

  function showVerificationCodeStep(data) {
    verifyState.step = "code";
    verifyState.challengeId = data.challengeId;

    if (verifyPinField) verifyPinField.hidden = true;
    if (verifyPin) verifyPin.value = "";
    if (verifyCodeField) verifyCodeField.hidden = false;
    if (verifyCode) verifyCode.value = "";
    if (verifyCopy) {
      verifyCopy.textContent = `A six-digit code was sent to ${
        data.sentTo || "the server administrator email"
      }. Enter it to finish saving.`;
    }
    if (verifyCodeHelp) {
      verifyCodeHelp.textContent = `The code expires in ${
        data.expiresInMinutes || 10
      } minutes. Current credentials stay active until it is confirmed.`;
    }
    if (verifySubmit) verifySubmit.textContent = "Confirm and save";
    if (verifyCode) verifyCode.focus();
    setVerificationError("");
  }

  function closeVerificationModal() {
    if (!verifyModal) return;

    verifyModal.classList.remove("show");
    document.body.classList.remove("modal-open");

    const focusTarget = verifyState.returnFocus;

    verifyState.card = null;
    verifyState.challengeId = null;
    verifyState.step = "pin";
    verifyState.busy = false;

    if (verifyPin) verifyPin.value = "";
    if (verifyCode) verifyCode.value = "";

    if (focusTarget && typeof focusTarget.focus === "function") {
      focusTarget.focus();
    }
    verifyState.returnFocus = null;
  }

  function openVerificationModal(card) {
    const state = getState(card);

    if (!verifyModal || !verifyTitle || !verifyCopy || !verifySubmit) return;
    if (!state || state.busy || Date.now() < state.rateLimitedUntil) return;
    if (!encryptionConfigured || state.localResult?.valid !== true) return;

    verifyState.card = card;
    verifyState.returnFocus = document.activeElement;

    verifyTitle.textContent = `Save ${
      INTEGRATION_LABELS[card] || card
    } credentials`;
    verifyCopy.textContent =
      "Two-step verification is required. Current credentials stay active until the new ones are confirmed.";
    showVerificationPinStep("");
    setVerificationBusy(false);

    verifyModal.classList.add("show");
    document.body.classList.add("modal-open");
    if (verifyPin) verifyPin.focus();
  }

  async function verificationFetch(path, body) {
    const response = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    let data = {};

    try {
      data = await response.json();
    } catch (error) {
      data = {};
    }

    return {
      ok: response.ok,
      status: response.status,
      data,
      retryAfter: Number(response.headers.get("Retry-After")) || 60,
    };
  }

  function handleVerificationError(result, fallback) {
    if (result.status === 401) {
      closeVerificationModal();
      handleAuthExpired();
      return;
    }

    if (result.data.code === "encryption_not_configured") {
      encryptionConfigured = false;
      renderEncryptionNotice();
      closeVerificationModal();
      showMessage(
        "Server encryption is not configured, so nothing was saved. Add a 32-byte INTEGRATION_ENCRYPTION_KEY to backend/.env, restart the backend, then try again.",
        true,
      );
      return;
    }

    const code = result.data.code;
    const expired =
      code === "verification_expired" ||
      code === "verification_exhausted" ||
      code === "verification_not_found";

    if (expired) {
      showVerificationPinStep(
        result.data.message || "Start the save again to request a new code.",
      );
      return;
    }

    if (code === "code_invalid" && verifyCode) verifyCode.value = "";

    setVerificationError(
      result.data.message || fallback || "Verification failed.",
    );

    if (code === "code_invalid" && verifyCode) verifyCode.focus();
  }

  async function submitVerification() {
    const card = verifyState.card;
    const state = getState(card);

    if (!card || !state || verifyState.busy) return;

    setVerificationError("");

    if (verifyState.step === "pin") {
      const pin = verifyPin ? verifyPin.value.trim() : "";

      if (!pin) {
        setVerificationError("Enter the administrator PIN.");
        if (verifyPin) verifyPin.focus();
        return;
      }

      setVerificationBusy(true);

      try {
        const result = await verificationFetch(
          `/integrations/${encodeURIComponent(card)}/verification`,
          {
            fields: readFields(card),
            version: state.metadata?.version,
            pin,
          },
        );

        if (!result.ok) {
          handleVerificationError(
            result,
            "The confirmation code could not be sent.",
          );
          return;
        }

        showVerificationCodeStep(result.data);
      } catch (error) {
        setVerificationError(
          "The server could not be reached. Check your connection and try again.",
        );
      } finally {
        setVerificationBusy(false);
      }
      return;
    }

    const code = verifyCode ? verifyCode.value.trim() : "";

    if (!/^\d{6}$/.test(code)) {
      setVerificationError("Enter the six-digit code from the email.");
      if (verifyCode) verifyCode.focus();
      return;
    }

    setVerificationBusy(true);

    try {
      const result = await verificationFetch(
        `/integrations/${encodeURIComponent(card)}/verification/confirm`,
        { challengeId: verifyState.challengeId, code },
      );

      if (!result.ok) {
        handleVerificationError(
          result,
          "The integration credential could not be saved.",
        );
        return;
      }

      clearFields(card);
      closeVerificationModal();
      applyMetadata(card, result.data.integration);
      showMessage(
        `${INTEGRATION_LABELS[card]} credentials saved to the database.`,
      );
      await Promise.allSettled([
        refreshIntegrationMetadata(),
        loadGoogleStatus(),
      ]);
      refreshAuditIfOpen();
    } catch (error) {
      setVerificationError(
        "The server could not be reached. Check your connection and try again.",
      );
    } finally {
      setVerificationBusy(false);
    }
  }

  if (verifySubmit) {
    verifySubmit.addEventListener("click", () => submitVerification());
  }

  if (verifyCancel) {
    verifyCancel.addEventListener("click", () => closeVerificationModal());
  }

  if (verifyClose) {
    verifyClose.addEventListener("click", () => closeVerificationModal());
  }

  [verifyPin, verifyCode].forEach((input) => {
    if (!input) return;

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitVerification();
      }
    });
  });

  function openClearModal(card) {
    if (!clearModal || !clearTitle || !clearCopy || !clearConfirm) return;

    const label = INTEGRATION_LABELS[card] || card;
    const google = card === "google-calendar" || card === "google-sheets";

    pendingClearCard = card;
    clearConfirm.dataset.version = String(getState(card)?.metadata?.version);
    clearReturnFocus = clearReturnFocus || document.activeElement;
    clearTitle.textContent = `Clear saved credentials for ${label}?`;
    clearCopy.textContent = google
      ? "The shared Google OAuth client is used by both Google Calendar and Google Sheets. Clearing it affects both cards. Server environment values will be used again where available."
      : "Server environment values will be used again where available. This does not change the integration toggle.";
    clearConfirm.dataset.integration = card;
    clearModal.classList.add("show");
    document.body.classList.add("modal-open");
    clearCancel.focus();
  }

  function closeClearModal() {
    if (!clearModal) return;

    clearModal.classList.remove("show");
    document.body.classList.remove("modal-open");
    pendingClearCard = null;

    if (clearReturnFocus && typeof clearReturnFocus.focus === "function") {
      clearReturnFocus.focus();
    }
    clearReturnFocus = null;
  }

  async function performClear(card) {
    const state = getState(card);

    if (!state) return;

    setCardBusy(card, "clear");

    try {
      const result = await integrationFetch(
        `/integrations/${encodeURIComponent(card)}`,
        { method: "DELETE", version: clearConfirm.dataset.version },
      );

      if (!result.ok) {
        applyRequestError(
          card,
          collectError(
            result,
            "The integration credential could not be cleared.",
          ),
        );
        return;
      }

      Object.entries(result.data.integrations || {}).forEach(
        ([key, metadata]) => {
          clearFields(key);
          applyMetadata(key, metadata);




        },
      );

      await Promise.allSettled([
        refreshIntegrationMetadata(),
        loadGoogleStatus(),
      ]);
    } catch (error) {
      applyRequestError(card, {
        code: "network_error",
        message:
          "The server could not be reached. Check your connection and try again.",
      });
    } finally {
      setCardBusy(card, null);
      closeClearModal();
      refreshAuditIfOpen();
    }
  }

  function setupIntegrationCards() {
    document.querySelectorAll("[data-integration]").forEach((root) => {
      const card = root.dataset.integration;
      const errorEl = root.querySelector("[data-error]");
      const statusEl = root.querySelector("[data-status]");
      const feedbackEl = document.createElement("p");
      feedbackEl.className = "integration-status";
      feedbackEl.setAttribute("role", "status");
      feedbackEl.hidden = true;
      statusEl?.after(feedbackEl);

      const instructions = document.createElement("p");
      instructions.className = "field-note";
      instructions.textContent = "Enter only the values you want to replace. Blank fields keep their current values. Testing does not save changes.";
      root.querySelector(".integration-fields")?.before(instructions);

      root.querySelectorAll("[data-field]").forEach((fieldEl) => {
        const help = fieldEl.querySelector(".integration-field__help");
        const input = fieldEl.querySelector("[data-secret-input], [data-setting-input]");

        if (help) help.dataset.originalHelp = help.textContent;
        if (!input) return;
        if (input.matches("[data-setting-input]")) return;
        let control = input.closest(".integration-field__control");
        if (!control) {
          control = document.createElement("div");
          control.className = "integration-field__control";
          input.before(control);
          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "btn btn--ghost btn--sm";
          toggle.dataset.toggleVisibility = "";
          toggle.textContent = "Show";
          toggle.setAttribute("aria-pressed", "false");
          toggle.setAttribute("aria-label", `Show ${input.name}`);
          control.append(input, toggle);
        }
        control.querySelector("[data-toggle-visibility]")?.setAttribute("aria-controls", input.id);
      });

      const defaults = {


        clear:
          root.querySelector('[data-action="clear"]')?.textContent ||
          "Clear saved key",
      };

      integrationState.set(card, {
        root,
        errorEl,
        statusEl,
        feedbackEl,
        defaults,
        metadata: null,

        busy: null,
        localResult: null,
        error: null,
        rateLimitedUntil: 0,
      });

      renderCard(card);
      root.addEventListener("input", (event) => {
        const input = event.target.closest("[data-secret-input], [data-setting-input]");

        if (!input) return;

        const state = getState(card);


        state.localResult = null;
        renderCard(card);
        clearCardError(card);
      });

      root.addEventListener("click", (event) => {
        const visibility = event.target.closest("[data-toggle-visibility]");

        if (visibility) {
          const control = visibility.closest(".integration-field__control");
          const input = control && control.querySelector("[data-secret-input]");

          if (input) {
            const showing = input.type === "text";

            input.type = showing ? "password" : "text";
            visibility.setAttribute("aria-pressed", String(!showing));
            visibility.textContent = showing ? "Show" : "Hide";
            visibility.setAttribute(
              "aria-label",
              `${showing ? "Show" : "Hide"} ${input.name || "credential"}`,
            );
          }
          return;
        }

        const action = event.target.closest("[data-action]");

        if (!action) return;

        const name = action.dataset.action;

        if (name === "test") testCard(card);
        if (name === "save") openVerificationModal(card);
        if (name === "clear") {
          clearReturnFocus = action;
          openClearModal(card);
        }
      });
    });
  }

  /* ---------- Integration activity audit ---------- */

  const auditPanel = document.getElementById("integrationAuditPanel");
  const auditLoading = document.getElementById("integrationAuditLoading");
  const auditEmpty = document.getElementById("integrationAuditEmpty");
  const auditError = document.getElementById("integrationAuditError");
  const auditTableWrap = document.getElementById("integrationAuditTableWrap");
  const auditRows = document.getElementById("integrationAuditRows");
  const auditActions = document.getElementById("integrationAuditActions");
  const auditMore = document.getElementById("integrationAuditMore");

  const auditState = {
    loaded: false,
    loading: false,
    entries: [],
    nextBefore: null,
    error: "",
  };

  function renderAuditPanel() {
    if (!auditPanel) return;

    const hasRows = auditState.entries.length > 0;
    const firstLoad = auditState.loading && !auditState.loaded;
    const showError = Boolean(auditState.error);
    const showMore = Boolean(auditState.nextBefore) && !showError;

    if (auditLoading) auditLoading.hidden = !firstLoad;
    if (auditTableWrap) auditTableWrap.hidden = !hasRows;

    if (auditRows) {
      auditRows.textContent = "";
      auditState.entries.forEach((entry) => {
        const row = document.createElement("tr");
        const outcomeLabel =
          entry.outcome === "success" ? "Success" : "Failed";
        const cells = [
          entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "—",
          INTEGRATION_LABELS[entry.integration] || entry.integration || "—",
          entry.action || "—",
          entry.code ? `${outcomeLabel} · ${entry.code}` : outcomeLabel,
          entry.adminEmail || "unknown",
          entry.ip || "—",
        ];

        cells.forEach((value) => {
          const cell = document.createElement("td");
          cell.textContent = value;
          row.appendChild(cell);
        });

        auditRows.appendChild(row);
      });
    }

    if (auditEmpty) {
      auditEmpty.hidden = !(
        auditState.loaded &&
        !hasRows &&
        !auditState.loading &&
        !showError
      );
    }

    if (auditError) {
      auditError.textContent = auditState.error;
      auditError.hidden = !showError;
    }

    if (auditMore) {
      auditMore.hidden = !showMore;
      auditMore.disabled = auditState.loading;
      auditMore.textContent = auditState.loading ? "Loading…" : "Load more";
    }

    if (auditActions) {
      auditActions.hidden = !showMore;
    }
  }

  async function loadIntegrationAudit({ reset = false } = {}) {
    if (!auditPanel || auditState.loading) return;

    auditState.loading = true;
    auditState.error = "";
    renderAuditPanel();

    try {
      const before =
        !reset && auditState.nextBefore
          ? `&before=${encodeURIComponent(auditState.nextBefore)}`
          : "";
      const result = await integrationFetch(
        `/integrations/audit?limit=20${before}`,
      );

      if (result.status === 401) {
        handleAuthExpired();
        return;
      }

      if (!result.ok) {
        throw new Error(
          (result.data && result.data.message) ||
            "Integration activity could not be loaded.",
        );
      }

      const entries = Array.isArray(result.data.entries)
        ? result.data.entries
        : [];

      auditState.entries = reset
        ? entries
        : auditState.entries.concat(entries);
      auditState.nextBefore = result.data.nextBefore || null;
      auditState.loaded = true;
    } catch (error) {
      console.error("Integration audit load error:", error);
      auditState.error =
        error.message || "Integration activity could not be loaded.";
    } finally {
      auditState.loading = false;
      renderAuditPanel();
    }
  }

  function refreshAuditIfOpen() {
    if (auditPanel && !auditPanel.classList.contains("is-collapsed")) {
      loadIntegrationAudit({ reset: true });
    } else if (auditState.loaded) {
      // Reload next time the admin expands the panel.
      auditState.loaded = false;
    }
  }

  if (auditMore) {
    auditMore.addEventListener("click", () => loadIntegrationAudit());
  }

  function setupCollapsibleCards() {
    const cards = Array.from(
      document.querySelectorAll("[data-integration], #integrationAuditPanel"),
    );
    let scrollRequest = 0;

    function prefersReducedMotion() {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function setExpanded(card, expanded) {
      const trigger = card.querySelector("[data-card-trigger]");
      const body = card.querySelector("[data-card-body]");

      if (!trigger || !body) return;

      trigger.setAttribute("aria-expanded", String(expanded));
      card.classList.toggle("is-collapsed", !expanded);
      body.inert = !expanded;
    }

    function scrollCardToStart(card) {
      card.scrollIntoView({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "start",
      });
    }

    // A card above the opened one shifts up while collapsing, so measure the
    // final position only once that collapse has finished.
    function scheduleCardScroll(card, closingBody) {
      const request = (scrollRequest += 1);

      function run() {
        if (request === scrollRequest) scrollCardToStart(card);
      }

      if (!closingBody || prefersReducedMotion()) {
        run();
        return;
      }

      let finished = false;

      function finish() {
        if (finished) return;
        finished = true;
        closingBody.removeEventListener("transitionend", onTransitionEnd);
        run();
      }

      function onTransitionEnd(event) {
        if (
          event.target === closingBody &&
          event.propertyName === "grid-template-rows"
        ) {
          finish();
        }
      }

      closingBody.addEventListener("transitionend", onTransitionEnd);
      window.setTimeout(finish, 320);
    }

    cards.forEach((card) => {
      const trigger = card.querySelector("[data-card-trigger]");

      if (!trigger) return;

      trigger.addEventListener("click", () => {
        const isOpen = trigger.getAttribute("aria-expanded") === "true";
        let closingBody = null;

        // Single-open accordion: expanding a card closes every other card.
        if (!isOpen) {
          cards.forEach((other) => {
            if (other === card) return;

            const collapsesAbove =
              !other.classList.contains("is-collapsed") &&
              other.getBoundingClientRect().top <
                card.getBoundingClientRect().top;

            if (collapsesAbove) {
              closingBody = other.querySelector("[data-card-body]");
            }

            setExpanded(other, false);
          });
        }

        setExpanded(card, !isOpen);

        if (!isOpen && card === auditPanel && !auditState.loaded) {
          loadIntegrationAudit({ reset: true });
        }

        if (isOpen) {
          // Closed on request: drop any scroll still waiting on a collapse.
          scrollRequest += 1;
          return;
        }

        scheduleCardScroll(card, closingBody);
      });

      // Every card starts collapsed; the markup carries the same state.
      setExpanded(card, false);
    });
  }

  setupIntegrationCards();
  setupCollapsibleCards();

  if (clearConfirm) {
    clearConfirm.addEventListener("click", () => {
      const card = clearConfirm.dataset.integration || pendingClearCard;

      if (card) performClear(card);
    });
  }

  if (clearCancel) clearCancel.addEventListener("click", closeClearModal);
  if (clearClose) clearClose.addEventListener("click", closeClearModal);

  if (clearModal) {
    clearModal.addEventListener("click", (event) => {
      if (event.target === clearModal) closeClearModal();
    });
  }

  Promise.allSettled([loadSettings(), loadGoogleStatus()]).then(() => {
    handleGoogleReturn();
  });
});
const settingsLogoutBtn = document.getElementById("logoutBtn");
const settingsLogoutModal = document.getElementById("adminLogoutModal");
const settingsLogoutClose = document.getElementById("closeAdminLogoutModal");
const settingsLogoutCancel = document.getElementById("cancelAdminLogout");
const settingsLogoutConfirm = document.getElementById("confirmAdminLogout");

if (settingsLogoutBtn && settingsLogoutModal) {
  function closeSettingsLogoutModal() {
    settingsLogoutModal.classList.remove("show");
    document.body.classList.remove("modal-open");

    const returnFocus =
      document.getElementById("userMenuButton") || settingsLogoutBtn;

    if (returnFocus) returnFocus.focus();
  }

  settingsLogoutBtn.addEventListener("click", () => {
    settingsLogoutModal.classList.add("show");
    document.body.classList.add("modal-open");
  });

  settingsLogoutClose.addEventListener("click", closeSettingsLogoutModal);
  settingsLogoutCancel.addEventListener("click", closeSettingsLogoutModal);

  settingsLogoutConfirm.addEventListener("click", () => {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");

    window.location.href = "../login.html";
  });
}
