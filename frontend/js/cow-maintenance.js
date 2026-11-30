const COW_MAINTENANCE_API_URL = "http://localhost:5000/api/trainee/cows";

document.addEventListener("DOMContentLoaded", () => {
    const byId = id => document.getElementById(id);
    const text = (id, value) => { byId(id).textContent = value; };
    const dateTime = value => value ? new Date(value).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "—";
    const node = (tag, value) => {
        const el = document.createElement(tag);
        el.textContent = value;
        return el;
    };

    function render({ cows = [], activities = [], summary = {} }) {
        const completed = summary.completedActivities || 0;
        const total = activities.length;
        text("assignedCows", cows.length);
        text("completedTasks", `${completed}/${total}`);
        text("pendingTasks", total - completed);
        text("animalStatus", summary.animalStatus || (cows.length ? "See below" : "—"));
        text("animalMeta", `${cows.length} assigned`);
        byId("animalList").replaceChildren(...cows.map(cow => {
            const card = byId("animalTemplate").content.cloneNode(true);
            for (const field of card.querySelectorAll("[data-field]")) {
                const value = cow[field.dataset.field];
                field.textContent = value === "" || value == null ? "—" : value;
            }
            return card;
        }));
        if (!cows.length) text("animalList", "No animals assigned to you.");
        text("todayMeta", `${completed} of ${total} done`);
        byId("careMeterFill").style.width = `${total ? Math.round(100 * completed / total) : 0}%`;
        text("careMeterNote", total ? `${completed} of ${total} assigned activities completed.` : "No activities assigned.");
        byId("careEmpty").hidden = total > 0;
        byId("careList").replaceChildren(...activities.map(activity => {
            const row = document.createElement("div");
            row.className = "care";
            row.dataset.activityId = activity.id;
            const details = document.createElement("div");
            details.append(node("strong", `${activity.type} · ${activity.cowLabel || "Animal unavailable"}`),
                node("p", activity.description), node("p", `Scheduled: ${dateTime(activity.scheduledFor)}`),
                node("p", `Assigned to: ${activity.assignedTraineeName || "You"}`));
            if (activity.status === "Completed") {
                details.append(node("p", `Completed: ${dateTime(activity.completedAt)}${activity.completedByName ? ` by ${activity.completedByName}` : ""}`));
            }
            const badge = node("span", activity.status);
            badge.className = `status-badge ${activity.status === "Completed" ? "completed" : "pending"}`;
            const mark = node("span", activity.status === "Completed" ? "✓" : "○");
            mark.className = "care__icon";
            mark.setAttribute("aria-hidden", "true");
            row.append(mark, details, badge);
            return row;
        }));
    }

    let generation = 0;
    async function refresh() {
        const mine = ++generation;
        const feedback = byId("cowFeedback");
        const token = localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");
        try {
            if (!token) { window.location.href = "../login.html"; return; }
            const response = await fetch(COW_MAINTENANCE_API_URL, {
                cache: "no-store", headers: { Authorization: `Bearer ${token}` }
            });
            if (mine !== generation) return;
            if (response.status === 401) {
                for (const storage of [localStorage, sessionStorage]) {
                    storage.removeItem("edtspToken"); storage.removeItem("edtspUser");
                }
                window.location.href = "../login.html";
                return;
            }
            const data = await response.json();
            if (mine !== generation) return;
            if (!response.ok || !data.success) throw new Error(data.message || "Unable to load maintenance records.");
            render(data);
            feedback.hidden = true;
        } catch (error) {
            if (mine !== generation) return;
            render({});
            feedback.textContent = error.message || "Unable to load maintenance records.";
            feedback.classList.add("is-error");
            feedback.hidden = false;
        }
    }
    byId("refreshCare").addEventListener("click", refresh);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
    window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
    window.setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    refresh();
});
