const COWS_API_URL = "http://localhost:5000/api/admin/cows";
// Only trainees enrolled in an active program may take on a cow.
const COW_TRAINEES_API_URL =
    "http://localhost:5000/api/admin/cows/eligible-trainees";

const HEALTH_BADGES = {
    Healthy: "completed",
    "Under Observation": "pending",
    "Under Treatment": "inactive"
};

document.addEventListener("DOMContentLoaded", () => {

    // Modal elements
    const cowModal = document.getElementById("cowModal");
    const activityModal = document.getElementById("activityModal");
    const activityStatusField = document.getElementById("activityStatusField");

    // Modal buttons
    const addCowBtn = document.getElementById("addCowBtn");
    const addActivityBtn = document.getElementById("addActivityBtn");

    const closeCowBtn = document.getElementById("closeCowModal");
    const cancelCowBtn = document.getElementById("cancelCow");

    const closeActivityBtn = document.getElementById("closeActivityModal");
    const cancelActivityBtn = document.getElementById("cancelActivity");

    // Forms
    const cowForm = document.getElementById("cowForm");
    const activityForm = document.getElementById("activityForm");
    const cowFormError = document.getElementById("cowFormError");
    const activityFormError = document.getElementById("activityFormError");
    const refreshCowRecord = document.getElementById("refreshCowRecord");
    const deleteCowBtn = document.getElementById("deleteCowBtn");
    const deleteCowModal = document.getElementById("deleteCowModal");
    const deleteCowName = document.getElementById("deleteCowName");
    const deleteCowError = document.getElementById("deleteCowError");
    const confirmDeleteCow = document.getElementById("confirmDeleteCow");
    const cancelDeleteCowBtn = document.getElementById("cancelDeleteCow");
    const closeDeleteCowBtn = document.getElementById("closeDeleteCowModal");
    const realtime = window.EDTSPRealtime;

    // Tables and states
    const cowTableBody = document.getElementById("cowTableBody");
    const activityTableBody = document.getElementById("activityTableBody");
    const cowEmpty = document.getElementById("cowEmpty");
    const activityEmpty = document.getElementById("activityEmpty");
    const feedback = document.getElementById("cowFeedback");
    let cows = [];
    let trainees = [];
    let activities = [];
    let editingCow = null;
    let editingActivity = null;
    let requestId;
    const excludedPairs = new Set();
    const pairCow = document.getElementById("pairCow");
    const pairChoices = document.getElementById("pairChoices");
    const details = document.getElementById("pairDetails");

    function showPairCount(count) {
        document.getElementById("pairCount").textContent = `${count} ${count === 1 ? 'activity' : 'activities'} to schedule`;
    }
    function reviewPairs() {
        const cowIds = new Set(checkedValues("activityCows"));
        const traineeIds = new Set(checkedValues("activityTrainees"));
        for (const key of excludedPairs) {
            const [cow, trainee] = key.split(":");
            if (!cowIds.has(cow) || !traineeIds.has(trainee)) excludedPairs.delete(key);
        }
        showPairCount(cowIds.size * (traineeIds.size || 1) - excludedPairs.size);
        details.hidden = !cowIds.size || !traineeIds.size;
        if (!details.open || details.hidden) return;
        const previous = pairCow.value;
        pairCow.replaceChildren(...cows.filter(c => cowIds.has(c.id)).map(c => new Option(`${c.name} (${c.cowId})`, c.id)));
        if (cowIds.has(previous)) pairCow.value = previous;
        pairChoices.replaceChildren();
        trainees.filter(t => traineeIds.has(t.userId)).forEach(t => appendChoice(pairChoices, {
            name: 'includedTrainee', value: t.userId, label: t.fullName,
            checked: !excludedPairs.has(`${pairCow.value}:${t.userId}`)
        }));
    }
    pairCow.addEventListener("change", reviewPairs);
    details.addEventListener("toggle", reviewPairs);
    pairChoices.addEventListener("change", ({ target }) => {
        const key = `${pairCow.value}:${target.value}`;
        if (target.checked) excludedPairs.delete(key); else excludedPairs.add(key);
        showPairCount(checkedValues("activityCows").length * checkedValues("activityTrainees").length - excludedPairs.size);
    });
    activityForm.addEventListener("change", ({ target }) => {
        if (!editingActivity && target.closest('#activityCowSelection, #activityTraineeSelection')) reviewPairs();
    });

    function authHeaders(extra = {}) {
        return {
            ...extra,
            Authorization: `Bearer ${
    localStorage.getItem("edtspToken") ||
    sessionStorage.getItem("edtspToken") ||
    ""
}`
        };
    }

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
        feedback.classList.toggle("is-error", isError);
    }

    function setFormError(element, message) {
        if (!element) return;

        element.textContent = message || "";
        element.hidden = !message;
    }

    function formatSchedule(value) {
        const schedule = new Date(value);

        if (Number.isNaN(schedule.getTime())) return "—";

        return schedule.toLocaleString("en-PH", {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit"
        });
    }

    async function fetchJson(url) {
        const response = await fetch(url, { headers: authHeaders() });

        if (response.status === 401) {
            const error = new Error("Your session has expired.");

            error.unauthorized = true;
            throw error;
        }

        const data = await response.json();

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Unable to load cow maintenance data.");
        }

        return data;
    }

    // ---------- Data ----------

    async function loadCows() {
        const data = await fetchJson(COWS_API_URL);

        cows = data.cows || [];

        renderSummary(data.summary || {});
        renderCows(cows);
        renderActivityCowChoices(checkedValues("activityCows"));

        return cows;
    }

    async function loadActivities() {
        const data = await fetchJson(`${COWS_API_URL}/activities`);

        activities = data.activities || [];

        renderActivities(activities);
        renderActivitySummary(data.summary || {});
    }

    async function loadTrainees() {
        const data = await fetchJson(COW_TRAINEES_API_URL);

        trainees = data.trainees || [];

        populateTraineeOptions();
    }

    async function loadMaintenance() {
        setFeedback("Loading cow maintenance data…");

        const results = await Promise.allSettled([
            loadCows(),
            loadActivities(),
            loadTrainees()
        ]);

        if (results.some(
            result => result.status === "rejected" &&
                result.reason &&
                result.reason.unauthorized
        )) {
            handleUnauthorized();
            return;
        }

        const failed = [];

        if (results[0].status === "rejected") {
            console.error("Cow records error:", results[0].reason);
            failed.push("cow records");
            renderSummary({});
            cows = [];
            renderCows([]);
        }

        if (results[1].status === "rejected") {
            console.error("Maintenance activities error:", results[1].reason);
            failed.push("activities");
            renderActivities([]);
            renderActivitySummary({});
        }

        if (results[2].status === "rejected") {
            console.error("Trainee list error:", results[2].reason);
            failed.push("trainees");
        }

        if (failed.length) {
            setFeedback(
                `Some cow maintenance data could not load: ${failed.join(", ")}.`,
                true
            );
            return;
        }

        setFeedback("");
    }

    // ---------- Summary ----------

    function renderSummary(summary) {
        const values = {
            totalCows: summary.total || 0,
            healthyCows: summary.healthy || 0
        };

        Object.entries(values).forEach(([id, value]) => {
            const element = document.getElementById(id);

            if (element) element.textContent = String(value);
        });
    }

    // The activity summary owns the pending and completed cards.
    function renderActivitySummary(summary) {
        const pending = document.getElementById("pendingActivities");
        const completed = document.getElementById("completedToday");

        if (pending) pending.textContent = String(summary.pending || 0);
        if (completed) completed.textContent = String(summary.completedToday || 0);
    }

    // ---------- Cow table ----------

    function buildCowRow(cow) {
        const row = document.createElement("tr");

        row.dataset.health = cow.healthStatus;

        const age = Number(cow.ageYears);
        const values = [
            { text: cow.cowId, className: "id" },
            { text: cow.name, className: "name" },
            { text: cow.breed },
            {
                text: `${age} ${age === 1 ? "year" : "years"}`
            },
            { text: cow.assignedTraineeName || "Unassigned" }
        ];

        values.forEach(({ text, className }) => {
            const cell = document.createElement("td");

            cell.textContent = text;

            if (className) cell.className = className;

            row.appendChild(cell);
        });

        const statusCell = document.createElement("td");
        const badge = document.createElement("span");

        badge.className =
            `status-badge ${HEALTH_BADGES[cow.healthStatus] || "pending"}`;
        badge.textContent = cow.healthStatus;

        statusCell.appendChild(badge);
        row.appendChild(statusCell);

        row.dataset.cowId = cow.id;
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.setAttribute("aria-label", `Edit cow ${cow.cowId} (${cow.name})`);

        return row;
    }

    function renderCows(list) {
        cowTableBody.replaceChildren();

        if (!list.length) {
            if (cowEmpty) cowEmpty.hidden = false;
            return;
        }

        if (cowEmpty) cowEmpty.hidden = true;

        list.forEach(cow => cowTableBody.appendChild(buildCowRow(cow)));

        // Reapply the active search/filter so newly rendered rows respect it.
        filterCows();
    }

    // The record itself is the trigger; the action column is gone.
    function openCowById(cowId) {
        const cow = cows.find(item => String(item.id) === String(cowId));

        if (cow) openEditCow(cow);
    }

    cowTableBody.addEventListener("click", event => {
        if (event.target.closest("a, button, input, select, textarea")) return;

        const row = event.target.closest("tr[data-cow-id]");

        if (row) openCowById(row.dataset.cowId);
    });

    cowTableBody.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const row = event.target.closest("tr[data-cow-id]");

        if (!row) return;

        event.preventDefault();
        openCowById(row.dataset.cowId);
    });

    // ---------- Activity table ----------

    function buildActivityRow(activity) {
        const row = document.createElement("tr");

        row.dataset.type = activity.type;
        row.dataset.status = activity.status;

        const values = [
            { text: activity.cowLabel, className: "name" },
            { text: activity.type },
            { text: activity.description },
            { text: formatSchedule(activity.scheduledFor) },
            { text: activity.assignedTraineeName || "Unassigned" }
        ];

        values.forEach(({ text, className }) => {
            const cell = document.createElement("td");

            cell.textContent = text;

            if (className) cell.className = className;

            row.appendChild(cell);
        });

        const calendarCell = document.createElement("td");

        if (activity.googleCalendarEventLink) {
            const link = document.createElement("a");

            link.href = activity.googleCalendarEventLink;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.className = "row-action";
            link.textContent = "Open event";

            calendarCell.appendChild(link);
        } else {
            calendarCell.textContent = "—";
        }

        row.appendChild(calendarCell);

        row.dataset.activityId = activity.id;
        row.tabIndex = 0;
        row.setAttribute("role", "button");
        row.setAttribute(
            "aria-label",
            `Edit ${activity.type} for ${activity.cowLabel}`
        );

        return row;
    }

    function renderActivities(list) {
        activityTableBody.replaceChildren();

        if (!list.length) {
            if (activityEmpty) activityEmpty.hidden = false;
            return;
        }

        if (activityEmpty) activityEmpty.hidden = true;

        list.forEach(activity =>
            activityTableBody.appendChild(buildActivityRow(activity))
        );

        filterActivities();
    }

    // The activity row is the trigger; status is edited inside the dialog.
    function openActivityById(activityId) {
        const activity = activities.find(
            item => String(item.id) === String(activityId)
        );

        if (activity) openEditActivity(activity);
    }

    activityTableBody.addEventListener("click", event => {
        if (event.target.closest("a, button, input, select, textarea")) return;

        const row = event.target.closest("tr[data-activity-id]");

        if (row) openActivityById(row.dataset.activityId);
    });

    activityTableBody.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const row = event.target.closest("tr[data-activity-id]");

        if (!row) return;

        event.preventDefault();
        openActivityById(row.dataset.activityId);
    });

    // ---------- Selects ----------

    function buildTraineeOptions(select, placeholder) {
        if (!select) return;

        const current = select.value;

        select.replaceChildren();

        const empty = document.createElement("option");

        empty.value = "";
        empty.textContent = placeholder;
        select.appendChild(empty);

        trainees.forEach(trainee => {
            const option = document.createElement("option");

            option.value = trainee.userId;
            option.textContent = trainee.traineeId
                ? `${trainee.fullName} (${trainee.traineeId})`
                : trainee.fullName;
            select.appendChild(option);
        });

        if (current && Array.from(select.options).some(
            option => option.value === current
        )) {
            select.value = current;
        }
    }

    function isAssignableTrainee(traineeId) {
        return trainees.some(trainee => trainee.userId === traineeId);
    }

    // An assignment can outlive a trainee's enrolment. Keep that trainee on
    // the record instead of silently dropping the value on the next save.
    function ensureTraineeOption(select, traineeId, traineeName) {
        if (!select || !traineeId) return;

        const exists = Array.from(select.options).some(
            option => option.value === traineeId
        );

        if (exists) return;

        const option = document.createElement("option");

        option.value = traineeId;
        option.textContent = `${traineeName || "Assigned trainee"} (not currently enrolled)`;
        select.appendChild(option);
    }

    function populateTraineeOptions() {
        buildTraineeOptions(
            document.getElementById("cowTrainee"),
            "Unassigned"
        );
    }

    function clearChoiceLabels(container, name) {
        container
            .querySelectorAll(`input[name="${name}"]`)
            .forEach(input => input.closest("label").remove());
    }

    function appendChoice(container, { name, value, label, checked }) {
        const wrapper = document.createElement("label");
        const checkbox = document.createElement("input");

        checkbox.type = "checkbox";
        checkbox.name = name;
        checkbox.value = value;
        checkbox.checked = Boolean(checked);

        wrapper.append(checkbox, ` ${label}`);
        container.appendChild(wrapper);
    }

    function syncSelectAll(selectAll, container, name) {
        if (!selectAll) return;

        const inputs = Array.from(
            container.querySelectorAll(`input[name="${name}"]`)
        );

        selectAll.disabled = !inputs.length;
        selectAll.checked =
            inputs.length > 0 && inputs.every(input => input.checked);
    }

    // One activity is written per ticked cow, so the same schedule can cover
    // every animal without opening the dialog again.
    function renderActivityCowChoices(selectedIds = []) {
        const container = document.getElementById("activityCowSelection");

        if (!container) return;

        clearChoiceLabels(container, "activityCows");

        const chosen = new Set(selectedIds.map(String));

        cows.forEach(cow => {
            appendChoice(container, {
                name: "activityCows",
                value: cow.id,
                label: `${cow.name} (${cow.cowId})`,
                checked: chosen.has(String(cow.id))
            });
        });

        syncSelectAll(
            document.getElementById("selectAllActivityCows"),
            container,
            "activityCows"
        );
    }

    function renderActivityTraineeChoices(selectedIds = [], extra = null) {
        const container = document.getElementById("activityTraineeSelection");

        if (!container) return;

        clearChoiceLabels(container, "activityTrainees");

        const chosen = new Set(selectedIds.map(String));
        const listed = new Set();

        trainees.forEach(trainee => {
            listed.add(String(trainee.userId));

            appendChoice(container, {
                name: "activityTrainees",
                value: trainee.userId,
                label: trainee.fullName,
                checked: chosen.has(String(trainee.userId))
            });
        });

        // An assignment can outlive a trainee's enrolment, so keep it visible
        // while that activity is being edited.
        if (extra && extra.id && !listed.has(String(extra.id))) {
            appendChoice(container, {
                name: "activityTrainees",
                value: extra.id,
                label: `${extra.name || "Assigned trainee"} (not currently enrolled)`,
                checked: chosen.has(String(extra.id))
            });
        }

        syncSelectAll(
            document.getElementById("selectAllActivityTrainees"),
            container,
            "activityTrainees"
        );
    }

    function checkedValues(name) {
        return Array.from(
            document.querySelectorAll(`input[name="${name}"]:checked`)
        ).map(input => input.value);
    }

    // ---------- Filters ----------

    const cowSearch = document.getElementById("cowSearch");
    const cowHealthFilter = document.getElementById("cowHealthFilter");

    function filterCows() {
        if (!cowTableBody) return;

        const search = cowSearch.value.trim().toLowerCase();
        const status = cowHealthFilter.value;

        Array.from(cowTableBody.rows).forEach(row => {
            const matchesSearch = row.textContent.toLowerCase().includes(search);
            const matchesStatus =
                status === "all" || row.dataset.health === status;

            row.style.display = matchesSearch && matchesStatus ? "" : "none";
        });
    }

    cowSearch.addEventListener("input", filterCows);
    cowHealthFilter.addEventListener("change", filterCows);

    const activitySearch = document.getElementById("activitySearch");
    const activityTypeFilter = document.getElementById("activityTypeFilter");
    const activityStatusFilter = document.getElementById("activityStatusFilter");

    function filterActivities() {
        if (!activityTableBody) return;

        const search = activitySearch.value.trim().toLowerCase();
        const type = activityTypeFilter.value;
        const status = activityStatusFilter.value;

        Array.from(activityTableBody.rows).forEach(row => {
            const matchesSearch = row.textContent.toLowerCase().includes(search);
            const matchesType = type === "all" || row.dataset.type === type;
            const matchesStatus =
                status === "all" || row.dataset.status === status;

            row.style.display =
                matchesSearch && matchesType && matchesStatus ? "" : "none";
        });
    }

    activitySearch.addEventListener("input", filterActivities);
    activityTypeFilter.addEventListener("change", filterActivities);
    activityStatusFilter.addEventListener("change", filterActivities);

    // ---------- Modals ----------

    function openModal(modal) {
        if (modal) modal.classList.add("show");
    }

    function closeModal(modal) {
        if (modal) modal.classList.remove("show");
    }

    function setCowModalMode(cow = null) {
        editingCow = cow;

        const title = document.getElementById("cowModalTitle");
        const subtitle = document.getElementById("cowModalSubtitle");
        const cowIdInput = document.getElementById("cowId");
        const submitButton = cowForm.querySelector('button[type="submit"]');

        if (title) {
            title.textContent = cow ? "Edit cow record" : "Add cow record";
        }

        if (subtitle) {
            subtitle.textContent = cow
                ? `Updating ${cow.cowId}.`
                : "Enter the animal's basic information.";
        }

        if (cowIdInput) cowIdInput.readOnly = Boolean(cow);

        if (submitButton) {
            submitButton.textContent = cow ? "Save changes" : "Save cow";
        }

        if (refreshCowRecord) refreshCowRecord.hidden = true;
        if (deleteCowBtn) deleteCowBtn.hidden = !cow;

        setFormError(cowFormError, "");
        setFormError(deleteCowError, "");
        clearFieldErrors(cowForm);
    }

    function openEditCow(cow) {
        setCowModalMode(cow);
        populateTraineeOptions();

        document.getElementById("cowId").value = cow.cowId;
        document.getElementById("cowName").value = cow.name;
        document.getElementById("cowBreed").value = cow.breed;
        document.getElementById("cowAge").value = cow.ageYears;

        const cowTraineeSelect = document.getElementById("cowTrainee");

        ensureTraineeOption(
            cowTraineeSelect,
            cow.assignedTraineeId,
            cow.assignedTraineeName
        );
        cowTraineeSelect.value = cow.assignedTraineeId || "";
        document.getElementById("cowHealth").value = cow.healthStatus;

        if (realtime) realtime.watch("cow", cow.id);

        openModal(cowModal);
    }

    function closeCowModal() {
        releaseDeleteCowPopup();
        closeModal(cowModal);
        editingCow = null;

        if (realtime) realtime.unwatch();
    }

    // The confirmation borrows the portal's focus trap while it is open so Tab
    // reaches Confirm Delete instead of cycling the form behind it.
    function releaseDeleteCowPopup() {
        if (!deleteCowModal) return;

        deleteCowModal.classList.remove("show");
        deleteCowModal.removeAttribute("data-portal-modal");
        cowModal.setAttribute("data-portal-modal", "");
    }

    function closeDeleteCowModal() {
        const wasOpen =
            deleteCowModal && deleteCowModal.classList.contains("show");

        releaseDeleteCowPopup();

        if (wasOpen && cowModal.classList.contains("show") && deleteCowBtn) {
            deleteCowBtn.focus();
        }
    }

    function openDeleteCowModal() {
        if (!editingCow || !deleteCowModal) return;

        if (deleteCowName) {
            deleteCowName.textContent =
                `${editingCow.name} (${editingCow.cowId})`;
        }

        setFormError(deleteCowError, "");

        if (confirmDeleteCow) {
            confirmDeleteCow.disabled = false;
            confirmDeleteCow.textContent = "Confirm Delete";
        }

        deleteCowModal.classList.add("show");
        cowModal.removeAttribute("data-portal-modal");
        deleteCowModal.setAttribute("data-portal-modal", "");

        if (cancelDeleteCowBtn) cancelDeleteCowBtn.focus();
    }

    async function confirmDeleteCowRecord() {
        if (!editingCow) return;

        const cow = editingCow;

        setFormError(deleteCowError, "");

        if (confirmDeleteCow) {
            confirmDeleteCow.disabled = true;
            confirmDeleteCow.textContent = "Deleting…";
        }

        try {
            const response = await fetch(
                `${COWS_API_URL}/${encodeURIComponent(cow.id)}`,
                {
                    method: "DELETE",
                    headers: authHeaders({
                        "Content-Type": "application/json"
                    }),
                    body: JSON.stringify({ version: cow.version })
                }
            );

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || "Unable to delete this cow record."
                );
            }

            closeCowModal();
            await loadCows();
            await loadActivities();
            setFeedback(data.message || "Cow record deleted.");

        } catch (error) {
            console.error("Delete cow error:", error);
            setFormError(
                deleteCowError,
                error.message || "Unable to delete this cow record."
            );

        } finally {
            if (confirmDeleteCow) {
                confirmDeleteCow.disabled = false;
                confirmDeleteCow.textContent = "Confirm Delete";
            }
        }
    }

    function setActivityModalMode(activity = null) {
        editingActivity = activity;
        document.getElementById("pairReview").hidden = Boolean(activity);
        excludedPairs.clear();
        if (!activity) requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
        details.open = false;

        const title = document.getElementById("activityModalTitle");
        const subtitle = document.getElementById("activityModalSubtitle");
        const submitButton = activityForm.querySelector('button[type="submit"]');

        if (title) {
            title.textContent = activity
                ? "Edit maintenance activity"
                : "Add maintenance activity";
        }

        if (subtitle) {
            subtitle.textContent = activity
                ? `Updating ${activity.type.toLowerCase()} for ${activity.cowLabel}.`
                : "Create a feeding, medication, or drinking schedule.";
        }

        if (activityStatusField) activityStatusField.hidden = !activity;

        // Editing writes back to a single record, so its fields stay single.
        [
            ["selectAllActivityCows", Boolean(activity)],
            ["selectAllActivityTrainees", Boolean(activity)]
        ].forEach(([id, hide]) => {
            const selectAll = document.getElementById(id);

            if (selectAll) selectAll.closest("label").hidden = hide;
        });

        if (submitButton) {
            submitButton.textContent = activity
                ? "Save changes"
                : "Save activity";
        }

        setFormError(activityFormError, "");
        clearFieldErrors(activityForm);
    }

    // The schedule is stored as an instant; the two inputs edit it in local
    // time so an untouched value is sent back unchanged.
    function dateKey(date) {
        return [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, "0"),
            String(date.getDate()).padStart(2, "0")
        ].join("-");
    }

    function timeKey(date) {
        return [
            String(date.getHours()).padStart(2, "0"),
            String(date.getMinutes()).padStart(2, "0")
        ].join(":");
    }

    function openEditActivity(activity) {
        setActivityModalMode(activity);

        renderActivityCowChoices([activity.cowRecordId].filter(Boolean));
        renderActivityTraineeChoices(
            [activity.assignedTraineeId].filter(Boolean),
            {
                id: activity.assignedTraineeId,
                name: activity.assignedTraineeName
            }
        );

        document.getElementById("activityType").value = activity.type;
        document.getElementById("activityDescription").value =
            activity.description || "";

        const statusSelect = document.getElementById("activityStatus");

        if (statusSelect) {
            statusSelect.value = activity.status || "Pending";
        }

        const dateInput = document.getElementById("activityDate");
        const timeInput = document.getElementById("activityTime");
        const scheduled = new Date(activity.scheduledFor);

        if (Number.isNaN(scheduled.getTime())) {
            window.EdtspDateField.setValue(dateInput, "");
            timeInput.value = "";
        } else {
            window.EdtspDateField.setValue(dateInput, dateKey(scheduled));
            timeInput.value = timeKey(scheduled);
        }

        openModal(activityModal);
    }

    function closeActivityModal() {
        closeModal(activityModal);
        editingActivity = null;
    }

    addCowBtn.addEventListener("click", () => {
        cowForm.reset();
        setCowModalMode(null);
        populateTraineeOptions();
        openModal(cowModal);
    });

    addActivityBtn.addEventListener("click", () => {
        activityForm.reset();
        window.EdtspDateField.setValue(
            document.getElementById("activityDate"),
            ""
        );
        setActivityModalMode(null);
        renderActivityCowChoices();
        renderActivityTraineeChoices();
        reviewPairs();
        openModal(activityModal);
    });

    closeCowBtn.addEventListener("click", closeCowModal);
    cancelCowBtn.addEventListener("click", closeCowModal);

    closeActivityBtn.addEventListener("click", closeActivityModal);
    cancelActivityBtn.addEventListener("click", closeActivityModal);

    cowModal.addEventListener("click", event => {
        if (event.target === cowModal) closeCowModal();
    });

    if (deleteCowBtn) {
        deleteCowBtn.addEventListener("click", openDeleteCowModal);
    }

    if (cancelDeleteCowBtn) {
        cancelDeleteCowBtn.addEventListener("click", closeDeleteCowModal);
    }

    if (closeDeleteCowBtn) {
        closeDeleteCowBtn.addEventListener("click", closeDeleteCowModal);
    }

    if (confirmDeleteCow) {
        confirmDeleteCow.addEventListener("click", confirmDeleteCowRecord);
    }

    if (deleteCowModal) {
        deleteCowModal.addEventListener("click", event => {
            if (event.target === deleteCowModal) closeDeleteCowModal();
        });
    }

    // Escape dismisses the confirmation first; portal.js would otherwise close
    // the edit dialog underneath it. This listener registers before portal.js.
    document.addEventListener("keydown", event => {
        if (event.key !== "Escape") return;
        if (!deleteCowModal || !deleteCowModal.classList.contains("show")) return;

        event.stopImmediatePropagation();
        closeDeleteCowModal();
    });

    activityModal.addEventListener("click", event => {
        if (event.target === activityModal) closeActivityModal();
    });

    // A 409 means another admin saved first. Reload and reopen this cow with
    // the stored values.
    async function refreshEditingCow() {
        if (!editingCow) return;

        const cowId = editingCow.id;
        const originalLabel = refreshCowRecord
            ? refreshCowRecord.textContent
            : "";

        if (refreshCowRecord) {
            refreshCowRecord.disabled = true;
            refreshCowRecord.textContent = "Refreshing…";
        }

        try {
            await loadCows();

            const latest = cows.find(cow => cow.id === cowId);

            if (latest) {
                openEditCow(latest);
                setFeedback("Cow record refreshed with the latest changes.");
            } else {
                closeCowModal();
                setFeedback("That cow record is no longer available.", true);
            }
        } finally {
            if (refreshCowRecord) {
                refreshCowRecord.disabled = false;
                refreshCowRecord.textContent = originalLabel;
            }
        }
    }

    if (refreshCowRecord) {
        refreshCowRecord.addEventListener("click", refreshEditingCow);
    }

    // Another administrator changed this cow. Keep the stale version so a save
    // still hits the 409 guard until the record is refreshed.
    if (realtime) {
        realtime.onRecordUpdated(payload => {
            if (
                !editingCow ||
                payload.resource !== "cow" ||
                String(payload.id) !== String(editingCow.id)
            ) {
                return;
            }

            setFormError(
                cowFormError,
                "This cow record was changed by another user. Refresh the record to see the latest details before saving."
            );

            if (refreshCowRecord) refreshCowRecord.hidden = false;
        });
    }

    const activityCowSelection = document.getElementById(
        "activityCowSelection"
    );
    const activityTraineeSelection = document.getElementById(
        "activityTraineeSelection"
    );

    // The two "Select all" boxes tick their whole list at once.
    [
        ["selectAllActivityCows", "activityCows"],
        ["selectAllActivityTrainees", "activityTrainees"]
    ].forEach(([selectAllId, name]) => {
        const selectAll = document.getElementById(selectAllId);

        if (!selectAll) return;

        selectAll.addEventListener("change", event => {
            document.querySelectorAll(`input[name="${name}"]`).forEach(input => {
                input.checked = event.target.checked;
            });
        });
    });

    [
        [activityCowSelection, "activityCows", "selectAllActivityCows"],
        [
            activityTraineeSelection,
            "activityTrainees",
            "selectAllActivityTrainees"
        ]
    ].forEach(([container, name, selectAllId]) => {
        if (!container) return;

        container.addEventListener("change", event => {
            if (event.target.name !== name) return;

            syncSelectAll(
                document.getElementById(selectAllId),
                container,
                name
            );

            if (!editingActivity || !event.target.checked) return;

            container
                .querySelectorAll(`input[name="${name}"]`)
                .forEach(input => {
                    if (input !== event.target) input.checked = false;
                });
        });
    });

    // ---------- Save cow ----------

    cowForm.addEventListener("submit", async event => {
        event.preventDefault();
        setFormError(cowFormError, "");

        const cowIdInput = document.getElementById("cowId");
        const cowNameInput = document.getElementById("cowName");
        const cowBreedInput = document.getElementById("cowBreed");
        const cowAgeInput = document.getElementById("cowAge");

        [cowIdInput, cowNameInput, cowBreedInput, cowAgeInput]
            .forEach(field => setFieldError(field, ""));

        if (!editingCow && !cowIdInput.value.trim()) {
            setFieldError(cowIdInput, "Enter a cow ID.");
            cowIdInput.focus();
            return;
        }

        if (!cowNameInput.value.trim()) {
            setFieldError(cowNameInput, "Enter a cow name.");
            cowNameInput.focus();
            return;
        }

        if (!cowBreedInput.value.trim()) {
            setFieldError(cowBreedInput, "Enter a breed.");
            cowBreedInput.focus();
            return;
        }

        if (!cowAgeInput.value.trim()) {
            setFieldError(cowAgeInput, "Enter the cow's age.");
            cowAgeInput.focus();
            return;
        }

        const ageYears = Number(cowAgeInput.value);

        if (!Number.isFinite(ageYears) || ageYears < 0) {
            setFieldError(cowAgeInput, "Age must be zero or more.");
            cowAgeInput.focus();
            return;
        }

        const cowTraineeSelect = document.getElementById("cowTrainee");
        const cowTraineeId = cowTraineeSelect.value;
        const keepsExistingAssignment =
            Boolean(editingCow) &&
            editingCow.assignedTraineeId === cowTraineeId;

        if (
            cowTraineeId &&
            !keepsExistingAssignment &&
            !isAssignableTrainee(cowTraineeId)
        ) {
            setFieldError(
                cowTraineeSelect,
                "Only trainees enrolled in an active program can be assigned."
            );
            cowTraineeSelect.focus();
            return;
        }

        const submitButton = cowForm.querySelector('button[type="submit"]');
        const originalLabel = submitButton ? submitButton.textContent : "";

        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = "Saving…";
        }

        const payload = {
            name: cowNameInput.value.trim(),
            breed: cowBreedInput.value.trim(),
            ageYears,
            assignedTrainee:
                document.getElementById("cowTrainee").value || null,
            healthStatus: document.getElementById("cowHealth").value
        };

        if (editingCow) {
            payload.version = editingCow.version;
        } else {
            payload.cowId = cowIdInput.value.trim();
        }

        try {
            const response = await fetch(
                editingCow
                    ? `${COWS_API_URL}/${encodeURIComponent(editingCow.id)}`
                    : COWS_API_URL,
                {
                    method: editingCow ? "PUT" : "POST",
                    headers: authHeaders({
                        "Content-Type": "application/json"
                    }),
                    body: JSON.stringify(payload)
                }
            );

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            const data = await response.json();

            if (
                response.status === 409 &&
                data.code === "VERSION_CONFLICT"
            ) {
                setFormError(cowFormError, data.message);
                if (refreshCowRecord) refreshCowRecord.hidden = false;
                return;
            }

            if (!response.ok || !data.success) {
                throw new Error(data.message || "Unable to save this cow record.");
            }

            cowForm.reset();
            setCowModalMode(null);
            closeCowModal();
            await loadCows();
            await loadActivities();
            setFeedback(data.message || "Cow record saved.");

        } catch (error) {
            console.error("Save cow error:", error);
            setFormError(
                cowFormError,
                error.message || "Unable to save this cow record."
            );

        } finally {
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = originalLabel;
            }
        }
    });

    // ---------- Save activity ----------

    activityForm.addEventListener("submit", async event => {
        event.preventDefault();
        setFormError(activityFormError, "");

        const cowChoices = document.getElementById("activityCowSelection");
        const traineeChoices = document.getElementById(
            "activityTraineeSelection"
        );
        const typeSelect = document.getElementById("activityType");
        const dateInput = document.getElementById("activityDate");
        const timeInput = document.getElementById("activityTime");
        const descriptionInput = document.getElementById("activityDescription");

        [
            cowChoices,
            typeSelect,
            dateInput,
            timeInput,
            traineeChoices,
            descriptionInput
        ].forEach(field => setFieldError(field, ""));

        const selectedCowIds = checkedValues("activityCows");

        if (!selectedCowIds.length) {
            setFieldError(cowChoices, "Select at least one cow.");
            return;
        }

        if (editingActivity && selectedCowIds.length > 1) {
            setFieldError(cowChoices, "An activity belongs to one cow.");
            return;
        }

        if (!typeSelect.value) {
            setFieldError(typeSelect, "Choose an activity type.");
            typeSelect.focus();
            return;
        }

        const activityDate = window.EdtspDateField.getValue(dateInput);
        if (!activityDate) {
            setFieldError(dateInput, "Choose a schedule date.");
            dateInput.focus();
            return;
        }

        if (!timeInput.value) {
            setFieldError(timeInput, "Choose a schedule time.");
            timeInput.focus();
            return;
        }

        const scheduledFor = new Date(`${activityDate}T${timeInput.value}`);

        if (Number.isNaN(scheduledFor.getTime())) {
            setFieldError(dateInput, "Enter a valid schedule date and time.");
            dateInput.focus();
            return;
        }

        const selectedTraineeIds = checkedValues("activityTrainees");

        if (editingActivity && selectedTraineeIds.length > 1) {
            setFieldError(
                traineeChoices,
                "An activity belongs to one trainee."
            );
            return;
        }

        if (
            !editingActivity &&
            selectedTraineeIds.some(id => !isAssignableTrainee(id))
        ) {
            setFieldError(
                traineeChoices,
                "Only trainees enrolled in an active program can be assigned."
            );
            return;
        }

        if (!editingActivity && selectedTraineeIds.length &&
            selectedCowIds.length * selectedTraineeIds.length === excludedPairs.size) {
            setFormError(activityFormError, "Include at least one assignment.");
            return;
        }

        if (!descriptionInput.value.trim()) {
            setFieldError(descriptionInput, "Describe the activity.");
            descriptionInput.focus();
            return;
        }

        const submitButton = activityForm.querySelector('button[type="submit"]');
        const originalLabel = submitButton ? submitButton.textContent : "";

        if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = "Saving…";
        }

        const statusSelect = document.getElementById("activityStatus");
        const payload = {
            type: typeSelect.value,
            description: descriptionInput.value.trim(),
            scheduledFor: scheduledFor.toISOString()
        };

        if (editingActivity) {
            payload.cowId = selectedCowIds[0];
            payload.assignedTrainee = selectedTraineeIds[0] || null;
            payload.version = editingActivity.version;
            payload.status = statusSelect
                ? statusSelect.value
                : editingActivity.status;
        } else {
            payload.selection = { requestId, cowIds: selectedCowIds, traineeIds: selectedTraineeIds,
                excludedPairs: [...excludedPairs].map(key => {
                    const [cowId, traineeId] = key.split(":");
                    return { cowId, traineeId };
                })
            };


        }

        try {
            const response = await fetch(
                editingActivity
                    ? `${COWS_API_URL}/activities/${encodeURIComponent(
                          editingActivity.id
                      )}`
                    : `${COWS_API_URL}/activities`,
                {
                    method: editingActivity ? "PUT" : "POST",
                    headers: authHeaders({
                        "Content-Type": "application/json"
                    }),
                    body: JSON.stringify(payload)
                }
            );

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            const data = await response.json();

            if (!response.ok || !data.success) {
                throw new Error(
                    data.message || "Unable to save this maintenance activity."
                );
            }

            activityForm.reset();
            window.EdtspDateField.setValue(dateInput, "");
            closeActivityModal();
            await loadActivities();

            if (data.calendarWarning) {
                setFeedback(data.calendarWarning, true);
            } else if (data.calendarSynced) {
                setFeedback(
                    data.count > 1
                        ? `${data.message} Each one was added to Google Calendar.`
                        : "Maintenance activity saved and added to Google Calendar."
                );
            } else {
                setFeedback(data.message || "Maintenance activity saved.");
            }

        } catch (error) {
            console.error("Save maintenance activity error:", error);
            setFormError(
                activityFormError,
                error.message || "Unable to save this maintenance activity."
            );

        } finally {
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.textContent = originalLabel;
            }
        }
    });

    // ---------- Boot ----------

    loadMaintenance();
});
