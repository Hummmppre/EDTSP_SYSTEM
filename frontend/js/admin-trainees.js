const TRAINEES_API_URL = "http://localhost:5000/api/admin/trainees";

document.addEventListener("DOMContentLoaded", () => {
    const tableBody = document.getElementById("traineeTableBody");

    if (!tableBody) return;

    const searchInput = document.getElementById("traineeSearch");
    const emptyState = document.getElementById("traineeEmpty");
    const countLabel = document.getElementById("traineeCount");
    const feedback = document.getElementById("traineeFeedback");

    const modal = document.getElementById("traineeModal");
    const modalSubtitle = document.getElementById("traineeModalSubtitle");
    const facts = document.getElementById("traineeFacts");
    const closeModalButton = document.getElementById("closeTraineeModal");
    const cancelModalButton = document.getElementById("cancelTraineeModal");
    const deleteButton = document.getElementById("deleteTrainee");
    const deleteModal = document.getElementById("deleteTraineeModal");
    const deleteName = document.getElementById("deleteTraineeName");
    const deleteError = document.getElementById("deleteTraineeError");
    const confirmDeleteButton = document.getElementById("confirmDeleteTrainee");
    const cancelDeleteButton = document.getElementById("cancelDeleteTrainee");
    const closeDeleteModalButton = document.getElementById(
        "closeDeleteTraineeModal"
    );

    const traineesById = new Map();
    let openTrainee = null;

    const authHeaders = () => ({
        Authorization: `Bearer ${
    localStorage.getItem("edtspToken") ||
    sessionStorage.getItem("edtspToken") ||
    ""  
}`
    });

    function handleUnauthorized() {
        localStorage.removeItem("edtspToken");
        localStorage.removeItem("edtspUser");
        sessionStorage.removeItem("edtspToken");
        sessionStorage.removeItem("edtspUser");
        window.location.href = "../login.html";
    }

    function setFeedback(message, isError = false) {
        if (!feedback) return;

        feedback.textContent = message || "";
        feedback.hidden = !message;
        feedback.classList.toggle("is-error", Boolean(message && isError));
    }

    function formatDate(value) {
        if (!value) return "—";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) return "—";

        return date.toLocaleDateString("en-US", {
            month: "short",
            day: "2-digit",
            year: "numeric"
        });
    }

    function setText(id, value) {
        const element = document.getElementById(id);

        if (element) element.textContent = value;
    }

    function buildRow(trainee) {
        const row = document.createElement("tr");

        row.dataset.userId = trainee.userId;
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.setAttribute(
            "aria-label",
            `View details for ${trainee.fullName}`
        );
        row.dataset.search = [
            trainee.traineeId,
            trainee.fullName,
            trainee.email,
            trainee.programName
        ].filter(Boolean).join(" ").toLowerCase();

        const idCell = document.createElement("td");

        idCell.className = "id";
        idCell.textContent = trainee.traineeId || "Not issued";
        row.appendChild(idCell);

        const nameCell = document.createElement("td");

        nameCell.className = "name";
        nameCell.textContent = trainee.fullName;
        row.appendChild(nameCell);

        const emailCell = document.createElement("td");

        emailCell.textContent = trainee.email;
        row.appendChild(emailCell);

        const programCell = document.createElement("td");

        programCell.textContent = trainee.programName || "—";

        if (trainee.batchLabel) {
            const batch = document.createElement("small");

            batch.className = "field-note";
            batch.textContent = `Batch ${trainee.batchLabel}`;
            programCell.appendChild(batch);
        }

        row.appendChild(programCell);

        return row;
    }

    function renderSummary(summary = {}) {
        setText("totalTrainees", String(summary.total || 0));
        setText("activeTrainees", String(summary.ongoing || 0));
        setText("pendingTrainees", String(summary.pending || 0));
        setText("completedTrainees", String(summary.completed || 0));
    }

    function renderRows(trainees) {
        traineesById.clear();
        tableBody.innerHTML = "";

        trainees.forEach(trainee => {
            traineesById.set(trainee.userId, trainee);
            tableBody.appendChild(buildRow(trainee));
        });

        if (countLabel) {
            const count = trainees.length;

            countLabel.textContent = `${count} record${count === 1 ? "" : "s"}`;
        }

        filterRows();
    }

    function filterRows() {
        const search = (searchInput ? searchInput.value : "").trim().toLowerCase();
        let visible = 0;

        Array.from(tableBody.rows).forEach(row => {
            const show = !search || row.dataset.search.includes(search);

            row.style.display = show ? "" : "none";

            if (show) visible += 1;
        });

        if (emptyState) {
            emptyState.textContent = traineesById.size === 0
                ? "No trainees registered yet."
                : "No trainees match this search.";
            emptyState.hidden = visible !== 0;
        }
    }

    function addFact(label, value) {
        const wrapper = document.createElement("div");
        const term = document.createElement("dt");
        const description = document.createElement("dd");

        term.textContent = label;
        description.textContent = value;
        wrapper.appendChild(term);
        wrapper.appendChild(description);
        facts.appendChild(wrapper);
    }

    function openModal(trainee) {
        openTrainee = trainee;

        modalSubtitle.textContent = trainee.fullName;
        facts.innerHTML = "";

        addFact("Trainee ID", trainee.traineeId || "Not issued");
        addFact("Email", trainee.email);
        addFact("Phone", trainee.phone || "—");
        addFact("Address", trainee.address || "—");
        addFact("Program", trainee.programName || "Not enrolled yet");
        addFact("Batch", trainee.batchLabel || "—");
        addFact("Enrolment status", trainee.enrollmentStatus || "Pending");
        addFact(
            "Account access",
            (trainee.accountStatus || "active") === "active"
                ? "Active"
                : "Inactive"
        );
        addFact("Approved", formatDate(trainee.approvedAt));
        addFact("Member since", formatDate(trainee.createdAt));

        modal.classList.add("show");
    }

    // The confirmation popup borrows the portal's focus trap while it is
    // open, so Tab reaches Confirm Delete instead of cycling the form behind.
    function releaseDeletePopup() {
        deleteModal.classList.remove("show");
        deleteModal.removeAttribute("data-portal-modal");
        modal.setAttribute("data-portal-modal", "");
    }

    function closeModal() {
        // Closing the record also dismisses the confirmation popup.
        releaseDeletePopup();
        modal.classList.remove("show");
        openTrainee = null;
    }

    function openDeleteModal() {
        if (!openTrainee) return;

        deleteName.textContent = openTrainee.fullName;
        deleteError.textContent = "";
        deleteError.hidden = true;
        confirmDeleteButton.disabled = false;
        confirmDeleteButton.textContent = "Confirm Delete";

        deleteModal.classList.add("show");
        modal.removeAttribute("data-portal-modal");
        deleteModal.setAttribute("data-portal-modal", "");
        cancelDeleteButton.focus();
    }

    function closeDeleteModal() {
        const wasOpen = deleteModal.classList.contains("show");

        releaseDeletePopup();

        if (wasOpen && modal.classList.contains("show")) {
            deleteButton.focus();
        }
    }

    function removeTraineeRow(userId) {
        const row = Array.from(tableBody.rows).find(
            item => item.dataset.userId === userId
        );

        if (row) row.remove();

        traineesById.delete(userId);

        if (countLabel) {
            const count = traineesById.size;

            countLabel.textContent = `${count} record${count === 1 ? "" : "s"}`;
        }

        filterRows();
    }

    async function deleteTrainee() {
        if (!openTrainee) return;

        const userId = openTrainee.userId;

        deleteError.hidden = true;
        confirmDeleteButton.disabled = true;
        confirmDeleteButton.textContent = "Deleting…";

        try {
            const response = await fetch(`${TRAINEES_API_URL}/${userId}`, {
                method: "DELETE",
                headers: { ...authHeaders(), "Content-Type": "application/json" },
                body: JSON.stringify({ version: openTrainee.version })
            });

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(data.message || "Unable to delete this trainee.");
            }

            closeModal();

            // Drop the row straight away, then resync the summary counts.
            removeTraineeRow(userId);
            setFeedback(data.message || "Trainee record deleted.");

            try {
                await loadTrainees();
            } catch {
                setFeedback(
                    "Trainee deleted. Reload the page to refresh the remaining counts."
                );
            }

        } catch (error) {
            console.error("Trainee delete error:", error);

            deleteError.textContent =
                error.message || "Unable to delete this trainee.";
            deleteError.hidden = false;

        } finally {
            confirmDeleteButton.disabled = false;
            confirmDeleteButton.textContent = "Confirm Delete";
        }
    }

    async function loadTrainees() {
        try {
            const response = await fetch(TRAINEES_API_URL, {
                headers: authHeaders()
            });

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(data.message || "Unable to load trainees.");
            }

            renderSummary(data.summary);
            renderRows(data.trainees || []);

            return data.trainees || [];

        } catch (error) {
            console.error("Trainee load error:", error);

            renderSummary({});
            renderRows([]);
            setFeedback(
                error.message || "Unable to load trainees. Please try again.",
                true
            );

            return null;
        }
    }

    if (searchInput) searchInput.addEventListener("input", filterRows);

    tableBody.addEventListener("click", event => {
        if (event.target.closest("a, button, input, select, textarea")) return;

        const row = event.target.closest("tr[data-user-id]");

        if (!row) return;

        const trainee = traineesById.get(row.dataset.userId);

        if (trainee) openModal(trainee);
    });

    tableBody.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const row = event.target.closest("tr[data-user-id]");

        if (!row) return;

        event.preventDefault();

        const trainee = traineesById.get(row.dataset.userId);

        if (trainee) openModal(trainee);
    });

    if (closeModalButton) closeModalButton.addEventListener("click", closeModal);
    if (cancelModalButton) cancelModalButton.addEventListener("click", closeModal);
    if (deleteButton) deleteButton.addEventListener("click", openDeleteModal);
    if (confirmDeleteButton) confirmDeleteButton.addEventListener("click", deleteTrainee);
    if (cancelDeleteButton) cancelDeleteButton.addEventListener("click", closeDeleteModal);
    if (closeDeleteModalButton) {
        closeDeleteModalButton.addEventListener("click", closeDeleteModal);
    }

    if (modal) {
        modal.addEventListener("click", event => {
            if (event.target === modal) closeModal();
        });
    }

    if (deleteModal) {
        deleteModal.addEventListener("click", event => {
            if (event.target === deleteModal) closeDeleteModal();
        });
    }

    // The record dialog is a portal modal, so its own Escape handler would
    // close it behind the confirmation. Handle both here and keep the two
    // popups in step.
    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        if (deleteModal.classList.contains("show")) {
            event.stopImmediatePropagation();
            closeDeleteModal();
            return;
        }

        if (modal.classList.contains("show")) {
            event.stopImmediatePropagation();
            closeModal();
        }
    });

    loadTrainees();
});
