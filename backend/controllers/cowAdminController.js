const mongoose = require("mongoose");

const { createHash } = require("node:crypto");
const { parseSelection } = require("../lib/activitySelection");
const Cow = require("../models/Cow");
const MaintenanceActivity = require("../models/MaintenanceActivity");
const User = require("../models/User");
const { todayRange, cowRow, activityRow } = require("../lib/cowMaintenance");
const {
    currentVersionOf,
    readExpectedVersion,
    sendVersionConflict,
    versionFilter
} = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");
const { createEventForActivity } = require("../lib/googleCalendar");
const { sendCowMaintenanceAssigned } = require("../lib/mailer");
const {
    listAssignableTrainees,
    checkTraineeEligibility,
    NOT_ASSIGNABLE_MESSAGE
} = require("../lib/traineeEligibility");

const HEALTH_STATUSES = ["Healthy", "Under Observation", "Under Treatment"];
const CARE_STATUSES = ["Active", "Inactive"];
const ACTIVITY_TYPES = ["Feeding", "Drinking", "Medication", "General care"];
const ACTIVITY_STATUSES = ["Pending", "Completed"];

function cleanText(value) {
    return String(value === undefined || value === null ? "" : value).trim();
}

function objectIds(values) {
    const ids = [...new Set((values || []).map(value => cleanText(value).toLowerCase()))];

    return {
        ids,
        valid: ids.every(isValidObjectId)
    };
}

function calendarWarningFor(error) {
    if (error.code === "disabled") {
        return "The activity was saved, but Google Calendar is turned off in system settings.";
    }

    if (error.code === "not_configured") {
        return "The activity was saved, but Google Calendar is not configured on the server.";
    }

    if (error.code === "not_connected") {
        return "The activity was saved, but Google Calendar is not connected, so no event was created.";
    }

    if (error.code === "needs_reconnect" || error.code === "missing_scope") {
        return "The activity was saved, but the Google connection needs to be reauthorized in System settings.";
    }

    console.error("Google Calendar sync error:", error);

    return "The activity was saved, but Google Calendar could not be updated.";
}


function isValidObjectId(value) {
    return Boolean(value) && mongoose.Types.ObjectId.isValid(String(value));
}

// A trainee can only take on a cow while they are enrolled in an active
// program. An assignment that already exists is kept when the record is
// edited, so finishing a program never blocks an unrelated correction.
async function resolveAssignableTrainee(value, currentAssignmentId = null) {
    if (!isValidObjectId(value)) {
        return { error: "Choose a valid trainee." };
    }

        if (currentAssignmentId && String(currentAssignmentId) === String(value)) {
        const user = await User.findOne({
            _id: value,
            role: "trainee"
        }).select("firstName lastName email");

        return user ? { trainee: user } : { error: "Choose a valid trainee." };
    }

    const check = await checkTraineeEligibility(value);

    if (!check.trainee) {
        return { error: "Choose a valid trainee." };
    }

    if (!check.eligible) {
        return { error: NOT_ASSIGNABLE_MESSAGE };
    }

    return { trainee: check.trainee };
}

function summarizeCows(cows) {
    const countBy = status =>
        cows.filter(cow => cow.healthStatus === status).length;

    return {
        total: cows.length,
        healthy: countBy("Healthy"),
        underObservation: countBy("Under Observation"),
        underTreatment: countBy("Under Treatment"),
        active: cows.filter(cow => cow.careStatus === "Active").length
    };
}

// ADMIN: every animal on record with its current care details
const listCows = async (req, res) => {
    try {
        const cows = await Cow.find()
            .populate("assignedTrainee", "firstName lastName")
            .sort({ cowId: 1 })
            .lean();

        const rows = cows.map(cowRow);

        return res.status(200).json({
            success: true,
            count: rows.length,
            summary: summarizeCows(cows),
            cows: rows
        });

    } catch (error) {
        console.error("Get cows error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve cow records."
        });
    }
};

// ADMIN: the trainees a cow may be assigned to right now
const listAssignableTraineesForCows = async (req, res) => {
    try {
        const trainees = await listAssignableTrainees();

        return res.status(200).json({
            success: true,
            count: trainees.length,
            trainees
        });

    } catch (error) {
        console.error("Get assignable trainees error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve trainees."
        });
    }
};

