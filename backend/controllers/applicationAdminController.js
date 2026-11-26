const mongoose = require("mongoose");

const TrainingApplication = require("../models/TrainingApplication");
const TraineeProfile = require("../models/TraineeProfile");
const Batch = require("../models/Batch");
const { assignTraineeId } = require("../lib/traineeId");
const { sendApplicationDecision } = require("../lib/mailer");
const { streamDocumentFile, MESSAGES } = require("../lib/documentUpload");
const { notifyRecordUpdated } = require("../lib/realtime");

const STATUSES = [
    "Submitted",
    "Under review",
    "Approved",
    "Rejected",
    "Withdrawn"
];

const OPEN_STATUSES = ["Submitted", "Under review"];

// A batch slot is only taken by an approved application, so the stored count is
// always derived from them. Recounting (instead of subtracting one) also heals
// counts that drifted before this rule was enforced.
async function syncBatchFilledCount(batchId) {
    if (!batchId) return;

    try {
        const approved = await TrainingApplication.countDocuments({
            batch: batchId,
            status: "Approved"
        });

        await Batch.updateOne(
            { _id: batchId },
            { $set: { filledCount: approved }, $inc: { __v: 1 } }
        );
    } catch (error) {
        console.error("Batch filled count sync error:", error);
    }
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildFilter(query = {}) {
    const filter = {};

    if (query.status && STATUSES.includes(query.status)) {
        filter.status = query.status;
    }

    const search = String(query.search || "").trim();

    if (search) {
        const pattern = new RegExp(escapeRegex(search), "i");

        filter.$or = [
            { firstName: pattern },
            { lastName: pattern },
            { email: pattern }
        ];
    }

    return filter;
}

function csvValue(value) {
    let text = value === undefined || value === null ? "" : String(value);

    // Spreadsheet formula injection guard.
    if (/^[=+\-@]/.test(text)) {
        text = `'${text}`;
    }

    return `"${text.replace(/"/g, '""')}"`;
}

function formatCsvDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toISOString().slice(0, 10);
}

// ADMIN: List applications with the same filters used by the CSV export
const getAllApplications = async (req, res) => {
    try {
        const applications = await TrainingApplication.find(buildFilter(req.query))
            .populate("user", "firstName lastName email")
            .populate("program", "name")
            .populate("batch", "label slotCapacity filledCount")
            .sort({ submittedAt: -1 });

        return res.status(200).json({
            success: true,
            count: applications.length,
            applications
        });

    } catch (error) {
        console.error("Get applications error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve applications."
        });
    }
};

// ADMIN: Pending applications for the sidebar badge
const getPendingCount = async (req, res) => {
    try {
        const count = await TrainingApplication.countDocuments({
            status: { $in: OPEN_STATUSES }
        });

        return res.status(200).json({ success: true, count });

    } catch (error) {
        console.error("Pending application count error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve the pending application count."
        });
    }
};

// ADMIN: One application with every answer and the applicant's prior history
const getApplication = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const application = await TrainingApplication.findById(req.params.id)
            .populate("user", "firstName lastName email status")
            .populate("program", "name description fee status")
            .populate("batch", "label intakeDate slotCapacity filledCount status")
            .populate("reviewer", "firstName lastName email");

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const previousApplications = application.user
            ? await TrainingApplication.find({
                user: application.user._id,
                _id: { $ne: application._id }
            })
                .select("status submittedAt decidedAt program")
                .populate("program", "name")
                .sort({ submittedAt: -1 })
            : [];

        return res.status(200).json({
            success: true,
            application,
            previousApplications
        });

    } catch (error) {
        console.error("Get application error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve this application."
        });
    }
};

