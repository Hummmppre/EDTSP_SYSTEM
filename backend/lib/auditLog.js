const AuditLog = require("../models/AuditLog");
const User = require("../models/User");

const ADMIN_EMAIL_TTL_MS = 5 * 60 * 1000;
const adminEmailCache = new Map();

const METHOD_VERBS = {
  POST: "Created a record in",
  PUT: "Updated a record in",
  PATCH: "Updated a record in",
  DELETE: "Deleted a record in",
};

const AREA_LABELS = {
  applications: "Applications",
  programs: "Programs",
  batches: "Programs",
  trainees: "Trainees",
  payments: "Payments",
  cows: "Cow maintenance",
  assessments: "Assessments",
  "system-settings": "System settings",
  integrations: "Integrations",
  exports: "Exports",
  profile: "Profile",
  auth: "Access",
};

// Every route an administrator can change something through. Anything not
// listed here still gets logged; it just falls back to a generic description.
const RULES = [
  {
    method: "POST",
    match: /^\/api\/admin\/applications\/[0-9a-f]{24}\/decision$/i,
    area: "Applications",
    action: "decide",
    summary: (req) => {
      const decision = String((req.body && req.body.decision) || "");

      if (decision === "Approved") return "Approved a training application";
      if (decision === "Rejected") return "Rejected a training application";

      return "Reviewed a training application";
    },
  },
  {
    method: "DELETE",
    match: /^\/api\/admin\/applications\/[0-9a-f]{24}$/i,
    area: "Applications",
    action: "delete",
    summary: () => "Deleted a training application",
  },
  {
    method: "GET",
    match: /^\/api\/admin\/applications\/export$/i,
    area: "Applications",
    action: "export",
    summary: () => "Exported the application list",
  },
  {
    method: "GET",
    match:
      /^\/api\/admin\/applications\/[0-9a-f]{24}\/documents\/[0-9a-f]{24}$/i,
    area: "Applications",
    action: "download",
    summary: () => "Downloaded an application document",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/programs$/i,
    area: "Programs",
    action: "create",
    summary: () => "Created a training program",
  },
  {
    method: "PATCH",
    match: /^\/api\/admin\/programs\/[0-9a-f]{24}$/i,
    area: "Programs",
    action: "update",
    summary: () => "Updated a training program",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/programs\/[0-9a-f]{24}\/batches$/i,
    area: "Programs",
    action: "create",
    summary: () => "Created a batch",
  },
  {
    method: "PATCH",
    match: /^\/api\/admin\/batches\/[0-9a-f]{24}$/i,
    area: "Programs",
    action: "update",
    summary: () => "Updated a batch",
  },
  {
    method: "PUT",
    match: /^\/api\/admin\/trainees\/[0-9a-f]{24}$/i,
    area: "Trainees",
    action: "update",
    summary: () => "Updated a trainee record",
  },
  {
    method: "DELETE",
    match: /^\/api\/admin\/trainees\/[0-9a-f]{24}$/i,
    area: "Trainees",
    action: "delete",
    summary: () => "Deleted a trainee record",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/payments$/i,
    area: "Payments",
    action: "create",
    summary: () => "Recorded a payment",
  },
  {
    method: "DELETE",
    match: /^\/api\/admin\/payments\/[0-9a-f]{24}$/i,
    area: "Payments",
    action: "delete",
    summary: () => "Deleted a payment",
  },
  {
    method: "PUT",
    match: /^\/api\/admin\/payments\/[0-9a-f]{24}$/i,
    area: "Payments",
    action: "update",
    summary: () => "Updated a payment",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/cows$/i,
    area: "Cow maintenance",
    action: "create",
    summary: () => "Added a cow",
  },
  {
    method: "PUT",
    match: /^\/api\/admin\/cows\/[0-9a-f]{24}$/i,
    area: "Cow maintenance",
    action: "update",
    summary: () => "Updated a cow record",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/cows\/activities$/i,
    area: "Cow maintenance",
    action: "create",
    summary: () => "Logged a maintenance activity",
  },
  {
    method: "POST",
    match: /^\/api\/assessments$/i,
    area: "Assessments",
    action: "create",
    summary: () => "Created an assessment",
  },
  {
    method: "PUT",
    match: /^\/api\/assessments\/[0-9a-f]{24}\/grade$/i,
    area: "Assessments",
    action: "update",
    summary: () => "Graded an assessment",
  },
  {
    method: "DELETE",
    match: /^\/api\/assessments\/[0-9a-f]{24}$/i,
    area: "Assessments",
    action: "delete",
    summary: () => "Deleted an assessment",
  },
  {
    method: "PUT",
    match: /^\/api\/system-settings$/i,
    area: "System settings",
    action: "update",
    summary: () => "Updated system settings",
  },
  {
    method: "POST",
    match: /^\/api\/system-settings\/integrations\/[^/]+\/test$/i,
    area: "Integrations",
    action: "test",
    summary: () => "Tested an integration connection",
  },
  {
    method: "PUT",
    match: /^\/api\/system-settings\/integrations\/[^/]+$/i,
    area: "Integrations",
    action: "save",
    summary: () => "Saved integration credentials",
  },
  {
    method: "DELETE",
    match: /^\/api\/system-settings\/integrations\/[^/]+$/i,
    area: "Integrations",
    action: "clear",
    summary: () => "Cleared integration credentials",
  },
  {
    method: "POST",
    match: /^\/api\/admin\/exports\/[^/]+\/google-sheets$/i,
    area: "Exports",
    action: "export",
    summary: () => "Exported records to Google Sheets",
  },
  {
    method: "PATCH",
    match: /^\/api\/auth\/profile$/i,
    area: "Profile",
    action: "update",
    summary: () => "Updated their administrator profile",
  },
  {
    method: "PATCH",
    match: /^\/api\/auth\/profile\/password$/i,
    area: "Security",
    action: "update",
    summary: () => "Changed their password",
  },
  {
    method: "POST",
    match: /^\/api\/auth\/profile\/avatar$/i,
    area: "Profile",
    action: "upload",
    summary: () => "Updated their profile picture",
  },
  {
    method: "POST",
    match: /^\/api\/integrations\/google-calendar\/disconnect$/i,
    area: "Google Calendar",
    action: "disconnect",
    summary: () => "Disconnected Google Calendar",
  },
  {
    method: "POST",
    match: /^\/api\/integrations\/google-calendar\/sync$/i,
    area: "Google Calendar",
    action: "sync",
    summary: () => "Synced maintenance activities to Google Calendar",
  },
];

