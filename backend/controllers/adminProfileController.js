const User = require("../models/User");
const bcrypt = require("bcryptjs");
const { streamAvatar } = require("../lib/avatarUpload");
const { currentVersionOf, versionFilter } = require("../lib/versioning");
const { requiredVersion, profileWriteMiss, replaceAvatar } = require("../lib/profileMutations");

const adminFilter = req => ({ _id: req.user.id, role: "admin" });
const publicFields = "firstName lastName email role avatar __v";

function publicProfile(user) {
  const { firstName, lastName, email, role, avatar } = user;
  return {
    firstName,
    lastName,
    email,
    role,
    avatarUrl: avatar?.url || "",
    version: currentVersionOf(user),
  };
}

function failure(res, error, message) {
  console.error(message, error);
  return res.status(500).json({ success: false, message });
}

async function getAdminProfile(req, res) {
  try {
    const user = await User.findOne(adminFilter(req)).select(publicFields);
    if (!user) return res.status(404).json({ success: false, message: "Admin account not found." });
    return res.json({ success: true, profile: publicProfile(user) });
  } catch (error) {
    return failure(res, error, "Unable to load your profile.");
  }
}

async function updateAdminProfile(req, res) {
  try {
    const version = requiredVersion(req, res);
    if (version === null) return;
    const firstName = String(req.body.firstName || "").trim();
    const lastName = String(req.body.lastName || "").trim();
    if (!firstName || !lastName) return res.status(400).json({ success: false, message: "Enter both your first and last name." });
    const filter = adminFilter(req);
    const user = await User.findOneAndUpdate({ ...filter, ...versionFilter(version) },
      { $set: { firstName, lastName }, $inc: { __v: 1 } }, { new: true, runValidators: true }).select(publicFields);
    if (!user) return await profileWriteMiss(User, filter, res);
    return res.json({ success: true, message: "Profile updated.", profile: publicProfile(user) });
  } catch (error) {
    return failure(res, error, "Unable to update your profile.");
  }
}

async function changeAdminPassword(req, res) {
  try {
    const version = requiredVersion(req, res);
    if (version === null) return;
    const currentPassword = String(req.body.currentPassword || "");
    const newPassword = String(req.body.newPassword || "");
    const confirmPassword = String(req.body.confirmPassword || "");
    let message;
    if (!currentPassword || !newPassword || !confirmPassword) message = "Complete all password fields.";
    else if (newPassword.length < 8) message = "New password must be at least 8 characters.";
    else if (newPassword !== confirmPassword) message = "The new passwords do not match.";
    if (message) return res.status(400).json({ success: false, message });
    const filter = adminFilter(req);
    const match = { ...filter, ...versionFilter(version) };
    const user = await User.findOne(match).select("password");
    if (!user) return await profileWriteMiss(User, filter, res);
    if (!user.password || !(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(400).json({ success: false, message: "Current password is incorrect." });
    }
    const password = await bcrypt.hash(newPassword, 12);
    const result = await User.updateOne({ ...match, password: user.password }, { $set: { password }, $inc: { __v: 1 } });
    if (!result.matchedCount) return await profileWriteMiss(User, filter, res);
    return res.json({ success: true, message: "Password updated.", version: version + 1 });
  } catch (error) {
    return failure(res, error, "Unable to update your password.");
  }
}

async function getAdminAvatar(req, res) {
  try {
    const user = await User.findOne(adminFilter(req)).select("avatar");
    if (!user?.avatar?.fileId) return res.status(404).json({ success: false, message: "No profile picture is set." });
    return await streamAvatar(res, user.avatar);
  } catch (error) {
    return failure(res, error, "Unable to load your profile picture.");
  }
}

async function uploadAdminAvatar(req, res) {
  try {
    return await replaceAvatar(req, res, User, adminFilter(req), "admin-avatar");
  } catch (error) {
    return failure(res, error, "Unable to save your profile picture. Please try again.");
  }
}

module.exports = { getAdminProfile, updateAdminProfile, changeAdminPassword, getAdminAvatar, uploadAdminAvatar };
