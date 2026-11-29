const { google } = require("googleapis");

const Cow = require("../models/Cow");
const MaintenanceActivity = require("../models/MaintenanceActivity");
const User = require("../models/User");
const { resolveField } = require("./integrationCredentials");
const {
  integrationError,
  isDeadCredentialError,
  isMissingScopeError,
  isConfigured,
  isServiceEnabled,
  getConnectionStatus,
  markConnectionInvalid,
  getAuthorizedClient,
  buildAuthUrl,
  exchangeCode,
  disconnect,
  signState,
  verifyState,
} = require("./googleConnection");

const EVENT_DURATION_MS = 30 * 60 * 1000;
const EDTSP_MARKER = "Scheduled from the EDTSP cow maintenance portal.";
const ACTIVITY_TYPES = ["Feeding", "Drinking", "Medication", "General care"];

async function getCalendarId() {
  const field = await resolveField("google-calendar", "calendarId");

  return field.value || "primary";
}

function getTimeZone() {
  return process.env.GOOGLE_CALENDAR_TIMEZONE || "Asia/Manila";
}

async function isEnabled() {
  return isServiceEnabled("calendar");
}

async function getCalendarStatus({ verify = false } = {}) {
  const enabled = await isEnabled();
  const connection = await getConnectionStatus({ verify });
  const calendarId = connection.configured ? await getCalendarId() : "";

  return {
    enabled,
    version: connection.version,
    configured: connection.configured,
    accountConnected: connection.connected,
    connected: connection.connected && connection.calendarAuthorized,
    authorized: connection.calendarAuthorized,
    accountEmail: connection.connected ? connection.accountEmail : "",
    calendarId,
    needsReconnect: connection.needsReconnect,
    reconnectReason: connection.reconnectReason,
    scopes: connection.scopes,
    source: connection.source,
  };
}

