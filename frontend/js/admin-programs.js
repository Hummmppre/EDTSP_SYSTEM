// =============================
// EDTSP ADMIN — PROGRAMS AND BATCHES
// =============================

document.addEventListener("DOMContentLoaded", () => {
    const API_BASE = "http://localhost:5000/api";
    const token =
    localStorage.getItem("edtspToken") ||
    sessionStorage.getItem("edtspToken");

    if (!token) return;

    const state = {
        programs: [],
        editingProgramId: null,
        editingProgramVersion: null,
        editingProgramStartDate: null,
        batchProgramId: null,
        editingBatchId: null,
        editingBatchVersion: null,
        editingBatchIntake: null
    };

    const elements = {
        list: document.getElementById("programList"),
        feedback: document.getElementById("programFeedback"),
        programCount: document.getElementById("programCount"),
        openBatchCount: document.getElementById("openBatchCount"),
        totalSlots: document.getElementById("totalSlots"),
        slotsRemaining: document.getElementById("slotsRemaining"),
        newProgramBtn: document.getElementById("newProgramBtn"),
        programModal: document.getElementById("programModal"),
        programModalTitle: document.getElementById("programModalTitle"),
        programForm: document.getElementById("programForm"),
        programName: document.getElementById("programName"),
        programDescription: document.getElementById("programDescription"),
        programDuration: document.getElementById("programDuration"),
        programStartDate: document.getElementById("programStartDate"),
        programEligibility: document.getElementById("programEligibility"),
        programFee: document.getElementById("programFee"),
        programStatusField: document.getElementById("programStatusField"),
        programStatus: document.getElementById("programStatus"),
        firstBatchFields: document.getElementById("firstBatchFields"),
        firstBatchLabel: document.getElementById("firstBatchLabel"),
        firstBatchCapacity: document.getElementById("firstBatchCapacity"),
        firstBatchIntake: document.getElementById("firstBatchIntake"),
        programError: document.getElementById("programError"),
        refreshProgram: document.getElementById("refreshProgramRecord"),
        saveProgram: document.getElementById("saveProgram"),
        closeProgram: document.getElementById("closeProgramModal"),
        cancelProgram: document.getElementById("cancelProgram"),
        batchModal: document.getElementById("batchModal"),
        batchModalTitle: document.getElementById("batchModalTitle"),
        batchModalSubtitle: document.getElementById("batchModalSubtitle"),
        batchForm: document.getElementById("batchForm"),
        batchLabel: document.getElementById("batchLabel"),
        batchCapacity: document.getElementById("batchCapacity"),
        batchIntake: document.getElementById("batchIntake"),
        batchStatusField: document.getElementById("batchStatusField"),
        batchStatus: document.getElementById("batchStatus"),
        batchError: document.getElementById("batchError"),
        refreshBatch: document.getElementById("refreshBatchRecord"),
        saveBatch: document.getElementById("saveBatch"),
        deleteBatch: document.getElementById("deleteBatch"),
        closeBatch: document.getElementById("closeBatchModal"),
        cancelBatch: document.getElementById("cancelBatch")
    };

    function formatDate(value) {
        if (!value) return "";

        const date = new Date(value);

        if (Number.isNaN(date.getTime())) return "";

        return date.toLocaleDateString("en-PH", {
            year: "numeric",
            month: "short",
            day: "numeric"
        });
    }

    function formatMoney(value) {
        return `₱${Number(value || 0).toLocaleString("en-PH")}`;
    }

    function localDateKey(value) {
        if (!value) return "";

        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return "";

        const year = String(date.getFullYear()).padStart(4, "0");
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");

        return `${year}-${month}-${day}`;
    }

    function todayKey() {
        return localDateKey(new Date());
    }

    function visibilityFor(program) {
        if (program.status !== "Open") {
            return {
                label: "Hidden — program closed",
                className: "closed",
                note: "Reopen the program and one of its batches to accept applications."
            };
        }

        const openBatches = (program.batches || []).filter(
            batch => batch.status === "Open"
        );

        if (!openBatches.length) {
            return {
                label: "Hidden — no open batch",
                className: "closed",
                note: "Add an open batch so trainees can apply."
            };
        }

        const hasSpace = openBatches.some(
            batch => batch.filledCount < batch.slotCapacity
        );

        return hasSpace
            ? { label: "Accepting applications", className: "open", note: "" }
            : {
                label: "Listed — all batches full",
                className: "full",
                note: "Trainees can see this program but cannot choose a batch."
            };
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
                ...(options.headers || {})
            }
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
            const error = new Error(data.message || "The request could not be completed.");
            error.status = response.status;
            error.code = data.code;
            error.data = data;
            throw error;
        }

        return data;
    }

    // ---------- Rendering ----------

    function renderSummary() {
        const batches = state.programs.flatMap(program => program.batches);

        elements.programCount.textContent = String(state.programs.length);
        elements.openBatchCount.textContent = String(
            batches.filter(
                batch => batch.status === "Open" && batch.filledCount < batch.slotCapacity
            ).length
        );
        elements.totalSlots.textContent = String(
            batches.reduce((sum, batch) => sum + batch.slotCapacity, 0)
        );
        elements.slotsRemaining.textContent = String(
            batches.reduce(
                (sum, batch) => sum + Math.max(batch.slotCapacity - batch.filledCount, 0),
                0
            )
        );
    }

    function makeBadge(label, className) {
        const badge = document.createElement("span");

        badge.className = `status-badge ${className}`;
        badge.textContent = label;

        return badge;
    }

    function renderBatchRow(program, batch) {
        const row = document.createElement("li");
        row.className = "batch-row";

        const info = document.createElement("div");
        const label = document.createElement("strong");
        const meta = document.createElement("span");

        label.textContent = batch.label;
        meta.className = "batch-meta";
        meta.textContent = [
            batch.intakeDate ? `Intake ${formatDate(batch.intakeDate)}` : "No intake date",
            `${batch.filledCount} of ${batch.slotCapacity} filled`,
            `${Math.max(batch.slotCapacity - batch.filledCount, 0)} remaining`
        ].join(" · ");

        info.append(label, document.createElement("br"), meta);

        const actions = document.createElement("div");
        actions.className = "batch-actions";

        actions.append(
            makeBadge(
                batch.status,
                batch.status === "Open" ? "open" : "closed"
            )
        );

        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "row-action";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => openEditBatch(program, batch));
        actions.append(edit);

        row.append(info, actions);

        return row;
    }

    function renderProgram(program) {
        const panel = document.createElement("section");
        panel.className = "panel";

        const head = document.createElement("header");
        head.className = "panel__head";

        const title = document.createElement("h2");
        title.textContent = program.name;

        const visibility = visibilityFor(program);

        head.append(title, makeBadge(visibility.label, visibility.className));

        const body = document.createElement("div");
        body.className = "panel__body";

        const description = document.createElement("p");
        description.className = "field__hint";
        description.textContent = program.description;

        const facts = document.createElement("dl");
        facts.className = "facts";

        [
            ["Duration", program.duration || "To be announced"],
            [
                "Scheduled start",
                program.startDate ? formatDate(program.startDate) : "Not set"
            ],
            ["Training fee", formatMoney(program.fee)],
            ["Batches", String(program.batches.length)],
            [
                "Slots",
                `${program.slotsRemaining} remaining of ${program.totalSlots}`
            ]
        ].forEach(([label, value]) => {
            const row = document.createElement("div");
            const term = document.createElement("dt");
            const detail = document.createElement("dd");

            term.textContent = label;
            detail.textContent = value;

            row.append(term, detail);
            facts.append(row);
        });

        const batchList = document.createElement("ul");
        batchList.className = "batch-list";

        if (program.batches.length) {
            program.batches.forEach(batch => {
                batchList.append(renderBatchRow(program, batch));
            });
        } else {
            const empty = document.createElement("li");
            empty.className = "batch-meta";
            empty.textContent = "No batches yet. Applicants cannot choose this program until a batch is open.";
            batchList.append(empty);
        }

        const actions = document.createElement("div");
        actions.className = "batch-actions";

        const editProgram = document.createElement("button");
        editProgram.type = "button";
        editProgram.className = "btn btn--ghost";
        editProgram.textContent = "Edit program";
        editProgram.addEventListener("click", () => openEditProgram(program));

        const addBatch = document.createElement("button");
        addBatch.type = "button";
        addBatch.className = "btn btn--ghost";
        addBatch.textContent = "Add batch";
        addBatch.addEventListener("click", () => openNewBatch(program));

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "btn btn--ghost";
        deleteButton.textContent = "Delete program";
        deleteButton.addEventListener("click", async () => {
            if (!(await window.EDTSP.confirmDestructive({
                title: "Delete program?",
                message: `“${program.name}” and its empty batches will be permanently deleted. Programs with filled slots, applications, or payments cannot be deleted.`,
                action: "Delete program"
            }))) return;

            deleteButton.disabled = true;
            try {
                await api(`/admin/programs/${program._id}`, { method: "DELETE", body: JSON.stringify({ version: program.version }) });
                state.programs = state.programs.filter(item => item._id !== program._id);
                render();
            } catch (error) {
                window.alert(error.message);
                deleteButton.disabled = false;
            }
        });

        actions.append(editProgram, addBatch, deleteButton);

        body.append(description);

        if (visibility.note) {
            const note = document.createElement("p");
            note.className = "field__hint";
            note.textContent = visibility.note;
            body.append(note);
        }

        body.append(facts, batchList, actions);
        panel.append(head, body);

        return panel;
    }

    function render() {
        elements.list.innerHTML = "";

        if (!state.programs.length) {
            const panel = document.createElement("section");
            panel.className = "panel";
            const stateBlock = document.createElement("div");
            stateBlock.className = "state";

            const title = document.createElement("strong");
            title.textContent = "No programs yet";

            const text = document.createElement("p");
            text.textContent = "Create a program, then add at least one open batch before trainees can apply.";

            stateBlock.append(title, text);
            panel.append(stateBlock);
            elements.list.append(panel);

            return;
        }

        state.programs.forEach(program => {
            elements.list.append(renderProgram(program));
        });
    }

    // ---------- Program modal ----------

    function openProgramModal() {
        clearFieldErrors(elements.programForm);
        elements.programModal.classList.add("show");
        document.body.classList.add("modal-open");
        elements.programError.hidden = true;
        if (elements.refreshProgram) elements.refreshProgram.hidden = true;
        elements.programName.focus();
    }

    function closeProgramModal() {
        elements.programModal.classList.remove("show");
        document.body.classList.remove("modal-open");
        state.editingProgramId = null;
        state.editingProgramVersion = null;
        state.editingProgramStartDate = null;
    }

    function openNewProgram() {
        elements.programForm.reset();
        window.EdtspDateField.setValue(elements.programStartDate, "");
        state.editingProgramId = null;
        state.editingProgramVersion = null;
        state.editingProgramStartDate = null;
        elements.programModalTitle.textContent = "New program";
        elements.programStatusField.hidden = true;
        elements.firstBatchFields.hidden = false;
        elements.firstBatchLabel.value = "Batch 1";
        elements.firstBatchCapacity.value = "";
        window.EdtspDateField.setValue(elements.firstBatchIntake, "");
        elements.firstBatchIntake.min = todayKey();
        elements.programStartDate.min = todayKey();
        elements.saveProgram.textContent = "Create program & batch";
        openProgramModal();
    }

    function openEditProgram(program) {
        state.editingProgramId = program._id;
        state.editingProgramVersion = program.version;
        state.editingProgramStartDate = localDateKey(program.startDate);

        elements.programModalTitle.textContent = "Edit program";
        elements.programName.value = program.name;
        elements.programDescription.value = program.description;
        elements.programDuration.value = program.duration || "";

        elements.programStartDate.removeAttribute("min");
        window.EdtspDateField.setValue(elements.programStartDate, state.editingProgramStartDate);
        elements.programEligibility.value = program.eligibility || "";
        elements.programFee.value = program.fee;
        elements.programStatus.value = program.status;
        elements.programStatusField.hidden = false;
        elements.firstBatchFields.hidden = true;
        elements.firstBatchIntake.removeAttribute("min");
        elements.saveProgram.textContent = "Save program";

        openProgramModal();
    }

    async function saveProgram() {
        const isCreate = !state.editingProgramId;
        const name = elements.programName.value.trim();
        const description = elements.programDescription.value.trim();
        const duration = elements.programDuration.value.trim();
        const startDate = window.EdtspDateField.getValue(elements.programStartDate);
        const eligibility = elements.programEligibility.value.trim();
        const fee = Number(elements.programFee.value);
        const firstLabel = elements.firstBatchLabel.value.trim();
        const firstCapacity = Number(elements.firstBatchCapacity.value);
        const firstIntake = window.EdtspDateField.getValue(elements.firstBatchIntake);

        const showError = message => {
            elements.programError.textContent = message;
            elements.programError.hidden = false;
        };

        [
            elements.programName,
            elements.programDescription,
            elements.programStartDate,
            elements.programFee,
            elements.firstBatchLabel,
            elements.firstBatchCapacity,
            elements.firstBatchIntake
        ].forEach(field => setFieldError(field, ""));

        if (!name) {
            setFieldError(elements.programName, "Provide a program name.");
            elements.programName.focus();
            return;
        }

        if (!description) {
            setFieldError(
                elements.programDescription,
                "Provide a program description."
            );
            elements.programDescription.focus();
            return;
        }

        if (
            startDate &&
            startDate < todayKey() &&
            startDate !== state.editingProgramStartDate
        ) {
            setFieldError(
                elements.programStartDate,
                "Scheduled start date cannot be in the past."
            );
            elements.programStartDate.focus();
            return;
        }

        if (
            !elements.programFee.value.trim() ||
            !Number.isFinite(fee) ||
            fee < 0
        ) {
            setFieldError(elements.programFee, "Provide a valid training fee.");
            elements.programFee.focus();
            return;
        }

        if (isCreate) {
            if (!firstLabel) {
                setFieldError(elements.firstBatchLabel, "Provide a batch label.");
                elements.firstBatchLabel.focus();
                return;
            }

            if (!Number.isInteger(firstCapacity) || firstCapacity < 1) {
                setFieldError(
                    elements.firstBatchCapacity,
                    "Slot capacity must be a whole number of at least 1."
                );
                elements.firstBatchCapacity.focus();
                return;
            }

            if (firstIntake && firstIntake < todayKey()) {
                setFieldError(
                    elements.firstBatchIntake,
                    "Intake date cannot be in the past."
                );
                elements.firstBatchIntake.focus();
                return;
            }
        }

        const payload = {
            name,
            description,
            duration,
            eligibility,
            fee
        };

        if (isCreate || startDate !== state.editingProgramStartDate) {
            payload.startDate = startDate || null;
        }

        if (isCreate) {
            payload.firstBatch = {
                label: firstLabel,
                slotCapacity: firstCapacity,
                intakeDate: firstIntake || null
            };
        } else {
            payload.status = elements.programStatus.value;
            payload.version = state.editingProgramVersion;
        }

        elements.programError.hidden = true;
        if (elements.refreshProgram) elements.refreshProgram.hidden = true;
        elements.saveProgram.disabled = true;
        elements.saveProgram.textContent = "Saving…";

        try {
            if (isCreate) {
                await api("/admin/programs", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
            } else {
                await api(`/admin/programs/${state.editingProgramId}`, {
                    method: "PATCH",
                    body: JSON.stringify(payload)
                });
            }

            closeProgramModal();
            await loadPrograms();
            setFeedback(isCreate ? "Program and first batch saved." : "Program saved.");

        } catch (error) {
            showError(error.message || "Unable to save this program.");

            if (
                error.status === 409 &&
                error.code === "VERSION_CONFLICT" &&
                elements.refreshProgram
            ) {
                elements.refreshProgram.hidden = false;
            }
        } finally {
            elements.saveProgram.disabled = false;
            elements.saveProgram.textContent = isCreate ? "Create program & batch" : "Save program";
        }
    }

    // ---------- Batch modal ----------

    function openBatchModal() {
        clearFieldErrors(elements.batchForm);
        elements.batchModal.classList.add("show");
        document.body.classList.add("modal-open");
        elements.batchError.hidden = true;
        if (elements.refreshBatch) elements.refreshBatch.hidden = true;
        elements.batchLabel.focus();
    }

    function closeBatchModal() {
        elements.batchModal.classList.remove("show");
        document.body.classList.remove("modal-open");
        state.batchProgramId = null;
        state.editingBatchId = null;
        state.editingBatchVersion = null;
        state.editingBatchIntake = null;
    }

    function openNewBatch(program) {
        state.batchProgramId = program._id;
        state.editingBatchId = null;
        state.editingBatchVersion = null;
        state.editingBatchIntake = null;

        elements.batchForm.reset();
        window.EdtspDateField.setValue(elements.batchIntake, "");
        elements.batchModalTitle.textContent = "New batch";
        elements.batchModalSubtitle.textContent = program.name;
        elements.batchStatusField.hidden = true;
        elements.batchIntake.min = todayKey();
        elements.saveBatch.textContent = "Create batch";
        elements.deleteBatch.hidden = true;

        openBatchModal();
    }

    function openEditBatch(program, batch) {
        state.batchProgramId = program._id;
        state.editingBatchId = batch._id;
        state.editingBatchVersion = batch.version;
        state.editingBatchIntake = localDateKey(batch.intakeDate);

        elements.batchModalTitle.textContent = "Edit batch";
        elements.batchModalSubtitle.textContent = program.name;
        elements.batchLabel.value = batch.label;
        elements.batchCapacity.value = batch.slotCapacity;

        elements.batchIntake.removeAttribute("min");
        window.EdtspDateField.setValue(elements.batchIntake, state.editingBatchIntake);
        elements.batchStatus.value = batch.status;
        elements.batchStatusField.hidden = false;
        elements.saveBatch.textContent = "Save batch";
        elements.deleteBatch.hidden = false;

        openBatchModal();
    }

    async function saveBatch() {
        const label = elements.batchLabel.value.trim();
        const capacity = Number(elements.batchCapacity.value);

        [
            elements.batchLabel,
            elements.batchCapacity,
            elements.batchIntake
        ].forEach(field => setFieldError(field, ""));

        if (!label) {
            setFieldError(elements.batchLabel, "Provide a batch label.");
            elements.batchLabel.focus();
            return;
        }

        if (!Number.isInteger(capacity) || capacity < 1) {
            setFieldError(
                elements.batchCapacity,
                "Slot capacity must be a whole number of at least 1."
            );
            elements.batchCapacity.focus();
            return;
        }

        const intake = window.EdtspDateField.getValue(elements.batchIntake);

        if (intake && intake < todayKey() && intake !== state.editingBatchIntake) {
            setFieldError(
                elements.batchIntake,
                "Intake date cannot be in the past."
            );
            elements.batchIntake.focus();
            return;
        }

        const payload = {
            label,
            slotCapacity: capacity
        };

        if (!state.editingBatchId || intake !== state.editingBatchIntake) {
            payload.intakeDate = intake || null;
        }

        if (state.editingBatchId) {
            payload.status = elements.batchStatus.value;
            payload.version = state.editingBatchVersion;
        }

        elements.batchError.hidden = true;
        if (elements.refreshBatch) elements.refreshBatch.hidden = true;
        elements.saveBatch.disabled = true;

        try {
            const data = state.editingBatchId
                ? await api(`/admin/batches/${state.editingBatchId}`, {
                    method: "PATCH",
                    body: JSON.stringify(payload)
                })
                : await api(`/admin/programs/${state.batchProgramId}/batches`, {
                    method: "POST",
                    body: JSON.stringify(payload)
                });

            const feedback = data.message && data.message.includes("Reopen the program")
                ? data.message
                : "Batch saved.";

            closeBatchModal();
            await loadPrograms();
            setFeedback(feedback);

        } catch (error) {
            elements.batchError.textContent = error.message || "Unable to save this batch.";
            elements.batchError.hidden = false;

            if (
                error.status === 409 &&
                error.code === "VERSION_CONFLICT" &&
                elements.refreshBatch
            ) {
                elements.refreshBatch.hidden = false;
            }
        } finally {
            elements.saveBatch.disabled = false;
        }
    }

    // ---------- Load ----------

    async function loadPrograms() {
        const data = await api("/admin/programs");

        state.programs = data.programs || [];

        renderSummary();
        render();

        return state.programs;
    }

    // ---------- Version conflicts ----------

    async function refreshEditingProgram() {
        if (!state.editingProgramId) return;

        const programId = state.editingProgramId;
        const originalLabel = elements.refreshProgram
            ? elements.refreshProgram.textContent
            : "";

        if (elements.refreshProgram) {
            elements.refreshProgram.disabled = true;
            elements.refreshProgram.textContent = "Refreshing…";
        }

        try {
            const programs = await loadPrograms();
            const latest = programs.find(
                program => String(program._id) === String(programId)
            );

            if (latest) {
                openEditProgram(latest);
                setFeedback("Program refreshed with the latest changes.");
            } else {
                closeProgramModal();
                setFeedback("That program is no longer available.");
            }
        } finally {
            if (elements.refreshProgram) {
                elements.refreshProgram.disabled = false;
                elements.refreshProgram.textContent = originalLabel;
            }
        }
    }

    async function refreshEditingBatch() {
        if (!state.editingBatchId || !state.batchProgramId) return;

        const programId = state.batchProgramId;
        const batchId = state.editingBatchId;
        const originalLabel = elements.refreshBatch
            ? elements.refreshBatch.textContent
            : "";

        if (elements.refreshBatch) {
            elements.refreshBatch.disabled = true;
            elements.refreshBatch.textContent = "Refreshing…";
        }

        try {
            const programs = await loadPrograms();
            const program = programs.find(
                item => String(item._id) === String(programId)
            );
            const latest = program
                ? program.batches.find(
                    batch => String(batch._id) === String(batchId)
                )
                : null;

            if (latest) {
                openEditBatch(program, latest);
                setFeedback("Batch refreshed with the latest changes.");
            } else {
                closeBatchModal();
                setFeedback("That batch is no longer available.");
            }
        } finally {
            if (elements.refreshBatch) {
                elements.refreshBatch.disabled = false;
                elements.refreshBatch.textContent = originalLabel;
            }
        }
    }

    async function init() {
        try {
            await loadPrograms();
        } catch (error) {
            elements.list.innerHTML = "";
            setFeedback(error.message || "Unable to load programs.");
        }
    }

    // ---------- Events ----------

    elements.newProgramBtn.addEventListener("click", openNewProgram);
    elements.saveProgram.addEventListener("click", saveProgram);
    elements.closeProgram.addEventListener("click", closeProgramModal);
    elements.cancelProgram.addEventListener("click", closeProgramModal);
    if (elements.refreshProgram) {
        elements.refreshProgram.addEventListener("click", refreshEditingProgram);
    }

    elements.saveBatch.addEventListener("click", saveBatch);
    elements.deleteBatch.addEventListener("click", async () => {
        const id = state.editingBatchId;
        const version = state.editingBatchVersion;
        if (!id || !(await window.EDTSP.confirmDestructive({
            title: "Delete batch?",
            message: `“${elements.batchLabel.value}” will be permanently deleted. Only unused batches can be deleted.`,
            action: "Delete batch"
        }))) return;
        elements.batchError.hidden = true;
        elements.deleteBatch.disabled = true;
        elements.saveBatch.disabled = true;
        try {
            await api(`/admin/batches/${id}`, { method: "DELETE", body: JSON.stringify({ version }) });
            if (state.editingBatchId === id) closeBatchModal();
            state.programs.forEach(program => {
                program.batches = program.batches.filter(batch => batch._id !== id);
            });
            render();
        } catch (error) {
            if (state.editingBatchId === id) {
                elements.batchError.textContent = error.message;
                elements.batchError.hidden = false;
            }
        } finally {
            elements.deleteBatch.disabled = false;
            elements.saveBatch.disabled = false;
        }
    });
    if (elements.refreshBatch) {
        elements.refreshBatch.addEventListener("click", refreshEditingBatch);
    }
    elements.closeBatch.addEventListener("click", closeBatchModal);
    elements.cancelBatch.addEventListener("click", closeBatchModal);

    elements.programModal.addEventListener("click", event => {
        if (event.target === elements.programModal) closeProgramModal();
    });

    elements.batchModal.addEventListener("click", event => {
        if (event.target === elements.batchModal) closeBatchModal();
    });

    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;

        if (elements.programModal.classList.contains("show")) closeProgramModal();
        if (elements.batchModal.classList.contains("show")) closeBatchModal();
    });

    init();
});
