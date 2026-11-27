const User = require("../models/User");
const TraineeProfile = require("../models/TraineeProfile");
const TrainingApplication = require("../models/TrainingApplication");
// Population resolves the program's live status, so its model must exist here.
require("../models/Program");
require("../models/Batch");
const { fullName } = require("./cowMaintenance");

// A trainee can take on an animal while their enrolment is running and the
// program they were approved into is still open. Closing a program retires
// everyone enrolled in it from new cow assignments.
const ENROLLED_STATUS = "Ongoing";
const ACTIVE_PROGRAM_STATUS = "Open";

const NOT_ASSIGNABLE_MESSAGE =
    "Cows can only be assigned to trainees currently enrolled in an active training program.";

// The newest approved application is the source of truth for a trainee's
// program, the same way the trainee table and exporter read it.
async function newestApprovedApplications(userIds) {
    const applications = await TrainingApplication.find({
        user: { $in: userIds },
        status: "Approved"
    })
        .populate("program", "name status")
        .populate("batch", "label")
        .sort({ decidedAt: -1, submittedAt: -1 })
        .lean();

    const map = new Map();

    applications.forEach(application => {
        const key = String(application.user);

        if (!map.has(key)) {
            map.set(key, application);
        }
    });

    return map;
}

function hasActiveProgram(application) {
    return Boolean(
        application &&
            application.program &&
            application.program.status === ACTIVE_PROGRAM_STATUS
    );
}

// ADMIN: every trainee who may be given a cow today
async function listAssignableTrainees() {
    const profiles = await TraineeProfile.find({
        enrollmentStatus: ENROLLED_STATUS
    })
        .select("user traineeId enrollmentStatus")
        .lean();

    if (profiles.length === 0) return [];

    const userIds = profiles.map(profile => profile.user);

    const [users, applications] = await Promise.all([
        User.find({ _id: { $in: userIds }, role: "trainee" })
            .select("firstName lastName")
            .lean(),
        newestApprovedApplications(userIds)
    ]);

    const profileByUser = new Map(
        profiles.map(profile => [String(profile.user), profile])
    );

    return users
        .map(user => ({
            user,
            profile: profileByUser.get(String(user._id)),
            application: applications.get(String(user._id))
        }))
        .filter(entry => hasActiveProgram(entry.application))
        .map(entry => ({
            userId: String(entry.user._id),
            fullName: fullName(entry.user),
            traineeId: entry.profile.traineeId || null,
            programId: entry.application.program
                ? String(entry.application.program._id)
                : null,
            programName: entry.application.program.name || null,
            batchId: entry.application.batch
                ? String(entry.application.batch._id)
                : null,
            batchLabel: entry.application.batch
                ? entry.application.batch.label
                : null
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

// Validates one trainee against the same rule the list above applies.
async function checkTraineeEligibility(userId) {
    const [user, profile] = await Promise.all([
        User.findOne({ _id: userId, role: "trainee" })
            .select("firstName lastName email")
            .lean(),
        TraineeProfile.findOne({ user: userId })
            .select("enrollmentStatus")
            .lean()
    ]);

    if (!user) {
        return { eligible: false, reason: "not_found", trainee: null };
    }

    if (!profile || profile.enrollmentStatus !== ENROLLED_STATUS) {
        return { eligible: false, reason: "not_enrolled", trainee: user };
    }

    const applications = await newestApprovedApplications([user._id]);

    if (!hasActiveProgram(applications.get(String(user._id)))) {
        return { eligible: false, reason: "program_inactive", trainee: user };
    }

    return { eligible: true, reason: null, trainee: user };
}

module.exports = {
    listAssignableTrainees,
    checkTraineeEligibility,
    NOT_ASSIGNABLE_MESSAGE
};
