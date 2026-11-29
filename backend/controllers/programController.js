const mongoose = require("mongoose");

const Program = require("../models/Program");
const Batch = require("../models/Batch");
const Payment = require("../models/Payment");
const TrainingApplication = require("../models/TrainingApplication");

const realtime = require("../lib/realtime");
const {
    currentVersionOf,
    readExpectedVersion,
    sendVersionConflict,
    versionFilter,
    versionedRecord
} = require("../lib/versioning");

function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseDateOnly(value) {
    if (value === undefined || value === null || String(value).trim() === "") {
        return { date: null };
    }

    const text = String(value).trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text);

    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]) - 1;
        const day = Number(match[3]);
        const date = new Date(year, month, day);

        const valid =
            !Number.isNaN(date.getTime()) &&
            date.getFullYear() === year &&
            date.getMonth() === month &&
            date.getDate() === day;

        return valid ? { date } : { error: true };
    }

    const parsed = new Date(text);

    return Number.isNaN(parsed.getTime())
        ? { error: true }
        : { date: startOfDay(parsed) };
}

function parseIntakeDate(value, existingIntakeDate = null) {
    const parsed = parseDateOnly(value);

    if (parsed.error) {
        return { error: "Enter a valid intake date." };
    }

    if (!parsed.date) {
        return { date: null };
    }

    const today = startOfDay(new Date());
    const unchanged =
        existingIntakeDate &&
        startOfDay(new Date(existingIntakeDate)).getTime() === parsed.date.getTime();

    if (parsed.date.getTime() < today.getTime() && !unchanged) {
        return { error: "Intake date cannot be in the past." };
    }

    return { date: parsed.date };
}

function parseStartDate(value, existingStartDate = null) {
    const parsed = parseDateOnly(value);

    if (parsed.error) {
        return { error: "Enter a valid scheduled start date." };
    }

    if (!parsed.date) {
        return { date: null };
    }

    const today = startOfDay(new Date());
    const unchanged =
        existingStartDate &&
        startOfDay(new Date(existingStartDate)).getTime() === parsed.date.getTime();

    if (parsed.date.getTime() < today.getTime() && !unchanged) {
        return { error: "Scheduled start date cannot be in the past." };
    }

    return { date: parsed.date };
}

function duplicateKeyFields(error) {
    if (!error || error.code !== 11000) return [];

    if (error.keyPattern && typeof error.keyPattern === "object") {
        return Object.keys(error.keyPattern);
    }

    if (error.keyValue && typeof error.keyValue === "object") {
        return Object.keys(error.keyValue);
    }

    return [];
}

function batchView(batch) {
    return {
        _id: batch._id,
        program: batch.program,
        label: batch.label,
        intakeDate: batch.intakeDate,
        slotCapacity: batch.slotCapacity,
        filledCount: batch.filledCount,
        slotsRemaining: Math.max(batch.slotCapacity - batch.filledCount, 0),
        status: batch.status,
        version: currentVersionOf(batch)
    };
}

// ADMIN: Programs with their batches
const getPrograms = async (req, res) => {
    try {
        const programs = await Program.find().sort({ name: 1 }).lean();
        const batches = await Batch.find().sort({ label: 1 }).lean();

        const result = programs.map(program => {
            const programBatches = batches
                .filter(batch => String(batch.program) === String(program._id))
                .map(batchView);

            return {
                ...versionedRecord(program),
                batches: programBatches,
                totalSlots: programBatches.reduce((sum, batch) => sum + batch.slotCapacity, 0),
                slotsRemaining: programBatches.reduce((sum, batch) => sum + batch.slotsRemaining, 0)
            };
        });

        return res.status(200).json({
            success: true,
            count: result.length,
            programs: result
        });

    } catch (error) {
        console.error("Get programs error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve programs."
        });
    }
};

