document.addEventListener("DOMContentLoaded", () => {
  const ASSESSMENT_STATUS_CLASSES = {
    Pending: "pending",
    Completed: "completed",
    Graded: "completed",
  };

  const modal = document.getElementById("assessmentModal");
  const createBtn = document.getElementById("createAssessmentBtn");
  const closeBtn = document.getElementById("closeAssessmentModal");
  const cancelBtn = document.getElementById("cancelAssessment");
  const form = document.getElementById("assessmentForm");

  function attachmentMeta(assessment, kind, fileId) {
    if (kind === "submission") return assessment.submissionAttachment || null;
    if (!fileId) return assessment.attachment || null;
    return (assessment.additionalAttachments || []).find(
      (file) => String(file?.fileId) === String(fileId),
    ) || null;
  }

  async function fetchAssessmentAttachment(assessment, kind = "brief", fileId) {
    const meta = attachmentMeta(assessment, kind, fileId);
    const url = typeof meta?.url === "string" ? meta.url.trim() : "";
    const publicUrl = /^https?:\/\//i.test(url) ? url : "";

    if (publicUrl) {
      const direct = await fetch(publicUrl).catch(() => null);

      if (direct && direct.ok) return direct.blob();
    }

    const token =
      localStorage.getItem("edtspToken") ||
      sessionStorage.getItem("edtspToken");

    const suffix = kind === "submission" ? "?kind=submission"
      : fileId ? `?fileId=${encodeURIComponent(fileId)}` : "";
    const response = await fetch(
      `http://localhost:5000/api/assessments/${assessment._id}/attachment${suffix}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) throw new Error("That attachment could not be opened.");
    return response.blob();
  }

  async function viewAssessmentAttachment(assessment, button, kind = "brief", labelNode = button, fileId) {
    // Open the tab before awaiting the fetch so the browser allows it.
    const viewer = window.open("", "_blank");
    const label = labelNode.textContent;

    button.disabled = true;
    labelNode.textContent = "Opening…";

    try {
      const url = URL.createObjectURL(await fetchAssessmentAttachment(assessment, kind, fileId));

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

      showToast(error.message || "That attachment could not be opened.", "error");
    } finally {
      button.disabled = false;
      if (labelNode.textContent === "Opening…") labelNode.textContent = label;
    }
  }

  // Display assessment records from MongoDB
  function renderAssessmentTable(assessments) {
    const tableBody = document.getElementById("assessmentTableBody");

    tableBody.innerHTML = "";

    if (!assessments || assessments.length === 0) {
      tableBody.innerHTML = `
            <tr>
                <td colspan="5" class="text-center">
                    No assessment records found.
                </td>
            </tr>
        `;
      return;
    }

    assessments.forEach((assessment) => {
      const trainee = assessment.user
        ? `${assessment.user.firstName} ${assessment.user.lastName}`
        : "Unknown trainee";

      const score =
        assessment.score !== null && assessment.score !== undefined
          ? `${assessment.score}/${assessment.totalScore}`
          : "—";

      const dateValue = assessment.assessmentDate || assessment.createdAt;

      const date = dateValue
        ? new Date(dateValue).toLocaleDateString("en-US", {
            month: "short",
            day: "2-digit",
            year: "numeric",
          })
        : "—";

      const status = assessment.status || "Pending";
      const statusClass = ASSESSMENT_STATUS_CLASSES[status] || "pending";

      const row = document.createElement("tr");

      const values = [
        trainee,
        score,
        date,
      ];

      values.forEach((value, index) => {
        const cell = document.createElement("td");

        cell.textContent = value || "—";

        if (index === 0) {
          cell.classList.add("name");
        }

        if (index === 1) {
          cell.classList.add("num");
        }

        row.appendChild(cell);
      });

      // Status column
      const statusCell = document.createElement("td");
      const statusBadge = document.createElement("span");

      statusBadge.className = `status-badge ${statusClass}`;
      statusBadge.textContent = status;

      statusCell.appendChild(statusBadge);
      row.appendChild(statusCell);

      // Action column
      const actionCell = document.createElement("td");
      const gradeButton = document.createElement("button");

      gradeButton.type = "button";
      gradeButton.className = "btn-grade";
      gradeButton.textContent = status === "Graded" ? "Edit Grade" : "Grade";

      gradeButton.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();

        console.log("Grade clicked:", assessment._id);

        openGradeModal(assessment);
      });

      gradeButton.style.cursor = "pointer";
      gradeButton.style.pointerEvents = "auto";

      actionCell.appendChild(gradeButton);


      row.appendChild(actionCell);

      tableBody.appendChild(row);
    });



  }

  // Load assessment records and update dashboard summary
  async function loadAssessments() {
    try {
      const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

      const response = await fetch("http://localhost:5000/api/assessments", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to load assessments.");
      }

      const summary = result.summary;

      document.getElementById("totalAssessments").textContent =
        summary.totalAssessments;

      document.getElementById("pendingAssessments").textContent =
        summary.pendingAssessments;

      document.getElementById("gradedAssessments").textContent =
        summary.gradedAssessments;

      document.getElementById("averageScore").textContent =
        `${summary.averageScore}%`;

      assessmentView.update(result.assessments || []);
      console.log("Assessments loaded:", result.assessments);
      console.log("Assessment summary:", summary);

      return result.assessments || [];
    } catch (error) {
      console.error("Assessment loading error:", error);
      assessmentView.fail();

      return null;
    }
  }
  const selectAll = document.getElementById("selectAllTrainees");
  const programSelect = document.getElementById("assessmentProgram");
  const batchSelect = document.getElementById("assessmentBatch");

  // Only trainees enrolled in an active program may be assigned an assessment.
  const assignableTrainees = [];
  let openPrograms = [];
  let eligibleTraineeIds = new Set();

  function clearTraineeChoices() {
    const traineeSelection = document.getElementById("traineeSelection");

    traineeSelection
      .querySelectorAll('input[name="trainees"]')
      .forEach((checkbox) => {
        checkbox.closest("label").remove();
      });

    traineeSelection
      .querySelectorAll("[data-trainee-message]")
      .forEach((note) => note.remove());

    selectAll.checked = false;
  }

  function showTraineeMessage(message) {
    const traineeSelection = document.getElementById("traineeSelection");
    const note = document.createElement("p");

    note.dataset.traineeMessage = "true";
    note.textContent = message;

    traineeSelection.appendChild(note);
  }

  // Trainees are listed only after a program and batch are chosen so one
  // assessment can never be assigned across two batches.
  function renderTraineeChoices(checkedIds = new Set()) {
    clearTraineeChoices();
    eligibleTraineeIds = new Set();

    if (!programSelect.value || !batchSelect.value) {
      showTraineeMessage(programSelect.value && batchSelect.disabled
        ? "Add a batch to this program before assigning assessments."
        : "Select a program and batch first.");
      return;
    }

    const matches = assignableTrainees.filter(
      (trainee) =>
        trainee.programId === programSelect.value &&
        trainee.batchId === batchSelect.value,
    );

    if (matches.length === 0) {
      showTraineeMessage("No eligible trainees in this batch. Trainees need an approved application and ongoing enrollment.");
      return;
    }

    const traineeSelection = document.getElementById("traineeSelection");

    matches.forEach((trainee) => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");

      eligibleTraineeIds.add(trainee._id);

      checkbox.type = "checkbox";
      checkbox.name = "trainees";
      checkbox.value = trainee._id;
      checkbox.checked = checkedIds.has(trainee._id);

      label.appendChild(checkbox);
      label.appendChild(document.createTextNode(` ${trainee.fullName}`));

      traineeSelection.appendChild(label);
    });
  }

  function fillBatchOptions(preferredBatch = "", checkedIds) {
    const programId = programSelect.value;
    const batches = openPrograms.find(program => program._id === programId)?.batches || [];

    batchSelect.innerHTML = '<option value=""></option>';
    batchSelect.options[0].textContent = !programId ? "Select program first"
      : batches.length ? "Select batch" : "No batches yet";
    batchSelect.disabled = !batches.length;

    batches.forEach(({ _id: id, label }) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      batchSelect.appendChild(option);
    });

    restoreOption(batchSelect, preferredBatch);
    renderTraineeChoices(checkedIds);
  }

  function restoreOption(select, value) {
    if (value && Array.from(select.options).some(option => option.value === value)) {
      select.value = value;
    }
  }

  function fillProgramOptions() {
    programSelect.innerHTML = '<option value=""></option>';
    programSelect.options[0].textContent = openPrograms.length ? "Select program" : "No open programs";

    openPrograms.forEach(({ _id: id, name }) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = name;
      programSelect.appendChild(option);
    });
  }

  // Load assignable trainee accounts from the backend
  let traineeRequestId = 0;

  async function loadTrainees() {
    const requestId = ++traineeRequestId;
    const traineeLoading = document.getElementById("traineeLoading");

    try {
      const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

      async function loadOptions(path) {
        const response = await fetch(`http://localhost:5000/api${path}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Unable to load assessment options.");
        return data;
      }
      const [catalog, result] = await Promise.all([
        loadOptions("/admin/programs"),
        loadOptions("/assessments/trainees"),
      ]);

      if (requestId !== traineeRequestId) return;
      const previousProgram = programSelect.value;
      const previousBatch = batchSelect.value;
      const checkedIds = new Set(Array.from(
        modal.querySelectorAll('input[name="trainees"]:checked'),
        checkbox => checkbox.value,
      ));
      if (traineeLoading) traineeLoading.remove();

      openPrograms = (catalog.programs || []).filter(program => program.status === "Open");
      assignableTrainees.length = 0;
      assignableTrainees.push(...(result.trainees || []));

      fillProgramOptions();
      restoreOption(programSelect, previousProgram);
      fillBatchOptions(previousBatch, checkedIds);
      const choices = Array.from(modal.querySelectorAll('input[name="trainees"]'));
      selectAll.checked = choices.length > 0 && choices.every(checkbox => checkbox.checked);

    } catch (error) {
      console.error("Trainee loading error:", error);

      if (traineeLoading && requestId === traineeRequestId) {
        traineeLoading.textContent = error.message || "Failed to load trainee accounts.";
      }
    }
  }
  // ========================================
  // GRADING MODAL
  // ========================================

  const gradeModal = document.getElementById("gradeModal");
  const gradeForm = document.getElementById("gradeForm");
  const closeGradeModal = document.getElementById("closeGradeModal");
  const cancelGrade = document.getElementById("cancelGrade");
  const gradeConflict = document.getElementById("gradeConflict");
  const refreshGradeRecord = document.getElementById(
    "refreshGradeRecord",
  );
  const realtime = window.EDTSPRealtime;

  let selectedAssessmentId = null;
  let selectedAssessmentVersion = 0;
  let selectedAssessmentRecord = null;

  const gradeSubmissionWrap = document.getElementById("gradeSubmissionWrap");
  const gradeSubmissionMeta = document.getElementById("gradeSubmissionMeta");
  const gradeSubmissionNotes = document.getElementById("gradeSubmissionNotes");
  const gradeSubmissionActions = document.getElementById("gradeSubmissionActions");

  function openGradeModal(assessment) {
    selectedAssessmentId = assessment._id;
    selectedAssessmentVersion = assessment.version;
    selectedAssessmentRecord = assessment;
    clearFieldErrors(gradeForm);

    if (gradeConflict) {
      gradeConflict.textContent = "";
      gradeConflict.hidden = true;
    }

    if (refreshGradeRecord) refreshGradeRecord.hidden = true;

    if (realtime) realtime.watch("assessment", assessment._id);

    document.getElementById("gradeAssessmentTitle").value =
      assessment.assessmentTitle;

    document.getElementById("gradeTraineeName").value = assessment.user
      ? `${assessment.user.firstName} ${assessment.user.lastName}`
      : "Unknown trainee";

    if (gradeSubmissionWrap) {
      const hasSubmission =
        Boolean(assessment.submittedAt) ||
        Boolean(assessment.submissionNotes) ||
        Boolean(
          assessment.submissionAttachment &&
            assessment.submissionAttachment.fileId,
        );

      gradeSubmissionWrap.hidden = !hasSubmission;

      if (gradeSubmissionMeta) {
        gradeSubmissionMeta.textContent = assessment.submittedAt
          ? `Submitted ${new Date(assessment.submittedAt).toLocaleString("en-PH")}`
          : "Submission details recorded";
      }

      if (gradeSubmissionNotes) {
        gradeSubmissionNotes.textContent = assessment.submissionNotes || "";
        gradeSubmissionNotes.hidden = !assessment.submissionNotes;
      }

      if (gradeSubmissionActions) {
        gradeSubmissionActions.replaceChildren();

        if (
          assessment.submissionAttachment &&
          assessment.submissionAttachment.fileId
        ) {
          const viewSubmissionBtn = document.createElement("button");
          viewSubmissionBtn.type = "button";
          viewSubmissionBtn.className = "document-link";
          viewSubmissionBtn.textContent =
            assessment.submissionAttachment.filename || "View submitted file";
          viewSubmissionBtn.addEventListener("click", () =>
            viewAssessmentAttachment(
              assessment,
              viewSubmissionBtn,
              "submission",
            ),
          );
          gradeSubmissionActions.appendChild(viewSubmissionBtn);
        }
      }
    }

    const scoreInput = document.getElementById("gradeScore");
    scoreInput.value = assessment.score ?? "";
    scoreInput.max = assessment.totalScore;
    setFieldError(scoreInput, "");

    document.getElementById("gradeTotalScore").textContent =
      `Maximum score: ${assessment.totalScore}`;

    document.getElementById("gradeRemarks").value = assessment.remarks || "";

    gradeModal.classList.add("show");
    document.body.classList.add("modal-open");
  }

  function closeGradeModalWindow() {
    gradeModal.classList.remove("show");
    document.body.classList.remove("modal-open");
    gradeForm.reset();
    if (gradeSubmissionWrap) gradeSubmissionWrap.hidden = true;
    if (gradeSubmissionActions) gradeSubmissionActions.replaceChildren();
    selectedAssessmentId = null;
    selectedAssessmentVersion = 0;
    selectedAssessmentRecord = null;

    if (realtime) realtime.unwatch();
  }

  // Another admin saved a grade first. Reload the register and reopen this
  // assessment with the stored values instead of overwriting them.
  async function refreshSelectedAssessment() {
    if (!selectedAssessmentId) return;

    const assessmentId = selectedAssessmentId;
    const originalLabel = refreshGradeRecord
      ? refreshGradeRecord.textContent
      : "";

    if (refreshGradeRecord) {
      refreshGradeRecord.disabled = true;
      refreshGradeRecord.textContent = "Refreshing...";
    }

    try {
      const assessments = await loadAssessments();
      const latest = assessments
        ? assessments.find((assessment) => assessment._id === assessmentId)
        : null;

      if (latest) {
        openGradeModal(latest);
        showToast("Record refreshed with the latest grade.", "success");
      } else {
        closeGradeModalWindow();
        showToast("That assessment is no longer available.", "error");
      }
    } finally {
      if (refreshGradeRecord) {
        refreshGradeRecord.disabled = false;
        refreshGradeRecord.textContent = originalLabel;
      }
    }
  }

  closeGradeModal.addEventListener("click", closeGradeModalWindow);
  cancelGrade.addEventListener("click", closeGradeModalWindow);
  gradeModal.addEventListener("click", (event) => {
    if (event.target === gradeModal) closeGradeModalWindow();
  });
  if (refreshGradeRecord) {
    refreshGradeRecord.addEventListener("click", refreshSelectedAssessment);
  }

  // ---------- Delete assessment ----------

  const deleteAssessmentModal = document.getElementById(
    "deleteAssessmentModal",
  );
  const deleteAssessmentBtn = document.getElementById("deleteAssessment");
  const deleteAssessmentName = document.getElementById("deleteAssessmentName");
  const deleteAssessmentError = document.getElementById(
    "deleteAssessmentError",
  );
  const confirmDeleteAssessment = document.getElementById(
    "confirmDeleteAssessment",
  );
  const cancelDeleteAssessment = document.getElementById(
    "cancelDeleteAssessment",
  );
  const closeDeleteAssessment = document.getElementById(
    "closeDeleteAssessmentModal",
  );

  function openDeleteAssessmentModal() {
    if (!selectedAssessmentRecord) return;

    const trainee = selectedAssessmentRecord.user
      ? `${selectedAssessmentRecord.user.firstName} ${selectedAssessmentRecord.user.lastName}`
      : "";

    deleteAssessmentName.textContent =
      [selectedAssessmentRecord.assessmentTitle, trainee]
        .filter(Boolean)
        .join(" — ") || "this assessment";
    deleteAssessmentError.textContent = "";
    deleteAssessmentError.hidden = true;
    confirmDeleteAssessment.disabled = false;
    confirmDeleteAssessment.textContent = "Confirm Delete";

    deleteAssessmentModal.classList.add("show");
    cancelDeleteAssessment.focus();
  }

  function closeDeleteAssessmentModalWindow() {
    deleteAssessmentModal.classList.remove("show");
  }

  async function deleteSelectedAssessment() {
    const assessment = selectedAssessmentRecord;

    if (!assessment) return;

    deleteAssessmentError.hidden = true;
    confirmDeleteAssessment.disabled = true;
    confirmDeleteAssessment.textContent = "Deleting…";

    try {
      const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

      const response = await fetch(
        `http://localhost:5000/api/assessments/${assessment._id}`,
        {
          method: "DELETE",
          body: JSON.stringify({ version: assessment.version }),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Unable to delete this assessment.");
      }

      closeDeleteAssessmentModalWindow();
      closeGradeModalWindow();

      await loadAssessments();
      showToast(result.message || "Assessment deleted.", "success");
    } catch (error) {
      console.error("Assessment deletion error:", error);

      deleteAssessmentError.textContent =
        error.message || "Unable to delete this assessment.";
      deleteAssessmentError.hidden = false;
    } finally {
      confirmDeleteAssessment.disabled = false;
      confirmDeleteAssessment.textContent = "Confirm Delete";
    }
  }

  deleteAssessmentBtn.addEventListener("click", openDeleteAssessmentModal);
  confirmDeleteAssessment.addEventListener("click", deleteSelectedAssessment);
  cancelDeleteAssessment.addEventListener(
    "click",
    closeDeleteAssessmentModalWindow,
  );
  closeDeleteAssessment.addEventListener(
    "click",
    closeDeleteAssessmentModalWindow,
  );

  deleteAssessmentModal.addEventListener("click", (event) => {
    if (event.target === deleteAssessmentModal) {
      closeDeleteAssessmentModalWindow();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    if (deleteAssessmentModal.classList.contains("show")) {
      closeDeleteAssessmentModalWindow();
      return;
    }

    if (gradeModal.classList.contains("show")) {
      closeGradeModalWindow();
    }
  });

  // A parallel grade landed while this modal is open. The stale version is
  // kept, so saving without refreshing is rejected by the server.
  if (realtime) {
    realtime.onRecordUpdated(payload => {
      if (
        !selectedAssessmentId ||
        payload.resource !== "assessment" ||
        String(payload.id) !== String(selectedAssessmentId)
      ) {
        return;
      }

      if (gradeConflict) {
        gradeConflict.textContent =
          "This assessment was graded by another user. Refresh the record to see the latest grade before saving.";
        gradeConflict.hidden = false;
      }

      if (refreshGradeRecord) refreshGradeRecord.hidden = false;
    });
  }

  gradeForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!selectedAssessmentId) {
      showToast("No assessment selected.", "error");
      return;
    }

    const scoreInput = document.getElementById("gradeScore");
    const score = Number(scoreInput.value);
    const remarks = document.getElementById("gradeRemarks").value.trim();
    const maximumScore = Number(scoreInput.max);

    if (
      !scoreInput.value.trim() ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > maximumScore
    ) {
      setFieldError(
        scoreInput,
        `Enter a score between 0 and ${maximumScore}.`,
      );
      scoreInput.focus();
      return;
    }

    setFieldError(scoreInput, "");

    try {
      const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

      const response = await fetch(
        `http://localhost:5000/api/assessments/${selectedAssessmentId}/grade`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            score,
            remarks,
            version: selectedAssessmentVersion,
          }),
        },
      );

      const result = await response.json();

      if (
        response.status === 409 &&
        result.code === "VERSION_CONFLICT"
      ) {
        if (gradeConflict) {
          gradeConflict.textContent = result.message;
          gradeConflict.hidden = false;
        }

        if (refreshGradeRecord) refreshGradeRecord.hidden = false;
        return;
      }

      if (!response.ok) {
        throw new Error(result.message || "Failed to save grade.");
      }

      showToast("Assessment graded successfully!", "success");
      closeGradeModalWindow();
      await loadAssessments();
    } catch (error) {
      console.error("Grade submission error:", error);
      showToast(error.message || "Unable to save the grade.", "error");
    }
  });

  loadTrainees();


  realtime?.onProgramOptionsInvalidated(loadTrainees);
  programSelect.addEventListener("change", () => fillBatchOptions());
  batchSelect.addEventListener("change", () => renderTraineeChoices());

  const attachmentPicker = document.getElementById("assessmentAttachment");
  const attachmentSummary = document.getElementById(
    "assessmentAttachmentSummary",
  );

  attachmentPicker.addEventListener("change", () => {
    const file = attachmentPicker.files && attachmentPicker.files[0];

    attachmentSummary.textContent = file
      ? file.name
      : "No file selected yet.";
  });

  // Open modal
  createBtn.addEventListener("click", () => {
    clearFieldErrors(form);

    programSelect.value = "";
    batchSelect.innerHTML = '<option value="">Select batch</option>';
    batchSelect.disabled = true;
    renderTraineeChoices();

    modal.classList.add("show");
  });

  // Close modal
  function closeModal() {
    modal.classList.remove("show");
  }

  closeBtn.addEventListener("click", closeModal);
  cancelBtn.addEventListener("click", closeModal);

  // Close when clicking outside the modal
  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });

  // Select all trainees
  selectAll.addEventListener("change", () => {
    const traineeCheckboxes = document.querySelectorAll(
      'input[name="trainees"]',
    );

    traineeCheckboxes.forEach((checkbox) => {
      checkbox.checked = selectAll.checked;
    });
  });

  // Assignment grid and scoped records view

  async function saveAssessmentDetails(id, details, attachment, cohort) {
    const token = localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");
    const headers = { Authorization: `Bearer ${token}` };
    let body;
    if (attachment) {
      body = new FormData();
      // Multipart cannot represent null directly; the API treats an empty due date as unset.
      for (const [key, value] of Object.entries(details)) body.append(key, value ?? "");
      body.append("attachment", attachment);
      body.append("cohort", JSON.stringify(cohort));
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ ...details, cohort });
    }
    const response = await fetch(`http://localhost:5000/api/assessments/${encodeURIComponent(id)}/details`, {
      method: "PATCH",
      headers,
      body,
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || "Unable to save assessment details.");
    }
  }

  async function deleteAssignment(id, cohort) {
    const token = localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");
    const response = await fetch(`http://localhost:5000/api/assessments/${encodeURIComponent(id)}/assignment`, {
      method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ cohort }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || "Unable to delete this assessment.");
    }
  }

  async function deleteAssessmentAttachment(id, fileId, cohort) {
    const token = localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");
    const response = await fetch(`http://localhost:5000/api/assessments/${encodeURIComponent(id)}/attachment/${encodeURIComponent(fileId)}`, {
      method: "DELETE", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ cohort }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || "Unable to remove this attachment.");
    }
    return (await response.json()).cohort;
  }

  const assessmentView = window.AssessmentAssignments.mount({
    deleteAssignment, deleteAssessmentAttachment,
    viewAssessmentAttachment, fetchAssessmentAttachment,
    renderAssessmentTable, saveAssessmentDetails, refreshAssessments: loadAssessments,
  });
  loadAssessments();


  // Create assessment and save it to the backend
  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const titleInput = document.getElementById("assessmentTitle");

    const typeInput = document.getElementById("assessmentType");
    const totalScoreInput = document.getElementById("totalScore");
    const traineeSelection = document.getElementById("traineeSelection");
    const attachmentInput = document.getElementById("assessmentAttachment");
    const attachmentFile =
      attachmentInput.files && attachmentInput.files[0];

    [
      titleInput,

      typeInput,
      totalScoreInput,
      traineeSelection,
      programSelect,
      batchSelect,
      attachmentInput,
    ].forEach((field) => setFieldError(field, ""));

    if (!programSelect.value) {
      setFieldError(programSelect, "Select the program first.");
      programSelect.focus();
      return;
    }

    if (!batchSelect.value) {
      setFieldError(batchSelect, "Select the batch for this program.");
      batchSelect.focus();
      return;
    }

    if (!titleInput.value.trim()) {
      setFieldError(titleInput, "Enter an assessment title.");
      titleInput.focus();
      return;
    }


    if (!typeInput.value) {
      setFieldError(typeInput, "Choose an assessment type.");
      typeInput.focus();
      return;
    }

    const totalScore = Number(totalScoreInput.value);

    if (!Number.isFinite(totalScore) || totalScore < 1) {
      setFieldError(totalScoreInput, "Total score must be at least 1.");
      totalScoreInput.focus();
      return;
    }

    if (attachmentFile && attachmentFile.size > 25 * 1024 * 1024) {
      setFieldError(attachmentInput, "The attachment must be 25 MB or smaller.");
      attachmentInput.focus();
      return;
    }

    const selectedTrainees = document.querySelectorAll(
      'input[name="trainees"]:checked',
    );

    if (selectedTrainees.length === 0) {
      setFieldError(traineeSelection, "Select at least one trainee.");
      return;
    }

    const notEligible = Array.from(selectedTrainees).some(
      (checkbox) => !eligibleTraineeIds.has(checkbox.value),
    );

    if (notEligible) {
      setFieldError(
        traineeSelection,
        "Only trainees in the chosen program and batch can be assigned.",
      );
      return;
    }

    const dueDateInput = document.getElementById("assessmentDueDate");
    const formData = new FormData();

    Array.from(selectedTrainees).forEach((checkbox) =>
      formData.append("traineeIds", checkbox.value),
    );

    formData.append("programId", programSelect.value);
    formData.append("batchId", batchSelect.value);
    formData.append("assessmentTitle", titleInput.value.trim());

    formData.append("assessmentType", typeInput.value);
    formData.append("totalScore", String(totalScore));
    formData.append(
      "dueDate",
      window.EdtspDateField.getValue(dueDateInput),
    );
    formData.append(
      "remarks",
      document.getElementById("assessmentRemarks").value.trim(),
    );

    if (attachmentFile) {
      formData.append("attachment", attachmentFile);
    }

    try {
      const token =
        localStorage.getItem("edtspToken") ||
        sessionStorage.getItem("edtspToken");

      const response = await fetch("http://localhost:5000/api/assessments", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Failed to create assessment.");
      }

      showToast("Assessment successfully assigned!", "success");

      form.reset();
      window.EdtspDateField.setValue(dueDateInput, "");
      const attachmentSummary = document.getElementById(
        "assessmentAttachmentSummary",
      );
      if (attachmentSummary) {
        attachmentSummary.textContent = "No file selected yet.";
      }
      closeModal();

      await loadAssessments();
    } catch (error) {
      console.error("Assessment creation error:", error);
      showToast(error.message || "Unable to connect to the server.", "error");
    }
  });
});
