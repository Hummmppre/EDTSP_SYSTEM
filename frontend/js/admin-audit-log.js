const AUDIT_API_URL = "http://localhost:5000/api/admin/audit-log";
const AUDIT_PAGE_SIZE = 30;

document.addEventListener("DOMContentLoaded", () => {
  const tableWrap = document.getElementById("auditTableWrap");
  const rowsBody = document.getElementById("auditRows");
  const loadingLine = document.getElementById("auditLoading");
  const emptyLine = document.getElementById("auditEmpty");
  const errorLine = document.getElementById("auditError");
  const actions = document.getElementById("auditActions");
  const retryButton = document.getElementById("auditRetry");
  const moreButton = document.getElementById("auditMore");
  const endLine = document.getElementById("auditEnd");

  const token =
    localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");

  const state = {
    loaded: false,
    loading: false,
    entries: [],
    nextBefore: null,
    error: "",
  };

  function handleAuthExpired() {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");

    window.location.href = "../login.html";
  }

  if (!token) {
    if (loadingLine) loadingLine.hidden = true;
    if (errorLine) {
      errorLine.textContent = "Please log in as an administrator.";
      errorLine.hidden = false;
    }
    return;
  }

  function formatTime(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
  }

  function formatResult(entry) {
    const label = entry.outcome === "success" ? "Success" : "Failed";

    return entry.statusCode ? `${label} · ${entry.statusCode}` : label;
  }

  function buildActivity(entry) {
    const wrapper = document.createElement("div");

    wrapper.className = "audit-activity";

    const summary = document.createElement("span");

    summary.textContent = entry.summary || "—";
    wrapper.appendChild(summary);

    if (entry.reference) {
      const reference = document.createElement("code");

      reference.className = "audit-reference";
      reference.textContent = entry.reference;
      wrapper.appendChild(reference);
    }

    return wrapper;
  }

  function buildRow(entry) {
    const row = document.createElement("tr");
    const cells = [
      formatTime(entry.createdAt),
      entry.adminEmail || "unknown",
      buildActivity(entry),
      entry.area || "Portal",
      formatResult(entry),
      entry.ip || "—",
    ];

    cells.forEach((value) => {
      const cell = document.createElement("td");

      if (value instanceof Node) {
        cell.appendChild(value);
      } else {
        cell.textContent = value;
      }

      row.appendChild(cell);
    });

    return row;
  }

  function render() {
    const hasRows = state.entries.length > 0;
    const firstLoad = state.loading && !state.loaded;
    const showRetry = Boolean(state.error);
    const showMore = Boolean(state.nextBefore) && !showRetry;

    if (loadingLine) loadingLine.hidden = !firstLoad;
    if (tableWrap) tableWrap.hidden = !hasRows;

    if (rowsBody) {
      rowsBody.textContent = "";
      state.entries.forEach((entry) => rowsBody.appendChild(buildRow(entry)));
    }

    if (emptyLine) {
      emptyLine.hidden = !(
        state.loaded &&
        !hasRows &&
        !state.loading &&
        !showRetry
      );
    }

    if (errorLine) {
      errorLine.textContent = state.error;
      errorLine.hidden = !showRetry;
    }

    if (retryButton) retryButton.hidden = !showRetry;

    if (moreButton) {
      moreButton.hidden = !showMore;
      moreButton.disabled = state.loading;
      moreButton.textContent = state.loading ? "Loading…" : "Load more";
    }

    if (actions) actions.hidden = !showRetry && !showMore;

    if (endLine) {
      endLine.hidden = !(
        state.loaded &&
        hasRows &&
        !state.nextBefore &&
        !state.loading &&
        !showRetry
      );
    }
  }

  async function load({ reset = false } = {}) {
    if (state.loading) return;

    state.loading = true;
    state.error = "";
    render();

    try {
      const before =
        !reset && state.nextBefore
          ? `&before=${encodeURIComponent(state.nextBefore)}`
          : "";
      const response = await fetch(
        `${AUDIT_API_URL}?limit=${AUDIT_PAGE_SIZE}${before}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (response.status === 401) {
        handleAuthExpired();
        return;
      }

      let data = {};

      try {
        data = await response.json();
      } catch (error) {
        data = {};
      }

      if (!response.ok) {
        throw new Error(data.message || "Activity could not be loaded.");
      }

      const entries = Array.isArray(data.entries) ? data.entries : [];

      state.entries = reset ? entries : state.entries.concat(entries);
      state.nextBefore = data.nextBefore || null;
      state.loaded = true;
    } catch (error) {
      console.error("Audit log error:", error);
      state.error = error.message || "Activity could not be loaded. Try again.";
    } finally {
      state.loading = false;
      render();
    }
  }

  if (retryButton) {
    retryButton.addEventListener("click", () => {
      // A failed page fetch retries that page; a failed first load starts over.
      const resume = state.loaded && state.entries.length > 0;

      load({ reset: !resume });
    });
  }

  if (moreButton) {
    moreButton.addEventListener("click", () => load());
  }

  load({ reset: true });
});