// ADMIN: Approve or reject an application
const decideApplication = async (req, res) => {
    let claimedBatchId = null;
    let approvedProfile = null;

    try {
        const { decision, publicNote, internalNote } = req.body || {};

        if (!["Approved", "Rejected"].includes(decision)) {
            return res.status(400).json({
                success: false,
                message: "Choose either Approved or Rejected."
            });
        }

        if (publicNote && String(publicNote).length > 1000) {
            return res.status(400).json({
                success: false,
                message: "The public message must be 1000 characters or fewer."
            });
        }

        if (internalNote && String(internalNote).length > 2000) {
            return res.status(400).json({
                success: false,
                message: "The internal note must be 2000 characters or fewer."
            });
        }

        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const application = await TrainingApplication.findById(req.params.id)
            .populate("program", "name")
            .populate("batch", "label slotCapacity filledCount status");

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        if (!OPEN_STATUSES.includes(application.status)) {
            return res.status(409).json({
                success: false,
                message: "This application has already been decided or withdrawn."
            });
        }

        application.publicNote = String(publicNote || "").trim();
        application.internalNote = String(internalNote || "").trim();
        application.reviewer = req.user.id;
        application.decidedAt = new Date();

        if (decision === "Approved") {
            // Atomic claim: two admins approving at once cannot oversell a batch.
            const batch = await Batch.findOneAndUpdate(
                {
                    _id: application.batch._id,
                    status: "Open",
                    $expr: { $lt: ["$filledCount", "$slotCapacity"] }
                },
                { $inc: { filledCount: 1, __v: 1 } },
                { new: true }
            );

            if (!batch) {
                return res.status(409).json({
                    success: false,
                    message: "This batch is already full. Close the batch or move the applicant to another batch."
                });
            }

            claimedBatchId = batch._id;

            // Create the profile first so a new record starts at __v 0; the
            // enrollment write is then a normal update that increments it.
            await TraineeProfile.findOneAndUpdate(
                { user: application.user },
                { $setOnInsert: { user: application.user } },
                { upsert: true, setDefaultsOnInsert: true }
            );

            await TraineeProfile.findOneAndUpdate(
                { user: application.user },
                {
                    $set: {
                        program: application.program.name,
                        enrollmentStatus: "Ongoing",
                        // A trainee who reapplies and is approved returns to
                        // the payment ledger with their history intact.
                        paymentsHidden: false
                    },
                    $inc: { __v: 1 }
                },
                { new: true, runValidators: true }
            );

            // The trainee already has an ID from signup; keep it if so.
            approvedProfile = await assignTraineeId(application.user);

            application.status = "Approved";
        } else {
            application.status = "Rejected";
        }

        // The application is no longer "open", so it drops out of the unique
        // partial index and the trainee may apply again if rejected.
        application.openApplication = false;

        await application.save();

        if (application.status === "Approved") {
            await syncBatchFilledCount(application.batch);
        }

        if (approvedProfile) {
            notifyRecordUpdated({
                resource: "trainee",
                id: String(application.user),
                version: approvedProfile.__v,
                actorId: req.user && req.user.id
            });
        }

        const mail = await sendApplicationDecision({
            to: application.email,
            name: `${application.firstName} ${application.lastName}`,
            program: application.program.name,
            batch: application.batch.label,
            decision: application.status,
            publicNote: application.publicNote
        });

        return res.status(200).json({
            success: true,
            message: decision === "Approved"
                ? "Application approved and enrollment activated."
                : "Application rejected.",
            application,
            mail: { sent: Boolean(mail && mail.sent) }
        });

    } catch (error) {
        // Undo the claimed slot so batch counts never drift from approvals.
        if (claimedBatchId) {
            try {
                await Batch.updateOne(
                    { _id: claimedBatchId },
                    { $inc: { filledCount: -1, __v: 1 } }
                );
            } catch (rollbackError) {
                console.error("Batch slot rollback failed:", rollbackError);
            }
        }

        console.error("Decide application error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to record this decision."
        });
    }
};

