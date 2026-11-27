
const mongoose = require("mongoose");
const { exposeVersionAsJson } = require("../lib/versioning");

const assessmentSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        assessmentTitle: {
            type: String,
            required: true,
            trim: true
        },

        subject: {
            type: String,
            required: true,
            trim: true
        },
        assessmentType: {
    type: String,
    enum: ["Written", "Practical", "Oral", "Performance", ""],
    default: ""
},

dueDate: {
    type: Date,
    default: null
},

        score: {
            type: Number,
            min: 0,
            default: null
        },

        totalScore: {
            type: Number,
            required: true,
            min: 1
        },

        status: {
            type: String,
            enum: ["Pending", "Completed", "Graded"],
            default: "Pending"
        },

        assessmentDate: {
            type: Date,
            default: null
        },

        remarks: {
            type: String,
            default: ""
        },

        // An optional brief or instruction sheet attached by the admin when
        // the assessment is assigned. All trainees in one assignment share it.
        attachment: {
            fileId: { type: String },
            filename: { type: String, default: "" },
            contentType: { type: String, default: "" },
            size: { type: Number, default: 0 }
        },

        submittedAt: {
            type: Date,
            default: null
        },

        submissionNotes: {
            type: String,
            default: "",
            trim: true,
            maxlength: 2000
        },

        submissionAttachment: {
            fileId: { type: String },
            filename: { type: String, default: "" },
            contentType: { type: String, default: "" },
            size: { type: Number, default: 0 }
        }
    },
    { timestamps: true }
);

// Prevent duplicate assessment titles for the same trainee
assessmentSchema.index(
    { user: 1, assessmentTitle: 1 },
    { unique: true }
);

exposeVersionAsJson(assessmentSchema);

const Assessment = mongoose.model(
    "Assessment",
    assessmentSchema
);

module.exports = Assessment;
