
const mongoose = require("mongoose");
const Assessment = require("../models/Assessment");
const User = require("../models/User");
const {
    sendAssessmentAssigned,
    sendAssessmentGraded
} = require("../lib/mailer");
const {
    currentVersionOf,
    readExpectedVersion,
    sendVersionConflict,
    versionFilter
} = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");
const { listAssignableTrainees } = require("../lib/traineeEligibility");
const {
    MESSAGES,
    sniffContentType,
    safeFilename,
    storeUploadedFile,
    deleteUploadedFile,
    streamDocumentFile
} = require("../lib/documentUpload");

const NOT_ENROLLED_MESSAGE =
    "Assessments can only be assigned to trainees currently enrolled in an active training program.";

function parseDueDate(value) {
    if (value == null || (typeof value === "string" && !value.trim())) {
        return null;
    }

    if (typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) {
        throw new TypeError("Invalid due date type.");
    }

    if (typeof value === "string") {
        const raw = value.trim();
        const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?=$|[Tt\s])/.exec(raw);
        const monthFirst = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?=$|\s)/.exec(raw);
        const parts = yearFirst || monthFirst;

        // The built-in date parser can silently roll dates such as February 30 into March.
        if (parts) {
            const [, year, month, day] = yearFirst
                ? parts.map(Number)
                : [0, Number(parts[3]), Number(parts[1]), Number(parts[2])];
            const check = new Date(0);
            check.setUTCFullYear(year, month - 1, day);
            if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
                throw new RangeError("Invalid due date calendar day.");
            }
        }
    }

    // Use the same cast as persistence so valid legacy input formats keep their meaning.
    return Assessment.schema.path("dueDate").cast(value);
}

