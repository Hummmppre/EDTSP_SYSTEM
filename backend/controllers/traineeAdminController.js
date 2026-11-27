const mongoose = require("mongoose");

const User = require("../models/User");
const TraineeProfile = require("../models/TraineeProfile");
const TrainingApplication = require("../models/TrainingApplication");
const Payment = require("../models/Payment");
const Assessment = require("../models/Assessment");
const Cow = require("../models/Cow");
const MaintenanceActivity = require("../models/MaintenanceActivity");
const {
    currentVersionOf,
    readExpectedVersion,
    sendVersionConflict,
    versionFilter
} = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");

const ACCOUNT_STATUSES = ["active", "inactive"];

// Newest approved application per user. It is the source of truth for the
// trainee's program and batch, the same way the payment ledger reads it.
async function approvedApplicationByUser(userIds) {
    const applications = await TrainingApplication.find({
        user: { $in: userIds },
        status: "Approved"
    })
        .populate("program", "name")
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

function traineeRow(user, profile, application) {
    return {
        userId: String(user._id),
        firstName: user.firstName,
        lastName: user.lastName,
        fullName: `${user.firstName} ${user.lastName}`.trim(),
        email: user.email,
        traineeId: (profile && profile.traineeId) || null,
        programName: application && application.program
            ? application.program.name
            : null,
        batchLabel: application && application.batch
            ? application.batch.label
            : null,
        approvedAt: application ? application.decidedAt : null,
        enrollmentStatus: (profile && profile.enrollmentStatus) || "Pending",
        version: currentVersionOf(profile),
        accountStatus: user.status || "active",
        // Applications collect contact details before a profile is edited.
        phone: (profile && profile.phone) || (application && application.phone) || "",
        address: (profile && profile.address) || (application && application.address) || "",
        createdAt: user.createdAt || null
    };
}

function summarize(rows) {
    const countBy = status =>
        rows.filter(row => row.enrollmentStatus === status).length;

    return {
        total: rows.length,
        ongoing: countBy("Ongoing"),
        pending: countBy("Pending"),
        completed: countBy("Completed")
    };
}

// A profile is required before a versioned update can run. Upserting here is
// safe: a concurrent first save is resolved by re-reading the winner.
async function ensureProfile(userId) {
    try {
        return await TraineeProfile.findOneAndUpdate(
            { user: userId },
            { $setOnInsert: { user: userId } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
    } catch (error) {
        if (error && error.code === 11000) {
            return TraineeProfile.findOne({ user: userId });
        }

        throw error;
    }
}

async function loadTrainee(userId) {
    const user = await User.findById(userId)
        .select("firstName lastName email status createdAt")
        .lean();

    if (!user) return null;

    const profile = await TraineeProfile.findOne({ user: user._id }).lean();
    const applications = await approvedApplicationByUser([user._id]);

    return traineeRow(user, profile, applications.get(String(user._id)));
}

// Every registered trainee with their live profile and program. Shared with
// the Google Sheets exporter so the sheet matches the admin table.
async function loadTraineeRows() {
    const users = await User.find({ role: "trainee" })
        .select("firstName lastName email status createdAt")
        .sort({ lastName: 1, firstName: 1 })
        .lean();

    const userIds = users.map(user => user._id);

    const profiles = userIds.length
        ? await TraineeProfile.find({ user: { $in: userIds } }).lean()
        : [];

    const applications = userIds.length
        ? await approvedApplicationByUser(userIds)
        : new Map();

    const profileByUser = new Map(
        profiles.map(profile => [String(profile.user), profile])
    );

    return users.map(user => traineeRow(
        user,
        profileByUser.get(String(user._id)),
        applications.get(String(user._id))
    ));
}

// ADMIN: every registered trainee with their live profile and program
const getTrainees = async (req, res) => {
    try {
        const trainees = await loadTraineeRows();

        return res.status(200).json({
            success: true,
            count: trainees.length,
            summary: summarize(trainees),
            trainees
        });

    } catch (error) {
        console.error("Get trainees error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve trainees."
        });
    }
};

// ADMIN: trainees registered since this administrator last opened the
// Trainees page, for the sidebar badge
const getNewTraineeCount = async (req, res) => {
    try {
        const admin = await User.findById(req.user.id)
            .select("traineesSeenAt")
            .lean();

        const filter = { role: "trainee" };

        if (admin && admin.traineesSeenAt) {
            filter.createdAt = { $gt: admin.traineesSeenAt };
        }

        const count = await User.countDocuments(filter);

        return res.status(200).json({ success: true, count });

    } catch (error) {
        console.error("New trainee count error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve the new trainee count."
        });
    }
};

// ADMIN: clear the new-trainee badge after the Trainees page is opened
const markTraineesSeen = async (req, res) => {
    try {
        const seenAt = new Date();

        await User.updateOne(
            { _id: req.user.id },
            { $set: { traineesSeenAt: seenAt } }
        );

        return res.status(200).json({ success: true, seenAt });

    } catch (error) {
        console.error("Mark trainees seen error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update the trainee notification state."
        });
    }
};

