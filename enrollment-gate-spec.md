# Enrollment Gate for the Trainee Portal — Specification

**Status:** Draft for review
**Requested:** 2026-11-27
**Short name:** enrollment-gate
**Scope:** Trainee portal only. No admin-side changes.

---

## 1. Summary

A person can register a trainee account before they have a training program. Today
that account can open every student-portal page: Home, Payments, Assessments,
Cow maintenance and Profile. Several of those pages are meaningless (and look
broken) while the account has no approved enrollment, and the admin cannot
assign payments, assessments, or cows until the trainee is enrolled anyway.

This feature makes the application step the first thing an unenrolled trainee
sees. Until the trainee has an approved application (an active enrollment), the
portal hides the training modules and any attempt to open them redirects to
`apply.html`, where the existing application form and status panel explain what
to do next. Once an admin approves the application, the full portal unlocks,
including live (without a reload) through the existing realtime channel.

Completed training and a closed program are not "unenrolled": those trainees
keep **read-only** access with a clear banner.

---

## 2. Goals

1. Registered but unenrolled trainees are sent to the application page before
   any other portal page.
2. Payment, assessment, and cow-maintenance pages (and their APIs) are
   inaccessible until the trainee is enrolled.
3. The trainee nav does not advertise locked pages while unenrolled.
4. Enrollment changes made by an admin unlock the portal live via the existing
   socket.io `record:updated` channel.
5. Completed trainees and trainees in a closed program can still view their
   records, clearly marked read-only.
6. The rule is enforced on the server, not only by hiding UI.

## 3. Non-goals

- No changes to admin assignment screens, admin dropdowns, or admin APIs. The
  user explicitly said to disregard the admin side ("disregard this").
- No changes to the application submission/approval flow itself.
- No new enrollment statuses, models, or fields.
- No changes to payment, assessment, or cow-maintenance record shapes.
- No new email notifications.
- No visual redesign of the portal; only gate states, banners, and nav
  visibility.

---

## 4. Definitions

| Term | Meaning in this spec |
| --- | --- |
| **Enrolled** | `TraineeProfile.enrollmentStatus` is `"Ongoing"` and the trainee has a `TrainingApplication` with `status: "Approved"` (the newest approved application is the source of truth, matching `backend/lib/traineeEligibility.js` and `backend/lib/paymentAccounts.js`). |
| **Completed** | `TraineeProfile.enrollmentStatus` is `"Completed"`. Access is read-only. |
| **Inactive** | `TraineeProfile.enrollmentStatus` is `"Inactive"` (for example after an approved application was deleted). Treated exactly like "not enrolled". |
| **Pending** | Any profile without `Ongoing`/`Completed` — includes `"Pending"`, a missing profile, and legacy anomalies. |
| **Gated pages** | `dashboard.html`, `payments.html`, `assessments.html`, `cow-maintenance.html`, `profile.html`. |
| **Apply page** | `frontend/trainee/apply.html` — the only page an unenrolled trainee may open. |
| **Read-only** | The page renders its normal records, a notice banner is shown, and mutating controls (if any are added later) are disabled. |

Status enum reference: `backend/models/TraineeProfile.js` — `Pending`, `Ongoing`,
`Completed`, `Inactive`.
Program enum reference: `backend/models/Program.js` — `Open`, `Closed`.

---

## 5. Interview decisions (source of truth)

