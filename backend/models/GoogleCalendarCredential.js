const mongoose = require("mongoose");

const googleCalendarCredentialSchema = new mongoose.Schema(
    {
        provider: {
            type: String,
            required: true,
            unique: true,
            default: "google"
        },

        // Legacy plaintext token. Encrypted tokens use the fields below; this
        // is only selected by the migration script and never read at runtime.
        refreshToken: {
            type: String,
            required: false,
            select: false
        },

        refreshTokenCiphertext: {
            type: String
        },

        refreshTokenIv: {
            type: String
        },

        refreshTokenAuthTag: {
            type: String
        },

        tokenKeyVersion: {
            type: Number,
            default: 1
        },

        accountEmail: {
            type: String,
            default: ""
        },

        // Scopes Google actually granted. Both integrations reuse this account
        // only when their required scope is present.
        scopes: {
            type: [String],
            default: []
        },

        calendarId: {
            type: String,
            default: "primary"
        },

        connectedAt: {
            type: Date,
            default: Date.now
        }
    },
    { timestamps: true }
);

const GoogleCalendarCredential = mongoose.model(
    "GoogleCalendarCredential",
    googleCalendarCredentialSchema
);

module.exports = GoogleCalendarCredential;
