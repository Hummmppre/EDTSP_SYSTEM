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

function attachmentUrlFor(assessment, kind) {
    const suffix = kind === "submission" ? "?kind=submission" : "";
    return `${ASSESSMENTS_BASE_URL}/${assessment._id}/attachment${suffix}`;
}

async function viewAssessmentAttachment(assessment, button, kind = "brief") {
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

    button.disabled = true;
    button.textContent = "Preparing…";

    try {
        const response = await fetch(attachmentUrlFor(assessment, kind), {
            headers: { Authorization: `Bearer ${token}` }
        });

        if (!response.ok) {
            throw new Error("That attachment could not be downloaded.");
        }

        const url = URL.createObjectURL(await response.blob());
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
    viewButton.textContent = "View file";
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

    activeSubmissionAssessment = assessment;
    form.reset();

    if (subtitle) {
        subtitle.textContent = [
            assessment.assessmentTitle || "Untitled assessment",
            assessment.subject
        ]
            .filter(Boolean)
            .join(" · ");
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
    subtitle.textContent = [assessment.subject, assessment.status]
        .filter(Boolean)
        .join(" · ");

    body.replaceChildren();

    const facts = document.createElement("dl");
    facts.className = "facts";

    addDetailFact(facts, "Subject", assessment.subject || "Not specified");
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

    body.append(facts);

    if (assessment.remarks) {
        const block = document.createElement("section");
        const heading = document.createElement("h3");
        const remarks = document.createElement("p");

        block.className = "assessment-detail__block";
        heading.textContent = "Instructions or remarks";
        remarks.className = "assessment-item__remarks";
        remarks.textContent = assessment.remarks;

        block.append(heading, remarks);
        body.append(block);
    }

    if (assessment.attachment && assessment.attachment.fileId) {
        const block = document.createElement("section");
        const heading = document.createElement("h3");
        const filename = document.createElement("p");
        const actions = document.createElement("div");

        block.className = "assessment-detail__block";
        heading.textContent = "Attachment";
        filename.className = "assessment-detail__filename";
        filename.textContent =
            assessment.attachment.filename || "Assessment attachment";
        actions.className = "document__actions";
        actions.append(...createAttachmentButtons(assessment));

        block.append(heading, filename, actions);
        body.append(block);
    }

    if (
        assessment.submissionNotes ||
        (assessment.submissionAttachment && assessment.submissionAttachment.fileId)
    ) {
        const block = document.createElement("section");
        const heading = document.createElement("h3");

        block.className = "assessment-detail__block";
        heading.textContent = "Your submission";
        block.append(heading);

        if (assessment.submissionNotes) {
            const notes = document.createElement("p");
            notes.className = "assessment-item__remarks";
            notes.textContent = assessment.submissionNotes;
            block.append(notes);
        }

        if (assessment.submissionAttachment && assessment.submissionAttachment.fileId) {
            const filename = document.createElement("p");
            const actions = document.createElement("div");

            filename.className = "assessment-detail__filename";
            filename.textContent =
                assessment.submissionAttachment.filename || "Submitted attachment";
            actions.className = "document__actions";
            actions.append(...createAttachmentButtons(assessment, "submission"));

            block.append(filename, actions);
        }

        body.append(block);
    }

    modal.classList.add("show");
}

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
        `${average.toFixed(1)}/100`;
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
        const item = document.createElement("article");
        item.className = "assessment-item";

        const top = document.createElement("div");
        top.className = "assessment-item__top";

        const identity = document.createElement("div");

        const title = document.createElement("strong");
        title.textContent = assessment.assessmentTitle || "Untitled assessment";

        const subject = document.createElement("p");
        subject.className = "assessment-item__subject";
        subject.textContent = assessment.subject || "No subject recorded";

        identity.append(title, subject);

        const status = document.createElement("span");
        status.className = `status-badge ${STATUS_STYLES[assessment.status] || "pending"}`;
        status.textContent = assessment.status || "Pending";

        top.append(identity, status);

       const details = document.createElement("div");
details.className = "assessment-item__meta";

const type = document.createElement("p");
type.textContent = `Type: ${assessment.assessmentType || "Not specified"}`;

const date = document.createElement("p");
date.textContent = assessment.assessmentDate
    ? `Assessment date: ${formatDate(assessment.assessmentDate)}`
    : "Assessment date: Not set";

const dueDate = document.createElement("p");
dueDate.textContent = assessment.dueDate
    ? `Due date: ${formatDate(assessment.dueDate)}`
    : "Due date: Not set";

details.append(type, date, dueDate);

const actions = document.createElement("div");
actions.className = "assessment-item__actions";

if (assessment.status === "Pending") {
    const submitButton = document.createElement("button");
    submitButton.type = "button";
    submitButton.className = "btn btn--primary btn--sm";
    submitButton.textContent = "Submit assessment";
    submitButton.addEventListener("click", () =>
        openSubmitAssessmentModal(assessment)
    );
    actions.append(submitButton);
}

const detailsButton = document.createElement("button");
detailsButton.type = "button";
detailsButton.className = "row-action";
detailsButton.textContent = "View details";
detailsButton.addEventListener("click", () =>
    openAssessmentDetails(assessment)
);

actions.append(detailsButton);

if (assessment.attachment && assessment.attachment.fileId) {
    actions.append(...createAttachmentButtons(assessment));
}

if (assessment.submittedAt) {
    const submittedNote = document.createElement("p");
    submittedNote.className = "assessment-item__remarks";
    submittedNote.textContent = `Submitted on ${formatDate(assessment.submittedAt)}`;
    details.append(submittedNote);
}

item.append(top, details, actions);

        if (
    assessment.status === "Graded" &&
    assessment.score !== null &&
    assessment.score !== undefined
) {
    const result = document.createElement("div");
    result.className = "assessment-item__result";

    const percentage =
        (Number(assessment.score) / Number(assessment.totalScore)) * 100;

    const score = document.createElement("span");
    score.className = "assessment-item__score";
    score.textContent = `${assessment.score} / ${assessment.totalScore}`;

    const percentageText = document.createElement("span");
    percentageText.textContent = `${percentage.toFixed(1)}%`;

    const outcome = document.createElement("strong");
    outcome.textContent = percentage >= 75
        ? "Passed"
        : "Needs Improvement";

    outcome.className = percentage >= 75
        ? "assessment-result-passed"
        : "assessment-result-failed";

    result.append(score, percentageText, outcome);
    item.append(result);
}

        if (assessment.remarks) {
            const remarks = document.createElement("p");
            remarks.className = "assessment-item__remarks";
            remarks.textContent = assessment.remarks;

            item.append(remarks);
        }

        container.append(item);
    });
}