// ADMIN: Create and assign an assessment
const createAssessment = async (req, res) => {
    let storedFileId = null;

    try {
        const {
    programId,
    batchId,
    assessmentTitle,
    subject,
    assessmentType,
    totalScore,
    dueDate,
    remarks
} = req.body || {};

        // The form posts multipart so the optional attachment can travel with
        // the assessment fields; one trainee id arrives as a plain string.
        const rawTraineeIds = (req.body || {}).traineeIds;
        const traineeIds = Array.isArray(rawTraineeIds)
            ? rawTraineeIds
            : rawTraineeIds
                ? [rawTraineeIds]
                : [];
        // Validate required fields
        if (
            !Array.isArray(traineeIds) ||
            traineeIds.length === 0 ||
            !assessmentTitle ||
            !subject ||
            totalScore === undefined
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide trainees, title, subject, and total score."
            });
        }

        if (
            !mongoose.Types.ObjectId.isValid(programId) ||
            !mongoose.Types.ObjectId.isValid(batchId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Select the program and batch these trainees belong to."
            });
        }

        if (
            !Number.isFinite(Number(totalScore)) ||
            Number(totalScore) < 1
        ) {
            return res.status(400).json({
                success: false,
                message: "Total score must be at least 1."
            });
        }

        let parsedDueDate;
        try {
            parsedDueDate = parseDueDate(dueDate);
        } catch (error) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid due date."
            });
        }

        let attachment = null;

        if (req.file) {
            const contentType = sniffContentType(req.file.buffer);

            if (!contentType) {
                return res.status(400).json({
                    success: false,
                    message: MESSAGES.wrongType
                });
            }

            attachment = {
                fileId: null,
                filename: safeFilename(req.file.originalname),
                contentType,
                size: req.file.size
            };
        }

        // Validate trainee IDs
        const invalidIds = traineeIds.filter(
            id => !mongoose.Types.ObjectId.isValid(id)
        );

        if (invalidIds.length > 0) {
            return res.status(400).json({
                success: false,
                message: "One or more trainee IDs are invalid."
            });
        }

        // Find valid trainee accounts
        const trainees = await User.find({
            _id: { $in: traineeIds },
            role: "trainee",
            status: "active"
        }).select("_id firstName lastName email");

        if (trainees.length !== new Set(traineeIds.map(String)).size) {
            return res.status(400).json({
                success: false,
                message: "Some trainee accounts do not exist or are inactive."
            });
        }

        // Only trainees in a running enrolment of an open program are eligible.
        const assignable = new Map(
            (await listAssignableTrainees()).map(trainee => [
                trainee.userId,
                trainee
            ])
        );

        const selected = trainees.map(trainee =>
            assignable.get(String(trainee._id))
        );

        if (selected.some(trainee => !trainee)) {
            return res.status(400).json({
                success: false,
                message: NOT_ENROLLED_MESSAGE
            });
        }

        // One assessment belongs to one program and one batch, so every
        // selected trainee must come from the chosen pair.
        if (
            selected.some(
                trainee =>
                    trainee.programId !== String(programId) ||
                    trainee.batchId !== String(batchId)
            )
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "All selected trainees must be in the chosen program and batch."
            });
        }
        // Write the optional brief once and let every record share it; a
        // failed insert removes both the records and the stored file.
        if (attachment) {
            storedFileId = String(
                await storeUploadedFile({
                    buffer: req.file.buffer,
                    filename: attachment.filename,
                    contentType: attachment.contentType,
                    userId: req.user && req.user.id,
                    documentType: "assessment"
                })
            );

            attachment.fileId = storedFileId;
        }

        let assessments;

        try {
            // Create one assessment record for each trainee
            assessments = await Assessment.insertMany(
                trainees.map(trainee => ({
                    user: trainee._id,
                    assessmentTitle: assessmentTitle.trim(),
                    subject: subject.trim(),
                    assessmentType: assessmentType || "",
                    totalScore: Number(totalScore),
                    // The assessment is dated when the admin creates it.
                    assessmentDate: new Date(),
                    dueDate: parsedDueDate,
                    remarks: remarks || "",
                    status: "Pending",
                    ...(attachment ? { attachment } : {})
                })),
                { ordered: false }
            );
        } catch (error) {
            if (storedFileId) {
                await Assessment.deleteMany({
                    "attachment.fileId": storedFileId
                });
                await deleteUploadedFile(storedFileId);
            }

            throw error;
        }

        // Notify each trainee; a failed email never blocks the assignment.
        const notifications = await Promise.all(
            assessments.map(assessment => {
                const trainee = trainees.find(
                    item => String(item._id) === String(assessment.user)
                );

                if (!trainee) return { sent: false };

                return sendAssessmentAssigned({
                    to: trainee.email,
                    name: `${trainee.firstName} ${trainee.lastName}`,
                    assessmentTitle: assessment.assessmentTitle,
                    subject: assessment.subject,
                    assessmentDate: assessment.assessmentDate,
                    totalScore: assessment.totalScore
                });
            })
        );

        return res.status(201).json({
            success: true,
            message: "Assessment assigned successfully.",
            count: assessments.length,
            mail: { sent: notifications.filter(result => result.sent).length },
            assessments
        });

    } catch (error) {
        console.error("Create assessment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create or assign assessment."
        });
    }
};

   // ADMIN: View all assessment records and summary
const getAllAssessments = async (req, res) => {
    try {
        const assessments = await Assessment.find()
            .populate("user", "firstName lastName email")
            .sort({ createdAt: -1 });

        const totalAssessments = assessments.length;

        const pendingAssessments = assessments.filter(
            assessment => assessment.status === "Pending"
        ).length;

        const gradedAssessments = assessments.filter(
            assessment => assessment.status === "Graded"
        ).length;

        const gradedRecords = assessments.filter(
            assessment =>
                assessment.status === "Graded" &&
                assessment.score !== null &&
                assessment.score !== undefined
        );

        const averageScore = gradedRecords.length > 0
            ? gradedRecords.reduce(
                (total, assessment) =>
                    total + (assessment.score / assessment.totalScore) * 100,
                0
            ) / gradedRecords.length
            : 0;

        return res.status(200).json({
            success: true,
            count: totalAssessments,
            assessments,
            summary: {
                totalAssessments,
                pendingAssessments,
                gradedAssessments,
                averageScore: Number(averageScore.toFixed(1))
            }
        });

    } catch (error) {
        console.error("Get all assessments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve assessments."
        });
    }
};


