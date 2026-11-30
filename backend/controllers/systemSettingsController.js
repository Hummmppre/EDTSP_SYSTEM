const { buildIntegrationMetadata } = require('./integrationCredentialController');
const { encryptionConfigured, resolveField } = require('../lib/integrationCredentials');
const { settingsRecord, requireVersion, advanceSettings, sendVersionConflict } = require('../lib/settingsVersion');

async function getSystemSettings(req, res) {
  try {
    const settings = await settingsRecord();
    const integrations = await buildIntegrationMetadata();
    return res.status(200).json({ success: true, settings, integrations, encryptionConfigured: encryptionConfigured() });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to retrieve system settings.' });
  }
}

async function getPublicSystemSettings(req, res) {
  try {
    const settings = await settingsRecord();
    const [siteKey, clientId] = await Promise.all([resolveField('recaptcha', 'siteKey'), resolveField('google-auth', 'clientId')]);
    return res.status(200).json({ success: true, settings: {
      googleAuthEnabled: settings.googleAuthEnabled, recaptchaEnabled: settings.recaptchaEnabled,
      recaptchaSiteKey: siteKey.value || '', googleClientId: clientId.value || '',
    } });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to retrieve system settings.' });
  }
}

async function updateSystemSettings(req, res) {
  const version = requireVersion(req.body, res);
  if (version === null) return;
  const fields = {};
  for (const key of ['googleAuthEnabled', 'recaptchaEnabled', 'emailEnabled', 'googleCalendarEnabled', 'googleSheetsEnabled', 'uploadThingEnabled']) {
    if (typeof req.body[key] !== 'boolean') return res.status(400).json({ success: false, message: 'All settings must be true or false.' });
    fields[key] = req.body[key];
  }
  try {
    const { _id } = await settingsRecord();
    const settings = await advanceSettings(_id, version, fields);
    return res.status(200).json({ success: true, message: 'System settings updated successfully.', settings });
  } catch (error) {
    if (error.code === 'VERSION_CONFLICT') return sendVersionConflict(res, { currentVersion: error.currentVersion });
    return res.status(500).json({ success: false, message: 'Failed to update system settings.' });
  }
}

module.exports = { getSystemSettings, getPublicSystemSettings, updateSystemSettings };