// ADMIN: Permanently remove an application record
const deleteApplication = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const application = await TrainingApplication.findById(req.params.id);

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const deletedBatchId = application.batch;

        await application.deleteOne();

        // Removing an approved application frees its slot; the recount keeps the
        // batch equal to the number of trainees still approved in it.
        await syncBatchFilledCount(deletedBatchId);

        // Every trainee picker (assessments, cow assignments, record payment)
        // reads the profile's enrolment, not the application, so a deleted
        // application must retire the enrolment. The paid account is also
        // hidden from the payment ledger; the Payment documents stay for
        // audit. A trainee with another approved application is untouched.
        let profile = null;
        let selectorWarning = null;

        if (application.user) {
            try {
                const remainingApproved = await TrainingApplication.countDocuments({
                    user: application.user,
                    status: "Approved"
                });

                if (remainingApproved === 0) {
                    profile = await TraineeProfile.findOneAndUpdate(
                        { user: application.user },
                        {
                            $set: {
                                enrollmentStatus: "Inactive",
                                paymentsHidden: true
                            },
                            $inc: { __v: 1 }
                        },
                        { new: true, runValidators: true }
                    );
                }
            } catch (retireError) {
                console.error("Retire trainee after application delete error:", retireError);
                selectorWarning =
                    "The application was deleted, but this trainee could not be removed from the trainee lists. Set the enrolment status to Inactive in Trainees.";
            }
        }

        if (profile) {
            notifyRecordUpdated({
                resource: "trainee",
                id: String(profile.user),
                version: profile.__v,
                actorId: req.user && req.user.id
            });
        }

        return res.status(200).json({
            success: true,
            message: selectorWarning
                ? `Application deleted. ${selectorWarning}`
                : "Application deleted.",
            id: String(application._id)
        });

    } catch (error) {
        console.error("Delete application error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete this application."
        });
    }
};

// ADMIN: CSV export with the current filters
const exportApplications = async (req, res) => {
    try {
        const applications = await TrainingApplication.find(buildFilter(req.query))
            .populate("program", "name")
            .populate("batch", "label")
            .sort({ submittedAt: -1 });

        const header = [
            "Reference",
            "First name",
            "Last name",
            "Email",
            "Phone",
            "Program",
            "Batch",
            "Submitted",
            "Status",
            "Decided",
            "Public note",
            "Internal note"
        ];

        const rows = applications.map(application => [
            String(application._id),
            application.firstName,
            application.lastName,
            application.email,
            application.phone,
            application.program ? application.program.name : "",
            application.batch ? application.batch.label : "",
            formatCsvDate(application.submittedAt),
            application.status,
            formatCsvDate(application.decidedAt),
            application.publicNote,
            application.internalNote
        ]);

        const csv = [header, ...rows]
            .map(row => row.map(csvValue).join(","))
            .join("\r\n");

        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="applications-${formatCsvDate(new Date())}.csv"`
        );

        return res.status(200).send(csv);

    } catch (error) {
        console.error("Export applications error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to export applications."
        });
    }
};

// ADMIN: Open a document attached to any application
const downloadApplicationDocument = async (req, res) => {
    try {
        if (
            !mongoose.Types.ObjectId.isValid(req.params.id) ||
            !mongoose.Types.ObjectId.isValid(req.params.fileId)
        ) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        const application = await TrainingApplication.findById(req.params.id);

        if (!application) {
            return res.status(404).json({
                success: false,
                message: "Application not found."
            });
        }

        let file = null;

        (application.documents || []).forEach(entry => {
            (entry.files || []).forEach(candidate => {
                if (String(candidate.fileId) === String(req.params.fileId)) {
                    file = candidate;
                }
            });
        });

        if (!file) {
            return res.status(404).json({
                success: false,
                message: "That document was not found on this application."
            });
        }

        return await streamDocumentFile(res, file);

    } catch (error) {
        console.error("Download application document error:", error);

        if (res.headersSent) {
            return res.end();
        }

        return res.status(500).json({
            success: false,
            message: MESSAGES.unavailable
        });
    }
};

module.exports = {
    getAllApplications,
    getPendingCount,
    getApplication,
    decideApplication,
    deleteApplication,
    exportApplications,
    downloadApplicationDocument
};