// ADMIN: register a new animal
const createCow = async (req, res) => {
    try {
        const body = req.body || {};

        const cowId = cleanText(body.cowId).toUpperCase();
        const name = cleanText(body.name);
        const breed = cleanText(body.breed);
        const ageYears = Number(body.ageYears);

        if (!/^[A-Z0-9-]{2,30}$/.test(cowId)) {
            return res.status(400).json({
                success: false,
                message: "Cow ID must be 2–30 characters using letters, numbers, or hyphens."
            });
        }

        if (!name || name.length > 80) {
            return res.status(400).json({
                success: false,
                message: "Enter a cow name of 80 characters or fewer."
            });
        }

        if (!breed || breed.length > 80) {
            return res.status(400).json({
                success: false,
                message: "Enter a breed of 80 characters or fewer."
            });
        }

        if (!Number.isFinite(ageYears) || ageYears < 0 || ageYears > 40) {
            return res.status(400).json({
                success: false,
                message: "Enter an age between 0 and 40 years."
            });
        }

        const healthStatus = cleanText(body.healthStatus) || "Healthy";

        if (!HEALTH_STATUSES.includes(healthStatus)) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid health status."
            });
        }

        const careStatus = cleanText(body.careStatus) || "Active";

        if (!CARE_STATUSES.includes(careStatus)) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid care status."
            });
        }

        let assignedTrainee = null;

        if (cleanText(body.assignedTrainee)) {
            const resolved = await resolveAssignableTrainee(body.assignedTrainee);

            if (resolved.error) {
                return res.status(400).json({
                    success: false,
                    message: resolved.error
                });
            }

            assignedTrainee = resolved.trainee;
        }

        const cow = await Cow.create({
            cowId,
            name,
            breed,
            ageYears,
            assignedTrainee: assignedTrainee ? assignedTrainee._id : null,
            healthStatus,
            careStatus
        });

        await cow.populate("assignedTrainee", "firstName lastName");

        if (assignedTrainee && assignedTrainee.email) {
            await sendCowMaintenanceAssigned({
                to: assignedTrainee.email,
                name: `${assignedTrainee.firstName} ${assignedTrainee.lastName}`,
                cowId: cow.cowId,
                cowName: cow.name
            });
        }

        return res.status(201).json({
            success: true,
            message: "Cow record saved.",
            cow: cowRow(cow)
        });

    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "That cow ID is already registered."
            });
        }

        console.error("Create cow error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to save this cow record."
        });
    }
};

// ADMIN: correct an animal's care details. The cow ID is the stable key and
// stays fixed; everything else can change against the version that was read.
const updateCow = async (req, res) => {
    try {
        if (!isValidObjectId(req.params.cowId)) {
            return res.status(404).json({
                success: false,
                message: "Cow not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const existing = await Cow.findById(req.params.cowId);

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Cow not found."
            });
        }

        const body = req.body || {};
        const updates = {};

        if (body.name !== undefined) {
            const name = cleanText(body.name);

            if (!name || name.length > 80) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a cow name of 80 characters or fewer."
                });
            }

            updates.name = name;
        }

        if (body.breed !== undefined) {
            const breed = cleanText(body.breed);

            if (!breed || breed.length > 80) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a breed of 80 characters or fewer."
                });
            }

            updates.breed = breed;
        }

        if (body.ageYears !== undefined) {
            const ageYears = Number(body.ageYears);

            if (!Number.isFinite(ageYears) || ageYears < 0 || ageYears > 40) {
                return res.status(400).json({
                    success: false,
                    message: "Enter an age between 0 and 40 years."
                });
            }

            updates.ageYears = ageYears;
        }

        if (body.healthStatus !== undefined) {
            const healthStatus = cleanText(body.healthStatus);

            if (!HEALTH_STATUSES.includes(healthStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Choose a valid health status."
                });
            }

            updates.healthStatus = healthStatus;
        }

        if (body.careStatus !== undefined) {
            const careStatus = cleanText(body.careStatus);

            if (!CARE_STATUSES.includes(careStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Choose a valid care status."
                });
            }

            updates.careStatus = careStatus;
        }

        if (body.notes !== undefined) {
            const notes = cleanText(body.notes);

            if (notes.length > 500) {
                return res.status(400).json({
                    success: false,
                    message: "Notes must be 500 characters or fewer."
                });
            }

            updates.notes = notes;
        }

        let newlyAssignedTrainee = null;

        if (body.assignedTrainee !== undefined) {
            const raw = cleanText(body.assignedTrainee);

            if (!raw) {
                updates.assignedTrainee = null;
            } else {
                const resolved = await resolveAssignableTrainee(
                    raw,
                    existing.assignedTrainee
                );

                if (resolved.error) {
                    return res.status(400).json({
                        success: false,
                        message: resolved.error
                    });
                }

                updates.assignedTrainee = resolved.trainee._id;

                if (
                    !existing.assignedTrainee ||
                    String(existing.assignedTrainee) !== String(resolved.trainee._id)
                ) {
                    newlyAssignedTrainee = resolved.trainee;
                }
            }
        }

        const updated = await Cow.findOneAndUpdate(
            { _id: existing._id, ...versionFilter(expectedVersion.value) },
            { $set: updates, $inc: { __v: 1 } },
            { new: true, runValidators: true }
        ).populate("assignedTrainee", "firstName lastName");

        if (!updated) {
            const current = await Cow.findById(existing._id)
                .populate("assignedTrainee", "firstName lastName")
                .lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current: current ? cowRow(current) : null
            });
        }

        notifyRecordUpdated({
            resource: "cow",
            id: String(updated._id),
            version: currentVersionOf(updated),
            actorId: req.user && req.user.id
        });

        if (newlyAssignedTrainee && newlyAssignedTrainee.email) {
            await sendCowMaintenanceAssigned({
                to: newlyAssignedTrainee.email,
                name: `${newlyAssignedTrainee.firstName} ${newlyAssignedTrainee.lastName}`,
                cowId: updated.cowId,
                cowName: updated.name
            });
        }

        return res.status(200).json({
            success: true,
            message: "Cow record updated.",
            cow: cowRow(updated)
        });

    } catch (error) {
        console.error("Update cow error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this cow record."
        });
    }
};