// ADMIN: Create a program, optionally with its first batch
const createProgram = async (req, res) => {
    try {
        const { name, description, duration, startDate, eligibility, fee, firstBatch } =
            req.body || {};

        if (!name || !String(name).trim() || !description || !String(description).trim()) {
            return res.status(400).json({
                success: false,
                message: "Please provide a program name and description."
            });
        }

        if (!Number.isFinite(Number(fee)) || Number(fee) < 0) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid training fee."
            });
        }

        if (duration !== undefined && String(duration).trim().length > 120) {
            return res.status(400).json({
                success: false,
                message: "Duration must be 120 characters or fewer."
            });
        }

        if (
            eligibility !== undefined &&
            String(eligibility).trim().length > 2000
        ) {
            return res.status(400).json({
                success: false,
                message: "Eligibility requirements must be 2000 characters or fewer."
            });
        }

        const start = parseStartDate(startDate);

        if (start.error) {
            return res.status(400).json({
                success: false,
                message: start.error
            });
        }


        let batchInput = null;

        if (firstBatch !== undefined && firstBatch !== null) {
            if (typeof firstBatch !== "object" || Array.isArray(firstBatch)) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide valid first batch details."
                });
            }

            const label = String(firstBatch.label || "").trim();
            const capacity = Number(firstBatch.slotCapacity);

            if (!label) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a batch label."
                });
            }

            if (!Number.isInteger(capacity) || capacity < 1) {
                return res.status(400).json({
                    success: false,
                    message: "Slot capacity must be a whole number of at least 1."
                });
            }

            const intake = parseIntakeDate(firstBatch.intakeDate);

            if (intake.error) {
                return res.status(400).json({
                    success: false,
                    message: intake.error
                });
            }

            batchInput = {
                label,
                slotCapacity: capacity,
                intakeDate: intake.date
            };
        }

        const programName = String(name).trim();
        const existingProgram = await Program.exists({ name: programName });

        if (existingProgram) {
            return res.status(409).json({
                success: false,
                message: "A program with this name already exists."
            });
        }

        const programInput = {
            name: programName,
            description: String(description).trim(),
            duration: duration === undefined ? "" : String(duration).trim(),
            startDate: start.date,
            eligibility: eligibility === undefined ? "" : String(eligibility).trim(),
            fee: Number(fee),
            status: "Open",
            createdBy: req.user.id
        };

        if (!batchInput) {
            const program = await Program.create(programInput);
            realtime.notifyProgramCreated();
            return res.status(201).json({
                success: true,
                message: "Program created.",
                program
            });
        }

        try {
            const { program, batch } = await mongoose.connection.transaction(async session => {
                const [program] = await Program.create([programInput], { session });
                const [batch] = await Batch.create([{ ...batchInput, program: program._id, filledCount: 0, status: "Open" }], { session });
                return { program, batch };
            });

            realtime.notifyProgramCreated();
            return res.status(201).json({
                success: true,
                message: "Program and first batch created.",
                program,
                batch: batchView(batch)
            });

        } catch (batchError) {


            if (batchError && batchError.code === 11000) {
                return res.status(409).json({
                    success: false,
                    message: "This program already has a batch with that label."
                });
            }

            if (batchError && batchError.name === "ValidationError") {
                return res.status(400).json({
                    success: false,
                    message: Object.values(batchError.errors)[0]?.message || "Please check the first batch details."
                });
            }

            console.error("Create first batch error:", batchError);

            return res.status(500).json({
                success: false,
                message: "Unable to create this program."
            });
        }

    } catch (error) {
        if (duplicateKeyFields(error).includes("name")) {
            return res.status(409).json({
                success: false,
                message: "A program with this name already exists."
            });
        }

        if (error && error.code === 11000) {
            console.error("Create program duplicate key error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to create this program because of a database constraint. Please contact the administrator."
            });
        }

        console.error("Create program error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create this program."
        });
    }
};

