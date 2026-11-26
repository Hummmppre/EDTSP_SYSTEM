const express = require("express");
const http = require("http");
const cors = require("cors");
const mongoose = require("mongoose");
require("dotenv").config();

console.log("MONGODB_URI exists:", !!process.env.MONGODB_URI);

const connectDB = require("./config/db");
const { backfillTraineeIds } = require("./lib/traineeId");
const { migrateVersionCounters } = require("./lib/versionMigration");
const { initRealtime } = require("./lib/realtime");

const app = express();
const httpServer = http.createServer(app);

// Per-IP limits need the real client address when the API sits behind a proxy.
// Leave this unset for direct connections; set TRUST_PROXY=1 for one proxy hop.
if (process.env.TRUST_PROXY) {
  const trustProxy = process.env.TRUST_PROXY;
  const trustProxyValue = /^\d+$/.test(trustProxy)
    ? Number(trustProxy)
    : trustProxy === "true"
      ? 1
      : trustProxy;

  app.set("trust proxy", trustProxyValue);
}

// Middleware
app.use(cors());

// Rate limits are attached per write route inside the routers, so reads and
// page-load fetches are never counted. See middleware/rateLimiters.js.
app.use(express.json());

// Records every administrator activity once the response finishes.
const { auditAdminActivity } = require("./middleware/auditMiddleware");
app.use(auditAdminActivity);

// Authentication Routes
const authRoutes = require("./routes/authRoutes");
app.use("/api/auth", authRoutes);

// Trainee Routes
const traineeRoutes = require("./routes/traineeRoutes");
app.use("/api/trainee", traineeRoutes);

// Assessment Routes
const assessmentRoutes = require("./routes/assessmentRoutes");
app.use("/api/assessments", assessmentRoutes);

// Training application routes (trainee)
const applicationRoutes = require("./routes/applicationRoutes");
app.use("/api/applications", applicationRoutes);

// Application review routes (admin)
const adminApplicationRoutes = require("./routes/adminApplicationRoutes");
app.use("/api/admin/applications", adminApplicationRoutes);

// System settings routes (admin)
const systemSettingsRoutes = require("./routes/systemSettingsRoutes");
app.use("/api/system-settings", systemSettingsRoutes);

// Administrator audit log
const auditLogRoutes = require("./routes/auditLogRoutes");
app.use("/api/admin/audit-log", auditLogRoutes);

// Payment routes (admin + trainee)
const {
  adminPaymentRoutes,
  traineePaymentRoutes,
} = require("./routes/paymentRoutes");
app.use("/api/admin/payments", adminPaymentRoutes);
app.use("/api/trainee/payments", traineePaymentRoutes);

// Program and batch management routes (admin)
const { programRoutes, batchRoutes } = require("./routes/programRoutes");
app.use("/api/admin/programs", programRoutes);
app.use("/api/admin/batches", batchRoutes);

// Trainee records (admin)
const adminTraineeRoutes = require("./routes/adminTraineeRoutes");
app.use("/api/admin/trainees", adminTraineeRoutes);

// Cow maintenance routes (admin + trainee)
const { adminCowRoutes, traineeCowRoutes } = require("./routes/cowRoutes");
app.use("/api/admin/cows", adminCowRoutes);
app.use("/api/trainee/cows", traineeCowRoutes);

// Google Calendar integration (admin connection + OAuth callback)
const googleCalendarRoutes = require("./routes/googleCalendarRoutes");
app.use("/api/integrations/google-calendar", googleCalendarRoutes);
const adminExportRoutes = require("./routes/adminExportRoutes");
app.use("/api/admin/exports", adminExportRoutes);

// Test route
app.get("/", (req, res) => {
  res.send("EDTSP Backend API is running!");
});

// Health check route
app.get("/api/health", (req, res) => {
  const states = ["Disconnected", "Connected", "Connecting", "Disconnecting"];

  res.json({
    success: true,
    message: "EDTSP Backend API is running!",
    database: states[mongoose.connection.readyState] || "Unknown",
  });
});

// Server port
const PORT = process.env.PORT || 5000;

// Connect database before starting server
const startServer = async () => {
  try {
    await connectDB();

    // Move legacy `version` counters onto Mongoose's `__v` before any request
    // can write. The migration is idempotent.
    try {
      const migration = await migrateVersionCounters();

      if (migration.migrated || migration.initialized) {
        console.log(
          `Version migration: ${migration.migrated} records moved to __v, ` +
            `${migration.initialized} records initialized.`,
        );
      }
    } catch (error) {
      console.error("Version migration failed:", error.message);
    }

    // Give existing trainee accounts an ID if they predate automatic issuance.
    try {
      const backfill = await backfillTraineeIds();

      if (backfill.assigned || backfill.failed) {
        console.log(
          `Trainee ID backfill: ${backfill.assigned} assigned, ` +
            `${backfill.preserved} already present, ${backfill.failed} failed.`,
        );
      }
    } catch (error) {
      console.error("Trainee ID backfill skipped:", error.message);
    }

    initRealtime(httpServer);

    httpServer.listen(PORT, () => {
      console.log(`EDTSP Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
};

startServer();
