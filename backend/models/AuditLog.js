const mongoose = require("mongoose");

const auditLogSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    adminEmail: { type: String, required: true, maxlength: 254 },
    // Human-facing grouping, e.g. "Applications" or "System settings".
    area: { type: String, required: true, maxlength: 60 },
    // Short machine action, e.g. "update", "decide", "login".
    action: { type: String, required: true, maxlength: 40 },
    summary: { type: String, required: true, maxlength: 240 },
    // Record the action touched, when one can be identified.
    reference: { type: String, default: "", maxlength: 120 },
    method: { type: String, default: "", maxlength: 10 },
    path: { type: String, default: "", maxlength: 300 },
    outcome: {
      type: String,
      required: true,
      enum: ["success", "failure"],
    },
    statusCode: { type: Number, required: true },
    ip: { type: String, default: "", maxlength: 64 },
    userAgent: { type: String, default: "", maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ adminId: 1, createdAt: -1 });
auditLogSchema.index({ area: 1, createdAt: -1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
