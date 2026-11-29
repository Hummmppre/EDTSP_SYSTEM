const TrainingApplication = require("../models/TrainingApplication");
const { currentVersionOf, readExpectedVersion, sendVersionConflict, versionFilter } = require("../lib/versioning");

const OPEN_STATUSES = ["Submitted", "Under review"];

function expectedVersion(req, res) {
    const version = readExpectedVersion(req.body);
    if (!version.provided || version.invalid) {
        res.status(400).json({ success: false, message: "A non-negative integer version is required." });
        return null;
    }
    return version.value;
}

async function conflict(res, filter) {
    const current = await TrainingApplication.findOne(filter).select("__v");
    if (!current) return res.status(404).json({ success: false, message: "Application not found." });
    return sendVersionConflict(res, { currentVersion: currentVersionOf(current) });
}

function updateOpen(filter, version, changes, session = null) {
    return TrainingApplication.findOneAndUpdate(
        { ...filter, ...versionFilter(version), status: { $in: OPEN_STATUSES } },
        { $set: changes, $inc: { __v: 1 } },
        { new: true, runValidators: true, session }
    );
}

module.exports = { OPEN_STATUSES, expectedVersion, conflict, updateOpen };