// ADMIN: Trainees an assessment may be assigned to right now
const getAllTrainees = async (req, res) => {
    try {
        const assignable = await listAssignableTrainees();

        return res.status(200).json({
            success: true,
            count: assignable.length,
            trainees: assignable.map(trainee => ({
                _id: trainee.userId,
                fullName: trainee.fullName,
                traineeId: trainee.traineeId,
                programId: trainee.programId,
                programName: trainee.programName,
                batchId: trainee.batchId,
                batchLabel: trainee.batchLabel
            }))
        });

    } catch (error) {
        console.error("Get trainees error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve trainee accounts."
        });
    }
};


// ADMIN: Grade an assessment
const gradeAssessment = async (req, res) => {
    try {
        const { score, remarks } = req.body || {};
        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        if (
            score === undefined ||
            !Number.isFinite(Number(score)) ||
            Number(score) < 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid score."
            });
        }

        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        const assessment = await Assessment.findById(req.params.id);

        if (!assessment) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        if (Number(score) > assessment.totalScore) {
            return res.status(400).json({
                success: false,
                message: "Score cannot exceed the total score."
            });
        }

        // Compare-and-set: only the version the admin read may be updated, and
        // the same write advances it. A parallel edit gets null here.
        const update = {
            $set: {
                score: Number(score),
                status: "Graded"
            },
            $inc: { __v: 1 }
        };

        if (remarks !== undefined) {
            update.$set.remarks = remarks;
        }

        const graded = await Assessment.findOneAndUpdate(
            { _id: assessment._id, ...versionFilter(expectedVersion.value) },
            update,
            { new: true, runValidators: true }
        );

        if (!graded) {
            const current = await Assessment.findById(assessment._id).lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current
            });
        }

        notifyRecordUpdated({
            resource: "assessment",
            id: String(graded._id),
            version: currentVersionOf(graded),
            actorId: req.user && req.user.id
        });

        const trainee = await User.findById(graded.user).select(
            "firstName lastName email"
        );

        const mail = trainee
            ? await sendAssessmentGraded({
                to: trainee.email,
                name: `${trainee.firstName} ${trainee.lastName}`,
                assessmentTitle: graded.assessmentTitle,
                subject: graded.subject,
                score: graded.score,
                totalScore: graded.totalScore,
                remarks: graded.remarks
            })
            : { sent: false };

        return res.status(200).json({
            success: true,
            message: "Assessment graded successfully.",
            mail: { sent: Boolean(mail.sent) },
            assessment: graded
        });

    } catch (error) {
        console.error("Grade assessment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to grade assessment."
        });
    }
};

// ADMIN: Permanently remove an assessment record
const deleteAssessment = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        const assessment = await Assessment.findByIdAndDelete(req.params.id);

        if (!assessment) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Assessment deleted.",
            id: String(assessment._id)
        });

    } catch (error) {
        console.error("Delete assessment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete this assessment."
        });
    }
};

// ADMIN/TRAINEE: Open the optional file attached to an assessment
const getAssessmentAttachment = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        const assessment = await Assessment.findById(req.params.id)
            .select("user attachment submissionAttachment")
            .lean();

        if (!assessment) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        const isAdmin = req.user && req.user.role === "admin";
        const isOwner =
            req.user &&
            String(assessment.user) === String(req.user.id || req.user._id);

        if (!isAdmin && !isOwner) {
            return res.status(403).json({
                success: false,
                message: "Access denied."
            });
        }

        const isSubmission = req.query && req.query.kind === "submission";
        const targetFile = isSubmission
            ? assessment.submissionAttachment
            : assessment.attachment;

        if (!targetFile || !targetFile.fileId) {
            return res.status(404).json({
                success: false,
                message: isSubmission
                    ? "This assessment has no submitted file."
                    : "This assessment has no attached file."
            });
        }

        return streamDocumentFile(res, targetFile);

    } catch (error) {
        console.error("Get assessment attachment error:", error);

        if (res.headersSent) {
            res.end();
            return undefined;
        }

        return res.status(500).json({
            success: false,
            message: MESSAGES.unavailable
        });
    }
};

module.exports = {
    createAssessment,
    getAllAssessments,
    getAllTrainees,
    gradeAssessment,
    deleteAssessment,
    getAssessmentAttachment
};
