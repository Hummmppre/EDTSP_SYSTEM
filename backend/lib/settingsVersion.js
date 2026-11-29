const Settings = require('../models/SystemSettings');
const { versionFilter, readExpectedVersion, currentVersionOf, sendVersionConflict } = require('./versioning');

// Preserve existing installs; concurrent first reads use the same indexed _id.
async function settingsRecord() {
  const existing = await Settings.findOne().sort({ _id: 1 });
  if (existing) return existing;
  const filter = { _id: '000000000000000000000001' };
  try {
    return await Settings.findOneAndUpdate(filter, { $setOnInsert: { __v: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true, timestamps: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Settings.findOne(filter);
  }
}

function requireVersion(body, res) {
  const expected = readExpectedVersion(body);
  if (expected.invalid || !expected.provided) {
    res.status(400).json({ success: false, message: 'A valid loaded version is required.' });
    return null;
  }
  return expected.value;
}

function conflict(version) {
  return Object.assign(new Error('Configuration changed. Refresh before saving.'), {
    code: 'VERSION_CONFLICT', currentVersion: version,
  });
}

async function advanceSettings(id, version, fields) {
  const updated = await Settings.findOneAndUpdate({ _id: id, ...versionFilter(version) },
    { $inc: { __v: 1 }, ...(Object.keys(fields).length ? { $set: fields } : {}) },
    { new: true });
  if (!updated) throw conflict(currentVersionOf(await Settings.findById(id).select('__v').lean()));
  return updated;
}

module.exports = { settingsRecord, requireVersion, advanceSettings, conflict, sendVersionConflict };
