
const mongoose = require("mongoose");

const systemSettingsSchema = new mongoose.Schema(
    {
        credentialGeneration: { type: Number, default: 0 },
        googleAuthEnabled: {
            type: Boolean,
            default: false
        },
        recaptchaEnabled: {
            type: Boolean,
            default: false
        },
        emailEnabled: {
            type: Boolean,
            default: true
        },
        googleCalendarEnabled: {
            type: Boolean,
            default: true
        },
        googleSheetsEnabled: {
            type: Boolean,
            default: true
        },
        uploadThingEnabled: {
            type: Boolean,
            default: true
        },
        // Nonsecret: controls ACL for newly uploaded files only.
        uploadThingAcl: {
            type: String,
            enum: ["public-read", "private"],
            default: "public-read"
        },
        uploadThingAclUpdatedAt: {
            type: Date,
            default: null
        },
        // Public by design: the browser needs this value to render the widget.
        recaptchaSiteKey: {
            type: String,
            default: "",
            maxlength: 256
        }
    },
    {
        timestamps: true
    }
);

require('../lib/versioning').exposeVersionAsJson(systemSettingsSchema);
module.exports = mongoose.model("SystemSettings", systemSettingsSchema);
