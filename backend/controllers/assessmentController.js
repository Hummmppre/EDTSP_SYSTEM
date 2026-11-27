
const mongoose = require("mongoose");
const Assessment = require("../models/Assessment");
const User = require("../models/User");
const { sendAdminAssessmentSubmitted } = require("../lib/mailer");
const { currentVersionOf } = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");
const {
    MESSAGES,
    sniffContentType,
    safeFilename,
    storeUploadedFile,
    deleteUploadedFile
} = require("../lib/documentUpload");

// GET: Retrieve assessments belonging to the logged-in trainee
const getMyAssessments = async (req, res) => {
    try {
        const assessments = await Assessment.find({
            user: req.user.id
        }).sort({ createdAt: -1 });

        return res.status(200).json({
            success: true,
            count: assessments.length,
            assessments
        });

    } catch (error) {
        console.error("Get assessments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve assessments."
        });
    }
};

// POST: Trainee submits answers/attachment for an assigned assessment
const submitAssessment = async (req, res) => {
    let storedFileId = null;

    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        const assessment = await Assessment.findOne({
            _id: req.params.id,
            user: req.user.id
        });

        if (!assessment) {
            return res.status(404).json({
                success: false,
                message: "Assessment not found."
            });
        }

        if (assessment.status === "Graded") {
            return res.status(409).json({
                success: false,
                message: "This assessment has already been graded."
            });
        }

        if (assessment.status === "Completed") {
            return res.status(409).json({
                success: false,
                message: "You have already submitted this assessment."
            });
        }

        const submissionNotes = String((req.body && req.body.submissionNotes) || "").trim();

        if (submissionNotes.length > 2000) {
            return res.status(400).json({
                success: false,
                message: "Submission notes must be 2000 characters or fewer."
            });
        }

        if (!submissionNotes && !req.file) {
            return res.status(400).json({
                success: false,
                message: "Enter your answers or attach a file before submitting."
            });
        }

        let submissionAttachment = null;

        if (req.file) {
            const contentType = sniffContentType(req.file.buffer);

            if (!contentType) {
                return res.status(400).json({
                    success: false,
                    message: MESSAGES.wrongType
                });
            }

            const filename = safeFilename(req.file.originalname);

            storedFileId = String(
                await storeUploadedFile({
                    buffer: req.file.buffer,
                    filename,
                    contentType,
                    userId: req.user.id,
                    documentType: "assessment_submission"
                })
            );

            submissionAttachment = {
                fileId: storedFileId,
                filename,
                contentType,
                size: req.file.size
            };
        }

        assessment.status = "Completed";
        assessment.submittedAt = new Date();
        assessment.submissionNotes = submissionNotes;
        if (submissionAttachment) {
            assessment.submissionAttachment = submissionAttachment;
        }

        try {
            await assessment.save();
        } catch (saveError) {
            if (storedFileId) {
                await deleteUploadedFile(storedFileId);
            }
            throw saveError;
        }

        notifyRecordUpdated({
            resource: "assessment",
            id: String(assessment._id),
            version: currentVersionOf(assessment),
            actorId: req.user.id
        });

        const trainee = await User.findById(req.user.id)
            .select("firstName lastName email")
            .lean();

        const adminMail = await sendAdminAssessmentSubmitted({
            traineeName: trainee
                ? `${trainee.firstName} ${trainee.lastName}`.trim()
                : "Trainee",
            traineeEmail: trainee ? trainee.email : "",
            assessmentTitle: assessment.assessmentTitle,
            subject: assessment.subject,
            submittedAt: assessment.submittedAt,
            submissionNotes: assessment.submissionNotes
        });

        return res.status(200).json({
            success: true,
            message: "Assessment submitted successfully.",
            assessment,
            mail: { sent: Boolean(adminMail && adminMail.sent) }
        });
    } catch (error) {
        console.error("Submit assessment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to submit this assessment."
        });
    }
};

module.exports = { getMyAssessments, submitAssessment };
