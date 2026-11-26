
const express = require("express");
const router = express.Router();

const {
    getMyAssessments
} = require("../controllers/assessmentController");


const {
    createAssessment,
    getAllAssessments,
    getAllTrainees,
    gradeAssessment,
    deleteAssessment,
    getAssessmentAttachment
} = require("../controllers/assessmentAdminController");

const {
    receiveAssessmentAttachment
} = require("../lib/documentUpload");

const {
    protect,
    traineeOnly,
    adminOnly
} = require("../middleware/authMiddleware");

const { apiWriteLimiter } = require("../middleware/rateLimiters");

// TRAINEE ROUTE
router.get("/me", protect, traineeOnly, getMyAssessments);


// ADMIN ROUTES
router.get("/trainees", protect, adminOnly, getAllTrainees);
router.post(
    "/",
    apiWriteLimiter,
    protect,
    adminOnly,
    receiveAssessmentAttachment,
    createAssessment
);
router.get("/", protect, adminOnly, getAllAssessments);
router.get("/:id/attachment", protect, getAssessmentAttachment);
router.put(
    "/:id/grade",
    apiWriteLimiter,
    protect,
    adminOnly,
    gradeAssessment
);
router.delete(
    "/:id",
    apiWriteLimiter,
    protect,
    adminOnly,
    deleteAssessment
);
  

module.exports = router;
