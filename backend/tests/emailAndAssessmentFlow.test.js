const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

process.env.INTEGRATION_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-unit-tests";
process.env.MAIL_FROM = "EDTSP Test <noreply@edtsp.test>";
delete process.env.RECAPTCHA_SECRET_KEY;
delete process.env.RECAPTCHA_SITE_KEY;
delete process.env.GOOGLE_CLIENT_ID;

const User = require("../models/User");
const SystemSettings = require("../models/SystemSettings");
const IntegrationCredential = require("../models/IntegrationCredential");
const IntegrationValidationStatus = require("../models/IntegrationValidationStatus");
const Assessment = require("../models/Assessment");
const Cow = require("../models/Cow");
const MaintenanceActivity = require("../models/MaintenanceActivity");
const Program = require("../models/Program");
const Batch = require("../models/Batch");
const TraineeProfile = require("../models/TraineeProfile");
const TrainingApplication = require("../models/TrainingApplication");

const googleAuth = require("../lib/integrations/validators/googleAuth");
const { saveOverride } = require("../lib/integrationCredentials");
const { getPublicSystemSettings } = require("../controllers/systemSettingsController");
const { signup } = require("../controllers/authController");
const { submitAssessment } = require("../controllers/assessmentController");
const {
  createCow,
  updateCow,
  createActivity,
} = require("../controllers/cowAdminController");
const {
  sendAdminApplicationSubmitted,
  sendCowMaintenanceAssigned,
} = require("../lib/mailer");

