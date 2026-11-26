const express = require("express");
const router = express.Router();

const { listAuditLog } = require("../controllers/auditLogController");
const { protect, adminOnly } = require("../middleware/authMiddleware");

router.get("/", protect, adminOnly, listAuditLog);

module.exports = router;
