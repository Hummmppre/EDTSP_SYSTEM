const express = require("express");
const router = express.Router();

const {
    getTrainees,
    getNewTraineeCount,
    markTraineesSeen,
    updateTrainee,
    deleteTrainee
} = require("../controllers/traineeAdminController");

const { protect, adminOnly } = require("../middleware/authMiddleware");
const { apiWriteLimiter } = require("../middleware/rateLimiters");

// Static paths must be declared before "/:userId".
router.get("/new-count", protect, adminOnly, getNewTraineeCount);
router.post("/mark-seen", apiWriteLimiter, protect, adminOnly, markTraineesSeen);

router.get("/", protect, adminOnly, getTrainees);
router.put("/:userId", apiWriteLimiter, protect, adminOnly, updateTrainee);
router.delete("/:userId", apiWriteLimiter, protect, adminOnly, deleteTrainee);

module.exports = router;
