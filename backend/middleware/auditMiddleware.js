const { recordAdminRequest } = require("../lib/auditLog");

// Reading a page is not an activity worth logging, but pulling data out of the
// system is: exports and document downloads are recorded alongside writes.
const LOGGED_READS = [
  /^\/api\/admin\/exports\//i,
  /^\/api\/admin\/applications\/export$/i,
  /^\/api\/admin\/applications\/[0-9a-f]{24}\/documents\//i,
];

function shouldRecord(req) {
  const method = String(req.method || "").toUpperCase();

  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) return true;
  if (method !== "GET") return false;

  const pathname = String(req.originalUrl || "").split("?")[0] || "/";

  return LOGGED_READS.some((pattern) => pattern.test(pathname));
}

// Mounted globally: hooks the response so every administrator action is written
// once the handler finishes, without controllers having to log anything.
function auditAdminActivity(req, res, next) {
  res.on("finish", () => {
    if (!req.user || req.user.role !== "admin") return;
    if (!shouldRecord(req)) return;

    // Fire-and-forget; the response is already on the wire.
    recordAdminRequest(req, res).catch((error) => {
      console.error("[audit-log] Unexpected logging error:", error.message);
    });
  });

  next();
}

module.exports = { auditAdminActivity };
