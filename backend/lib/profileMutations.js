const { currentVersionOf, readExpectedVersion, sendVersionConflict, versionFilter } = require('./versioning');
const uploads = require('./avatarUpload');

function requiredVersion(req, res) {
    const expected = readExpectedVersion(req.body);
    if (!expected.invalid) return expected.value;
    res.status(400).json({ success: false, message: 'A valid profile version is required.' });
    return null;
}

// Never return a User document (password and reset fields) in a conflict.
async function profileWriteMiss(model, filter, res) {
    const current = await model.findOne(filter).select('__v').lean();
    if (!current) return res.status(404).json({ success: false, message: 'Profile not found.' });
    return sendVersionConflict(res, { currentVersion: currentVersionOf(current) });
}

async function replaceAvatar(req, res, model, filter, kind) {
    const version = requiredVersion(req, res);
    if (version === null) return;
    const validation = uploads.validateAvatar(req.file);
    if (validation.error) return res.status(400).json({ success: false, message: validation.error });
    const { buffer, contentType, size } = validation.file;
    const stored = await uploads.storeAvatar({ buffer, contentType, userId: req.user.id, kind });
    const fileId = stored.key;
    const avatar = { fileId, url: stored.url || '', contentType, size, updatedAt: new Date() };
    // Use the pre-image of the winning write, not an earlier read, to identify
    // the superseded blob. Never delete a possibly committed blob on DB errors.
    const previous = await model.findOneAndUpdate({ ...filter, ...versionFilter(version) },
        { $set: { avatar }, $inc: { __v: 1 } }, { new: false, projection: { avatar: 1 } });
    if (!previous) {
        await uploads.deleteAvatarFile(fileId);
        return profileWriteMiss(model, filter, res);
    }
    if (previous.avatar?.fileId) await uploads.deleteAvatarFile(previous.avatar.fileId);
    return res.json({ success: true, message: 'Profile picture updated.', avatar, version: version + 1 });
}

module.exports = { requiredVersion, profileWriteMiss, replaceAvatar };