// ADMIN: Update a program
const updateProgram = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Program not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const program = await Program.findById(req.params.id);

        if (!program) {
            return res.status(404).json({
                success: false,
                message: "Program not found."
            });
        }


        const { name, description, duration, startDate, eligibility, fee, status } =
            req.body || {};
        const updates = {};

        if (name !== undefined) {
            if (!String(name).trim()) {
                return res.status(400).json({
                    success: false,
                    message: "Program name cannot be empty."
                });
            }
            updates.name = String(name).trim();
        }

        if (description !== undefined) {
            if (!String(description).trim()) {
                return res.status(400).json({
                    success: false,
                    message: "Program description cannot be empty."
                });
            }
            updates.description = String(description).trim();
        }

        if (duration !== undefined) {
            if (String(duration).trim().length > 120) {
                return res.status(400).json({
                    success: false,
                    message: "Duration must be 120 characters or fewer."
                });
            }

            updates.duration = String(duration).trim();
        }

        if (startDate !== undefined) {
            const start = parseStartDate(startDate, program.startDate);

            if (start.error) {
                return res.status(400).json({
                    success: false,
                    message: start.error
                });
            }

            updates.startDate = start.date;
        }

        if (eligibility !== undefined) {
            if (String(eligibility).trim().length > 2000) {
                return res.status(400).json({
                    success: false,
                    message: "Eligibility requirements must be 2000 characters or fewer."
                });
            }

            updates.eligibility = String(eligibility).trim();
        }

        if (fee !== undefined) {
            if (!Number.isFinite(Number(fee)) || Number(fee) < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a valid training fee."
                });
            }
            updates.fee = Number(fee);
        }

        if (status !== undefined) {
            if (!["Open", "Closed"].includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Program status must be Open or Closed."
                });
            }
            updates.status = status;
        }

        const saveProgram = session => Program.findOneAndUpdate(
            { _id: program._id, ...versionFilter(expectedVersion.value) },
            { $set: updates, $inc: { __v: 1 } },
            { new: true, runValidators: true, session }
        );
        let closedBatchCount = 0;
        const updated = status === "Closed"
            ? await mongoose.connection.transaction(async session => {
                const parent = await saveProgram(session);
                if (!parent) return null;
                const result = await Batch.updateMany(
                    { program: parent._id, status: "Open" },
                    { $set: { status: "Closed" }, $inc: { __v: 1 } },
                    { session }
                );
                closedBatchCount = result.modifiedCount;
                return parent;
            })
            : await saveProgram(null);

        if (!updated) {
            const current = await Program.findById(program._id).lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current: versionedRecord(current)
            });
        }



        return res.status(200).json({
            success: true,
            message: "Program updated.",
            program: updated,
            closedBatchCount
        });

    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "A program with this name already exists."
            });
        }

        console.error("Update program error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this program."
        });
    }
};

// ADMIN: Add a batch to a program
const createBatch = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Program not found."
            });
        }

        const program = await Program.findById(req.params.id);

        if (!program) {
            return res.status(404).json({
                success: false,
                message: "Program not found."
            });
        }

        const { label, slotCapacity, intakeDate } = req.body || {};

        if (!label || !String(label).trim()) {
            return res.status(400).json({
                success: false,
                message: "Please provide a batch label."
            });
        }

        if (!Number.isInteger(Number(slotCapacity)) || Number(slotCapacity) < 1) {
            return res.status(400).json({
                success: false,
                message: "Slot capacity must be a whole number of at least 1."
            });
        }

        const intake = parseIntakeDate(intakeDate);

        if (intake.error) {
            return res.status(400).json({
                success: false,
                message: intake.error
            });
        }

        // An open batch under a closed program can never be seen by trainees.
        const batch = await mongoose.connection.transaction(async session => {
            // Make child insertion contend with parent deletion/closure.
            const parent = await Program.findOneAndUpdate({ _id: program._id }, { $inc: { __v: 1 } }, { new: true, session });
            if (!parent) return null;
            const [created] = await Batch.create([{
                program: parent._id, label: String(label).trim(), slotCapacity: Number(slotCapacity),
                intakeDate: intake.date, status: parent.status
            }], { session });
            return created;
        });
        if (!batch) return res.status(404).json({ success: false, message: "Program not found." });
        const batchStatus = batch.status;

        return res.status(201).json({
            success: true,
            message: batchStatus === "Open"
                ? "Batch created."
                : "Batch created. Reopen the program to accept applications.",
            batch: batchView(batch)
        });

    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "This program already has a batch with that label."
            });
        }

        console.error("Create batch error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create this batch."
        });
    }
};