function fullName(user) {
  if (!user || !user.firstName) return "";

  return `${user.firstName} ${user.lastName || ""}`.trim();
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ADMIN_EMAIL_TTL_MS = 60 * 1000;
let adminEmailCache = { at: 0, emails: [] };

function uniqueEmails(values) {
  const seen = new Set();
  const emails = [];

  for (const value of values) {
    const email = String(value || "")
      .trim()
      .toLowerCase();

    if (!email || !EMAIL_PATTERN.test(email) || seen.has(email)) continue;

    seen.add(email);
    emails.push(email);
  }

  return emails;
}

// Every administrator needs the event on their own calendar, so their accounts
// are invited as guests. The list is cached briefly because syncing loops call
// this once per activity.
async function getAdminEmails() {
  if (Date.now() - adminEmailCache.at < ADMIN_EMAIL_TTL_MS) {
    return adminEmailCache.emails;
  }

  try {
    const admins = await User.find({ role: "admin" })
      .select("email")
      .lean();

    adminEmailCache = {
      at: Date.now(),
      emails: uniqueEmails(admins.map((admin) => admin.email)),
    };
  } catch (error) {
    console.error("Google Calendar admin lookup error:", error.message);
  }

  return adminEmailCache.emails;
}

// The assigned trainee and every administrator are added as guests so Google
// puts the event on each of their calendars. The connected account is not
// filtered out; Google already owns the event it creates.
async function buildEventAttendees(activity) {
  const traineeEmail =
    activity.assignedTrainee && activity.assignedTrainee.email;
  const emails = uniqueEmails([traineeEmail, ...(await getAdminEmails())]);

  return emails.map((email) => ({ email }));
}

async function createEventForActivity({ activity, cow, auth: existingAuth }) {
  if (!(await isEnabled())) {
    throw integrationError(
      "Google Calendar is turned off in system settings.",
      "disabled",
    );
  }

  const auth = existingAuth || (await getAuthorizedClient({ service: "calendar" }));
  const calendar = google.calendar({ version: "v3", auth });

  const start = new Date(activity.scheduledFor);

  if (Number.isNaN(start.getTime())) {
    throw integrationError(
      "The maintenance activity has no valid schedule time.",
      "invalid_schedule",
    );
  }

  const end = new Date(start.getTime() + EVENT_DURATION_MS);
  const traineeName = fullName(activity.assignedTrainee) || "Unassigned";

  const description = [
    activity.description,
    "",
    `Cow: ${cow.name} (${cow.cowId})`,
    `Activity: ${activity.type}`,
    `Assigned trainee: ${traineeName}`,
    "",
    "Scheduled from the EDTSP cow maintenance portal.",
  ].join("\n");

  const attendees = await buildEventAttendees(activity);
  let response;

  try {
    response = await calendar.events.insert({
      calendarId: await getCalendarId(),
      sendUpdates: attendees.length ? "all" : "none",
      requestBody: {
        summary: `${activity.type} — ${cow.name} (${cow.cowId})`,
        description,
        start: {
          dateTime: start.toISOString(),
          timeZone: getTimeZone(),
        },
        end: {
          dateTime: end.toISOString(),
          timeZone: getTimeZone(),
        },
        reminders: { useDefault: true },
        ...(attendees.length ? { attendees } : {}),
      },
    });
  } catch (error) {
    if (isDeadCredentialError(error)) {
      await markConnectionInvalid(auth);
      throw integrationError(
        "The Google connection expired or was revoked. Reconnect the Google account in System settings, then try again.",
        "needs_reconnect",
      );
    }

    if (isMissingScopeError(error)) {
      throw integrationError(
        "The saved Google connection is missing Calendar access. Reconnect the Google account in System settings and approve the requested permissions.",
        "missing_scope",
      );
    }

    throw error;
  }

  return {
    id: response.data.id || "",
    htmlLink: response.data.htmlLink || "",
  };
}

// Reads events this portal created so they can be restored on a new local
// database. Free-form Google events are ignored because they have no cow or
// activity type.
function parseEdtspEvent(event) {
  const description = String((event && event.description) || "");

  if (!description.includes(EDTSP_MARKER)) return null;

  const cowMatch = description.match(/^Cow:\s*(.+?)\s*\(([^()]+)\)\s*$/m);
  const typeMatch = description.match(/^Activity:\s*(.+?)\s*$/m);
  const startValue = event.start && event.start.dateTime;
  const start = startValue ? new Date(startValue) : null;
  const type = typeMatch ? typeMatch[1].trim() : "";

  if (!cowMatch || !ACTIVITY_TYPES.includes(type)) return null;

  if (!start || Number.isNaN(start.getTime())) return null;

  const metadataIndex = description.indexOf("\n\nCow:");
  const activityDescription = (
    metadataIndex >= 0 ? description.slice(0, metadataIndex) : ""
  ).trim();
  const summary = String(event.summary || "").trim();
  const fallback = activityDescription || summary;

  if (!fallback) return null;

  return {
    cowId: cowMatch[2].trim().toUpperCase(),
    type,
    description: fallback.slice(0, 300),
    scheduledFor: start,
  };
}

async function listUpcomingEvents() {
  const auth = await getAuthorizedClient({ service: "calendar" });
  const calendar = google.calendar({ version: "v3", auth });

  try {
    const response = await calendar.events.list({
      calendarId: await getCalendarId(),
      timeMin: new Date().toISOString(),
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 250,
    });

    return response.data.items || [];
  } catch (error) {
    if (isDeadCredentialError(error)) {
      await markConnectionInvalid(auth);
      throw integrationError(
        "The Google connection expired or was revoked. Reconnect the Google account in System settings, then try again.",
        "needs_reconnect",
      );
    }

    if (isMissingScopeError(error)) {
      throw integrationError(
        "The saved Google connection is missing Calendar access. Reconnect the Google account in System settings and approve the requested permissions.",
        "missing_scope",
      );
    }

    throw error;
  }
}

async function importUpcomingEvents({ status = "Pending", adminId } = {}) {
  if (!["Pending", "Completed"].includes(status)) {
    throw integrationError(
      "Choose whether imported events should be Pending or Completed.",
      "invalid_status",
    );
  }

  if (!(await isEnabled())) {
    throw integrationError(
      "Google Calendar is turned off in system settings.",
      "disabled",
    );
  }

  const events = await listUpcomingEvents();
  const matched = [];

  for (const event of events) {
    if (event.status === "cancelled" || !event.id) continue;

    const parsed = parseEdtspEvent(event);

    if (parsed) matched.push({ event, ...parsed });
  }

  const eventIds = [...new Set(matched.map((item) => item.event.id))];
  const cowIds = [...new Set(matched.map((item) => item.cowId))];
  const [existingIds, cows] = await Promise.all([
    eventIds.length
      ? MaintenanceActivity.distinct("googleCalendarEventId", {
          googleCalendarEventId: { $in: eventIds },
        })
      : [],
    cowIds.length
      ? Cow.find({ cowId: { $in: cowIds } })
          .select("cowId assignedTrainee")
          .lean()
      : [],
  ]);
  const alreadyLinked = new Set(existingIds.filter(Boolean));
  const cowMap = new Map(
    cows.map((cow) => [String(cow.cowId).toUpperCase(), cow]),
  );

  let imported = 0;
  let alreadyImported = 0;
  let skipped = 0;

  for (const item of matched) {
    if (alreadyLinked.has(item.event.id)) {
      alreadyImported += 1;
      continue;
    }

    const cow = cowMap.get(item.cowId);

    if (!cow) {
      skipped += 1;
      continue;
    }

    try {
      await MaintenanceActivity.create({
        cow: cow._id,
        type: item.type,
        description: item.description,
        scheduledFor: item.scheduledFor,
        assignedTrainee: cow.assignedTrainee || null,
        status,
        completedAt: status === "Completed" ? new Date() : null,
        recordedBy: adminId || null,
        googleCalendarEventId: item.event.id,
        googleCalendarEventLink: item.event.htmlLink || null,
        calendarSyncedAt: new Date(),
      });

      alreadyLinked.add(item.event.id);
      imported += 1;
    } catch (error) {
      console.error("Google Calendar import row error:", error.message);
      skipped += 1;
    }
  }

  return {
    scanned: events.length,
    matched: matched.length,
    imported,
    alreadyImported,
    skipped,
    ignored: events.length - matched.length,
  };
}

// Adds events to pending activities that were scheduled before the calendar was
// connected, or while a sync was failing.
async function syncPendingActivities() {
  if (!(await isEnabled())) {
    throw integrationError(
      "Google Calendar is turned off in system settings.",
      "disabled",
    );
  }

  const auth = await getAuthorizedClient({ service: "calendar" });

  const activities = await MaintenanceActivity.find({
    status: "Pending",
    $or: [{ googleCalendarEventId: null }, { googleCalendarEventId: "" }],
  })
    .populate("cow", "cowId name")
    .populate("assignedTrainee", "firstName lastName email")
    .sort({ scheduledFor: 1 })
    .limit(100);

  let synced = 0;
  let failed = 0;

  for (const activity of activities) {
    if (!activity.cow) {
      failed += 1;
      continue;
    }

    try {
      const event = await createEventForActivity({
        activity,
        cow: activity.cow,
        auth,
      });

      activity.googleCalendarEventId = event.id;
      activity.googleCalendarEventLink = event.htmlLink;
      activity.calendarSyncedAt = new Date();

      await activity.save();
      synced += 1;
    } catch (error) {
      if (
        error.code === "needs_reconnect" ||
        error.code === "missing_scope" ||
        error.code === "not_connected"
      ) {
        // Retrying the remaining activities cannot succeed without consent.
        throw error;
      }

      console.error("Google Calendar activity sync error:", error);
      failed += 1;
    }
  }

  return { total: activities.length, synced, failed };
}

module.exports = {
  isConfigured,
  isEnabled,
  getCalendarStatus,
  buildAuthUrl,
  exchangeCode,
  createEventForActivity,
  listUpcomingEvents,
  importUpcomingEvents,
  parseEdtspEvent,
  syncPendingActivities,
  disconnect,
  signState,
  verifyState,
};
