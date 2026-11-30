
const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
    {
        firstName: {
            type: String,
            required: true,
            trim: true
        },

        lastName: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },

        password: {
            type: String,
            required: function () {
                return !this.googleId;
            }
        },

        googleId: {
            type: String,
            unique: true,
            sparse: true
        },

        role: {
            type: String,
            enum: ["trainee", "admin"],
            default: "trainee"
        },

        status: {
            type: String,
            enum: ["active", "inactive"],
            default: "active"
        },

        // When an administrator last opened the Trainees page. Drives the
        // sidebar badge that flags trainees registered since that visit.
        traineesSeenAt: {
            type: Date,
            default: null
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
        },

        // Only the SHA-256 hash of the emailed token is stored.
        resetPasswordToken: {
            type: String
        },

        resetPasswordExpires: {
            type: Date
        }
    },
    {
        timestamps: true
    }
);

const User = mongoose.model("User", userSchema);

module.exports = User;
