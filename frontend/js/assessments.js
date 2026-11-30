const ASSESSMENTS_API_URL = "http://localhost:5000/api/assessments/me";
const ASSESSMENTS_BASE_URL = "http://localhost:5000/api/assessments";

const STATUS_STYLES = {
    Pending: "pending",
    Completed: "completed",
    Graded: "completed"
};

let activeSubmissionAssessment = null;

document.addEventListener("DOMContentLoaded", () => {
    setupAssessmentDetailModal();
    setupSubmitAssessmentModal();
    loadAssessments();
});

async function loadAssessments() {
    const token =
    localStorage.getItem("edtspToken") ||
    sessionStorage.getItem("edtspToken");

    if (!token) {
        window.location.href = "../login.html";
        return;
    }

    const assessmentList = document.getElementById("assessmentList");

    try {
        const response = await fetch(ASSESSMENTS_API_URL, {
            method: "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            }
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.message || "Unable to load assessments.");
        }

        const assessments = Array.isArray(data.assessments) ? data.assessments : [];

        displayAssessmentSummary(assessments);
        displayAssessmentList(assessments);

    } catch (error) {
        console.error("Assessment loading error:", error);

        showAssessmentState(
            assessmentList,
            "Assessments unavailable",
            "We could not load your assessment records. Refresh the page to try again.",
            "alert"
        );
    }
}

function showAssessmentState(container, title, text, role) {
    const state = document.createElement("div");
    const heading = document.createElement("strong");
    const copy = document.createElement("p");

    state.className = "state";

    if (role) state.setAttribute("role", role);

    heading.textContent = title;
    copy.textContent = text;

    state.append(heading, copy);
    container.replaceChildren(state);
}

function attachmentMetaFor(assessment, kind) {
    return kind === "submission"
        ? assessment.submissionAttachment
        : assessment.attachment;
}

function publicAttachmentUrlFor(assessment, kind) {
    const meta = attachmentMetaFor(assessment, kind);
    const url = typeof meta?.url === "string" ? meta.url.trim() : "";
    return /^https?:\/\//i.test(url) ? url : "";
}

function attachmentUrlFor(assessment, kind) {
    const suffix = kind === "submission" ? "?kind=submission" : assessment.attachment?.fileId
        ? `?fileId=${encodeURIComponent(assessment.attachment.fileId)}` : "";
    return `${ASSESSMENTS_BASE_URL}/${assessment._id}/attachment${suffix}`;
}

async function viewAssessmentAttachment(assessment, button, kind = "brief") {
    // Public uploads open directly; older files still stream through the API.
    const publicUrl = publicAttachmentUrlFor(assessment, kind);

    if (publicUrl) {
        window.open(publicUrl, "_blank", "noopener");
        return;
    }

    const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

    if (!token) {
        window.location.href = "../login.html";
        return;
    }

    // Open the tab before awaiting the fetch so the click still counts as a
    // user gesture and the browser does not block the new tab.
    const viewer = window.open("", "_blank");
    const label = button.textContent;

    button.disabled = true;
    button.textContent = "Opening…";

    try {
        const response = await fetch(attachmentUrlFor(assessment, kind), {
            headers: { Authorization: `Bearer ${token}` }
        });

        if (!response.ok) {
            throw new Error("That attachment could not be opened.");
        }

        const url = URL.createObjectURL(await response.blob());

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
    } catch (error) {
        if (viewer && !viewer.closed) viewer.close();

        console.error("Assessment attachment error:", error);
        window.alert(
            error.message || "That attachment could not be opened."
        );
    } finally {
        button.disabled = false;
        button.textContent = label;
    }
}