| # | Question | Decision |
| --- | --- | --- |
| 1 | What counts as enrolled? | Approved application + `enrollmentStatus: "Ongoing"`. |
| 2 | Blocked-page UX | The trainee is redirected/landed on the Apply page instead of seeing full portal pages. |
| 3 | Nav while unenrolled | Hide the gated nav links entirely. |
| 4 | Enforcement | Frontend **and** backend. |
| 5 | Completed enrollment | Read-only access. |
| 6 | Inactive enrollment | Locked exactly like unenrolled. |
| 7 | Under-review message | Status-aware message: **"Your Application is under Review"**. |
| 8 | Closed program | Read-only access with the message **"Program is Closed"**. |
| 9 | Admin side | Out of scope (disregarded by the user). |
| 10 | Unlock timing | Live via the existing realtime events. |
| 11 | Legacy records on a Pending profile | Locked; existing records are not grandfathering access. |
| 12 | Read-only appearance | Banner + disabled/hidden mutating actions. |
| 13 | First landing for unenrolled trainee | Redirect to the Apply page (`apply.html`). |
| 14 | Pages allowed while unenrolled | Apply page only. Dashboard, Payments, Assessments, Cow maintenance, and Profile all redirect. |
| 15 | Direct URL to a gated page | Do not render the page; hide the nav links and send the trainee to the Apply page. |

---

## 6. Current behavior (context for implementers)

- **Nav:** all trainee pages share the same sidebar (`frontend/trainee/*.html`),
  with links to Home, Assessments, Payment balance, Cow maintenance, Apply for
  training, and Profile. No page currently checks enrollment.
- **Auth:** every trainee page loads `frontend/js/dashboard.js`; it validates the
  token/role (`dashboard.js:26-50`) and loads `/api/trainee/me`
  (`dashboard.js:102`). `dashboard.js` is also loaded by `apply.html`.
- **Profile API:** `GET /api/trainee/me` returns `{ user, profile }`
  (`backend/controllers/traineeController.js:18`). `profile.enrollmentStatus`
  is already present. It creates a profile if missing.
- **Approval:** `decideApplication` sets `enrollmentStatus: "Ongoing"` and calls
  `notifyRecordUpdated({ resource: "trainee", id: <userId> })`
  (`backend/controllers/applicationAdminController.js:272`). Deleting an
  approved application sets `Inactive` (`:396`).
- **Apply page:** `frontend/js/apply.js:2755` already handles
  `already_enrolled`, `completed`, `account_inactive`, `Submitted`,
  `Under review`, `Approved`, `Rejected`, `Withdrawn`, and "no application yet".
  The Apply page is therefore already the correct status/next-step surface.
- **Admin eligibility:** `backend/lib/traineeEligibility.js` defines
  `Ongoing` + open program as assignable; cow and assessment pickers already
  filter with it. `backend/lib/paymentAccounts.js` marks accounts
  `assignable` only for `Ongoing` + `Open`, while keeping history rows.
- **Realtime:** `backend/lib/realtime.js` joins every authenticated socket to
  `user:<id>`, but `notifyRecordUpdated` currently emits only to
  `record:<resource>:<id>` rooms that only admins may watch. The trainee pages
  do not load `frontend/js/realtime.js` or the socket.io client today.
- **Trainee APIs:** `GET /api/trainee/payments` (`paymentRoutes.js`),
  `GET /api/assessments/me` (`assessmentRoutes.js`), and
  `GET /api/trainee/cows` (`cowRoutes.js`) are reachable by any authenticated
  trainee regardless of enrollment.

---

## 7. Functional requirements

### 7.1 Gate evaluation

A single server helper is the source of truth. It resolves, for the signed-in
trainee:

1. Their `TraineeProfile` (`enrollmentStatus`, `program`).
2. Their newest `TrainingApplication` with `status: "Approved"`
   (`decidedAt`, then `submittedAt`, newest first), populated with
   `program` (`name`, `status`) and `batch` (`label`).

The resulting access state is one of:

