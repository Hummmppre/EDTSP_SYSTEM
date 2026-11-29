const mongoose = require("mongoose");
const Assessment = require("../models/Assessment");
const { currentVersionOf, versionFilter, sendVersionConflict } = require("./versioning");

class AssessmentError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}
const conflict = () => new AssessmentError(409, "Assignment membership or version changed.");

// Multipart sends JSON text; ordinary requests send the same array directly.
function parseCohort(raw, id) {
    const invalid = () => new AssessmentError(400, "Provide a cohort snapshot containing each record ID and version.");
    if (typeof raw === "string") {
        try { raw = JSON.parse(raw); } catch { throw invalid(); }
    }
    if (!Array.isArray(raw) || !raw.length) throw invalid();
    const versions = new Map();
    for (const member of raw) {
        if (typeof member?.id !== "string" || !mongoose.isObjectIdOrHexString(member.id) ||
            !Number.isSafeInteger(member.version) || member.version < 0) throw invalid();
        const key = member.id.toLowerCase();
        if (versions.has(key)) throw invalid();
        versions.set(key, member.version);
    }
    if (!versions.has(id.toLowerCase())) throw invalid();
    return versions;
}

async function mutateCohort(id, raw, mutate) {
    const versions = parseCohort(raw, id);
    return Assessment.db.transaction(async session => {
        const options = { session };
        const fields = "assignmentId user __v attachment additionalAttachments";
        const record = await Assessment.findById(id, null, options).select(fields).lean();
        if (!record) throw new AssessmentError(404, "Assessment not found.");
        const members = record.assignmentId == null ? [record] :
            await Assessment.find({ assignmentId: record.assignmentId }, null, options).select(fields).lean();
        if (members.length !== versions.size || members.some(m => versions.get(String(m._id)) !== currentVersionOf(m))) throw conflict();
        const filters = members.map(m => ({ _id: m._id, ...versionFilter(versions.get(String(m._id))) }));
        return mutate({ members, filter: { $or: filters }, options });
    }, { readPreference: "primary", readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
}

function cohortError(res, error, fallback) {
    if (error instanceof AssessmentError) {
        if (error.status === 409) return sendVersionConflict(res);
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(fallback, error);
    return res.status(500).json({ success: false, message: fallback });
}
module.exports = { AssessmentError, conflict, mutateCohort, cohortError };
