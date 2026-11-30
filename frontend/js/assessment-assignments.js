(function (root) {
  function groupAssessments(records) {
    const groups = new Map();
    for (const record of records) {
      const traineeId = record.user?._id;
      const hasExactTime = [record.assessmentDate, record.createdAt].every(
        (value) => typeof value === "string" && Number.isFinite(Date.parse(value)),
      );
      // Legacy records have no program/batch identity. Use exact timestamps and
      // saved metadata only; never infer a match from a date range or title.
      const legacyKey = traineeId && hasExactTime && record.assessmentTitle &&
        record.subject && Number.isFinite(record.totalScore) &&
        (!record.attachment || record.attachment.fileId)
        ? JSON.stringify([
            "legacy", record.assessmentDate, record.createdAt,
            record.assessmentTitle, record.subject, record.assessmentType,
            record.totalScore, record.dueDate, record.remarks,
            record.attachment?.fileId, record.attachment?.filename,
            record.attachment?.contentType, record.attachment?.size,
            (record.additionalAttachments || []).map((file) => file?.fileId),
            record.programId, record.batchId,
          ])
        : null;
      const key = record.assignmentId
        ? JSON.stringify(["assignment", record.assignmentId])
        : legacyKey || JSON.stringify(["record", record._id]);
      if (!groups.has(key)) groups.set(key, { key, records: [], legacy: !record.assignmentId && Boolean(legacyKey) });
      groups.get(key).records.push(record);
    }

    return [...groups.values()].flatMap((group) => {
      if (group.legacy && new Set(group.records.map((record) => record.user._id)).size !== group.records.length) {
        // Repeated trainees are evidence of a collision, not a valid group.
        return group.records.map((record) => ({ key: JSON.stringify(["record", record._id]), records: [record] }));
      }
      return [group];
    });
  }

  function matchesAssessment(record, query, status) {
    if (status !== "all" && (record.status || "Pending") !== status) return false;
    const trainee = record.user ? `${record.user.firstName || ""} ${record.user.lastName || ""}` : "Unknown trainee";
    return [record.assessmentTitle, record.subject, record.assessmentType, trainee]
      .some((value) => (value || "").toLowerCase().includes(query));
  }

  function assignmentMetadata(record, detail = false) {
    const format = (value, options = {}) => {
      const date = new Date(value);
      return value && Number.isFinite(date.getTime())
        ? date.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric", ...options })
        : "—";
    };
    return [
      detail ? null : record.assessmentType,
      `Assigned ${format(record.assessmentDate || record.createdAt)}`,
      record.dueDate ? `Due ${format(record.dueDate, { timeZone: "UTC" })}` : detail ? "No due date" : null,
      `${record.totalScore} possible points`,
    ].filter(Boolean).join(detail ? "\n" : " · ");
  }

  function mount({ renderAssessmentTable, saveAssessmentDetails, refreshAssessments, deleteAssignment, deleteAssessmentAttachment, viewAssessmentAttachment, fetchAssessmentAttachment }) {
    const byId = (id) => document.getElementById(id);
    const panel = byId("assessmentPanel");
    const grid = byId("assessmentCardGrid");
    const search = byId("assessmentSearch");
    const status = byId("assessmentStatusFilter");
    const message = byId("assessmentEmpty");
    const detailTitle = byId("assessmentDetailTitle");
    const attachments = byId("assessmentAttachments");
    const additionalAttachments = byId("assessmentAdditionalAttachments");
    const briefButton = byId("viewAssessmentBrief");
    const briefName = byId("assessmentBriefName");
    const briefKind = byId("assessmentBriefKind");
    const preview = byId("assessmentBriefPreview");
    let briefRecord = null;
    let previewKey = null;
    let previewUrl = null;

    function updateBrief(record) {
      briefRecord = record;
      briefButton.hidden = !record;
      const name = record?.attachment.filename || "Assessment attachment";
      briefName.textContent = name;
      briefButton.title = name;
      const type = record?.attachment.contentType || "";
      const imageType = /^image\/(png|jpeg|gif|webp)$/i;
      briefKind.textContent = imageType.test(type) ? "Image" : type === "application/pdf" ? "PDF" : "File";
      const key = imageType.test(type) ? record.attachment.fileId : null;
      if (key === previewKey) return;
      previewKey = key;
      if (previewUrl) root.URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      preview.hidden = true;
      preview.removeAttribute("src");
      if (!key || !fetchAssessmentAttachment) return;
      fetchAssessmentAttachment(record).then(blob => {
        if (previewKey !== key || !imageType.test(blob.type)) return;
        if (previewUrl) root.URL.revokeObjectURL(previewUrl);
        previewUrl = root.URL.createObjectURL(blob);
        preview.src = previewUrl;
        preview.hidden = false;
      }).catch(() => {});
    }

    briefButton.addEventListener("click", () => {
      if (briefRecord) viewAssessmentAttachment(briefRecord, briefButton, "brief", briefName);
    });
    function attachedFiles(records) {
      const seen = new Set();
      const entries = [];
      const add = (record, file, primary = false) => {
        if (!file?.fileId || seen.has(file.fileId)) return;
        seen.add(file.fileId);
        entries.push({ record, file, primary });
      };
      for (const record of records) add(record, record.attachment, true);
      for (const record of records) {
        for (const file of record.additionalAttachments || []) add(record, file);
      }
      return entries;
    }

    function updateAttachments(records) {
      const files = attachedFiles(records);
      const primary = files[0]?.primary ? files.shift().record : null;
      updateBrief(primary);
      const buttons = files.map(({ record, file, primary }) => {
        const name = file.filename || "Assessment attachment";
        const type = file.contentType || "";
        const button = element("button", "", "assessment-brief");
        button.type = "button";
        button.title = name;
        const label = element("span", name, "assessment-brief__name");
        const cover = element("span", /^image\//i.test(type) ? "Image" : type === "application/pdf" ? "PDF" : "File", "assessment-brief__cover");
        cover.setAttribute("aria-hidden", "true");
        button.append(cover, label);
        button.addEventListener("click", () => viewAssessmentAttachment(record, button, "brief", label, primary ? undefined : file.fileId));
        return button;
      });
      additionalAttachments.replaceChildren(...buttons);
      attachments.hidden = !primary && buttons.length === 0;
    }

    const overviewTitle = byId("assessment-records-title");
    const recordsTable = byId("assessmentRecordsTable");
    const exportButton = byId("assessmentExport");
    const editButton = byId("editAssessmentBtn");
    const editDialog = byId("editAssessmentDialog");
    const editForm = byId("editAssessmentForm");
    const editName = byId("editAssessmentName");

    const editInstructions = byId("editAssessmentInstructions");
    let initialInstructions = "";
    const editType = byId("editAssessmentType");
    const editDue = byId("editAssessmentDueDate");
    const editAttachment = byId("editAssessmentAttachment");
    const editFiles = byId("editAssessmentFiles");
    const editNoFiles = byId("editAssessmentNoFiles");
    const editFileStatus = byId("editAssessmentFileStatus");
    let detailRecords = [];
    const snapshot = records => records.map(({ _id: id, version }) => ({ id, version }));
    let editCohort;
    const editError = byId("assessmentEditError");
    const editStatus = byId("assessmentEditStatus");
    const cancelEdit = byId("cancelAssessmentEdit");
    const saveEdit = byId("saveAssessmentEdit");
    let representative = null;
    let editing = null;
    let saving = false;
    const deleteButton = byId("deleteAssignmentBtn");
    const deleteError = byId("deleteAssignmentError");
    const cardButtons = new Map();
    let groups = null;
    let recordsById = new Map();
    let selected = null;
    let failed = false;

    function element(tag, text, className) {
      const node = document.createElement(tag);
      if (text) node.textContent = text;
      if (className) node.className = className;
      return node;
    }

    function createCard(group) {
      const record = group.records[0];
      const title = record.assessmentTitle || "Untitled assessment";
      const total = group.records.length;
      const statuses = new Map();
      for (const item of group.records) {
        const label = item.status || "Pending";
        statuses.set(label, (statuses.get(label) || 0) + 1);
      }
      const breakdown = ["Pending", "Completed", "Graded"]
        .filter((label) => statuses.has(label))
        .map((label) => `${statuses.get(label)} ${label}`)
        .join(" · ");
      const card = element("button", "", "assessment-card");
      card.type = "button";
      card.setAttribute("aria-label", `View records: ${title}`);
      card.addEventListener("click", () => {
        selected = { group, search: search.value, status: status.value };
        search.value = "";
        status.value = "all";
        render();
        detailTitle.focus();
      });
      cardButtons.set(group.key, card);
      card.append(
        element("span", title, "assessment-card__title"),
        element("span", assignmentMetadata(record), "assessment-meta"),
        element("span", `${total} trainee ${total === 1 ? "record" : "records"}`, "assessment-meta assessment-card__count"),
        element("span", statuses.size > 1 ? `Mixed: ${breakdown}` : breakdown, "assessment-meta assessment-card__status"),
      );
      return card;
    }

    function showMessage(node, text) {
      node.textContent = text;
      node.hidden = !text;
    }

    function updateEditorFiles() {
      const files = attachedFiles(detailRecords);
      editNoFiles.hidden = files.length > 0;
      editFiles.replaceChildren(...files.map(({ record, file }) => {
        const name = file.filename || "Assessment attachment";
        const row = element("li");
        row.append(element("span", name));
        if (deleteAssessmentAttachment) {
          const button = element("button", "Remove", "btn btn--danger btn--sm");
          button.type = "button";
          button.setAttribute("aria-label", `Remove ${name}`);
          button.addEventListener("click", () => removeEditorFile(record, file.fileId, name, button));
          row.append(button);
        }
        return row;
      }));
    }

    async function removeEditorFile(target, fileId, name, button) {
      if (!editing || saving || editing !== representative?._id) return;
      saving = true;
      let removed = false;
      const controls = [cancelEdit, saveEdit, ...Array.from(editFiles.children, (row) => row.children[1])];
      try {
        if (!(await root.EDTSP.confirmDestructive({
          title: "Remove attached file?",
          message: `Permanently remove “${name}”? Removal takes effect immediately, even if you cancel editing without saving other changes.`,
          action: "Remove file",
        }))) return;
        controls.forEach((control) => { control.disabled = true; });
        showMessage(editError, "");
        editFileStatus.textContent = `Removing ${name}…`;
        editCohort = await deleteAssessmentAttachment(target._id, fileId, editCohort);
        const committed = new Map(editCohort.map(({ id, version }) => [id, version]));
        const remaining = Array.from(recordsById.values(), (record) => {
          const inScope = target.assignmentId
            ? record.assignmentId === target.assignmentId : record._id === target._id;
          if (!inScope || !committed.has(record._id) || record.version > committed.get(record._id)) return record;
          const updated = { ...record, version: committed.get(record._id) };
          if (updated.attachment?.fileId === fileId) updated.attachment = null;
          if (updated.additionalAttachments) {
            updated.additionalAttachments = updated.additionalAttachments.filter((file) => file?.fileId !== fileId);
          }
          return updated;
        });
        recordsById = new Map(remaining.map((record) => [record._id, record]));
        groups = groupAssessments(remaining);
        removed = true;
        render();
        updateEditorFiles();
        editFileStatus.textContent = `Removed ${name}.`;
      } catch (error) {
        editFileStatus.textContent = "";
        showMessage(editError, error.message || "Unable to remove this attachment.");
      } finally {
        saving = false;
        controls.forEach((control) => { control.disabled = false; });
        (removed ? editFiles.children[0]?.children[1] || editAttachment : button).focus();
      }
    }

    function closeEditor() {
      editing = null;
      if (editDialog.open) editDialog.close();
      editAttachment.value = "";
      editFileStatus.textContent = "";
      editButton.setAttribute("aria-expanded", "false");
      showMessage(editError, "");
    }

    function render() {
      const inRecords = Boolean(selected);
      const query = search.value.trim().toLowerCase();
      const filtering = Boolean(query) || status.value !== "all";
      const matches = (record) => matchesAssessment(record, query, status.value);
      byId("assessmentPageHeading").hidden = inRecords;
      byId("assessmentSummary").hidden = inRecords;
      byId("assessmentOverviewHeader").hidden = inRecords;
      byId("assessmentDetailHeader").hidden = !inRecords;
      grid.hidden = inRecords;
      exportButton.hidden = inRecords;
      panel.setAttribute("aria-labelledby", inRecords ? detailTitle.id : overviewTitle.id);
      let text = "";
      representative = null;
      detailRecords = [];
      briefRecord = null;
      attachments.hidden = true;
      editButton.hidden = true;
      deleteButton.hidden = true;
      byId("assessmentEditNotice").hidden = true;

      if (inRecords) {
        const original = selected.group;
        const initial = original.records[0];
        // A legacy record may change its grouping key when grading updates its
        // remarks. Keep the opened cohort scoped to the original record IDs.
        const records = initial.assignmentId
          ? groups.find((group) => group.key === original.key)?.records || []
          : original.records.map((record) => recordsById.get(record._id)).filter(Boolean);
        detailRecords = records;
        const metadata = records[0] || initial;
        if (viewAssessmentAttachment) {
          updateAttachments(records);
        }
        const legacyGroup = !initial.assignmentId && original.records.length > 1;
        byId("assessmentEditNotice").hidden = !legacyGroup || !records.length;
        if (!legacyGroup && !failed && records.length) representative = records[0];
        editButton.hidden = !representative || Boolean(editing);
        deleteButton.hidden = editButton.hidden || !deleteAssignment;
        const visible = records.filter(matches);
        detailTitle.textContent = `${metadata.assessmentTitle || "Untitled assessment"} records`;

        byId("assessmentDetailMeta").textContent = assignmentMetadata(metadata, true);
        // Older records stored instructions in remarks, which grading can overwrite.
        const saved = records.find(record => typeof record.instructions === "string");
        const legacy = records.find(record => record.status !== "Graded" && record.remarks?.trim());
        const instructions = (saved?.instructions ?? legacy?.remarks ?? "").trim();
        byId("assessmentInstructionsText").textContent = instructions;
        byId("assessmentInstructions").hidden = !instructions;
        recordsTable.hidden = visible.length === 0;
        renderAssessmentTable(visible);
        if (!visible.length) text = filtering ? "No trainee records match this search and status."
          : "No trainee records remain for this assessment.";
      } else {
        if (viewAssessmentAttachment) updateAttachments([]);
        recordsTable.hidden = true;
        cardButtons.clear();
        const visible = (groups || []).filter((group) => group.records.some(matches));
        grid.replaceChildren(...visible.map(createCard));
        if (!groups) text = "Loading assessments…";
        else if (!groups.length) text = "No assessment assignments found.";
        else if (!visible.length) text = "No assessments match this search and status.";
      }

      message.textContent = failed ? "Unable to refresh assessments. Reload the page to try again." : text;
      message.hidden = !message.textContent;
    }

    editButton.addEventListener("click", () => {
      if (!representative || editing || saving) return;
      editing = representative._id;
      editCohort = snapshot(detailRecords);
      byId("assessmentEditScope").textContent = representative.assignmentId
        ? "Changes apply to all trainee records for this assignment."
        : "Changes apply only to this trainee’s assessment record.";
      editName.value = representative.assessmentTitle || "";

      initialInstructions = byId("assessmentInstructionsText").textContent;
      editInstructions.value = initialInstructions;
      const options = Array.from(byId("assessmentType").options, (option) => {
        const copy = element("option", option.textContent);
        copy.value = option.value;
        return copy;
      });
      const type = representative.assessmentType || "";
      if (type && !options.some((option) => option.value === type)) {
        const option = element("option", type);
        option.value = type;
        options.push(option);
      }
      editType.replaceChildren(...options);
      editType.value = type;
      root.EdtspDateField.setValue(editDue, representative.dueDate?.slice(0, 10) || "");
      showMessage(editStatus, "");
      updateEditorFiles();
      editDialog.showModal();
      editButton.setAttribute("aria-expanded", "true");
      render();
      editName.focus();
    });

    function cancelEditor() {
      if (saving) return;
      closeEditor();
      render();
      (editButton.hidden ? detailTitle : editButton).focus();
    }

    cancelEdit.addEventListener("click", cancelEditor);
    editDialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      cancelEditor();
    });

    editForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!editing || saving) return;
      const assessmentTitle = editName.value.trim();

      const assessmentType = editType.value;
      if (!assessmentTitle || !assessmentType) {
        showMessage(editError, "Enter an assessment title and type.");
        return;
      }
      if (editing !== representative?._id) {
        showMessage(editError, "This record is no longer available to edit. Cancel and reopen the editor.");
        return;
      }
      const attachment = editAttachment.files?.[0];
      if (attachment && attachment.size > 25 * 1024 * 1024) {
        showMessage(editError, "The attachment must be 25 MB or smaller.");
        editAttachment.focus();
        return;
      }
      const dueDate = root.EdtspDateField.getValue(editDue) || null;
      saving = true;
      const controls = [editName, editInstructions, editType, editDue, editAttachment, cancelEdit, saveEdit, byId("backToAssessments")];
      controls.forEach((control) => { control.disabled = true; });
      showMessage(editError, "");
      saveEdit.textContent = "Saving…";
      try {
        const details = { assessmentTitle, assessmentType, dueDate };
        const instructions = editInstructions.value.trim();
        if (instructions !== initialInstructions) details.instructions = instructions;
        await saveAssessmentDetails(editing, details, attachment, editCohort);
        closeEditor();
        const refreshed = await refreshAssessments();
        render();
        showMessage(editStatus, refreshed === null
          ? "Assessment saved, but the view could not be refreshed. Reload to see the changes."
          : "Assessment details saved.");
        detailTitle.focus();
      } catch (error) {
        showMessage(editError, error.message || "Unable to save assessment details.");
      } finally {
        saving = false;
        controls.forEach((control) => { control.disabled = false; });
        saveEdit.textContent = "Save changes";
      }
    });

    deleteButton.addEventListener("click", async () => {
      if (!representative || editing || saving || !deleteAssignment) return;
      const target = representative;
      const cohort = snapshot(detailRecords);
      saving = true;
      deleteButton.disabled = true;
      showMessage(deleteError, "");
      try {
        if (!(await root.EDTSP.confirmDestructive({
          title: "Delete assessment?",
          message: `Permanently delete “${target.assessmentTitle}” and all its trainee records, including submissions and grades? This cannot be undone.`,
          action: "Delete assessment",
        }))) return;
        await deleteAssignment(target._id, cohort);
        const previous = selected;
        selected = null;
        search.value = previous.search;
        status.value = previous.status;
        const remaining = Array.from(recordsById.values()).filter(record => target.assignmentId
          ? record.assignmentId !== target.assignmentId : record._id !== target._id);
        recordsById = new Map(remaining.map(record => [record._id, record]));
        groups = groupAssessments(remaining);
        render();
        overviewTitle.focus();
        await refreshAssessments();
      } catch (error) {
        showMessage(deleteError, error.message || "Unable to delete this assessment.");
      } finally {
        saving = false;
        deleteButton.disabled = false;
        if (selected) deleteButton.focus();
      }
    });

    byId("backToAssessments").addEventListener("click", () => {
      showMessage(deleteError, "");
      if (!selected || saving) return;
      closeEditor();
      showMessage(editStatus, "");
      const { group, search: previousSearch, status: previousStatus } = selected;
      selected = null;
      search.value = previousSearch;
      status.value = previousStatus;
      render();
      const currentGroup = groups.find((item) => item.key === group.key) ||
        groups.find((item) => item.records.some((record) => record._id === group.records[0]._id));
      (cardButtons.get(currentGroup?.key) || overviewTitle).focus();
    });
    search.addEventListener("input", render);
    status.addEventListener("change", render);
    return {
      update(records) {
        recordsById = new Map(records.map((record) => [record._id, record]));
        groups = groupAssessments(records);
        failed = false;
        render();
      },
      fail() {
        failed = true;
        render();
      },
    };
  }

  root.AssessmentAssignments = { groupAssessments, mount };
})(window);