const TEST_URI =
  process.env.TEST_FLOW_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/edtsp_flow_test";

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function captureBrevoFetch(sentPayloads) {
  return async (url, init = {}) => {
    const target = String(url);
    if (target.includes("api.brevo.com")) {
      sentPayloads.push(JSON.parse(init.body || "{}"));
      return new Response(JSON.stringify({ messageId: "test-msg-id" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch URL in test: ${target}`);
  };
}

let admin1;
let admin2;
let inactiveAdmin;
let trainee;
let otherTrainee;

async function enrollTrainee(user, program, batch) {
  await TraineeProfile.create({
    user: user._id,
    traineeId: user.traineeId,
    enrollmentStatus: "Ongoing",
  });
  await TrainingApplication.create({
    user: user._id,
    program: program._id,
    batch: batch._id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    phone: "09171234567",
    address: "Cagayan de Oro",
    dateOfBirth: new Date("2000-01-01"),
    sex: "Female",
    civilStatus: "Single",
    highestEducation: "College",
    schoolAttended: "Test State University",
    emergencyContactName: "Parent Test",
    emergencyContactPhone: "09170000000",
    emergencyContactRelationship: "Parent",
    acknowledgedTruthful: true,
    status: "Approved",
  });
}

before(async () => {
  await mongoose.connect(TEST_URI);
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    SystemSettings.deleteMany({}),
    IntegrationCredential.deleteMany({}),
    IntegrationValidationStatus.deleteMany({}),
    Assessment.deleteMany({}),
    Cow.deleteMany({}),
    MaintenanceActivity.deleteMany({}),
    Program.deleteMany({}),
    Batch.deleteMany({}),
    TraineeProfile.deleteMany({}),
    TrainingApplication.deleteMany({}),
  ]);

  admin1 = await User.create({
    firstName: "Admin",
    lastName: "One",
    email: "admin1@edtsp.test",
    password: "hashed-password",
    role: "admin",
    status: "active",
  });
  admin2 = await User.create({
    firstName: "Admin",
    lastName: "Two",
    email: "admin2@edtsp.test",
    password: "hashed-password",
    role: "admin",
    status: "active",
  });
  inactiveAdmin = await User.create({
    firstName: "Inactive",
    lastName: "Admin",
    email: "inactive-admin@edtsp.test",
    password: "hashed-password",
    role: "admin",
    status: "inactive",
  });
  trainee = await User.create({
    firstName: "Maria",
    lastName: "Santos",
    email: "maria@edtsp.test",
    password: "hashed-password",
    role: "trainee",
    status: "active",
    traineeId: "T-001",
  });
  otherTrainee = await User.create({
    firstName: "Juan",
    lastName: "DelaCruz",
    email: "juan@edtsp.test",
    password: "hashed-password",
    role: "trainee",
    status: "active",
    traineeId: "T-002",
  });

  await SystemSettings.create({
    googleAuthEnabled: true,
    recaptchaEnabled: false,
    emailEnabled: true,
    googleCalendarEnabled: true,
    googleSheetsEnabled: true,
  });
  await saveOverride({
    version: (await SystemSettings.findOne()).credentialGeneration,
    card: "brevo",
    fields: { apiKey: "xkeysib-test-brevo-key" },
    adminId: admin1._id,
  });
});

after(async () => {
  await Promise.all([
    User.deleteMany({}),
    SystemSettings.deleteMany({}),
    IntegrationCredential.deleteMany({}),
    IntegrationValidationStatus.deleteMany({}),
    Assessment.deleteMany({}),
    Cow.deleteMany({}),
    MaintenanceActivity.deleteMany({}),
    Program.deleteMany({}),
    Batch.deleteMany({}),
    TraineeProfile.deleteMany({}),
    TrainingApplication.deleteMany({}),
  ]);
  await mongoose.disconnect();
});

test("googleAuth validator accepts hyphens and underscores in Google Client ID", async () => {
  const result = await googleAuth.validate({
    values: {
      clientId: "1234567890-abc_DEF-99.apps.googleusercontent.com",
      clientSecret: "GOCSPX-test-secret",
    },
    context: {
      now: () => new Date(),
      timeoutMs: 50,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        }),
    },
  });
  assert.equal(result.valid, true);
  assert.equal(result.state, "valid");
});

test("getPublicSystemSettings returns DB-resolved recaptchaSiteKey and googleClientId", async () => {
  await saveOverride({
    version: (await SystemSettings.findOne()).credentialGeneration,
    card: "recaptcha",
    fields: { siteKey: "6Le-db-site-key", secretKey: "6Le-db-secret-key" },
    adminId: admin1._id,
  });
  await saveOverride({
    version: (await SystemSettings.findOne()).credentialGeneration,
    card: "google-auth",
    fields: {
      clientId: "998877-app_id-1.apps.googleusercontent.com",
      clientSecret: "GOCSPX-test-secret",
    },
    adminId: admin1._id,
  });

  const res = mockRes();
  await getPublicSystemSettings({}, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.settings.recaptchaSiteKey, "6Le-db-site-key");
  assert.equal(
    res.body.settings.googleClientId,
    "998877-app_id-1.apps.googleusercontent.com",
  );
});

test("authController signup honors DB-stored recaptcha secret key", async (t) => {
  await SystemSettings.updateOne({}, { $set: { recaptchaEnabled: true } });

  const missingKeyRes = mockRes();
  await signup({ body: { recaptchaToken: "tok" } }, missingKeyRes);
  assert.equal(missingKeyRes.statusCode, 503);

  await saveOverride({
    version: (await SystemSettings.findOne()).credentialGeneration,
    card: "recaptcha",
    fields: { siteKey: "6Le-db-site-key", secretKey: "6Le-db-secret-key" },
    adminId: admin1._id,
  });
  t.mock.method(global, "fetch", async (url) => {
    assert.ok(String(url).includes("recaptcha/api/siteverify"));
    return new Response(JSON.stringify({ success: false }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  const verifyRes = mockRes();
  await signup({ body: { recaptchaToken: "bad-tok" } }, verifyRes);
  assert.equal(verifyRes.statusCode, 400);
});

test("sendAdminApplicationSubmitted emails all active admins only", async (t) => {
  const sent = [];
  t.mock.method(global, "fetch", captureBrevoFetch(sent));

  const outcome = await sendAdminApplicationSubmitted({
    applicantName: "Maria Santos",
    applicantEmail: "maria@edtsp.test",
    program: "Dairy Herd Management",
    batch: "Batch 1",
    submittedAt: new Date("2026-06-01T00:00:00Z"),
  });

  assert.equal(outcome.sent, true);
  assert.equal(outcome.sentCount, 2);
  const recipients = sent.map((item) => item.to[0].email).sort();
  assert.deepEqual(recipients, ["admin1@edtsp.test", "admin2@edtsp.test"]);
  assert.ok(!recipients.includes(inactiveAdmin.email));
});

test("submitAssessment validates input, transitions Pending -> Completed, emails admins, and blocks duplicates", async (t) => {
  const sent = [];
  t.mock.method(global, "fetch", captureBrevoFetch(sent));

  const assessment = await Assessment.create({
    user: trainee._id,
    assessmentTitle: "Milking Hygiene Practical",
    subject: "Sanitation",
    assessmentType: "Practical",
    totalScore: 100,
    status: "Pending",
  });

  const emptyRes = mockRes();
  await submitAssessment(
    { params: { id: String(assessment._id) }, user: { id: String(trainee._id) }, body: { version: assessment.__v, submissionNotes: "   " } },
    emptyRes,
  );
  assert.equal(emptyRes.statusCode, 400);

  const okRes = mockRes();
  await submitAssessment(
    {
      params: { id: String(assessment._id) },
      user: { id: String(trainee._id) },
      body: { version: assessment.__v, submissionNotes: "Completed all sterilization checkpoints." },
    },
    okRes,
  );
  assert.equal(okRes.statusCode, 200);
  assert.equal(okRes.body.assessment.status, "Completed");
  assert.equal(okRes.body.assessment.submissionNotes, "Completed all sterilization checkpoints.");
  assert.ok(okRes.body.assessment.submittedAt);
  assert.equal(okRes.body.mail.sent, true);

  const recipients = sent.map((item) => item.to[0].email).sort();
  assert.deepEqual(recipients, ["admin1@edtsp.test", "admin2@edtsp.test"]);

  const dupRes = mockRes();
  await submitAssessment(
    {
      params: { id: String(assessment._id) },
      user: { id: String(trainee._id) },
      body: { version: okRes.body.assessment.__v, submissionNotes: "Second try" },
    },
    dupRes,
  );
  assert.equal(dupRes.statusCode, 409);
});

test("cowAdminController emails assigned trainee on createCow, reassignment in updateCow, and createActivity", async (t) => {
  const sent = [];
  t.mock.method(global, "fetch", captureBrevoFetch(sent));

  const program = await Program.create({
    name: "Dairy Production",
    description: "Hands-on dairy training",
    fee: 1000,
    status: "Open",
  });
  const batch = await Batch.create({
    program: program._id,
    label: "Batch 1",
    slotCapacity: 20,
    status: "Open",
  });
  await enrollTrainee(trainee, program, batch);
  await enrollTrainee(otherTrainee, program, batch);

  const createRes = mockRes();
  await createCow(
    {
      body: {
        cowId: "COW-101",
        name: "Bessie",
        breed: "Holstein",
        ageYears: 4,
        healthStatus: "Healthy",
        careStatus: "Active",
        assignedTrainee: String(trainee._id),
      },
      user: { id: String(admin1._id) },
    },
    createRes,
  );
  assert.equal(createRes.statusCode, 201);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0].email, trainee.email);
  assert.ok(sent[0].subject.includes("EDTSP cow assigned"));

  const cowRecordId = String(createRes.body.cow.id);

  const sameTraineeRes = mockRes();
  await updateCow(
    {
      params: { cowId: cowRecordId },
      body: {
        version: createRes.body.cow.version,
        name: "Bessie",
        breed: "Holstein",
        ageYears: 4,
        healthStatus: "Healthy",
        careStatus: "Active",
        assignedTrainee: String(trainee._id),
      },
      user: { id: String(admin1._id) },
    },
    sameTraineeRes,
  );
  assert.equal(sameTraineeRes.statusCode, 200);
  assert.equal(sent.length, 1);

  const reassignRes = mockRes();
  await updateCow(
    {
      params: { cowId: cowRecordId },
      body: {
        version: sameTraineeRes.body.cow.version,
        name: "Bessie",
        breed: "Holstein",
        ageYears: 4,
        healthStatus: "Healthy",
        careStatus: "Active",
        assignedTrainee: String(otherTrainee._id),
      },
      user: { id: String(admin1._id) },
    },
    reassignRes,
  );
  assert.equal(reassignRes.statusCode, 200);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].to[0].email, otherTrainee.email);

  const activityRes = mockRes();
  await createActivity(
    {
      body: {
        cowId: cowRecordId,
        type: "Feeding",
        description: "Morning parlor feed check",
        scheduledFor: "2026-07-10T08:00:00.000Z",
        assignedTrainee: String(trainee._id),
      },
      user: { id: String(admin1._id) },
    },
    activityRes,
  );
  assert.equal(activityRes.statusCode, 201);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].to[0].email, trainee.email);
  assert.ok(sent[2].subject.includes("cow maintenance activity"));

  const direct = await sendCowMaintenanceAssigned({
    to: trainee.email,
    name: trainee.firstName,
    cowId: "COW-101",
    cowName: "Bessie",
    activityType: "Feeding",
  });
  assert.equal(direct.sent, true);
});
