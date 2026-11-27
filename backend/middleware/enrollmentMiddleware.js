const {
  getEnrollmentAccess,
  ENROLLMENT_REQUIRED_MESSAGE
} = require("../lib/enrollmentAccess");

// Blocks the three training modules until the trainee has an approved
// enrollment. Completed and closed-program enrollments may still read records.
const requireEnrolledTrainee = async (req, res, next) => {
  try {
    const access = await getEnrollmentAccess(req.user.id);

    if (!access.enrolled) {
      return res.status(403).json({
        success: false,
        reason: access.reason,
        status: access.status,
        message: ENROLLMENT_REQUIRED_MESSAGE
      });
    }

    req.enrollmentAccess = access;

    return next();

  } catch (error) {
    console.error("Enrollment access check error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify your enrollment."
    });
  }
};

module.exports = { requireEnrolledTrainee };