// ADMIN: remove an animal and the care schedule that belonged to it
const deleteCow = async (req, res) => {
    try {
        if (!isValidObjectId(req.params.cowId)) {
            return res.status(404).json({
                success: false,
                message: "Cow not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        // Activities describe one animal, so they are removed with it instead of
        // being left behind without a cow to point at.
        const activitiesRemoved = await MaintenanceActivity.countDocuments({
            cow: req.params.cowId
        });

        const deleted = await Cow.findOneAndDelete({
            _id: req.params.cowId,
            ...versionFilter(expectedVersion.value)
        });

        if (!deleted) {
            const current = await Cow.findById(req.params.cowId).lean();

            if (!current) {
                return res.status(404).json({
                    success: false,
                    message: "Cow not found."
                });
            }

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current: cowRow(current)
            });
        }

        if (activitiesRemoved) {
            await MaintenanceActivity.deleteMany({ cow: deleted._id });
        }

        const message = activitiesRemoved
            ? `Cow record deleted along with ${activitiesRemoved} maintenance ${
                  activitiesRemoved === 1 ? "activity" : "activities"
              }.`
            : "Cow record deleted.";

        return res.status(200).json({
            success: true,
            message,
            activitiesRemoved
        });

    } catch (error) {
        console.error("Delete cow error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete this cow record."
        });
    }
};

// ADMIN: the care schedule across every animal
const listActivities = async (req, res) => {
    try {
        const activities = await MaintenanceActivity.find()
            .populate("cow", "cowId name")
            .populate("assignedTrainee", "firstName lastName")
            .sort({ scheduledFor: -1, createdAt: -1 })
            .lean();

        const { start, end } = todayRange();

        const completedToday = activities.filter(activity => {
            if (activity.status !== "Completed") return false;

            const scheduled = new Date(activity.scheduledFor);

            return scheduled >= start && scheduled < end;
        }).length;

        return res.status(200).json({
            success: true,
            count: activities.length,
            summary: {
                total: activities.length,
                pending: activities.filter(
                    activity => activity.status === "Pending"
                ).length,
                completedToday
            },
            activities: activities.map(activityRow)
        });

    } catch (error) {
        console.error("Get maintenance activities error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve maintenance activities."
        });
    }
};

