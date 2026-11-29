const User = require("../models/User");
const TraineeProfile = require("../models/TraineeProfile");
const { assignTraineeId } = require("../lib/traineeId");
const { currentVersionOf, versionFilter } = require("../lib/versioning");
const { requiredVersion, profileWriteMiss, replaceAvatar } = require("../lib/profileMutations");
const { notifyRecordUpdated } = require("../lib/realtime");
const { getEnrollmentAccess } = require("../lib/enrollmentAccess");
const { streamAvatar } = require("../lib/avatarUpload");

function failure(res, error, message) {
    console.error(message, error);
    return res.status(500).json({ success: false, message });
}

async function getMyProfile(req, res) {
    try {
        const user = await User.findById(req.user.id).select("-password -resetPasswordToken -resetPasswordExpires");
        if (!user || user.role !== "trainee") {
            return res.status(404).json({ success: false, message: "Trainee account not found." });
        }
        let profile = await TraineeProfile.findOne({ user: req.user.id });
        if (!profile?.traineeId) profile = await assignTraineeId(req.user.id);
        return res.status(200).json({ success: true, user, profile });
    } catch (error) {
        return failure(res, error, "Unable to retrieve trainee information.");
    }
}

async function updateMyProfile(req, res) {
    try {
        const version = requiredVersion(req, res);
        if (version === null) return;
        const updates = {};
        for (const field of ["phone", "address"]) {
            if (req.body[field] !== undefined) updates[field] = req.body[field];
        }
        const filter = { user: req.user.id };
        const profile = await TraineeProfile.findOneAndUpdate({ ...filter, ...versionFilter(version) },
            { $set: updates, $inc: { __v: 1 } }, { new: true, runValidators: true });
        if (!profile) return await profileWriteMiss(TraineeProfile, filter, res);
        notifyRecordUpdated({ resource: "trainee", id: String(req.user.id), version: currentVersionOf(profile), actorId: req.user.id });
        return res.status(200).json({ success: true, message: "Profile updated successfully.", profile });
    } catch (error) {
        return failure(res, error, "Unable to update trainee profile.");
    }
}

async function getMyAvatar(req, res) {
    try {
        const profile = await TraineeProfile.findOne({ user: req.user.id }).select("avatar");
        if (!profile?.avatar?.fileId) return res.status(404).json({ success: false, message: "No profile picture is set." });
        return await streamAvatar(res, profile.avatar);
    } catch (error) {
        return failure(res, error, "Unable to load your profile picture.");
    }
}

async function uploadMyAvatar(req, res) {
    try {
        return await replaceAvatar(req, res, TraineeProfile, { user: req.user.id }, "trainee-avatar");
    } catch (error) {
        return failure(res, error, "Unable to save your profile picture. Please try again.");
    }
}

async function getMyEnrollment(req, res) {
    try {
        const enrollment = await getEnrollmentAccess(req.user.id);
        return res.status(200).json({ success: true, enrollment });
    } catch (error) {
        return failure(res, error, "Unable to verify your enrollment.");
    }
}

module.exports = { getMyProfile, getMyEnrollment, updateMyProfile, getMyAvatar, uploadMyAvatar };
