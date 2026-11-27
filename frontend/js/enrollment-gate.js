// Trainee enrollment gate. Unenrolled accounts may only use the application
// page; every other portal page sends them back there. The API enforces the
// same rule, so hiding the UI is only the first layer.
(function () {
  const API_URL = "http://localhost:5000/api/trainee";
  const isApplyPage = /(?:^|\/)apply\.html$/i.test(window.location.pathname);
  const token =
    localStorage.getItem("edtspToken") || sessionStorage.getItem("edtspToken");

  let access = null;

  // Tag the module links once, so every trainee page hides the same set while
  // the gate is being checked and after a locked result.
  document
    .querySelectorAll(
      '.nav__link[href="dashboard.html"], .nav__link[href="assessments.html"], .nav__link[href="payments.html"], .nav__link[href="cow-maintenance.html"]'
    )
    .forEach((link) => {
      link.setAttribute("data-requires-enrollment", "");
    });

  document.documentElement.dataset.enrollment = "checking";

  function readUser() {
    const raw =
      localStorage.getItem("edtspUser") || sessionStorage.getItem("edtspUser");

    if (!raw) return null;

    try {
      return JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }

  function clearSession() {
    localStorage.removeItem("edtspToken");
    localStorage.removeItem("edtspUser");
    sessionStorage.removeItem("edtspToken");
    sessionStorage.removeItem("edtspUser");
  }

  function showReadOnlyNotice(enrollment) {
    const notice = document.querySelector("[data-enrollment-notice]");

    if (!notice || !enrollment.readOnly) return;

    const copy =
      enrollment.reason === "completed"
        ? {
            title: "Training completed",
            text: "You can view your records, but your training program has finished."
          }
        : {
            title: "Program is Closed",
            text: "You can view your records, but this program is no longer active."
          };

    notice.textContent = "";

    const title = document.createElement("strong");
    title.textContent = copy.title;

    const text = document.createElement("span");
    text.textContent = ` ${copy.text}`;

    notice.append(title, text);
    notice.hidden = false;
  }

  function applyAccess(enrollment) {
    access = enrollment;

    document.documentElement.dataset.enrollment = enrollment.enrolled
      ? "ok"
      : "locked";

    if (enrollment.readOnly) {
      document.documentElement.dataset.readonly = "true";
      showReadOnlyNotice(enrollment);
    } else {
      delete document.documentElement.dataset.readonly;
    }

    document.dispatchEvent(
      new CustomEvent("edtsp:enrollment", { detail: enrollment })
    );
  }

  async function refresh() {
    if (!token) {
      document.documentElement.dataset.enrollment = "unknown";
      return null;
    }

    try {
      const response = await fetch(`${API_URL}/enrollment`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      if (response.status === 401) {
        clearSession();
        window.location.href = "../login.html";
        return null;
      }

      const data = await response.json();

      if (!response.ok || !data.success || !data.enrollment) {
        throw new Error(data.message || "Unable to verify your enrollment.");
      }

      applyAccess(data.enrollment);

      if (!data.enrollment.enrolled && !isApplyPage) {
        window.location.replace("apply.html");
        return data.enrollment;
      }

      return data.enrollment;

    } catch (error) {
      // Failing open keeps the page usable; the gated APIs still reject
      // unenrolled requests.
      console.error("Enrollment gate error:", error);
      document.documentElement.dataset.enrollment = "unknown";
      return null;
    }
  }

  window.EDTSPEnrollment = {
    refresh,
    get current() {
      return access;
    }
  };

  const currentUser = readUser();

  if (
    token &&
    currentUser &&
    currentUser.id &&
    window.EDTSPRealtime &&
    typeof window.EDTSPRealtime.onRecordUpdated === "function"
  ) {
    window.EDTSPRealtime.onRecordUpdated((payload) => {
      if (
        payload &&
        payload.resource === "trainee" &&
        String(payload.id) === String(currentUser.id)
      ) {
        refresh();
      }
    });
  }

  refresh();
})();