| Condition | `enrolled` | `readOnly` | `reason` |
| --- | --- | --- | --- |
| No profile / status `Pending`, no approved application | `false` | `false` | `not_enrolled` |
| `Pending` + open application `Submitted`/`Under review` | `false` | `false` | `awaiting_decision` |
| `Pending` + latest application `Rejected`/`Withdrawn` | `false` | `false` | `not_enrolled` |
| `Inactive` | `false` | `false` | `not_enrolled` |
| `Ongoing` + newest approved application + program `Open` | `true` | `false` | `null` |
| `Ongoing` + newest approved application + program `Closed` | `true` | `true` | `program_closed` |
| `Completed` + newest approved application + program `Open` | `true` | `true` | `completed` |
| `Completed` + newest approved application + program `Closed` | `true` | `true` | `completed` (completed takes precedence in the banner) |
| `Ongoing`/`Completed` but **no** approved application (legacy anomaly) | `false` | `false` | `not_enrolled` |

Notes:

- `Ongoing` without an approved application is treated as unenrolled, per the
  interview decision. Admins still see the record in Trainees for cleanup.
- An old approved application plus a newer rejected one still counts as
  enrolled if the profile is `Ongoing`, because the newest **approved**
  application is the source of truth (same rule as
  `traineeAdminController.approvedApplicationByUser`).
- Multiple approved programs are fine: any single approved application whose
  profile is `Ongoing`/`Completed` grants access.

### 7.2 Page behavior

| Page | Unenrolled (`enrolled: false`) | Enrolled, program open | Completed and/or program closed |
| --- | --- | --- | --- |
| `apply.html` | Allowed; shows the existing application status / next step | Allowed; existing "You are enrolled" state | Allowed; existing "Training completed" state |
| `dashboard.html` | Redirect to `apply.html` | Normal | Normal + read-only banner |
| `payments.html` | Redirect to `apply.html` | Normal | Normal + read-only banner |
| `assessments.html` | Redirect to `apply.html` | Normal | Normal + read-only banner |
| `cow-maintenance.html` | Redirect to `apply.html` | Normal | Normal + read-only banner |
| `profile.html` | Redirect to `apply.html` | Normal | Normal (account settings are not training records) |

Rules:

- Use `window.location.replace("apply.html")` so the gated page does not stay in
  browser history.
- Do not add a redirect on `apply.html`; that would loop, and the page already
  explains every application state.
- Before the status is known, gated nav links are hidden (see 7.3) to prevent a
  visible flash of modules the trainee cannot use.
- On a transient network/500 error from the gate endpoint, **fail open for the
  UI**: show the page and links, log the error, and let the page's own API call
  show its normal error state. The backend still enforces the rule. On `401`,
  clear the session and follow the existing login redirect in `dashboard.js`.

### 7.3 Nav visibility

- Tag every gated nav link (`Assessments`, `Payment balance`,
  `Cow maintenance`, `Home`, and `Profile`) with
  `data-requires-enrollment` in all six trainee HTML files.
- The gate module adds `data-enrollment="checking"` to `<html>` synchronously;
  CSS hides `[data-requires-enrollment]` while `checking`.
- After evaluation:
  - `enrolled: false` → redirect (non-apply pages) or keep the links hidden
    (apply page).
  - `enrolled: true` → set `data-enrollment="ok"` so the links appear.
  - endpoint failure → set `data-enrollment="unknown"` so the links appear
    (fail open).
- `Apply for training` is never hidden; enrolled trainees may still open it and
  see the existing "You are enrolled" state.
- Add a lock icon only if links are ever shown in a locked state; with the
  "hide entirely" decision this is not expected.

### 7.4 Read-only state (Completed and/or closed program)

- Add one notice container to the content area of `dashboard.html`,
  `payments.html`, `assessments.html`, and `cow-maintenance.html`:
  `<p class="enrollment-notice" data-enrollment-notice role="status" hidden></p>`.
- The gate fills it and unhides it when `readOnly` is true:
  - `reason: "completed"` → title **"Training completed"**, body
    "You can view your records, but your training program has finished."
  - `reason: "program_closed"` → title **"Program is Closed"**, body
    "You can view your records, but this program is no longer active."
