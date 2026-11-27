
const express = require("express");
const router = express.Router();

const {
    getMyProfile,
    getMyEnrollment,
    updateMyProfile,
    getMyAvatar,
    uploadMyAvatar
} = require("../controllers/traineeController");

const { receiveAvatar } = require("../lib/avatarUpload");

const {
    protect,
    traineeOnly
} = require("../middleware/authMiddleware");
const {
    apiWriteLimiter,
    traineeUploadLimiter
} = require("../middleware/rateLimiters");

// The enrollment gate state used by the trainee pages.
router.get("/enrollment", protect, traineeOnly, getMyEnrollment);

// Retrieve the logged-in trainee's profile
router.get("/me", protect, traineeOnly, getMyProfile);

// Update the logged-in trainee's profile
router.put("/me", apiWriteLimiter, protect, traineeOnly, updateMyProfile);

// Read and replace the logged-in trainee's profile picture
router.get("/me/avatar", protect, traineeOnly, getMyAvatar);
router.post(
    "/me/avatar",
    apiWriteLimiter,
    protect,
    traineeOnly,
    traineeUploadLimiter,
    receiveAvatar,
    uploadMyAvatar
);

module.exports = router;
