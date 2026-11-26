const AuditLog = require("../models/AuditLog");

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

async function listAuditLog(req, res) {
  try {
    const limitRaw =
      req.query.limit === undefined
        ? String(DEFAULT_LIMIT)
        : String(req.query.limit);
    const limit = Number(limitRaw);

    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      return res.status(400).json({
        success: false,
        message: `Limit must be between 1 and ${MAX_LIMIT}.`,
      });
    }

    const beforeRaw = req.query.before;

    if (beforeRaw !== undefined && beforeRaw !== "") {
      const before = new Date(String(beforeRaw));

      if (Number.isNaN(before.getTime())) {
        return res.status(400).json({
          success: false,
          message: "The before value is not a valid date.",
        });
      }
    }

    const query = {};

    if (beforeRaw) query.createdAt = { $lt: new Date(String(beforeRaw)) };

    if (req.query.area) query.area = String(req.query.area).slice(0, 60);

    const rows = await AuditLog.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .select(
        "adminId adminEmail area action summary reference method path outcome statusCode ip createdAt",
      )
      .lean();
    const hasMore = rows.length > limit;
    const entries = hasMore ? rows.slice(0, limit) : rows;

    return res.status(200).json({
      success: true,
      entries,
      nextBefore: hasMore ? entries[entries.length - 1].createdAt : null,
    });
  } catch (error) {
    console.error("Audit log list error:", error);

    return res.status(500).json({
      success: false,
      message: "Activity could not be loaded.",
    });
  }
}

module.exports = { listAuditLog };
