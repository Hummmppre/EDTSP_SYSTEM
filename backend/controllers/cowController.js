const Cow = require("../models/Cow");
const MaintenanceActivity = require("../models/MaintenanceActivity");
const { cowRow, activityRow, fullName } = require("../lib/cowMaintenance");

async function getMyCowMaintenance(req, res) {
    try {
        // Sharing an animal never grants access to another trainee's activity.
        const owner = { assignedTrainee: req.user.id };
        const [cows, activities] = await Promise.all([
            Cow.find(owner).populate("assignedTrainee", "firstName lastName")
                .sort({ careStatus: 1, cowId: 1 }).lean(),
            MaintenanceActivity.find(owner).populate("cow", "cowId name")
                .populate("assignedTrainee", "firstName lastName")
                .populate("completedBy", "firstName lastName")
                .sort({ scheduledFor: -1, _id: 1 }).lean()
        ]);
        const completed = activities.filter(row => row.status === "Completed").length;
        res.set("Cache-Control", "private, no-store");
        return res.status(200).json({
            success: true,
            summary: {
                assignedCows: cows.length,
                totalActivities: activities.length,
                completedActivities: completed,
                pendingActivities: activities.length - completed,
                animalStatus: cows.length === 1 ? cows[0].healthStatus : null
            },
            cows: cows.map(cowRow),
            activities: activities.map(activity => ({
                ...activityRow(activity), completedByName: fullName(activity.completedBy)
            }))
        });
    } catch (error) {
        console.error("Get trainee cow maintenance error:", error);
        return res.status(500).json({ success: false, message: "Unable to retrieve your cow maintenance records." });
    }
}

module.exports = { getMyCowMaintenance };
