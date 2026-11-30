// =============================
// EDTSP TRAINEE DASHBOARD
// =============================

const API_URL = "http://localhost:5000/api/trainee";

const token =
  localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");

const userData =
  localStorage.getItem("edtspUser") || sessionStorage.getItem("edtspUser");

// The token decides where the session lives: "remember me" uses localStorage,
// otherwise sessionStorage. Keep updates in the same place as the token.
const authStorage = localStorage.getItem("edtspToken")
  ? localStorage
  : sessionStorage;

let user = null;
let traineeProfile = null;
let avatarObjectUrl = null;
let avatarRequestId = 0;
let pendingAvatarFile = null;
let pendingAvatarPreviewUrl = null;

// =============================
// AUTHENTICATION CHECK
// =============================

if (!token || !userData) {
  window.location.href = "../login.html";
} else {
  try {
    user = JSON.parse(userData);

    if (!user || user.role !== "trainee") {
      localStorage.removeItem("edtspToken");
      localStorage.removeItem("edtspUser");
      sessionStorage.removeItem("edtspToken");
      sessionStorage.removeItem("edtspUser");
      window.location.href = "../login.html";
    }
  } catch (error) {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");
    window.location.href = "../login.html";
  }
}

// =============================
// SAFE ELEMENT DISPLAY
// =============================

function setText(id, value) {
  const element = document.getElementById(id);

  if (element) {
    element.textContent = value ?? "";
  }
}

function userInitials() {
  const first = (user && user.firstName) || "";
  const last = (user && user.lastName) || "";

  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase() || "T";
}

function renderAvatar(element, url, initials) {
  if (!element) return;

  element.innerHTML = "";

  if (url) {
    const image = document.createElement("img");

    image.className = "avatar__image";
    image.alt = "";
    image.src = url;
    element.appendChild(image);

    return;
  }

  element.textContent = initials || "T";
}

// The top-bar avatar exists on every trainee page; the editor and the preview
// avatars only exist on the profile page.
function renderAvatars(url, initials) {
  ["topbarInitials", "profileAvatar", "avatarPreviewAvatar"].forEach((id) => {
    renderAvatar(document.getElementById(id), url, initials);
  });
}

// =============================
// LOAD TRAINEE INFORMATION
// =============================

