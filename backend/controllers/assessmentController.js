const mongoose = require("mongoose");
const Assessment = require("../models/Assessment");
const User = require("../models/User");
const { sendAdminAssessmentSubmitted } = require("../lib/mailer");
const { currentVersionOf, readExpectedVersion, versionFilter, sendVersionConflict } = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");
const { MESSAGES, sniffContentType, safeFilename, storeUploadedFile, deleteUploadedFile } = require("../lib/documentUpload");

const getMyAssessments = async (req, res) => {
    try {
        const assessments = await Assessment.find({ user: req.user.id }).sort({ createdAt: -1 });
        return res.status(200).json({ success: true, count: assessments.length, assessments });
    } catch (error) {
        console.error("Get assessments error:", error);
        return res.status(500).json({ success: false, message: "Unable to retrieve assessments." });
    }
};

const submitAssessment = async (req, res) => {
    const fail = (status, message) => res.status(status).json({ success: false, message });
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) return fail(404, "Assessment not found.");
        const expected = readExpectedVersion(req.body);
        if (expected.invalid) return fail(400, "A valid version is required.");
        const owner = { _id: req.params.id, user: req.user.id };
        const original = await Assessment.findOne(owner);
        if (!original) return fail(404, "Assessment not found.");
        if (currentVersionOf(original) !== expected.value) return sendVersionConflict(res, { currentVersion: currentVersionOf(original) });
        if (original.status === "Graded") return fail(409, "This assessment has already been graded.");
        if (original.status === "Completed") return fail(409, "You have already submitted this assessment.");

        const submissionNotes = String(req.body.submissionNotes || "").trim();
        if (submissionNotes.length > 2000) return fail(400, "Submission notes must be 2000 characters or fewer.");
        if (!submissionNotes && !req.file) return fail(400, "Enter your answers or attach a file before submitting.");
        const changes = { status: "Completed", submittedAt: new Date(), submissionNotes };
        if (req.file) {
            const contentType = sniffContentType(req.file.buffer);
            if (!contentType) return fail(400, MESSAGES.wrongType);
            const filename = safeFilename(req.file.originalname);
            const stored = await storeUploadedFile({ buffer: req.file.buffer, filename, contentType,
                userId: req.user.id, documentType: "assessment_submission" });
            changes.submissionAttachment = {
                fileId: stored.key, url: stored.url || "", filename, contentType, size: req.file.size
            };
        }
        let assessment;
        try {
            assessment = await Assessment.findOneAndUpdate(
                { ...owner, status: "Pending", ...versionFilter(expected.value) },
                { $set: changes, $inc: { __v: 1 } }, { new: true, runValidators: true }
            );
        } catch (error) {
            // An ambiguous write may already reference the blob.
            if (changes.submissionAttachment && error.name === "ValidationError") await deleteUploadedFile(changes.submissionAttachment.fileId);
            throw error;
        }
        if (!assessment) {
            if (changes.submissionAttachment) await deleteUploadedFile(changes.submissionAttachment.fileId);
            const current = await Assessment.findOne(owner);
            if (!current) return fail(404, "Assessment not found.");
            return sendVersionConflict(res, { currentVersion: currentVersionOf(current) });
        }
        notifyRecordUpdated({ resource: "assessment", id: String(assessment._id), version: currentVersionOf(assessment), actorId: req.user.id });
        const trainee = await User.findById(req.user.id).select("firstName lastName email").lean();
        const adminMail = await sendAdminAssessmentSubmitted({
            traineeName: trainee ? `${trainee.firstName} ${trainee.lastName}`.trim() : "Trainee",
            traineeEmail: trainee ? trainee.email : "", assessmentTitle: assessment.assessmentTitle,
            subject: assessment.subject, submittedAt: assessment.submittedAt, submissionNotes: assessment.submissionNotes
        });
        return res.status(200).json({ success: true, message: "Assessment submitted successfully.", assessment,
            mail: { sent: Boolean(adminMail && adminMail.sent) } });
    } catch (error) {
        console.error("Submit assessment error:", error);
        return fail(500, "Unable to submit this assessment.");
    }
};
module.exports = { getMyAssessments, submitAssessment };