// ADMIN: schedule a care activity for one or more animals
const createActivity = async (req, res) => {
    try {
        const body = req.body || {};

        const selection = parseSelection(body.selection);
        if (body.selection !== undefined && (!selection ||
            ["cowId", "cowIds", "assignedTrainee", "assignedTraineeIds"].some(key => key in body))) {
            return res.status(400).json({ success: false, message: "Choose a valid set of activity assignments." });
        }
        const cowSelection = objectIds(
            selection ? selection.cowIds : Array.isArray(body.cowIds) ? body.cowIds : [body.cowId]
        );

        if (!cowSelection.ids.length || !cowSelection.valid) {
            return res.status(400).json({
                success: false,
                message: "Choose at least one cow."
            });
        }

        const cows = await Cow.find({ _id: { $in: cowSelection.ids } });

        if (cows.length !== cowSelection.ids.length) {
            return res.status(404).json({
                success: false,
                message: "One or more of the chosen cows no longer exists."
            });
        }

        const type = cleanText(body.type);

        if (!ACTIVITY_TYPES.includes(type)) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid activity type."
            });
        }

        const description = cleanText(body.description);

        if (!description || description.length > 300) {
            return res.status(400).json({
                success: false,
                message: "Enter an activity description of 300 characters or fewer."
            });
        }

        const scheduledFor = new Date(body.scheduledFor);

        if (!body.scheduledFor || Number.isNaN(scheduledFor.getTime())) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid schedule date and time."
            });
        }

        const traineeSelection = objectIds(
            selection ? selection.traineeIds : Array.isArray(body.assignedTraineeIds)
                ? body.assignedTraineeIds
                : cleanText(body.assignedTrainee)
                ? [body.assignedTrainee]
                : []
        );

        if (!traineeSelection.valid) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid trainee."
            });
        }

        const chosenTrainees = [];

        for (const traineeId of traineeSelection.ids) {
            const resolved = await resolveAssignableTrainee(traineeId);

            if (resolved.error) {
                return res.status(400).json({
                    success: false,
                    message: resolved.error
                });
            }

            chosenTrainees.push(resolved.trainee);
        }

        // Every chosen cow is scheduled once per chosen trainee. With no
        // trainee chosen, the cow's own assignment is reused as before.
        const schedule = cows.flatMap(cow =>
            chosenTrainees.length
                ? chosenTrainees.filter(trainee => !selection?.excluded.has(`${cow._id}:${trainee._id}`)).map(trainee => ({
                      cow,
                      traineeId: trainee._id
                  }))
                : [{ cow, traineeId: cow.assignedTrainee }]
        );

        if (selection && !chosenTrainees.length) {
            for (const id of new Set(cows.filter(c => c.assignedTrainee).map(c => String(c.assignedTrainee)))) {
                const resolved = await resolveAssignableTrainee(id);
                if (resolved.error) return res.status(400).json({ success: false, message: resolved.error });
            }
        }

        const saved = [];
        const calendarWarnings = [];

        for (const { cow, traineeId } of schedule) {
            // Mongo's unique _id index prevents duplicate pairs on retries,
            // including simultaneous submissions. Legacy inserts keep their IDs.
            const pairId = selection && createHash("sha256").update(JSON.stringify([
                "maintenance-selection-v1", selection.requestId, String(cow._id), traineeId ? String(traineeId) : null,
                type, description, scheduledFor.toISOString()
            ])).digest("hex").slice(0, 24);
            let activity;
            try {
                activity = await MaintenanceActivity.create({
                    ...(pairId && { _id: pairId }),
                    cow: cow._id, type, description, scheduledFor,
                    assignedTrainee: traineeId || null,
                    recordedBy: req.user && req.user.id
                });

            } catch (error) {
                if (!pairId || error.code !== 11000) throw error;
                activity = await MaintenanceActivity.findById(pairId).populate("cow", "cowId name").populate("assignedTrainee", "firstName lastName");
                if (!activity) throw error;
                if (!activity.calendarSyncedAt) calendarWarnings.push("An existing activity has not synced to Google Calendar.");
                saved.push(activityRow(activity));
                continue;
            }

            await activity.populate("cow", "cowId name");
            await activity.populate(
                "assignedTrainee",
                "firstName lastName email"
            );

            if (activity.assignedTrainee && activity.assignedTrainee.email) {
                await sendCowMaintenanceAssigned({
                    to: activity.assignedTrainee.email,
                    name: `${activity.assignedTrainee.firstName} ${activity.assignedTrainee.lastName}`,
                    cowId: cow.cowId,
                    cowName: cow.name,
                    activityType: activity.type,
                    description: activity.description,
                    scheduledFor: activity.scheduledFor
                });
            }

            try {
                const event = await createEventForActivity({ activity, cow });

                activity.googleCalendarEventId = event.id;
                activity.googleCalendarEventLink = event.htmlLink;
                activity.calendarSyncedAt = new Date();

                await activity.save();
            } catch (error) {
                // The activity is useful without calendar sync, so never roll it back.
                const warning = calendarWarningFor(error);

                if (!calendarWarnings.includes(warning)) {
                    calendarWarnings.push(warning);
                }
            }

            saved.push(activityRow(activity));
        }

        return res.status(201).json({
            success: true,
            message:
                saved.length > 1
                    ? `${saved.length} maintenance activities saved.`
                    : "Maintenance activity saved.",
            count: saved.length,
            calendarSynced: !calendarWarnings.length,
            calendarWarning: calendarWarnings.join(" "),
            activities: saved,
            activity: saved[0]
        });

    } catch (error) {
        console.error("Create maintenance activity error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to save this maintenance activity."
        });
    }
};

