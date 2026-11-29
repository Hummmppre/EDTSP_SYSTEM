const express = require("express");

const {
    listCows,
    listAssignableTraineesForCows,
    createCow,
    updateCow,
    deleteCow,
    listActivities,
    createActivity,
    updateActivity
} = require("../controllers/cowAdminController");

const { getMyCowMaintenance } = require("../controllers/cowController");

const { protect, adminOnly, traineeOnly } = require("../middleware/authMiddleware");
const { requireEnrolledTrainee } = require("../middleware/enrollmentMiddleware");
const { apiWriteLimiter } = require("../middleware/rateLimiters");

// /api/admin/cows
const adminCowRoutes = express.Router();

adminCowRoutes.get("/", protect, adminOnly, listCows);
adminCowRoutes.get(
    "/eligible-trainees",
    protect,
    adminOnly,
    listAssignableTraineesForCows
);
adminCowRoutes.post("/", apiWriteLimiter, protect, adminOnly, createCow);
adminCowRoutes.put(
    "/:cowId",
    apiWriteLimiter,
    protect,
    adminOnly,
    updateCow
);
adminCowRoutes.delete(
    "/:cowId",
    apiWriteLimiter,
    protect,
    adminOnly,
    deleteCow
);
adminCowRoutes.get("/activities", protect, adminOnly, listActivities);
adminCowRoutes.post(
    "/activities",
    apiWriteLimiter,
    protect,
    adminOnly,
    createActivity
);
adminCowRoutes.put(
    "/activities/:activityId",
    apiWriteLimiter,
    protect,
    adminOnly,
    updateActivity
);

// /api/trainee/cows
const traineeCowRoutes = express.Router();

traineeCowRoutes.get(
    "/",
    protect,
    traineeOnly,
    requireEnrolledTrainee,
    getMyCowMaintenance
);

module.exports = {
    adminCowRoutes,
    traineeCowRoutes
};
