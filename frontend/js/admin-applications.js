// =============================
// EDTSP ADMIN — TRAINING APPLICATIONS
// =============================

document.addEventListener("DOMContentLoaded", () => {
  const API_BASE = "http://localhost:5000/api";
  const token =
    localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");
  if (!token) return;

  const SEEN_APPLICATIONS_KEY = "edtspSeenApplicationIds";

  function readSeenApplications() {
    try {
      const stored = JSON.parse(
        localStorage.getItem(SEEN_APPLICATIONS_KEY) || "[]",
      );

      return new Set(Array.isArray(stored) ? stored : []);
    } catch {
      return new Set();
    }
  }

  function markApplicationSeen(id) {
    const seen = readSeenApplications();

    seen.add(id);
    localStorage.setItem(
      SEEN_APPLICATIONS_KEY,
      JSON.stringify([...seen].slice(-500)),
    );
  }

  const STATUS_STYLES = {
    Submitted: { label: "Submitted", className: "submitted" },
    "Under review": { label: "Under review", className: "under-review" },
    Approved: { label: "Approved", className: "approved" },
    Rejected: { label: "Rejected", className: "rejected" },
    Withdrawn: { label: "Withdrawn", className: "withdrawn" },
  };

  const DOCUMENT_LABELS = {
    cv: "Curriculum Vitae",
    valid_id: "Valid ID",
  };

  const state = {
    applications: [],
    programs: [],
    selected: null,
  };

  const elements = {
    rows: document.getElementById("applicationRows"),
    empty: document.getElementById("applicationEmpty"),
    meta: document.getElementById("applicationsMeta"),
    feedback: document.getElementById("applicationFeedback"),
    search: document.getElementById("applicationSearch"),
    status: document.getElementById("applicationStatusFilter"),
    exportBtn: document.getElementById("exportBtn"),
    pending: document.getElementById("pendingCount"),
    approved: document.getElementById("approvedCount"),
    rejected: document.getElementById("rejectedCount"),
    openBatches: document.getElementById("openBatchCount"),
    modal: document.getElementById("applicationModal"),
    modalTitle: document.getElementById("applicationModalTitle"),
    modalSubtitle: document.getElementById("applicationModalSubtitle"),
    detailFacts: document.getElementById("applicationDetailFacts"),
    documentsWrap: document.getElementById("applicationDocumentsWrap"),
    documents: document.getElementById("applicationDocuments"),
    documentsError: document.getElementById("applicationDocumentsError"),
    priorWrap: document.getElementById("applicationPriorWrap"),
    prior: document.getElementById("applicationPrior"),
    form: document.getElementById("decisionForm"),
    publicNote: document.getElementById("decisionPublicNote"),
    internalNote: document.getElementById("decisionInternalNote"),
    error: document.getElementById("decisionError"),
    confirm: document.getElementById("confirmDecision"),
    cancel: document.getElementById("cancelDecision"),
    close: document.getElementById("closeApplicationModal"),
    deleteBtn: document.getElementById("deleteApplication"),
    deleteModal: document.getElementById("deleteApplicationModal"),
    deleteName: document.getElementById("deleteApplicationName"),
    deleteError: document.getElementById("deleteApplicationError"),
    confirmDelete: document.getElementById("confirmDeleteApplication"),
    cancelDelete: document.getElementById("cancelDeleteApplication"),
    closeDelete: document.getElementById("closeDeleteApplicationModal"),
  };

  function formatBytes(bytes) {
    const value = Number(bytes) || 0;

    if (value >= 1024 * 1024) {
      return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    }

    if (value >= 1024) {
      return `${Math.round(value / 1024)} KB`;
    }

    return `${value} B`;
  }

  async function fetchDocumentBlob(applicationId, fileId, button, busyLabel) {
    const label = button.textContent;

    button.disabled = true;
    button.textContent = busyLabel;
    elements.documentsError.hidden = true;

    try {
      const response = await fetch(
        `${API_BASE}/admin/applications/${applicationId}/documents/${fileId}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (response.status === 401) {
        localStorage.removeItem("edtspToken");
        localStorage.removeItem("edtspUser");
        sessionStorage.removeItem("edtspToken");
        sessionStorage.removeItem("edtspUser");
        window.location.href = "../login.html";
        return null;
      }

      if (!response.ok) {
        throw new Error(
          "That file could not be opened. It may no longer be available.",
        );
      }

      return await response.blob();
    } catch (error) {
      elements.documentsError.textContent =
        error.message || "That file could not be opened.";
      elements.documentsError.hidden = false;
      return null;
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  async function downloadDocument(applicationId, fileId, filename, button) {
    const blob = await fetchDocumentBlob(applicationId, fileId, button, "Preparing…");

    if (!blob) return;

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename || "document";

    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function viewDocument(applicationId, fileId, button) {
    // Open the tab before awaiting the fetch so the click still counts as a
    // user gesture and the browser does not block the new tab.
    const viewer = window.open("", "_blank");
    const blob = await fetchDocumentBlob(applicationId, fileId, button, "Opening…");

    if (!blob) {
      if (viewer && !viewer.closed) viewer.close();
      return;
    }

    const url = URL.createObjectURL(blob);

    if (viewer && !viewer.closed) {
      viewer.location.href = url;
    } else {
      const link = document.createElement("a");

      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";

      document.body.append(link);
      link.click();
      link.remove();
    }

    // Keep the blob alive long enough for the new tab to load it.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function renderDocuments(application) {
    const entries = (application.documents || []).filter(
      (entry) => (entry.files || []).length,
    );

    elements.documents.innerHTML = "";
    elements.documentsWrap.hidden = !entries.length;
    elements.documentsError.hidden = true;

    entries.forEach((entry) => {
      const block = document.createElement("div");
      block.className = "document";

      const head = document.createElement("div");
      head.className = "document__head";
      head.textContent = DOCUMENT_LABELS[entry.type] || entry.type;

      const list = document.createElement("ul");
      list.className = "document-list";

      entry.files.forEach((file) => {
        const item = document.createElement("li");
        item.className = "document-list__item";

        const name = document.createElement("button");
        name.type = "button";
        name.className = "document-list__name document-list__name--button";
        name.textContent = file.filename;
        name.title = `View ${file.filename}`;
        name.setAttribute("aria-label", `View ${file.filename}`);
        name.addEventListener("click", () =>
          viewDocument(application._id, file.fileId, name),
        );

        const meta = document.createElement("span");
        meta.className = "document-list__size";
        meta.textContent = `${formatBytes(file.size)} · ${formatDate(file.uploadedAt)}`;

        const view = document.createElement("button");
        view.type = "button";
        view.className = "document-link";
        view.textContent = "View";
        view.setAttribute("aria-label", `View ${file.filename}`);
        view.addEventListener("click", () =>
          viewDocument(application._id, file.fileId, view),
        );

        const download = document.createElement("button");
        download.type = "button";
        download.className = "document-link";
        download.textContent = "Download";
        download.addEventListener("click", () =>
          downloadDocument(
            application._id,
            file.fileId,
            file.filename,
            download,
          ),
        );

        item.append(name, meta, view, download);

        if (file.reusedFrom) {
          const note = document.createElement("span");
          note.className = "document-list__note";
          note.textContent = "from a previous application";
          item.append(note);
        }

        list.append(item);
      });

      block.append(head, list);
      elements.documents.append(block);
    });
  }

  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "—";

    return date.toLocaleDateString("en-PH", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function setFeedback(message) {
    elements.feedback.textContent = message || "";
    elements.feedback.hidden = !message;
  }

  async function api(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });

    if (response.status === 401) {
      localStorage.removeItem("edtspToken");
      localStorage.removeItem("edtspUser");
      sessionStorage.removeItem("edtspToken");
      sessionStorage.removeItem("edtspUser");
      window.location.href = "../login.html";
      throw new Error("Session expired.");
    }

    const data = await response.json();

    if (!response.ok || !data.success) {
      const error = new Error(
        data.message || "The request could not be completed.",
      );
      error.status = response.status;
      throw error;
    }

    return data;
  }

  // ---------- Ledger ----------

  function renderLedger() {
    const counts = state.applications.reduce(
      (total, application) => {
        if (["Submitted", "Under review"].includes(application.status)) {
          total.pending += 1;
        } else if (application.status === "Approved") {
          total.approved += 1;
        } else if (application.status === "Rejected") {
          total.rejected += 1;
        }

        return total;
      },
      { pending: 0, approved: 0, rejected: 0 },
    );

    elements.pending.textContent = String(counts.pending);
    elements.approved.textContent = String(counts.approved);
    elements.rejected.textContent = String(counts.rejected);

    const openBatches = state.programs.reduce(
      (total, program) =>
        total +
        program.batches.filter(
          (batch) =>
            batch.status === "Open" && batch.filledCount < batch.slotCapacity,
        ).length,
      0,
    );

    elements.openBatches.textContent = String(openBatches);
  }

  // ---------- Table ----------

  function filteredApplications() {
    const search = elements.search.value.trim().toLowerCase();
    const status = elements.status.value;

    return state.applications.filter((application) => {
      if (status !== "all" && application.status !== status) return false;

      if (!search) return true;

      const name =
        `${application.firstName} ${application.lastName}`.toLowerCase();

      return (
        name.includes(search) ||
        application.email.toLowerCase().includes(search)
      );
    });
  }

  function statusBadge(status) {
    const style = STATUS_STYLES[status] || STATUS_STYLES.Submitted;
    const badge = document.createElement("span");

    badge.className = `status-badge ${style.className}`;
    badge.textContent = style.label;

    return badge;
  }

  function renderTable() {
    const applications = filteredApplications();
    const seenApplications = readSeenApplications();

    elements.rows.innerHTML = "";

    if (!state.applications.length) {
      elements.empty.textContent = "No applications have been submitted yet.";
      elements.empty.hidden = false;
      elements.meta.textContent = "0 records";
      return;
    }

    elements.empty.hidden = applications.length > 0;
    elements.empty.textContent =
      "No applications match this status and search.";
    elements.meta.textContent = `${applications.length} of ${state.applications.length} records`;

    applications.forEach((application) => {
      const row = document.createElement("tr");

      row.dataset.applicationId = application._id;
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute(
        "aria-label",
        `Open application from ${application.firstName} ${application.lastName}`,
      );

      const applicantCell = document.createElement("td");
      const name = document.createElement("span");
      const email = document.createElement("span");

      name.className = "name";
      name.textContent = `${application.firstName} ${application.lastName}`;
      email.className = "sub";
      email.textContent = application.email;

      if (
        application.status === "Submitted" &&
        !seenApplications.has(application._id)
      ) {
        const dot = document.createElement("span");

        dot.className = "application-new-dot";
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "New application");
        dot.title = "New application";
        applicantCell.append(dot);
      }

      applicantCell.append(name, email);

      const programCell = document.createElement("td");
      programCell.textContent = [
        application.program ? application.program.name : "—",
        application.batch ? application.batch.label : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const submittedCell = document.createElement("td");
      submittedCell.textContent = formatDate(application.submittedAt);

      const statusCell = document.createElement("td");
      statusCell.append(statusBadge(application.status));

      row.append(applicantCell, programCell, submittedCell, statusCell);
      elements.rows.append(row);
    });
  }

  // ---------- Detail ----------

  function addFact(label, value) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const detail = document.createElement("dd");

    term.textContent = label;
    detail.textContent =
      value === undefined || value === null || value === ""
        ? "—"
        : String(value);

    row.append(term, detail);
    elements.detailFacts.append(row);
  }

  function resetDecisionForm(status) {
    elements.form.reset();
    elements.publicNote.value = "";
    elements.internalNote.value = "";
    elements.error.hidden = true;
    clearFieldErrors(elements.form);

    const decidable = ["Submitted", "Under review"].includes(status);

    elements.form.hidden = !decidable;
    elements.confirm.hidden = !decidable;
    elements.cancel.hidden = !decidable;

    if (!decidable) {
      elements.error.textContent =
        "This application has already been decided or withdrawn.";
      elements.error.hidden = false;
    }

    elements.confirm.textContent = "Approve application";
  }

  async function openApplication(id) {
    try {
      const data = await api(`/admin/applications/${id}`);

      state.selected = data.application;

      const application = data.application;

      elements.modalTitle.textContent = `${application.firstName} ${application.lastName}`;
      elements.modalSubtitle.textContent = `${application.email} · ${
        STATUS_STYLES[application.status]
          ? STATUS_STYLES[application.status].label
          : application.status
      }`;

      elements.detailFacts.innerHTML = "";

      addFact("Applicant", `${application.firstName} ${application.lastName}`);
      addFact("Email", application.email);
      addFact("Phone", application.phone);
      addFact("Address", application.address);
      addFact("Date of birth", formatDate(application.dateOfBirth));
      addFact("Sex", application.sex);
      addFact("Civil status", application.civilStatus);
      addFact("Highest education", application.highestEducation);
      addFact("School attended", application.schoolAttended);
      addFact("Emergency contact", application.emergencyContactName);
      addFact("Emergency phone", application.emergencyContactPhone);
      addFact("Relationship", application.emergencyContactRelationship);
      addFact("Program", application.program ? application.program.name : "—");
      addFact(
        "Batch",
        application.batch
          ? `${application.batch.label} · ${Math.max(
              application.batch.slotCapacity - application.batch.filledCount,
              0,
            )} slot(s) left`
          : "—",
      );
      addFact("Motivation", application.motivation || "Not provided");
      addFact("Submitted", formatDate(application.submittedAt));
      addFact(
        "Decided",
        application.decidedAt
          ? formatDate(application.decidedAt)
          : "Not decided",
      );
      addFact("Public message", application.publicNote || "None");
      addFact("Internal note", application.internalNote || "None");

      renderDocuments(application);

      elements.prior.innerHTML = "";
      elements.priorWrap.hidden = !data.previousApplications.length;

      data.previousApplications.forEach((previous) => {
        const row = document.createElement("div");
        const term = document.createElement("dt");
        const detail = document.createElement("dd");

        term.textContent = previous.program
          ? previous.program.name
          : "Application";
        detail.textContent = `${previous.status} · ${formatDate(previous.submittedAt)}`;

        row.append(term, detail);
        elements.prior.append(row);
      });

      resetDecisionForm(application.status);

      elements.modal.classList.add("show");
      document.body.classList.add("modal-open");

      elements.close.focus();
    } catch (error) {
      setFeedback(error.message || "Unable to load this application.");
    }
  }

  function closeModal() {
    elements.deleteModal.classList.remove("show");
    elements.modal.classList.remove("show");
    document.body.classList.remove("modal-open");
    state.selected = null;
  }

  // ---------- Decision ----------

  function currentDecision() {
    const checked = elements.form.querySelector(
      'input[name="decision"]:checked',
    );
    return checked ? checked.value : "Approved";
  }

  function updateDecisionLabel() {
    elements.confirm.textContent =
      currentDecision() === "Approved"
        ? "Approve application"
        : "Reject application";
  }

  async function submitDecision() {
    if (!state.selected) return;

    const decision = currentDecision();
    const publicNote = elements.publicNote.value.trim();

    setFieldError(elements.publicNote, "");

    if (decision === "Rejected" && !publicNote) {
      setFieldError(
        elements.publicNote,
        "Add a public message so the applicant knows why.",
      );
      elements.publicNote.focus();
      return;
    }

    elements.error.hidden = true;
    elements.confirm.disabled = true;
    elements.confirm.textContent = "Saving…";

    try {
      const data = await api(
        `/admin/applications/${state.selected._id}/decision`,
        {
          method: "POST",
          body: JSON.stringify({
            decision,
            publicNote,
            internalNote: elements.internalNote.value.trim(),
          }),
        },
      );

      closeModal();
      await loadData();

      setFeedback(
        data.mail && data.mail.sent
          ? `${data.message} The applicant was emailed.`
          : `${data.message} The decision email could not be sent; check the server log.`,
      );
    } catch (error) {
      elements.error.textContent =
        error.message || "Unable to record this decision.";
      elements.error.hidden = false;
    } finally {
      elements.confirm.disabled = false;
      updateDecisionLabel();
    }
  }

  // ---------- Delete ----------

  function openDeleteModal() {
    if (!state.selected) return;

    const application = state.selected;
    const name = `${application.firstName} ${application.lastName}`.trim();

    elements.deleteName.textContent = name || "this applicant";
    elements.deleteError.textContent = "";
    elements.deleteError.hidden = true;
    elements.confirmDelete.disabled = false;
    elements.confirmDelete.textContent = "Confirm Delete";

    elements.deleteModal.classList.add("show");
    elements.cancelDelete.focus();
  }

  function closeDeleteModal() {
    const wasOpen = elements.deleteModal.classList.contains("show");

    elements.deleteModal.classList.remove("show");

    if (wasOpen && elements.modal.classList.contains("show")) {
      elements.deleteBtn.focus();
    }
  }

  async function confirmDeleteApplication() {
    if (!state.selected) return;

    const application = state.selected;

    elements.deleteError.hidden = true;
    elements.confirmDelete.disabled = true;
    elements.confirmDelete.textContent = "Deleting…";

    try {
      const data = await api(`/admin/applications/${application._id}`, {
        method: "DELETE",
      });

      // Closing the detail view also dismisses the confirmation popup.
      closeModal();

      // Drop the row straight away, then resync the ledger and counts.
      state.applications = state.applications.filter(
        (item) => item._id !== application._id,
      );

      renderLedger();
      renderTable();
      setFeedback(data.message || "Application deleted.");

      try {
        await loadData();
      } catch {
        setFeedback(
          "Application deleted. Reload the page to refresh the remaining counts.",
        );
      }
    } catch (error) {
      elements.deleteError.textContent =
        error.message || "Unable to delete this application.";
      elements.deleteError.hidden = false;
    } finally {
      elements.confirmDelete.disabled = false;
      elements.confirmDelete.textContent = "Confirm Delete";
    }
  }

  // ---------- Export ----------

  async function exportCsv() {
    const params = new URLSearchParams();

    if (elements.status.value !== "all") {
      params.set("status", elements.status.value);
    }

    const search = elements.search.value.trim();

    if (search) {
      params.set("search", search);
    }

    elements.exportBtn.disabled = true;

    try {
      const response = await fetch(
        `${API_BASE}/admin/applications/export?${params.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (response.status === 401) {
        localStorage.removeItem("edtspToken");
        localStorage.removeItem("edtspUser");
        sessionStorage.removeItem("edtspToken");
        sessionStorage.removeItem("edtspUser");
        window.location.href = "../login.html";
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to export applications.");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.href = url;
      link.download = `applications-${new Date().toISOString().slice(0, 10)}.csv`;

      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setFeedback(error.message || "Unable to export applications.");
    } finally {
      elements.exportBtn.disabled = false;
    }
  }

  // ---------- Load ----------

  async function loadData() {
    const [applicationsData, programsData] = await Promise.all([
      api("/admin/applications"),
      api("/admin/programs"),
    ]);

    state.applications = applicationsData.applications || [];
    state.programs = programsData.programs || [];

    renderLedger();
    renderTable();
  }

  async function init() {
    try {
      await loadData();
    } catch (error) {
      elements.rows.innerHTML = "";
      elements.empty.textContent =
        error.message || "Unable to load applications.";
      elements.empty.hidden = false;
      elements.meta.textContent = "Unavailable";
    }
  }

  // ---------- Events ----------

  elements.search.addEventListener("input", renderTable);
  elements.status.addEventListener("change", renderTable);

  function openApplicationFromRow(row) {
    if (!row) return;

    row.querySelector(".application-new-dot")?.remove();
    markApplicationSeen(row.dataset.applicationId);
    openApplication(row.dataset.applicationId);
  }

  elements.rows.addEventListener("click", (event) => {
    if (event.target.closest("a, button, input, select, textarea")) return;

    openApplicationFromRow(event.target.closest("tr[data-application-id]"));
  });

  elements.rows.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;

    const row = event.target.closest("tr[data-application-id]");

    if (!row) return;

    event.preventDefault();
    openApplicationFromRow(row);
  });
  if (elements.exportBtn) {
    elements.exportBtn.addEventListener("click", exportCsv);
  }
  elements.confirm.addEventListener("click", submitDecision);
  elements.cancel.addEventListener("click", closeModal);
  elements.close.addEventListener("click", closeModal);
  elements.deleteBtn.addEventListener("click", openDeleteModal);
  elements.confirmDelete.addEventListener("click", confirmDeleteApplication);
  elements.cancelDelete.addEventListener("click", closeDeleteModal);
  elements.closeDelete.addEventListener("click", closeDeleteModal);

  elements.deleteModal.addEventListener("click", (event) => {
    if (event.target === elements.deleteModal) closeDeleteModal();
  });

  elements.form.addEventListener("change", (event) => {
    if (event.target.name === "decision") {
      updateDecisionLabel();
    }
  });

  elements.modal.addEventListener("click", (event) => {
    if (event.target === elements.modal) {
      closeModal();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    if (elements.deleteModal.classList.contains("show")) {
      closeDeleteModal();
      return;
    }

    if (elements.modal.classList.contains("show")) {
      closeModal();
    }
  });

  init();
});