// ADMIN: correct a scheduled activity. Marking it Completed is what ticks the
// activity off on the trainee's daily schedule, because they read this record.
const updateActivity = async (req, res) => {
    try {
        if (!isValidObjectId(req.params.activityId)) {
            return res.status(404).json({
                success: false,
                message: "Maintenance activity not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const existing = await MaintenanceActivity.findById(
            req.params.activityId
        );

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Maintenance activity not found."
            });
        }

        const body = req.body || {};
        const updates = {};

        if (body.cowId !== undefined) {
            if (!isValidObjectId(body.cowId)) {
                return res.status(400).json({
                    success: false,
                    message: "Choose a cow."
                });
            }

            const cow = await Cow.findById(body.cowId);

            if (!cow) {
                return res.status(404).json({
                    success: false,
                    message: "Cow not found."
                });
            }

            updates.cow = cow._id;
        }

        if (body.type !== undefined) {
            const type = cleanText(body.type);

            if (!ACTIVITY_TYPES.includes(type)) {
                return res.status(400).json({
                    success: false,
                    message: "Choose a valid activity type."
                });
            }

            updates.type = type;
        }

        if (body.description !== undefined) {
            const description = cleanText(body.description);

            if (!description || description.length > 300) {
                return res.status(400).json({
                    success: false,
                    message: "Enter an activity description of 300 characters or fewer."
                });
            }

            updates.description = description;
        }

        if (body.scheduledFor !== undefined) {
            const scheduledFor = new Date(body.scheduledFor);

            if (!body.scheduledFor || Number.isNaN(scheduledFor.getTime())) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid schedule date and time."
                });
            }

            updates.scheduledFor = scheduledFor;
        }

        if (body.assignedTrainee !== undefined) {
            const raw = cleanText(body.assignedTrainee);

            if (!raw) {
                updates.assignedTrainee = null;
            } else {
                const resolved = await resolveAssignableTrainee(
                    raw,
                    existing.assignedTrainee
                );

                if (resolved.error) {
                    return res.status(400).json({
                        success: false,
                        message: resolved.error
                    });
                }

                updates.assignedTrainee = resolved.trainee._id;
            }
        }

        if (body.status !== undefined) {
            const status = cleanText(body.status);

            if (!ACTIVITY_STATUSES.includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Choose a valid activity status."
                });
            }

            updates.status = status;

            // Only a real transition touches the completion stamp, so editing
            // an already completed activity keeps who finished it and when.
            if (status === "Completed" && existing.status !== "Completed") {
                updates.completedAt = new Date();
                updates.completedBy = req.user && req.user.id;
            } else if (status === "Pending" && existing.status === "Completed") {
                updates.completedAt = null;
                updates.completedBy = null;
            }
        }

        if (!Object.keys(updates).length) {
            return res.status(400).json({
                success: false,
                message: "Send at least one field to update."
            });
        }

        const updated = await MaintenanceActivity.findOneAndUpdate(
            { _id: existing._id, ...versionFilter(expectedVersion.value) },
            { $set: updates, $inc: { __v: 1 } },
            { new: true, runValidators: true }
        )
            .populate("cow", "cowId name")
            .populate("assignedTrainee", "firstName lastName");

        if (!updated) {
            const current = await MaintenanceActivity.findById(existing._id)
                .populate("cow", "cowId name")
                .populate("assignedTrainee", "firstName lastName")
                .lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current: current ? activityRow(current) : null
            });
        }

        return res.status(200).json({
            success: true,
            message:
                updated.status === "Completed"
                    ? "Maintenance activity updated and marked completed for the trainee."
                    : "Maintenance activity updated.",
            activity: activityRow(updated)
        });

    } catch (error) {
        console.error("Update maintenance activity error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this maintenance activity."
        });
    }
};

module.exports = {
    listCows,
    listAssignableTraineesForCows,
    createCow,
    updateCow,
    deleteCow,
    listActivities,
    createActivity,
    updateActivity
};