// ADMIN: update the details an administrator owns on a trainee record
const updateTrainee = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.userId)) {
            return res.status(404).json({
                success: false,
                message: "Trainee not found."
            });
        }

        const user = await User.findById(req.params.userId);

        if (!user || user.role !== "trainee") {
            return res.status(404).json({
                success: false,
                message: "Trainee not found."
            });
        }

        const body = req.body || {};
        const expectedVersion = readExpectedVersion(body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const profileSet = {};
        let clearTraineeId = false;

        if (body.traineeId !== undefined) {
            const traineeId = String(body.traineeId).trim().toUpperCase();

            if (traineeId === "") {
                clearTraineeId = true;
            } else if (!/^[A-Z0-9-]{3,30}$/.test(traineeId)) {
                return res.status(400).json({
                    success: false,
                    message: "Trainee ID must be 3–30 characters using letters, numbers, or hyphens."
                });
            } else {
                profileSet.traineeId = traineeId;
            }
        }

        if (body.phone !== undefined) {
            const phone = String(body.phone).trim();

            if (phone.length > 30) {
                return res.status(400).json({
                    success: false,
                    message: "Phone number must be 30 characters or fewer."
                });
            }

            profileSet.phone = phone;
        }

        if (body.address !== undefined) {
            const address = String(body.address).trim();

            if (address.length > 300) {
                return res.status(400).json({
                    success: false,
                    message: "Address must be 300 characters or fewer."
                });
            }

            profileSet.address = address;
        }

        if (body.accountStatus !== undefined) {
            if (!ACCOUNT_STATUSES.includes(body.accountStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Account status must be active or inactive."
                });
            }
        }

        await ensureProfile(user._id);

        // One atomic write guards the whole logical trainee record: it only
        // matches the version the admin read and it advances that version.
        const profileUpdate = { $inc: { __v: 1 } };

        if (Object.keys(profileSet).length > 0) {
            profileUpdate.$set = profileSet;
        }

        if (clearTraineeId) {
            profileUpdate.$unset = { traineeId: 1 };
        }

        const updatedProfile = await TraineeProfile.findOneAndUpdate(
            { user: user._id, ...versionFilter(expectedVersion.value) },
            profileUpdate,
            { new: true, runValidators: true }
        );

        if (!updatedProfile) {
            const currentProfile = await TraineeProfile.findOne({
                user: user._id
            }).lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(currentProfile),
                current: await loadTrainee(user._id)
            });
        }

        if (body.accountStatus !== undefined) {
            user.status = body.accountStatus;
            await user.save();
        }

        notifyRecordUpdated({
            resource: "trainee",
            id: String(user._id),
            version: currentVersionOf(updatedProfile),
            actorId: req.user && req.user.id
        });

        const trainee = await loadTrainee(user._id);

        return res.status(200).json({
            success: true,
            message: "Trainee record updated.",
            trainee
        });

    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "That trainee ID is already assigned to another trainee."
            });
        }

        if (error && error.name === "ValidationError") {
            return res.status(400).json({
                success: false,
                message: Object.values(error.errors)[0]?.message || "Please check the trainee details."
            });
        }

        console.error("Update trainee error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this trainee."
        });
    }
};

// ADMIN: remove a trainee who has no money or application history. Payments
// and applications belong to the ledger and the admissions trail, so they
// block the deletion instead of being cascaded away.
const deleteTrainee = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.userId)) {
            return res.status(404).json({
                success: false,
                message: "Trainee not found."
            });
        }

        const user = await User.findById(req.params.userId);

        if (!user || user.role !== "trainee") {
            return res.status(404).json({
                success: false,
                message: "Trainee not found."
            });
        }

        const [payments, applications] = await Promise.all([
            Payment.countDocuments({ user: user._id }),
            TrainingApplication.countDocuments({ user: user._id })
        ]);

        if (payments > 0 || applications > 0) {
            const blockers = [];

            if (payments > 0) {
                blockers.push(
                    `${payments} payment record${payments === 1 ? "" : "s"}`
                );
            }

            if (applications > 0) {
                blockers.push(
                    `${applications} training application${
                        applications === 1 ? "" : "s"
                    }`
                );
            }

            return res.status(409).json({
                success: false,
                message: `This trainee has ${blockers.join(
                    " and "
                )}. Delete those records first, or set the account to inactive instead.`
            });
        }

        // The animal and the scheduled care task stay on record, but neither
        // can keep a deleted account as its trainee. Clearing the links is what
        // removes the record from every trainee picker in the portal.
        await Cow.updateMany(
            { assignedTrainee: user._id },
            { $set: { assignedTrainee: null } }
        );
        await MaintenanceActivity.updateMany(
            { assignedTrainee: user._id },
            { $set: { assignedTrainee: null } }
        );

        // Assessments describe this trainee's own training, so they are
        // removed with the record.
        await Assessment.deleteMany({ user: user._id });
        await TraineeProfile.deleteMany({ user: user._id });
        await user.deleteOne();

        return res.status(200).json({
            success: true,
            message: "Trainee record deleted.",
            userId: String(user._id)
        });

    } catch (error) {
        console.error("Delete trainee error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete this trainee."
        });
    }
};

module.exports = {
    getTrainees,
    getNewTraineeCount,
    markTraineesSeen,
    loadTraineeRows,
    updateTrainee,
    deleteTrainee
};