async function downloadAssessmentAttachment(assessment, button, kind = "brief") {
    const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

    if (!token) {
        window.location.href = "../login.html";
        return;
    }

    const label = button.textContent;
    const attachmentMeta = attachmentMetaFor(assessment, kind);
    const publicUrl = publicAttachmentUrlFor(assessment, kind);

    button.disabled = true;
    button.textContent = "Preparing…";

    try {
        let blob = null;

        if (publicUrl) {
            try {
                const direct = await fetch(publicUrl);

                if (direct.ok) blob = await direct.blob();
            } catch (error) {
                // Fall back to the authenticated route below.
            }
        }

        if (!blob) {
            const response = await fetch(attachmentUrlFor(assessment, kind), {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (!response.ok) {
                throw new Error("That attachment could not be downloaded.");
            }

            blob = await response.blob();
        }

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download =
            (attachmentMeta && attachmentMeta.filename) ||
            "assessment-attachment";

        document.body.append(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    } catch (error) {
        console.error("Assessment attachment download error:", error);
        window.alert(
            error.message || "That attachment could not be downloaded."
        );
    } finally {
        button.disabled = false;
        button.textContent = label;
    }
}

function createAttachmentButtons(assessment, kind = "brief") {
    const attachmentMeta = attachmentMetaFor(assessment, kind);
    const viewButton = document.createElement("button");
    viewButton.type = "button";
    viewButton.className = "document-link";
    viewButton.textContent = attachmentMeta?.filename || "Open attachment";
    viewButton.title =
        (attachmentMeta && attachmentMeta.filename) || "Assessment attachment";
    viewButton.addEventListener("click", () =>
        viewAssessmentAttachment(assessment, viewButton, kind)
    );

    const downloadButton = document.createElement("button");
    downloadButton.type = "button";
    downloadButton.className = "document-link";
    downloadButton.textContent = "Download";
    downloadButton.addEventListener("click", () =>
        downloadAssessmentAttachment(assessment, downloadButton, kind)
    );

    return [viewButton, downloadButton];
}

function addDetailFact(list, label, value) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    const description = document.createElement("dd");

    term.textContent = label;
    description.textContent = value;

    row.append(term, description);
    list.append(row);
}

function setupAssessmentDetailModal() {
    const modal = document.getElementById("assessmentDetailModal");
    const closeButton = document.getElementById("closeAssessmentDetail");
    const dismissButton = document.getElementById("dismissAssessmentDetail");

    if (!modal) return;

    [closeButton, dismissButton].forEach(button => {
        if (button) {
            button.addEventListener("click", () =>
                modal.classList.remove("show")
            );
        }
    });
}

function showAssessmentFeedback(message) {
    const feedback = document.getElementById("assessmentFeedback");

    if (!feedback) return;

    feedback.textContent = message || "";
    feedback.hidden = !message;
}

function openSubmitAssessmentModal(assessment) {
    const modal = document.getElementById("submitAssessmentModal");
    const subtitle = document.getElementById("submitAssessmentSubtitle");
    const form = document.getElementById("submitAssessmentForm");
    const summary = document.getElementById("submissionAttachmentSummary");
    const errorEl = document.getElementById("submitAssessmentError");

    if (!modal || !form) return;

    activeSubmissionAssessment = { _id: assessment._id, version: assessment.version };
    form.reset();

    if (subtitle) {
        subtitle.textContent = assessment.assessmentTitle || "Untitled assessment";
    }

    if (summary) summary.textContent = "No file selected yet.";
    if (errorEl) {
        errorEl.textContent = "";
        errorEl.hidden = true;
    }

    modal.classList.add("show");
}

function setupSubmitAssessmentModal() {
    const modal = document.getElementById("submitAssessmentModal");
    const form = document.getElementById("submitAssessmentForm");
    const closeButton = document.getElementById("closeSubmitAssessment");
    const cancelButton = document.getElementById("cancelSubmitAssessment");
    const fileInput = document.getElementById("submissionAttachment");
    const summary = document.getElementById("submissionAttachmentSummary");
    const errorEl = document.getElementById("submitAssessmentError");
    const submitBtn = document.getElementById("confirmSubmitAssessment");

    if (!modal || !form) return;

    function closeModal() {
        modal.classList.remove("show");
        form.reset();
        activeSubmissionAssessment = null;
        if (summary) summary.textContent = "No file selected yet.";
        if (errorEl) {
            errorEl.textContent = "";
            errorEl.hidden = true;
        }
    }

    [closeButton, cancelButton].forEach(button => {
        if (button) button.addEventListener("click", closeModal);
    });

    if (fileInput && summary) {
        fileInput.addEventListener("change", () => {
            const file = fileInput.files[0];
            summary.textContent = file
                ? `${file.name} (${(file.size / 1024).toFixed(0)} KB)`
                : "No file selected yet.";
        });
    }

    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (!activeSubmissionAssessment) return;

        const notesInput = document.getElementById("submissionNotes");
        const notes = notesInput ? notesInput.value.trim() : "";
        const file = fileInput ? fileInput.files[0] : null;

        if (!notes && !file) {
            if (errorEl) {
                errorEl.textContent =
                    "Add your written answers or attach a file before submitting.";
                errorEl.hidden = false;
            }
            return;
        }

        const token =
            localStorage.getItem("edtspToken") ||
            sessionStorage.getItem("edtspToken");

        if (!token) {
            window.location.href = "../login.html";
            return;
        }

        if (errorEl) {
            errorEl.textContent = "";
            errorEl.hidden = true;
        }

        const originalText = submitBtn ? submitBtn.textContent : "Submit assessment";
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = "Submitting…";
        }

        try {
            const formData = new FormData();
            formData.append("submissionNotes", notes);
            formData.append("version", activeSubmissionAssessment.version);
            if (file) formData.append("attachment", file);

            const response = await fetch(
                `${ASSESSMENTS_BASE_URL}/${activeSubmissionAssessment._id}/submit`,
                {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}` },
                    body: formData
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || "Unable to submit assessment.");
            }

            closeModal();
            showAssessmentFeedback(
                data.message || "Assessment submitted for review."
            );
            await loadAssessments();
        } catch (error) {
            console.error("Assessment submission error:", error);
            if (errorEl) {
                errorEl.textContent =
                    error.message || "Unable to submit assessment.";
                errorEl.hidden = false;
            }
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
            }
        }
    });
}

function openAssessmentDetails(assessment) {
    const modal = document.getElementById("assessmentDetailModal");
    const title = document.getElementById("assessmentDetailTitle");
    const subtitle = document.getElementById("assessmentDetailSubtitle");
    const body = document.getElementById("assessmentDetailBody");

    if (!modal || !title || !subtitle || !body) return;

    title.textContent = assessment.assessmentTitle || "Untitled assessment";
    subtitle.textContent = assessment.status || "Pending";

    body.replaceChildren();
    const briefs = [assessment.attachment, ...(assessment.additionalAttachments || [])]
        .filter((file, index, files) => file?.fileId && files.findIndex(item => item?.fileId === file.fileId) === index);
    const split = briefs.length > 0 || Boolean(assessment.submissionAttachment?.fileId);
    modal.classList.toggle("assessment-detail--with-files", split);
    const main = document.createElement("div");
    const work = document.createElement("section");
    main.className = "assessment-detail__main";
    work.className = "assessment-detail__work";
    body.append(main);
    if (split) body.append(work);

    const facts = document.createElement("dl");
    facts.className = "facts";


    addDetailFact(facts, "Type", assessment.assessmentType || "Not specified");
    addDetailFact(facts, "Status", assessment.status || "Pending");
    addDetailFact(
        facts,
        "Assessment date",
        assessment.assessmentDate
            ? formatDate(assessment.assessmentDate)
            : "Not set"
    );
    addDetailFact(
        facts,
        "Due date",
        assessment.dueDate ? formatDate(assessment.dueDate) : "Not set"
    );
    if (assessment.submittedAt) {
        addDetailFact(facts, "Submitted", formatDate(assessment.submittedAt));
    }
    addDetailFact(
        facts,
        "Total score",
        assessment.totalScore !== null &&
            assessment.totalScore !== undefined
            ? String(assessment.totalScore)
            : "Not set"
    );

    if (assessment.score !== null && assessment.score !== undefined) {
        addDetailFact(
            facts,
            "Score",
            `${assessment.score} / ${assessment.totalScore}`
        );

        const total = Number(assessment.totalScore);

        if (Number.isFinite(total) && total > 0) {
            const percentage = (Number(assessment.score) / total) * 100;

            addDetailFact(
                facts,
                "Result",
                `${percentage.toFixed(1)}% · ${
                    percentage >= 75 ? "Passed" : "Needs Improvement"
                }`
            );
        }
    }

    main.append(facts);

    const instructions = assessment.instructions ?? (assessment.status !== "Graded" ? assessment.remarks : "");
    const feedback = assessment.status === "Graded" && assessment.remarks !== instructions ? assessment.remarks : "";
    for (const [label, text] of [["Instructions", instructions], ["Grading remarks", feedback]]) {
        if (!text) continue;
        const block = document.createElement("section");
        const heading = document.createElement("h3");
        const remarks = document.createElement("p");

        block.className = "assessment-detail__block";
        heading.textContent = label;
        remarks.className = "assessment-item__remarks";
        remarks.textContent = text;

        block.append(heading, remarks);
        main.append(block);
    }

    for (const attachment of briefs) {
        const block = document.createElement("section");
        const heading = document.createElement("h3");
        const actions = document.createElement("div");

        block.className = "assessment-detail__block";
        heading.textContent = "Attachment";

        actions.className = "document__actions";
        actions.append(...createAttachmentButtons({ ...assessment, attachment }));

        block.append(heading, actions);
        main.append(block);
    }

    {
        const block = document.createElement("section");
        const heading = document.createElement("h3");

        block.className = "assessment-detail__block";
        heading.textContent = "Your work";
        block.append(heading);

        if (assessment.submissionNotes) {
            const notes = document.createElement("p");
            notes.className = "assessment-item__remarks";
            notes.textContent = assessment.submissionNotes;
            block.append(notes);
        }

        if (assessment.submissionAttachment && assessment.submissionAttachment.fileId) {
            const actions = document.createElement("div");


            actions.className = "document__actions";
            actions.append(...createAttachmentButtons(assessment, "submission"));

            block.append(actions);
        }

        const status = document.createElement("p");
        status.textContent = assessment.status === "Graded" ? "Graded" : assessment.status === "Completed" ? "Turned in" : "Not submitted";
        heading.after(status);
        if ((assessment.status || "Pending") === "Pending") {
            const submit = document.createElement("button");
            submit.type = "button";
            submit.className = "btn btn--primary";
            submit.textContent = "Submit assessment";
            submit.addEventListener("click", () => {
                modal.classList.remove("show");
                openSubmitAssessmentModal(assessment);
            });
            block.append(submit);
        }
        (split ? work : main).append(block);
    }

    modal.classList.add("show");
}

function formatDate(value, options = {}) {
    if (!value) return "";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "";

    return date.toLocaleDateString("en-PH", {
        ...options,
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

// Display assessment summary
function displayAssessmentSummary(assessments) {
    const total = assessments.length;

    const completed = assessments.filter(
        item => ["Completed", "Graded"].includes(item.status)
    ).length;

    const pending = assessments.filter(
        item => item.status === "Pending"
    ).length;

    const gradedAssessments = assessments.filter(
        item =>
            item.status === "Graded" &&
            item.score !== null &&
            Number.isFinite(Number(item.score))
    );

    let average = 0;

    if (gradedAssessments.length > 0) {
        const totalPercentage = gradedAssessments.reduce(
            (sum, item) => {
                return sum + (Number(item.score) / item.totalScore) * 100;
            },
            0
        );

        average = totalPercentage / gradedAssessments.length;
    }

    document.getElementById("totalAssessments").textContent = total;
    document.getElementById("completedAssessments").textContent = completed;
    document.getElementById("pendingAssessments").textContent = pending;
    document.getElementById("averageScore").textContent =
        gradedAssessments.length ? `${average.toFixed(1)}/100` : "Not graded yet";
}

// Display individual assessment records
function displayAssessmentList(assessments) {
    const container = document.getElementById("assessmentList");

    if (assessments.length === 0) {
        showAssessmentState(
            container,
            "No assessments assigned",
            "When the training office assigns an assessment, it will appear here with its dates and result."
        );
        return;
    }

    container.replaceChildren();

    assessments.forEach(assessment => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "assessment-item assessment-list-card";
        item.addEventListener("click", () => openAssessmentDetails(assessment));

        const title = document.createElement("strong");
        title.textContent = assessment.assessmentTitle || "Untitled assessment";
        const status = document.createElement("span");
        status.className = `status-badge ${STATUS_STYLES[assessment.status] || "pending"}`;
        status.textContent = assessment.status || "Pending";
        const meta = document.createElement("span");
        meta.className = "assessment-list-card__meta";
        const due = assessment.dueDate ? formatDate(assessment.dueDate, { timeZone: "UTC" }) : "";
        const points = assessment.score != null ? `Score: ${assessment.score} / ${assessment.totalScore}`
            : `${assessment.totalScore} possible points`;
        meta.textContent = `${due ? `Due ${due}` : "No due date"} · ${points}`;
        const arrow = document.createElement("span");
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "›";
        item.append(title, status, meta, arrow);
        container.append(item);
    });
}
