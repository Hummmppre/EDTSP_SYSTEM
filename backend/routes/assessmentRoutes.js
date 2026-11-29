
const express = require("express");
const router = express.Router();

const {
    getMyAssessments,
    submitAssessment
} = require("../controllers/assessmentController");


const {
    createAssessment,
    getAllAssessments,
    getAllTrainees,
    gradeAssessment,
    updateAssessmentDetails,
    deleteAssessment,
    deleteAssessmentAssignment,
    deleteAssessmentAttachment,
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
const {
    requireEnrolledTrainee
} = require("../middleware/enrollmentMiddleware");

// TRAINEE ROUTES
router.get(
    "/me",
    protect,
    traineeOnly,
    requireEnrolledTrainee,
    getMyAssessments
);
router.post(
    "/:id/submit",
    apiWriteLimiter,
    protect,
    traineeOnly,
    requireEnrolledTrainee,
    receiveAssessmentAttachment,
    submitAssessment
);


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
router.delete("/:id/attachment/:fileId", apiWriteLimiter, protect, adminOnly, deleteAssessmentAttachment);
router.patch(
    "/:id/details",
    apiWriteLimiter,
    protect,
    adminOnly,
    receiveAssessmentAttachment,
    updateAssessmentDetails
);
router.put(
    "/:id/grade",
    apiWriteLimiter,
    protect,
    adminOnly,
    gradeAssessment
);
router.delete("/:id/assignment", apiWriteLimiter, protect, adminOnly, deleteAssessmentAssignment);
router.delete(
    "/:id",
    apiWriteLimiter,
    protect,
    adminOnly,
    deleteAssessment
);
  

module.exports = router;