function bounded(value, max) {
  return String(value === undefined || value === null ? "" : value)
    .trim()
    .slice(0, max);
}

function requestPath(req) {
  const pathname = String(req.originalUrl || "").split("?")[0] || "/";

  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function areaFor(pathname) {
  const parts = pathname.split("/").filter(Boolean);
  const adminIndex = parts.indexOf("admin");
  const segment = adminIndex >= 0 ? parts[adminIndex + 1] : parts[1];

  return AREA_LABELS[segment] || "Portal";
}

function referenceFor(pathname) {
  const id = pathname.match(/[0-9a-f]{24}/i);

  if (id) return id[0];

  // Integration slugs and export datasets are readable references on their own.
  const integration = pathname.match(/\/integrations\/([^/]+)/i);

  if (integration && integration[1] !== "audit") return integration[1];

  const dataset = pathname.match(/\/exports\/([^/]+)/i);

  return dataset ? dataset[1] : "";
}

function describe(req) {
  const method = String(req.method || "").toUpperCase();
  const pathname = requestPath(req);
  const rule = RULES.find(
    (candidate) =>
      candidate.method === method && candidate.match.test(pathname),
  );

  if (rule) {
    return {
      area: rule.area,
      action: rule.action,
      summary: rule.summary(req, pathname),
    };
  }

  const area = areaFor(pathname);

  return {
    area,
    action: method.toLowerCase(),
    summary: `${METHOD_VERBS[method] || "Changed"} ${area.toLowerCase()}`,
  };
}

async function resolveAdminEmail(adminId) {
  const key = String(adminId);
  const cached = adminEmailCache.get(key);

  if (cached && cached.expiresAt > Date.now()) return cached.email;

  try {
    const user = await User.findById(adminId).select("email").lean();
    const email = user && user.email ? user.email : "unknown";

    adminEmailCache.set(key, {
      email,
      expiresAt: Date.now() + ADMIN_EMAIL_TTL_MS,
    });

    return email;
  } catch {
    return "unknown";
  }
}

async function writeEntry({
  admin,
  area,
  action,
  summary,
  reference,
  method,
  path,
  statusCode,
  req,
}) {
  try {
    await AuditLog.create({
      adminId: admin.id,
      adminEmail: bounded(admin.email || "unknown", 254),
      area: bounded(area, 60),
      action: bounded(action, 40),
      summary: bounded(summary, 240),
      reference: bounded(reference, 120),
      method: bounded(method, 10),
      path: bounded(path, 300),
      outcome: "success",
      statusCode,
      ip: bounded(req.ip || "", 64),
      userAgent: bounded(req.headers["user-agent"] || "", 300),
    });

    return true;
  } catch (error) {
    // Auditing is best-effort; a logging failure must never break the request.
    console.error(`[audit-log] Could not record ${action}: ${error.message}`);

    return false;
  }
}

async function recordAdminRequest(req, res) {
  const admin = req.user;

  if (!admin || admin.role !== "admin" || !admin.id) return false;

  // Only completed actions are kept; rejected or failed requests carry no
  // record of a successful administrator session.
  if (res.statusCode >= 400) return false;

  const pathname = requestPath(req);
  const description = describe(req);
  const adminEmail = admin.email || (await resolveAdminEmail(admin.id));

  return writeEntry({
    admin: { id: admin.id, email: adminEmail },
    ...description,
    reference: referenceFor(pathname),
    method: String(req.method || "").toUpperCase(),
    path: pathname,
    statusCode: res.statusCode,
    req,
  });
}

async function recordAdminLogin(user, req) {
  if (!user || user.role !== "admin" || !user._id) return false;

  return writeEntry({
    admin: { id: user._id, email: user.email },
    area: "Access",
    action: "login",
    summary: "Signed in to the administrator portal",
    reference: "",
    method: "POST",
    path: "/api/auth/login",
    statusCode: 200,
    req,
  });
}

module.exports = { recordAdminRequest, recordAdminLogin };
