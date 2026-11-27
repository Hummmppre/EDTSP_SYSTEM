
const SystemSettings = require("../models/SystemSettings");
const {
    buildIntegrationMetadata
} = require("./integrationCredentialController");
const {
    encryptionConfigured,
    resolveField
} = require("../lib/integrationCredentials");

// Get current system settings
const getSystemSettings = async (req, res) => {
    try {
        let settings = await SystemSettings.findOne();

        // Create default settings if none exist
        if (!settings) {
            settings = await SystemSettings.create({});
        }

        const integrations = await buildIntegrationMetadata();

        res.status(200).json({
            success: true,
            settings,
            integrations,
            // Lets System settings explain why saving is unavailable.
            encryptionConfigured: encryptionConfigured()
        });
    } catch (error) {
        console.error("Get system settings error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to retrieve system settings."
        });
    }
};


const getPublicSystemSettings = async (req, res) => {
    try {
        let settings = await SystemSettings.findOne();

        if (!settings) {
            settings = await SystemSettings.create({});
        }

        const [siteKeyField, googleClientIdField] = await Promise.all([
            resolveField("recaptcha", "siteKey"),
            resolveField("google-auth", "clientId")
        ]);

        res.status(200).json({
            success: true,
            settings: {
                googleAuthEnabled: settings.googleAuthEnabled,
                recaptchaEnabled: settings.recaptchaEnabled,
                recaptchaSiteKey: siteKeyField.value || "",
                googleClientId: googleClientIdField.value || ""
            }
        });
    } catch (error) {
        console.error("Get public system settings error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to retrieve system settings."
        });
    }
};


// Update system settings
const updateSystemSettings = async (req, res) => {
    try {
        const {
            googleAuthEnabled,
            recaptchaEnabled,
            emailEnabled,
            googleCalendarEnabled,
            googleSheetsEnabled
        } = req.body || {};

        if (
            typeof googleAuthEnabled !== "boolean" ||
            typeof recaptchaEnabled !== "boolean" ||
            typeof emailEnabled !== "boolean" ||
            typeof googleCalendarEnabled !== "boolean" ||
            typeof googleSheetsEnabled !== "boolean"
        ) {
            return res.status(400).json({
                success: false,
                message: "All settings must be true or false."
            });
        }

        let settings = await SystemSettings.findOne();

        if (!settings) {
            settings = new SystemSettings();
        }

        settings.googleAuthEnabled = googleAuthEnabled;
        settings.recaptchaEnabled = recaptchaEnabled;
        settings.emailEnabled = emailEnabled;
        settings.googleCalendarEnabled = googleCalendarEnabled;
        settings.googleSheetsEnabled = googleSheetsEnabled;

        await settings.save();

        res.status(200).json({
            success: true,
            message: "System settings updated successfully.",
            settings
        });
    } catch (error) {
        console.error("Update system settings error:", error);
        res.status(500).json({
            success: false,
            message: "Failed to update system settings."
        });
    }
};

module.exports = {
    getSystemSettings,
    updateSystemSettings,
    getPublicSystemSettings
};
