const mongoose = require("mongoose");

const Payment = require("../models/Payment");
const Counter = require("../models/Counter");
const {
    buildPaymentAccounts,
    hiddenPaymentUserIds,
    roundMoney
} = require("../lib/paymentAccounts");
const {
    currentVersionOf,
    readExpectedVersion,
    sendVersionConflict,
    versionFilter
} = require("../lib/versioning");
const { notifyRecordUpdated } = require("../lib/realtime");

const PAYMENT_METHODS = ["Cash", "Bank Transfer", "GCash", "Other"];
const METHODS_REQUIRING_REFERENCE = ["GCash", "Bank Transfer"];
const RECENT_PAYMENT_LIMIT = 20;

async function nextReceiptNumber() {
    const year = new Date().getFullYear();

    const counter = await Counter.findOneAndUpdate(
        { _id: `payment-${year}` },
        { $inc: { seq: 1 } },
        { upsert: true, new: true }
    );

    return `PAY-${year}-${String(counter.seq).padStart(3, "0")}`;
}

function peso(value) {
    return `₱${roundMoney(value).toLocaleString("en-PH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
}

function traineeIdMap(accounts) {
    return new Map(
        accounts
            .filter(account => account.userId)
            .map(account => [account.userId, account.traineeId])
    );
}

function toTransaction(payment, accounts) {
    const user = payment.user || {};
    const firstName = user.firstName || "";
    const lastName = user.lastName || "";
    const id = user._id ? String(user._id) : null;

    return {
        id: String(payment._id),
        version: currentVersionOf(payment),
        receiptNumber: payment.receiptNumber,
        traineeName: `${firstName} ${lastName}`.trim() || "Unknown trainee",
        traineeId: id ? accounts.traineeIdByUser.get(id) || null : null,
        programName: payment.program ? payment.program.name : "",
        amount: roundMoney(payment.amount),
        method: payment.method,
        paymentDate: payment.paymentDate,
        referenceNumber: payment.referenceNumber || "",
        remarks: payment.remarks || ""
    };
}

// ADMIN: payment accounts, ledger totals, and the latest transactions
const listPayments = async (req, res) => {
    try {
        const [{ accounts, summary }, hiddenUserIds] = await Promise.all([
            buildPaymentAccounts(),
            hiddenPaymentUserIds()
        ]);
        const context = { traineeIdByUser: traineeIdMap(accounts) };

        // Purged trainees keep their documents, but neither their account nor
        // their transactions may show in the admin payment records.
        const paymentFilter = hiddenUserIds.size
            ? {
                user: {
                    $nin: Array.from(hiddenUserIds).map(
                        id => new mongoose.Types.ObjectId(id)
                    )
                }
            }
            : {};

        const payments = await Payment.find(paymentFilter)
            .populate("user", "firstName lastName")
            .populate("program", "name")
            .sort({ paymentDate: -1, createdAt: -1 })
            .limit(RECENT_PAYMENT_LIMIT)
            .lean();

        return res.status(200).json({
            success: true,
            summary,
            accounts,
            transactions: payments.map(payment => toTransaction(payment, context))
        });

    } catch (error) {
        console.error("Get payments error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve payment records."
        });
    }
};

// ADMIN: trainees who may be charged today. Only accounts with a running
// enrolment in an open program and an approved application qualify, because
// the record-payment flow picks a program and batch before the trainee.
const listAssignableTrainees = async (req, res) => {
    try {
        const { accounts } = await buildPaymentAccounts();
        const trainees = accounts
            .filter(account =>
                account.assignable &&
                account.hasApprovedApplication &&
                account.batchId
            )
            .map(account => ({
                id: account.id,
                applicationId: account.applicationId,
                fullName: account.fullName,
                traineeId: account.traineeId,
                programId: account.programId,
                programName: account.programName,
                batchId: account.batchId,
                batchLabel: account.batchLabel,
                fee: account.fee,
                amountPaid: account.amountPaid,
                balance: account.balance
            }));

        return res.status(200).json({
            success: true,
            count: trainees.length,
            trainees
        });

    } catch (error) {
        console.error("Get assignable payment trainees error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve trainees for payment."
        });
    }
};

function findAccount(accounts, accountId) {
    const value = String(accountId || "");

    return accounts.find(
        item => item.id === value || (item.applicationId && item.applicationId === value)
    ) || null;
}

function accountPaymentFilter(account) {
    return {
        user: new mongoose.Types.ObjectId(account.userId),
        program: account.programId
            ? new mongoose.Types.ObjectId(account.programId)
            : null
    };
}

// ADMIN: one trainee account with its full payment history
const getPaymentAccount = async (req, res) => {
    try {
        const { accounts } = await buildPaymentAccounts();
        const account = findAccount(accounts, req.params.accountId);

        if (!account) {
            return res.status(404).json({
                success: false,
                message: "Payment account not found."
            });
        }

        const payments = await Payment.find(accountPaymentFilter(account))
            .populate("user", "firstName lastName")
            .populate("program", "name")
            .sort({ paymentDate: -1, createdAt: -1 })
            .lean();

        const context = { traineeIdByUser: traineeIdMap(accounts) };

        return res.status(200).json({
            success: true,
            account,
            payments: payments.map(payment => toTransaction(payment, context))
        });

    } catch (error) {
        console.error("Get payment account error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to retrieve this payment account."
        });
    }
};

// ADMIN: record a payment for an enrolled trainee account
const recordPayment = async (req, res) => {
    try {
        const {
            accountId,
            applicationId,
            amount,
            paymentDate,
            method,
            referenceNumber,
            remarks
        } = req.body || {};

        const requestedAccount = String(accountId || applicationId || "").trim();

        if (!requestedAccount) {
            return res.status(400).json({
                success: false,
                message: "Please choose a trainee account."
            });
        }

        const { accounts } = await buildPaymentAccounts();
        const account = findAccount(accounts, requestedAccount);

        if (!account) {
            return res.status(404).json({
                success: false,
                message: "Payment account not found."
            });
        }

        if (account.needsProgram) {
            return res.status(400).json({
                success: false,
                message: "Assign this trainee to a program before recording a payment."
            });
        }

        // Money may only be recorded against a running enrolment of an open
        // program, so a lapsed or finished trainee cannot be charged again.
        if (!account.assignable) {
            return res.status(400).json({
                success: false,
                message: "Payments can only be recorded for trainees currently enrolled in an active training program."
            });
        }

        const parsedAmount = roundMoney(amount);

        if (!Number.isFinite(parsedAmount) || parsedAmount < 0.01) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid payment amount."
            });
        }

        // A payment settles part of the program fee; it may never push the
        // trainee's total above what the program costs.
        if (parsedAmount > account.balance) {
            return res.status(400).json({
                success: false,
                message: `Payment amount cannot exceed the remaining balance of ${peso(account.balance)}.`
            });
        }

        const parsedDate = new Date(paymentDate);

        if (!paymentDate || Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid payment date."
            });
        }

        const now = new Date();
        const endOfToday = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            59,
            59,
            999
        );

        if (parsedDate > endOfToday) {
            return res.status(400).json({
                success: false,
                message: "Payment date cannot be in the future."
            });
        }

        if (!PAYMENT_METHODS.includes(method)) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid payment method."
            });
        }

        const reference = String(referenceNumber || "").trim();

        if (METHODS_REQUIRING_REFERENCE.includes(method) && !reference) {
            return res.status(400).json({
                success: false,
                message: "A reference number is required for GCash and bank transfers."
            });
        }

        if (reference.length > 100) {
            return res.status(400).json({
                success: false,
                message: "The reference number must be 100 characters or fewer."
            });
        }

        const cleanRemarks = String(remarks || "").trim();

        if (cleanRemarks.length > 500) {
            return res.status(400).json({
                success: false,
                message: "Remarks must be 500 characters or fewer."
            });
        }

        const payment = await createPayment({
            application: account.applicationId || null,
            user: account.userId,
            program: account.programId,
            amount: parsedAmount,
            paymentDate: parsedDate,
            method,
            referenceNumber: reference,
            remarks: cleanRemarks,
            recordedBy: req.user && req.user.id
        });

        const refreshed = await buildPaymentAccounts();

        return res.status(201).json({
            success: true,
            message: "Payment recorded successfully.",
            payment,
            account: findAccount(refreshed.accounts, requestedAccount),
            summary: refreshed.summary
        });

    } catch (error) {
        console.error("Record payment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to record this payment."
        });
    }
};

// ADMIN: correct a recorded payment. Receipt, trainee and program stay fixed;
// only the ledger details can change, and only against the version read.
const updatePayment = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.paymentId)) {
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        const expectedVersion = readExpectedVersion(req.body);

        if (expectedVersion.invalid) {
            return res.status(400).json({
                success: false,
                message: "Version must be a non-negative integer."
            });
        }

        const {
            amount,
            paymentDate,
            method,
            referenceNumber,
            remarks
        } = req.body || {};

        const parsedAmount = roundMoney(amount);

        if (!Number.isFinite(parsedAmount) || parsedAmount < 0.01) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid payment amount."
            });
        }

        const parsedDate = new Date(paymentDate);

        if (!paymentDate || Number.isNaN(parsedDate.getTime())) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid payment date."
            });
        }

        const now = new Date();
        const endOfToday = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            23,
            59,
            59,
            999
        );

        if (parsedDate > endOfToday) {
            return res.status(400).json({
                success: false,
                message: "Payment date cannot be in the future."
            });
        }

        if (!PAYMENT_METHODS.includes(method)) {
            return res.status(400).json({
                success: false,
                message: "Choose a valid payment method."
            });
        }

        const reference = String(referenceNumber || "").trim();

        if (METHODS_REQUIRING_REFERENCE.includes(method) && !reference) {
            return res.status(400).json({
                success: false,
                message: "A reference number is required for GCash and bank transfers."
            });
        }

        if (reference.length > 100) {
            return res.status(400).json({
                success: false,
                message: "The reference number must be 100 characters or fewer."
            });
        }

        const cleanRemarks = String(remarks || "").trim();

        if (cleanRemarks.length > 500) {
            return res.status(400).json({
                success: false,
                message: "Remarks must be 500 characters or fewer."
            });
        }

        const existing = await Payment.findById(req.params.paymentId).lean();

        if (!existing) {
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        // The stored amount is already counted in the balance, so add it back:
        // an edit may use the remaining balance plus this payment's own value.
        const { accounts } = await buildPaymentAccounts();
        const account = accounts.find(
            item =>
                item.userId === String(existing.user) &&
                item.programId === String(existing.program)
        );
        const maxAmount = account
            ? roundMoney(account.balance + roundMoney(existing.amount))
            : null;

        if (maxAmount !== null && parsedAmount > maxAmount) {
            return res.status(400).json({
                success: false,
                message: `Payment amount cannot exceed the remaining balance of ${peso(maxAmount)}.`
            });
        }

        const updated = await Payment.findOneAndUpdate(
            {
                _id: existing._id,
                ...versionFilter(expectedVersion.value)
            },
            {
                $set: {
                    amount: parsedAmount,
                    paymentDate: parsedDate,
                    method,
                    referenceNumber: reference,
                    remarks: cleanRemarks
                },
                $inc: { __v: 1 }
            },
            { new: true, runValidators: true }
        )
            .populate("user", "firstName lastName")
            .populate("program", "name");

        if (!updated) {
            const latest = await Payment.findById(existing._id)
                .populate("user", "firstName lastName")
                .populate("program", "name")
                .lean();
            const { accounts } = await buildPaymentAccounts();

            return sendVersionConflict(res, {
                currentVersion: currentVersionOf(latest),
                current: latest
                    ? toTransaction(latest, {
                        traineeIdByUser: traineeIdMap(accounts)
                    })
                    : null
            });
        }

        notifyRecordUpdated({
            resource: "payment",
            id: String(updated._id),
            version: currentVersionOf(updated),
            actorId: req.user && req.user.id
        });

        return res.status(200).json({
            success: true,
            message: "Payment updated successfully.",
            payment: toTransaction(updated, {
                traineeIdByUser: new Map()
            })
        });

    } catch (error) {
        console.error("Update payment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to update this payment."
        });
    }
};

// ADMIN: Permanently remove a recorded payment from the ledger
const deletePayment = async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.paymentId)) {
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        const expected = readExpectedVersion(req.body);
        if (expected.invalid) {
            return res.status(400).json({ success: false, message: "A valid payment version is required." });
        }

        const payment = await Payment.findOneAndDelete({
            _id: req.params.paymentId, ...versionFilter(expected.value)
        });

        if (!payment) {
            const current = await Payment.findById(req.params.paymentId).select("__v").lean();
            if (current) return sendVersionConflict(res, { currentVersion: currentVersionOf(current) });
            return res.status(404).json({
                success: false,
                message: "Payment not found."
            });
        }

        // Account balances and ledger totals are derived, so recompute them.
        const { summary } = await buildPaymentAccounts();

        return res.status(200).json({
            success: true,
            message: "Payment deleted.",
            id: String(payment._id),
            summary
        });

    } catch (error) {
        console.error("Delete payment error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to delete this payment."
        });
    }
};

// A unique index race on receiptNumber is the only expected duplicate here.
async function createPayment(values) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            return await Payment.create({
                ...values,
                receiptNumber: await nextReceiptNumber()
            });
        } catch (error) {
            if (error && error.code === 11000 && attempt === 0) continue;

            throw error;
        }
    }
}

module.exports = {
    listPayments,
    listAssignableTrainees,
    getPaymentAccount,
    recordPayment,
    updatePayment,
    deletePayment
};
