const TraineeProfile = require("../models/TraineeProfile");
const TrainingApplication = require("../models/TrainingApplication");

// The gate is deliberately explicit: a profile status alone is not enough.
// An active/completed enrollment must also have an approved application, which
// is where the program and batch actually come from.
const ENROLLED_STATUSES = new Set(["Ongoing", "Completed"]);

const ENROLLMENT_REQUIRED_MESSAGE =
  "You must be enrolled in a training program to access this page.";

const OPEN_APPLICATION_STATUSES = ["Submitted", "Under review"];

function programSummary(application) {
  const program = application && application.program;

  if (!program || typeof program !== "object") return null;

  return {
    id: String(program._id || ""),
    name: program.name || "",
    status: program.status || "Open"
  };
}

function batchSummary(application) {
  const batch = application && application.batch;

  if (!batch || typeof batch !== "object") return null;

  return {
    id: String(batch._id || ""),
    label: batch.label || ""
  };
}

async function getEnrollmentAccess(userId) {
  const [profile, approvedApplication] = await Promise.all([
    TraineeProfile.findOne({ user: userId }).lean(),
    TrainingApplication.findOne({
      user: userId,
      status: "Approved"
    })
      .sort({ decidedAt: -1, submittedAt: -1 })
      .populate("program", "name status")
      .populate("batch", "label")
      .lean()
  ]);

  const status = (profile && profile.enrollmentStatus) || "Pending";
  const activeStatus = ENROLLED_STATUSES.has(status);

  if (!activeStatus || !approvedApplication) {
    // Distinguish "waiting for the office" from "nothing submitted" so the
    // Apply page can keep showing the right status without an extra lookup.
    const openApplication = await TrainingApplication.findOne({
      user: userId,
      status: { $in: OPEN_APPLICATION_STATUSES }
    })
      .select("_id")
      .lean();

    return {
      status,
      enrolled: false,
      readOnly: false,
      reason: openApplication ? "awaiting_decision" : "not_enrolled",
      program: programSummary(approvedApplication),
      batch: batchSummary(approvedApplication)
    };
  }

  const program = programSummary(approvedApplication);
  const programClosed = Boolean(program && program.status === "Closed");
  const completed = status === "Completed";

  return {
    status,
    enrolled: true,
    readOnly: completed || programClosed,
    reason: completed ? "completed" : programClosed ? "program_closed" : null,
    program,
    batch: batchSummary(approvedApplication)
  };
}

module.exports = {
  getEnrollmentAccess,
  ENROLLMENT_REQUIRED_MESSAGE
};