- Set `data-readonly="true"` on `<html>` (or `<body>`) so future mutating
  controls can be hidden/disabled with one CSS rule. Today the trainee pages are
  read-only (all trainee payments/assessments/cows calls are `GET`), so no
  existing button needs removal; document this for future controls.
- Profile remains editable for Completed trainees (name/avatar/phone/address are
  account settings, not training activity).

### 7.5 Status-aware apply page copy

The Apply page is the landing page for unenrolled trainees and already renders
their state. Adjust the "Under review" title to the user's requested copy:

- Title: **"Your Application is under Review"**
- Body: keep the existing message ("The training office is reviewing your
  application. The decision will be emailed to …").

Existing states remain unchanged:
`Application received`, `Application under review` → new title above,
`Application approved`, `Application not approved`, `Application withdrawn`,
`No application yet`, `You are enrolled`, `Training completed`,
`Account inactive`.

### 7.6 Live unlock

- Backend: when a trainee record's enrollment changes, emit the existing
  `record:updated` payload to the trainee's personal room as well as the admin
  record room.
  - Extend `notifyRecordUpdated` in `backend/lib/realtime.js` so that when
    `resource === "trainee"`, it also emits to `user:<id>`.
  - Existing call sites already cover approval (`applicationAdminController.js`
    after `approvedProfile`), retirement on application delete, and trainee
    admin updates. Verify each emits after its write commits.
- Frontend:
  - Load the socket.io client (`http://localhost:5000/socket.io/socket.io.js`)
    and `../js/realtime.js` on the six trainee pages, alongside the gate module.
  - The gate subscribes with `window.EDTSPRealtime.onRecordUpdated(payload)` and
    re-fetches its state when `payload.resource === "trainee"` and
    `payload.id` matches the signed-in user id.
  - On `apply.html`, an approval updates the page in place: the existing status
    panel switches to "Application approved"/"You are enrolled", gated nav
    links appear, and a toast ("Enrollment approved — the full portal is now
    available.") is shown. Do **not** force a navigation.
  - On gated pages an enrolled trainee never sees the locked state; if the
    status becomes `Inactive` while the page is open, redirect to `apply.html`.
  - Realtime is an enhancement: if socket.io fails to load/connect, the gate
    still works on page load and the page's own API enforces access.

### 7.7 Backend enforcement

- New helper `backend/lib/enrollmentAccess.js` exporting:
  - `getEnrollmentAccess(userId)` → the table in 7.1, with
    `{ status, enrolled, readOnly, reason, program, batch }`.
  - `ENROLLMENT_REQUIRED_MESSAGE` =
    `"You must be enrolled in a training program to access this page."`
- New middleware `requireEnrolledTrainee` (next to `protect`/`traineeOnly` in
  `backend/middleware/authMiddleware.js` or a small new
  `backend/middleware/enrollmentMiddleware.js`):
  - Uses `req.user.id` from the JWT.
  - If `enrolled` is false → `403` with
    `{ success: false, reason, status, message }`.
  - If `enrolled` is true (including Completed/closed) → `next()`.
  - On helper failure → `500` `{ success: false, message: "Unable to verify your enrollment." }`
    (do not silently allow access).
- Apply the middleware to:
  - `traineePaymentRoutes.get("/")`
  - `assessmentRoutes.get("/me")`
  - `traineeCowRoutes.get("/")`
- Keep accessible regardless of enrollment:
  - All `/api/trainee/me*` profile routes (needed for the gate and account
    settings).
  - All `/api/applications/*` trainee routes (the Apply page).
- New read endpoint `GET /api/trainee/enrollment` (`protect`, `traineeOnly`)
  returning `{ success: true, enrollment: <state> }`. This is what the gate
  module calls; it avoids overloading `/me` and gives the frontend the same
  reason codes the API uses.
- Read-only states are allowed through the API so Completed/closed-program
  trainees can view their records (payments history, assessment results, cow
  records) as required.
- Do not cache the access decision in the JWT: enrollment can change while a
  token is valid.

---

## 8. API contract

### 8.1 `GET /api/trainee/enrollment`

Headers: `Authorization: Bearer <token>`

`200` response:

```json
{
  "success": true,
  "enrollment": {
    "status": "Ongoing",
    "enrolled": true,
    "readOnly": false,
    "reason": null,
    "program": {
      "id": "66f0c2…",
      "name": "Dairy Production Training",
      "status": "Open"
    },
    "batch": { "id": "66f0c3…", "label": "Batch 1" }
  }
}
```

Unenrolled example:

```json
{
  "success": true,
  "enrollment": {
    "status": "Pending",
    "enrolled": false,
    "readOnly": false,
    "reason": "awaiting_decision",
    "program": null,
    "batch": null
  }
}
```

`reason` enum: `not_enrolled` | `awaiting_decision` | `completed` |
`program_closed` | `null`.

### 8.2 Gated trainee endpoints

When unenrolled, the three gated GETs return:

```json
{
  "success": false,
  "reason": "not_enrolled",
  "status": "Pending",
  "message": "You must be enrolled in a training program to access this page."
}
```

HTTP `403`. The existing pages already treat non-OK responses as an error
state; the gate should normally prevent this response from ever being seen.

---

## 9. Frontend architecture

### 9.1 New module: `frontend/js/enrollment-gate.js`

Loaded with `defer` **before** `dashboard.js` on all six trainee pages.

Responsibilities:

1. Read the token from `localStorage`/`sessionStorage` (same keys as
   `dashboard.js`: `edtspToken`, `edtspUser`).
2. Set `document.documentElement.dataset.enrollment = "checking"` immediately so
   CSS hides gated nav links during the check.
3. `GET http://localhost:5000/api/trainee/enrollment` with the bearer token.
4. Apply behavior:
   - `401` → clear `edtspToken`/`edtspUser` and redirect to `../login.html`
     (mirrors `dashboard.js`).
   - `enrolled: false` and current page is not `apply.html` →
     `window.location.replace("apply.html")`.
   - `enrolled: false` and current page is `apply.html` → keep nav links hidden.
   - `enrolled: true` → dataset `ok`; render the read-only notice if
     `readOnly`; add `data-readonly="true"` when `readOnly`.
   - Network/500 → dataset `unknown` (fail open), console error, no redirect.
5. Expose `window.EDTSPEnrollment = { refresh, onChange }` for `apply.js` and
   future pages.
6. If `window.EDTSPRealtime` exists, subscribe and refresh on a matching
   `resource: "trainee"` event (debounced ~300 ms).
7. Never gate `apply.html` with a redirect, even when unenrolled.

### 9.2 Page wiring

- Add to all six trainee pages, in this order:
  - `../js/enrollment-gate.js`
  - then the existing scripts (`dashboard.js`, page script, `notifications.js`
    where present, `portal.js`).
  - On gated pages and `apply.html`, add the socket.io client and
    `../js/realtime.js` before `portal.js` (matches admin page convention).
- Add `data-requires-enrollment` to the Home/Assessments/Payment balance/Cow
  maintenance/Profile nav links.
- Add the notice element to the four read-only-capable pages.
- `portal.js` needs no functional change; it only manages sidebar
  collapse/drawers.

### 9.3 CSS (`frontend/css/portal.css`)

- `html[data-enrollment="checking"] [data-requires-enrollment] { display: none; }`
- `.enrollment-notice` — full-width inline notice matching existing
  `state`/`state--inline` panels: hay background/border, ink text, title strong,
  small supporting text, comfortable spacing; responsive down to phone.
- `.enrollment-notice__title` for the banner heading.
- `html[data-readonly="true"] [data-enrollment-action] { display: none; }`
  (reserved for future mutating controls).

---

## 10. Files to change

### Backend

| File | Change |
| --- | --- |
| `backend/lib/enrollmentAccess.js` | **new** — access state resolver + message. |
| `backend/middleware/enrollmentMiddleware.js` | **new** — `requireEnrolledTrainee`. |
| `backend/controllers/traineeController.js` | add `getMyEnrollment` (or a small new controller). |
| `backend/routes/traineeRoutes.js` | add `GET /enrollment`. |
| `backend/routes/paymentRoutes.js` | guard `traineePaymentRoutes.get("/")`. |
| `backend/routes/assessmentRoutes.js` | guard `router.get("/me")`. |
| `backend/routes/cowRoutes.js` | guard `traineeCowRoutes.get("/")`. |
| `backend/lib/realtime.js` | also emit `record:updated` to `user:<traineeId>` for `resource: "trainee"`. |
| `backend/controllers/applicationAdminController.js` | verify approval/retire paths emit after commit (likely no code change). |
| `backend/tests/` | optional unit tests for the resolver (no DB needed if pure helper is separated). |

### Frontend

| File | Change |
| --- | --- |
| `frontend/js/enrollment-gate.js` | **new** — gate, nav toggle, notice, realtime. |
| `frontend/js/apply.js` | under-review copy; react to live approval (toast/nav). |
| `frontend/trainee/dashboard.html` | scripts, nav attributes, notice. |
| `frontend/trainee/payments.html` | scripts, nav attributes, notice. |
| `frontend/trainee/assessments.html` | scripts, nav attributes, notice. |
| `frontend/trainee/cow-maintenance.html` | scripts, nav attributes, notice. |
| `frontend/trainee/profile.html` | scripts, nav attributes. |
| `frontend/trainee/apply.html` | scripts, nav attributes (no redirect). |
| `frontend/css/portal.css` | checking/read-only/notice styles. |

---

## 11. Edge cases

| Case | Expected behavior |
| --- | --- |
| Brand-new registration, no profile/application | Any page → `apply.html`; nav hides gated links. |
| Application `Submitted` / `Under review` | `apply.html` shows **"Your Application is under Review"** (or "Application received" after submit); other pages redirect there. |
| Application `Rejected` / `Withdrawn` | Same redirect; Apply page offers the existing re-apply path. |
| Approved, profile `Ongoing`, program `Open` | Full access immediately; nav visible. |
| Approved, profile `Ongoing`, program `Closed` | Pages open read-only with **"Program is Closed"** banner; APIs still return data. |
| Profile `Completed` | Read-only access with **"Training completed"** banner; Apply page shows "Training completed". |
| Profile `Inactive` (e.g. approved application deleted) | Redirect to `apply.html`; Apply page shows "No application yet"/re-apply path. Existing records remain in admin views. |
| `Ongoing` but no approved application (legacy) | Locked as unenrolled; admin can fix in Trainees/Applications. |
| Pending profile with existing payments/assessments/cows (legacy) | Locked, per interview decision; records preserved for admins and restored if enrollment is approved. |
| Direct URL to `payments.html` etc. | Redirect to `apply.html` via `location.replace`. |
| Two tabs: admin approves in tab A, trainee tab B open | Realtime event re-fetches; tab B unlocks in place (or redirects out if it became Inactive). |
| Realtime unavailable | No live update; next page load applies the correct state. API still enforces. |
| Enrollment endpoint 500/network error | UI fails open (`unknown`), page's own API handles enforcement; no infinite redirect. |
| `401` anywhere | Clear session tokens, go to `../login.html` (existing pattern). |
| Trainee opens `apply.html` while enrolled | No redirect; existing "You are enrolled" message; nav links visible. |
| Admin-side assignments | Unchanged by this spec; existing `traineeEligibility` rules continue to filter Ongoing + Open trainees. |

---

## 12. Accessibility and UX

- Redirects happen before content is interactive; no focus trap is needed.
- The read-only notice uses `role="status"` so it is announced when it appears.
- Nav links removed from display must also leave the tab order (CSS
  `display: none` on the link, not `visibility`).
- Do not rely on color alone for read-only: the banner carries the text.
- Keep the trainee on a meaningful page after redirect (the Apply page shows
  status and the next action); no toast-only explanation.
- Respect reduced-motion: any unlock transition is a simple show/hide, not an
  animation.
- Mobile: the gate happens before the sidebar drawer is usable; the Apply page
  already reflows. Verify 360 px width.

## 13. Security

- UI hiding is cosmetic; every gated API is protected by `requireEnrolledTrainee`
  and reads the enrollment from the database on each request.
- `GET /api/trainee/enrollment` only returns the caller's own state
  (`req.user.id`), never another trainee's.
- Realtime `user:<id>` rooms are assigned by the server from the verified JWT;
  trainees still cannot join arbitrary record rooms (`watch` remains
  admin-only).
- No enrollment data is trusted from the client; no new request body fields.
- Existing rate limiting is unchanged; the new endpoint is a read, so it is not
  counted by `apiWriteLimiter` (consistent with the write-only policy).

## 14. Testing / acceptance criteria

1. New trainee with no application: login lands on dashboard → redirected to
   `apply.html`; gated nav links are not visible; `Payments`, `Assessments`,
   `Cow maintenance`, `Profile` deep links all end on `apply.html`.
2. `GET /api/trainee/payments`, `/api/assessments/me`, `/api/trainee/cows`
   return `403` with `reason: "not_enrolled"` for that account (verified with
   curl using the trainee token).
3. Submitted/Under-review account: Apply page shows **"Your Application is
   under Review"**; deep links redirect.
4. Admin approves: while the trainee keeps `apply.html` open, the page updates
   to the approved/enrolled state within a couple of seconds, nav links appear,
   and no reload is needed. With another page open, the same live update occurs.
5. Ongoing + open program: all five gated pages load normally; APIs return 200.
6. Ongoing + closed program: pages load with **"Program is Closed"** banner and
   `data-readonly` set; APIs return 200 (view-only).
7. Completed: pages load with **"Training completed"** banner; APIs return 200.
8. Inactive or enrollment revoked while a page is open: page redirects to
   `apply.html` after the realtime event.
9. Legacy Pending profile with payment/assessment/cow records: locked; admin
   views still show the records.
10. Enrollment endpoint blocked/slow: page still renders (fail-open UI), no
    redirect loop, console error only.
11. No regressions in `apply.html` states (already enrolled, completed,
    rejected, withdrawn, account inactive).
12. Existing admin pages and admin assignment flows behave exactly as before.

Manual verification uses the existing local stack (`http://localhost:5000`,
trainee accounts in different enrollment states). A unit test for
`enrollmentAccess` is recommended if the resolver is kept DB-call-free and
accepts profile/application inputs; otherwise cover it with an integration test
or document manual scenarios.

## 15. Open questions / follow-ups

- Should `Ongoing` profiles with no approved application (legacy anomaly) be
  auto-repaired during rollout rather than merely locked? Not required by this
  spec.
- When an admin adds a "Completed" transition, should the Apply page CTA change
  from "Apply again" to nothing? Current Apply page already blocks completed
  accounts.
- Should the gate also hide the dashboard's payment/assessment KPI cards for
  Completed/closed read-only states, or leave them visible? This spec keeps
  them visible (read-only) and only adds the banner.

---

## 16. Rollout

- No migration: the gate reads existing `TraineeProfile` +
  `TrainingApplication` data.
- Deploy backend middleware first (it begins returning 403 for unenrolled
  accounts), then the frontend module. During the short window before the
  frontend ships, unenrolled pages show their normal request-error states.
- After deployment, audit for `Ongoing`/`Completed` profiles without an approved
  application; those trainees will be redirected to the Apply page until an
  admin fixes the record.
