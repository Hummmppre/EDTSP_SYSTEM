
const mongoose = require("mongoose");
const { exposeVersionAsJson } = require("../lib/versioning");

const traineeProfileSchema = new mongoose.Schema(
    {
        // Connects this profile to a specific User account
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true
        },

        // Trainee-specific information
        traineeId: {
            type: String,
            unique: true,
            sparse: true,
            trim: true
        },

        program: {
            type: String,
            default: "Dairy Production Training",
            trim: true
        },

        enrollmentStatus: {
            type: String,
            enum: ["Pending", "Ongoing", "Completed", "Inactive"],
            default: "Pending"
        },

        // Set when the trainee's applications are deleted from the admissions
        // page. The account and its Payment documents stay, but the paid
        // account disappears from the admin payment ledger and transactions.
        paymentsHidden: {
            type: Boolean,
            default: false
        },

        phone: {
            type: String,
            trim: true
        },

        address: {
            type: String,
            trim: true
        },

        // The image itself lives in UploadThing; only its key is kept here.
        avatar: {
            fileId: {
                // UploadThing keys are strings; legacy GridFS ids also cast here.
                type: String
            },
            url: {
                type: String,
                trim: true
            },
            contentType: {
                type: String,
                trim: true
            },
            size: {
                type: Number,
                min: 0
            },
            updatedAt: {
                type: Date
            }
        }
    },
    { timestamps: true }
);

exposeVersionAsJson(traineeProfileSchema);

const TraineeProfile = mongoose.model(
    "TraineeProfile",
    traineeProfileSchema
);

module.exports = TraineeProfile;
