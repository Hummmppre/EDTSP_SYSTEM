const express = require("express");
const router = express.Router();

const {
  getSystemSettings,
  updateSystemSettings,
  getPublicSystemSettings,
} = require("../controllers/systemSettingsController");
const {
  testIntegration,
  requestVerification,
  confirmVerification,
  clearIntegration,
  listAudit,
} = require("../controllers/integrationCredentialController");

const { protect, adminOnly } = require("../middleware/authMiddleware");
const {
  apiWriteLimiter,
  integrationValidationLimiter,
} = require("../middleware/rateLimiters");

// Public route for login and signup pages
router.get("/public", getPublicSystemSettings);

// Retrieve system settings
router.get("/", protect, adminOnly, getSystemSettings);

// Update system settings
router.put("/", apiWriteLimiter, protect, adminOnly, updateSystemSettings);

router.get("/integrations/audit", protect, adminOnly, listAudit);
router.post(
  "/integrations/:integration/test",
  apiWriteLimiter,
  protect,
  adminOnly,
  integrationValidationLimiter,
  testIntegration,
);
router.post(
  "/integrations/:integration/verification",
  apiWriteLimiter,
  protect,
  adminOnly,
  integrationValidationLimiter,
  requestVerification,
);
router.post(
  "/integrations/:integration/verification/confirm",
  apiWriteLimiter,
  protect,
  adminOnly,
  integrationValidationLimiter,
  confirmVerification,
);
router.delete(
  "/integrations/:integration",
  apiWriteLimiter,
  protect,
  adminOnly,
  integrationValidationLimiter,
  clearIntegration,
);

module.exports = router;