// ADMIN: Update a batch
const updateBatch = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(404).json({
                success: false,
                message: "Batch not found."
            });
        }

        const batch = await Batch.findById(req.params.id);

        if (!batch) {
            return res.status(404).json({
                success: false,
                message: "Batch not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const { label, slotCapacity, intakeDate, status } = req.body || {};
        const updates = {};

        if (label !== undefined) {
            if (!String(label).trim()) {
                return res.status(400).json({
                    success: false,
                    message: "Batch label cannot be empty."
                });
            }
            updates.label = String(label).trim();
        }

        if (slotCapacity !== undefined) {
            if (!Number.isInteger(Number(slotCapacity)) || Number(slotCapacity) < 1) {
                return res.status(400).json({
                    success: false,
                    message: "Slot capacity must be a whole number of at least 1."
                });
            }

            if (Number(slotCapacity) < batch.filledCount) {
                return res.status(400).json({
                    success: false,
                    message: "Capacity cannot be lower than the number of approved applicants already in this batch."
                });
            }

            updates.slotCapacity = Number(slotCapacity);
        }

        if (intakeDate !== undefined) {
            const intake = parseIntakeDate(intakeDate, batch.intakeDate);

            if (intake.error) {
                return res.status(400).json({
                    success: false,
                    message: intake.error
                });
            }

            updates.intakeDate = intake.date;
        }

        if (status !== undefined) {
            if (!["Open", "Closed"].includes(status)) {
                return res.status(400).json({
                    success: false,
                    message: "Batch status must be Open or Closed."
                });
            }


            updates.status = status;
        }

        const saveBatch = session => Batch.findOneAndUpdate(
            { _id: batch._id, ...versionFilter(expectedVersion.value) },
            { $set: updates, $inc: { __v: 1 } },
            { new: true, runValidators: true, session }
        );
        const updated = status === "Open"
            ? await mongoose.connection.transaction(async session => {
                const saved = await saveBatch(session);
                if (!saved) return null;
                const parent = await Program.updateOne({ _id: saved.program, status: "Open" }, { $inc: { __v: 1 } }, { session });
                if (!parent.matchedCount) throw Object.assign(new Error("Reopen the program before opening this batch."), { parentClosed: true });
                return saved;
            })
            : await saveBatch(null);

        if (!updated) {
            const current = await Batch.findById(batch._id).lean();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(current),
                current: current ? batchView(current) : null
            });
        }

        return res.status(200).json({
            success: true,
            message: "Batch updated.",
            batch: batchView(updated)
        });

    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({
                success: false,
                message: "This program already has a batch with that label."
            });
        }

        if (error.parentClosed) return res.status(409).json({ success: false, message: error.message });
        console.error("Update batch error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this batch."
        });
    }
};

async function deleteProgram(req, res) {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ success: false, message: "Invalid program ID." });
    }

    try {
        const expected = readExpectedVersion(req.body);
        if (expected.invalid) return res.status(400).json({ success: false, message: "A valid version is required." });
        const outcome = await mongoose.connection.transaction(async session => {
            const parent = await Program.findOne({ _id: id }).session(session);
            if (!parent) return { missing: true };
            if (currentVersionOf(parent) !== expected.value) return { stale: parent };
            if (await Batch.exists({ program: id, filledCount: { $gt: 0 } }).session(session) ||
                await Payment.exists({ program: id }).session(session) ||
                await TrainingApplication.exists({ program: id }).session(session)) return { linked: true };
            const result = await Program.deleteOne({ _id: id, ...versionFilter(expected.value) }, { session });
            if (!result.deletedCount) return { stale: parent };
            await Batch.deleteMany({ program: id }, { session });
            return {};
        });
        if (outcome.missing) return res.status(404).json({ success: false, message: "Program not found." });
        if (outcome.stale) return sendVersionConflict(res, { currentVersion: currentVersionOf(outcome.stale) });
        if (outcome.linked) {
            return res.status(409).json({
                success: false,
                message: "This program has filled slots, applications, or payments and cannot be deleted. Close it instead to keep its history."
            });
        }


        realtime.notifyProgramDeleted();
        return res.json({ success: true, message: "Program deleted." });
    } catch (error) {
        console.error("Delete program error:", error);
        return res.status(500).json({ success: false, message: "Unable to delete this program." });
    }
}

async function deleteBatch(req, res) {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({ success: false, message: "Invalid batch ID." });
    }
    const inUse = () => res.status(409).json({
        success: false, message: "This batch is in use and cannot be deleted. Close it instead to keep its history."
    });
    try {
        const expected = readExpectedVersion(req.body);
        if (expected.invalid) return res.status(400).json({ success: false, message: "A valid version is required." });
        const outcome = await mongoose.connection.transaction(async session => {
            const batch = await Batch.findById(id).session(session);
            if (!batch) return { missing: true };
            if (currentVersionOf(batch) !== expected.value) return { stale: batch };
            if (batch.filledCount || await TrainingApplication.exists({ batch: id }).session(session)) return { linked: true };
            const result = await Batch.deleteOne({ _id: id, filledCount: 0, ...versionFilter(expected.value) }, { session });
            return result.deletedCount ? {} : { linked: true };
        });
        if (outcome.missing) return res.status(404).json({ success: false, message: "Batch not found." });
        if (outcome.stale) return sendVersionConflict(res, { currentVersion: currentVersionOf(outcome.stale) });
        if (outcome.linked) return inUse();
        realtime.notifyBatchDeleted();
        return res.json({ success: true, message: "Batch deleted." });
    } catch (error) {
        console.error("Delete batch error:", error);
        return res.status(500).json({ success: false, message: "Unable to delete this batch." });
    }
}

module.exports = {
    deleteBatch,
    deleteProgram,
    getPrograms,
    createProgram,
    updateProgram,
    createBatch,
    updateBatch
};