async function loadTraineeProfile() {
  try {
    const response = await fetch(`${API_URL}/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const data = await response.json();

    if (response.status === 401) {
      localStorage.removeItem("edtspToken");
      localStorage.removeItem("edtspUser");
      sessionStorage.removeItem("edtspToken");
      sessionStorage.removeItem("edtspUser");
      window.location.href = "../login.html";
      return;
    }

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Unable to load trainee information.");
    }

    user = data.user;
    traineeProfile = data.profile;

    // Update saved account information
    authStorage.setItem("edtspUser", JSON.stringify(user));

    displayTraineeInformation();
    loadTraineeAvatar();

    console.log("Trainee information loaded successfully.");
  } catch (error) {
    console.error("Trainee profile error:", error);
  }
}

// =============================
// DISPLAY TRAINEE INFORMATION
// =============================

function displayTraineeInformation() {
  if (!user) return;

  const firstName = user.firstName || "";
  const lastName = user.lastName || "";

  const fullName = `${firstName} ${lastName}`.trim();

  const initials = userInitials();

  // Topbar
  setText("topbarName", fullName);

  // Avatars (top bar and the profile-picture editor)
  renderAvatars(avatarObjectUrl, initials);

  // Welcome message
  setText("welcomeName", firstName);

  // Profile information
  setText("profileName", fullName);
  setText("profileEmail", user.email);

  // MongoDB trainee profile
  if (traineeProfile) {
    setText("traineeId", traineeProfile.traineeId || "Not assigned");
    setText("profileProgram", traineeProfile.program || "Not assigned");
    setText("profileStatus", traineeProfile.enrollmentStatus || "Pending");
    setText("profilePhone", traineeProfile.phone || "Not provided");
    setText("profileAddress", traineeProfile.address || "Not provided");

    // Update training status badge
    const statusElement = document.getElementById("profileStatus");

    if (statusElement) {
      const statusStyles = {
        Ongoing: "ongoing",
        Completed: "completed",
        Inactive: "inactive",
        Pending: "pending",
      };

      statusElement.classList.remove(
        "ongoing",
        "completed",
        "inactive",
        "pending",
      );

      statusElement.classList.add(
        statusStyles[traineeProfile.enrollmentStatus] || "pending",
      );
    }
  }

  displayEnrollmentCard();
}

// =============================
// PROFILE PICTURE
// =============================

async function loadTraineeAvatar() {
  const hasAvatar =
    traineeProfile && traineeProfile.avatar && traineeProfile.avatar.fileId;

  if (!hasAvatar) {
    avatarRequestId += 1;

    if (avatarObjectUrl) {
      URL.revokeObjectURL(avatarObjectUrl);
      avatarObjectUrl = null;
    }

    renderAvatars(null, userInitials());
    return;
  }

  // A just-chosen preview wins over the saved picture while it is pending.
  if (pendingAvatarPreviewUrl) return;

  // New uploads carry a public URL; older pictures still stream through the API.
  const avatarUrl =
    typeof traineeProfile.avatar.url === "string"
      ? traineeProfile.avatar.url.trim()
      : "";

  if (/^https?:\/\//i.test(avatarUrl)) {
    avatarRequestId += 1;

    if (avatarObjectUrl) {
      URL.revokeObjectURL(avatarObjectUrl);
      avatarObjectUrl = null;
    }

    renderAvatars(avatarUrl, userInitials());
    return;
  }

  const requestId = ++avatarRequestId;

  try {
    const response = await fetch(`${API_URL}/me/avatar`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (response.status === 401) {
      localStorage.removeItem("edtspToken");
      localStorage.removeItem("edtspUser");
      sessionStorage.removeItem("edtspToken");
      sessionStorage.removeItem("edtspUser");
      window.location.href = "../login.html";
      return;
    }

    if (!response.ok) {
      throw new Error("Unable to load your profile picture.");
    }

    const blob = await response.blob();

    // A newer selection or save may have happened while this was loading.
    if (requestId !== avatarRequestId || pendingAvatarPreviewUrl) return;

    if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);

    avatarObjectUrl = URL.createObjectURL(blob);
    renderAvatars(avatarObjectUrl, userInitials());
  } catch (error) {
    console.error("Trainee avatar error:", error);
    renderAvatars(avatarObjectUrl, userInitials());
  }
}

// =============================
// DASHBOARD SUMMARY (LIVE)
// =============================

const DASHBOARD_PAYMENTS_URL = `${API_URL}/payments`;
const DASHBOARD_ASSESSMENTS_URL = "http://localhost:5000/api/assessments/me";

const ENROLLMENT_NOTES = {
  Pending: "Awaiting confirmation",
  Ongoing: "Currently in training",
  Completed: "Training completed",
  Inactive: "Enrolment inactive",
};

function formatMoney(value) {
  const amount = Number(value || 0);
  const hasCents = Math.round(amount * 100) % 100 !== 0;

  return `₱${amount.toLocaleString("en-PH", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function setDashboardFeedback(message) {
  const feedback = document.getElementById("dashboardFeedback");

  if (!feedback) return;

  feedback.textContent = message || "";
  feedback.hidden = !message;
}

// ---------- KPI + activity chart helpers ----------

function monthBuckets(count = 6) {
  const now = new Date();
  const buckets = [];

  for (let index = count - 1; index >= 0; index -= 1) {
    const start = new Date(now.getFullYear(), now.getMonth() - index, 1);

    buckets.push({
      label: start.toLocaleDateString("en-US", { month: "short" }),
      start: start.getTime(),
      end: new Date(
        start.getFullYear(),
        start.getMonth() + 1,
        1,
      ).getTime(),
    });
  }

  return buckets;
}

function assessmentTime(assessment) {
  const value = assessment.assessmentDate || assessment.createdAt;
  const date = value ? new Date(value) : null;

  return date && !Number.isNaN(date.getTime()) ? date.getTime() : 0;
}

function countBetween(items, getTime, start, end) {
  return items.filter((item) => {
    const time = getTime(item);

    return time >= start && time < end;
  }).length;
}

function stampKpiTimes() {
  const time = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  [
    "paymentBalanceTime",
    "assessmentAverageTime",
    "pendingAssessmentsTime",
    "enrollmentStatusTime",
  ].forEach((id) => setText(id, `Updated ${time}`));
}

function renderActivityAnalytics(assessments) {
  const buckets = monthBuckets();
  const isGraded = (assessment) =>
    assessment.status === "Graded" &&
    typeof assessment.score === "number" &&
    Number(assessment.totalScore) > 0;
  const inBucket = (assessment, bucket) => {
    const time = assessmentTime(assessment);

    return time >= bucket.start && time < bucket.end;
  };

  const bars = buckets.map(
    (bucket) =>
      assessments.filter((assessment) => inBucket(assessment, bucket)).length,
  );

  const line = buckets.map((bucket) => {
    const graded = assessments.filter(
      (assessment) => inBucket(assessment, bucket) && isGraded(assessment),
    );

    if (!graded.length) return null;

    return (
      graded.reduce(
        (total, assessment) =>
          total + (assessment.score / Number(assessment.totalScore)) * 100,
        0,
      ) / graded.length
    );
  });

  const windowStart = buckets[0].start;
  const windowEnd = buckets[buckets.length - 1].end;
  const windowAssessments = assessments.filter((assessment) => {
    const time = assessmentTime(assessment);

    return time >= windowStart && time < windowEnd;
  });
  const windowGraded = windowAssessments.filter(isGraded);
  const average = windowGraded.length
    ? windowGraded.reduce(
        (total, assessment) =>
          total + (assessment.score / Number(assessment.totalScore)) * 100,
        0,
      ) / windowGraded.length
    : 0;
  const pending = assessments.filter(
    (assessment) =>
      assessment.status === "Pending" || assessment.status === "Completed",
  ).length;

  setText("chartTotal", String(windowAssessments.length));
  setText(
    "chartAverage",
    windowGraded.length ? `${Math.round(average)}%` : "—",
  );
  setText("chartPending", String(pending));

  const chart = document.getElementById("activityChart");
  const empty = document.getElementById("activityChartEmpty");
  const rendered =
    window.EDTSP && typeof window.EDTSP.renderActivityChart === "function"
      ? window.EDTSP.renderActivityChart(chart, {
          labels: buckets.map((bucket) => bucket.label),
          bars,
          line,
          barLabel: "Assessments",
          lineLabel: "Your score",
        })
      : false;

  if (chart) chart.hidden = !rendered;
  if (empty) empty.hidden = rendered;
}

function showActivityEmpty(message) {
  const chart = document.getElementById("activityChart");
  const empty = document.getElementById("activityChartEmpty");

  if (chart) chart.hidden = true;
  if (empty) {
    empty.textContent = message;
    empty.hidden = false;
  }

  setText("chartTotal", "0");
  setText("chartAverage", "—");
  setText("chartPending", "0");
}

function displayEnrollmentCard() {
  if (!document.getElementById("enrollmentStatus")) return;

  const status =
    (traineeProfile && traineeProfile.enrollmentStatus) || "Pending";

  setText("enrollmentStatus", status);
  setText(
    "enrollmentStatusNote",
    traineeProfile
      ? ENROLLMENT_NOTES[status] || "Training record on file"
      : "No training record yet",
  );
  setText(
    "enrollmentStatusTrend",
    traineeProfile ? "Record on file" : "No record yet",
  );
  stampKpiTimes();
}

function renderPaymentSummary(summary = {}) {
  const fee = Number(summary.totalFee) || 0;
  const paid = Number(summary.totalPaid) || 0;
  const balance = Number(summary.balance) || 0;
  const accountCount = Number(summary.accountCount) || 0;
  const percent = fee > 0 ? Math.min(100, Math.round((paid / fee) * 100)) : 0;

  setText("paymentBalance", formatMoney(balance));
  setText(
    "paymentBalanceNote",
    accountCount ? `of ${formatMoney(fee)} total fee` : "No fee assigned yet",
  );
  setText(
    "paymentBalanceTrend",
    accountCount ? `${percent}% paid` : "No fee assigned",
  );

  const paymentStatus = document.getElementById("paymentBalanceStatus");
  const paymentStatusLabel = paymentStatus
    ? paymentStatus.querySelector("[data-payment-status-label]")
    : null;

  if (paymentStatus) {
    paymentStatus.classList.remove(
      "kpi-status--attention",
      "kpi-status--info",
      "kpi-status--danger",
    );

    if (!accountCount) {
      paymentStatus.classList.add("kpi-status--info");
    } else if (balance > 0) {
      paymentStatus.classList.add("kpi-status--attention");
    }
  }

  if (paymentStatusLabel) {
    paymentStatusLabel.textContent = !accountCount
      ? "No fee"
      : balance > 0
        ? "Balance"
        : "Fully paid";
  }

  setText("feePercent", String(percent));
  setText("feeTotal", formatMoney(fee));
  setText("feePaid", formatMoney(paid));
  setText("feeBalance", formatMoney(balance));
  setText(
    "feeNote",
    !accountCount
      ? "No fee assigned yet."
      : fee > 0
        ? `${formatMoney(paid)} of the ${formatMoney(fee)} fee received.`
        : "No fee due for this program.",
  );
  setText(
    "feeNextStep",
    !accountCount
      ? "Wait for an approved application."
      : balance > 0
        ? "Settle the balance with the training office."
        : "Fully paid. No balance due.",
  );

  const meter = document.getElementById("feeMeterFill");

  if (meter) meter.style.width = `${percent}%`;
}

function renderAssessmentSummary(assessments) {
  const graded = assessments.filter(
    (assessment) =>
      assessment.status === "Graded" &&
      typeof assessment.score === "number" &&
      Number(assessment.totalScore) > 0,
  );

  if (graded.length) {
    const average =
      graded.reduce(
        (total, assessment) =>
          total + (assessment.score / Number(assessment.totalScore)) * 100,
        0,
      ) / graded.length;

    setText("assessmentAverage", `${Math.round(average)}/100`);
    setText(
      "assessmentAverageNote",
      `Based on ${graded.length} graded assessment${graded.length === 1 ? "" : "s"}`,
    );
  } else {
    setText("assessmentAverage", "—");
    setText("assessmentAverageNote", "No graded assessments yet");
  }

  setText(
    "assessmentAverageTrend",
    graded.length
      ? `${graded.length} graded`
      : "No grades yet",
  );

  const pending = assessments.filter(
    (assessment) =>
      assessment.status === "Pending" || assessment.status === "Completed",
  ).length;

  setText("pendingAssessments", String(pending));
  setText("pendingAssessmentsNote", "Pending or completed, not graded yet");
  setText(
    "pendingAssessmentsTrend",
    assessments.length
      ? `${pending} of ${assessments.length}`
      : "None assigned",
  );

  renderActivityAnalytics(assessments);
}

async function fetchDashboardJson(url) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 401) {
    const error = new Error("Your session has expired.");

    error.unauthorized = true;
    throw error;
  }

  const data = await response.json();

  if (!response.ok || !data.success) {
    throw new Error(data.message || "Unable to load dashboard data.");
  }

  return data;
}

async function loadDashboardSummary() {
  if (!document.getElementById("paymentBalance")) return;

  setDashboardFeedback("Loading dashboard data…");

  const [paymentResult, assessmentResult] = await Promise.allSettled([
    fetchDashboardJson(DASHBOARD_PAYMENTS_URL),
    fetchDashboardJson(DASHBOARD_ASSESSMENTS_URL),
  ]);

  const unauthorized = [paymentResult, assessmentResult].some(
    (result) =>
      result.status === "rejected" &&
      result.reason &&
      result.reason.unauthorized,
  );

  if (unauthorized) {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");
    window.location.href = "../login.html";
    return;
  }

  const failed = [];

  if (paymentResult.status === "fulfilled") {
    renderPaymentSummary(paymentResult.value.summary || {});
  } else {
    console.error("Dashboard payment summary error:", paymentResult.reason);
    failed.push("payments");
  }

  if (assessmentResult.status === "fulfilled") {
    renderAssessmentSummary(assessmentResult.value.assessments || []);
  } else {
    console.error(
      "Dashboard assessment summary error:",
      assessmentResult.reason,
    );
    failed.push("assessments");
    showActivityEmpty("Assessment activity could not load.");
  }

  setDashboardFeedback(
    failed.length
      ? `Some dashboard data could not load: ${failed.join(" and ")}.`
      : "",
  );
  stampKpiTimes();
}

// =============================
// TRAINING APPLICATION PANEL
// =============================

const APPLICATION_API_URL = "http://localhost:5000/api/applications";

const APPLICATION_STATUSES = {
  Submitted: { label: "Submitted", className: "submitted" },
  "Under review": { label: "Under review", className: "under-review" },
  Approved: { label: "Approved", className: "approved" },
  Rejected: { label: "Rejected", className: "rejected" },
  Withdrawn: { label: "Withdrawn", className: "withdrawn" },
};

function formatApplicationDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function showApplicationPanel(state) {
  const title = document.getElementById("applicationStateTitle");
  const text = document.getElementById("applicationStateText");
  const facts = document.getElementById("applicationFacts");
  const badge = document.getElementById("applicationStatus");
  const cta = document.getElementById("applicationCta");
  const link = document.getElementById("applicationLink");

  if (!title || !text) return;

  const application = state.application;

  facts.hidden = !application;
  badge.hidden = !application;

  if (application) {
    const style =
      APPLICATION_STATUSES[application.status] ||
      APPLICATION_STATUSES.Submitted;

    badge.textContent = style.label;
    badge.className = `status-badge ${style.className}`;

    setText(
      "applicationProgram",
      application.program ? application.program.name : "—",
    );
    setText(
      "applicationBatch",
      application.batch ? application.batch.label : "—",
    );
    setText(
      "applicationSubmitted",
      formatApplicationDate(application.submittedAt),
    );
  }

  if (state.reason === "already_enrolled") {
    title.textContent = "Already enrolled";
    text.textContent =
      "Your enrollment is active. The training office will share schedule details.";
  } else if (state.reason === "completed") {
    title.textContent = "Training completed";
    text.textContent =
      "Your training is complete, so applications are closed for this account.";
  } else if (state.reason === "account_inactive") {
    title.textContent = "Account inactive";
    text.textContent =
      "Please contact the administrator to restore access before applying.";
  } else if (!application) {
    title.textContent = "No application yet";
    text.textContent =
      "Apply for an open training program to start your enrolment.";
  } else if (
    application.status === "Submitted" ||
    application.status === "Under review"
  ) {
    title.textContent = "Under review";
    text.textContent =
      "We will email you once a decision is made. You can withdraw it before then.";
  } else if (application.status === "Approved") {
    title.textContent = "Approved";
    text.textContent =
      "Next step: pay the training fee, then wait for schedule details from the training office.";
  } else if (application.status === "Rejected") {
    title.textContent = "Not approved";
    text.textContent =
      application.publicNote ||
      "You can submit a new application when you are ready.";
  } else {
    title.textContent = "Withdrawn";
    text.textContent =
      "This application is closed. You can submit a new one when you are ready.";
  }

  cta.hidden = false;
  cta.textContent = state.canApply ? "Apply for training" : "View application";
  link.textContent = state.canApply ? "Apply" : "View";
}

async function loadApplicationPanel() {
  if (!document.getElementById("applicationStateTitle")) return;

  try {
    const response = await fetch(`${APPLICATION_API_URL}/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (response.status === 401) {
      localStorage.removeItem("edtspToken");
      localStorage.removeItem("edtspUser");
      sessionStorage.removeItem("edtspToken");
      sessionStorage.removeItem("edtspUser");
      window.location.href = "../login.html";
      return;
    }

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Unable to load your application.");
    }

    showApplicationPanel(data);
  } catch (error) {
    console.error("Training application error:", error);

    setText("applicationStateTitle", "Application unavailable");
    setText(
      "applicationStateText",
      "Open the application page to check your status.",
    );
  }
}

// LOGOUT
const logoutButton = document.getElementById("logoutButton");
const logoutModal = document.getElementById("logoutConfirmModal");
const cancelLogoutButton = document.getElementById("cancelLogout");
const cancelLogoutClose = document.getElementById("cancelLogoutClose");
const confirmLogoutButton = document.getElementById("confirmLogout");

function closeLogoutModal() {
  logoutModal.classList.remove("show");
  document.body.classList.remove("modal-open");

  const returnFocus =
    document.getElementById("userMenuButton") || logoutButton;

  if (returnFocus) returnFocus.focus();
}

if (logoutButton && logoutModal) {
  logoutButton.addEventListener("click", (event) => {
    event.preventDefault();
    logoutModal.classList.add("show");
    document.body.classList.add("modal-open");
  });

  cancelLogoutButton.addEventListener("click", closeLogoutModal);
  cancelLogoutClose.addEventListener("click", closeLogoutModal);

  confirmLogoutButton.addEventListener("click", () => {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");

    window.location.href = "../login.html";
  });
}

// =============================
// PROFILE PICTURE UPLOAD
// =============================

const avatarInput = document.getElementById("avatarInput");
const avatarChoose = document.getElementById("avatarChoose");
const avatarSave = document.getElementById("avatarSave");
const avatarMessage = document.getElementById("avatarMessage");
const avatarError = document.getElementById("avatarError");
const profileAvatar = document.getElementById("profileAvatar");
const avatarPreviewAvatar = document.getElementById("avatarPreviewAvatar");

const AVATAR_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

function setAvatarMessages(message, error) {
  if (avatarMessage) {
    avatarMessage.textContent = message || "";
    avatarMessage.hidden = !message;
  }

  if (avatarError) {
    avatarError.textContent = error || "";
    avatarError.hidden = !error;
  }
}

if (avatarInput && avatarChoose && avatarSave) {
  avatarChoose.addEventListener("click", () => avatarInput.click());

  avatarInput.addEventListener("change", () => {
    const file = avatarInput.files && avatarInput.files[0];

    if (!file) return;

    if (!AVATAR_TYPES.includes(file.type)) {
      setAvatarMessages("", "Choose a JPG, PNG or WebP image.");
      avatarInput.value = "";
      return;
    }

    if (!file.size) {
      setAvatarMessages("", "That file is empty. Choose another image.");
      avatarInput.value = "";
      return;
    }

    if (file.size > AVATAR_MAX_BYTES) {
      setAvatarMessages("", "Your profile picture must be 2 MB or smaller.");
      avatarInput.value = "";
      return;
    }

    avatarRequestId += 1;

    if (pendingAvatarPreviewUrl) URL.revokeObjectURL(pendingAvatarPreviewUrl);

    pendingAvatarFile = file;
    pendingAvatarPreviewUrl = URL.createObjectURL(file);

    renderAvatar(profileAvatar, pendingAvatarPreviewUrl, userInitials());
    renderAvatar(avatarPreviewAvatar, pendingAvatarPreviewUrl, userInitials());
    setAvatarMessages("Preview ready. Save to update your picture.", "");
    avatarSave.disabled = false;
    avatarInput.value = "";
  });

  avatarSave.addEventListener("click", async () => {
    if (!pendingAvatarFile) return;

    const formData = new FormData();

    if (!Number.isSafeInteger(traineeProfile?.version)) return setAvatarMessages("", "Reload your profile first.");
    formData.append("version", traineeProfile.version);
    formData.append("avatar", pendingAvatarFile);

    avatarSave.disabled = true;
    avatarSave.textContent = "Saving…";
    setAvatarMessages("", "");

    try {
      const response = await fetch(`${API_URL}/me/avatar`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 401) {
        localStorage.removeItem("edtspToken");
        localStorage.removeItem("edtspUser");
        sessionStorage.removeItem("edtspToken");
        sessionStorage.removeItem("edtspUser");
        window.location.href = "../login.html";
        return;
      }

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to save your profile picture.");
      }

      traineeProfile.version = data.version;
      traineeProfile.avatar = data.avatar;

      const savedPreviewUrl = pendingAvatarPreviewUrl;

      avatarRequestId += 1;
      pendingAvatarPreviewUrl = null;
      pendingAvatarFile = null;

      if (avatarObjectUrl) URL.revokeObjectURL(avatarObjectUrl);

      avatarObjectUrl = savedPreviewUrl;
      renderAvatars(avatarObjectUrl, userInitials());
      setAvatarMessages(data.message || "Profile picture updated.", "");
    } catch (error) {
      console.error("Save trainee avatar error:", error);
      setAvatarMessages(
        "",
        error.message || "Unable to save your profile picture.",
      );
    } finally {
      avatarSave.textContent = "Save photo";
      avatarSave.disabled = !pendingAvatarFile;
    }
  });
}

// =============================
// PROFILE PICTURE PREVIEW
// =============================

const avatarPreviewOpen = document.getElementById("avatarPreviewOpen");
const avatarPreview = document.getElementById("avatarPreview");
const avatarPreviewClose = document.getElementById("avatarPreviewClose");

if (avatarPreviewOpen && avatarPreview && avatarPreviewClose) {
  let previewReturnFocus = null;

  function openAvatarPreview() {
    previewReturnFocus = document.activeElement;

    avatarPreview.hidden = false;
    document.body.classList.add("modal-open");

    avatarPreviewClose.focus();
  }

  function closeAvatarPreview() {
    if (avatarPreview.hidden) return;

    avatarPreview.hidden = true;

    // Another dialog may still be holding the page scroll lock.
    if (!document.querySelector(".admin-modal.show")) {
      document.body.classList.remove("modal-open");
    }

    const focusTarget =
      previewReturnFocus && document.contains(previewReturnFocus)
        ? previewReturnFocus
        : avatarPreviewOpen;

    if (focusTarget) focusTarget.focus();
  }

  avatarPreviewOpen.addEventListener("click", openAvatarPreview);
  avatarPreviewClose.addEventListener("click", closeAvatarPreview);

  // A click on the dimmed area closes; a click on the picture itself does not.
  avatarPreview.addEventListener("click", (event) => {
    if (!event.target.closest("#avatarPreviewAvatar")) closeAvatarPreview();
  });

  avatarPreview.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeAvatarPreview();
      return;
    }

    if (event.key !== "Tab") return;

    // The close button is the only control, so focus stays on it.
    event.preventDefault();
    avatarPreviewClose.focus();
  });
}

// =============================
// INITIALIZE DASHBOARD
// =============================

if (token && user && user.role === "trainee") {
  displayTraineeInformation();
  loadTraineeProfile();
  loadApplicationPanel();
  loadDashboardSummary();
}
