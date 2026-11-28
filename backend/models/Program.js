const mongoose = require("mongoose");
const { exposeVersionAsJson } = require("../lib/versioning");

const programSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        description: {
            type: String,
            required: true,
            trim: true
        },

        // Shown to trainees on the enrollment page before they apply.
        duration: {
            type: String,
            default: "",
            trim: true,
            maxlength: 120
        },

        eligibility: {
            type: String,
            default: "",
            trim: true,
            maxlength: 2000
        },

        // The date the training is scheduled to begin.
        startDate: {
            type: Date,
            default: null
        },

        fee: {
            type: Number,
            required: true,
            min: 0
        },

        status: {
            type: String,
            enum: ["Open", "Closed"],
            default: "Open"
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        }
    },
    { timestamps: true }
);

exposeVersionAsJson(programSchema);

const Program = mongoose.model("Program", programSchema);

module.exports = Program;
