# Trainee Cascade Delete from Applications — Feature Spec

**Status:** Draft for approval
**Requested:** “if a trainee is deleted in the application page it should be completely delete the record including all the trainee selection across the system”
**Follow-up clarification:** “if a trainee is deleted in the application page, remove the trainee from the trainee selectors”
**Scope agreed in interview:** The Delete action in the Applications detail modal becomes a trainee-level purge. It removes the trainee’s activity records and drops them from every trainee selector, while keeping the login account, the trainee profile, and all payment history intact.

---

## 1. Problem and outcome

Today the Applications page can only delete one `TrainingApplication` row:

- `DELETE /api/admin/applications/:id` calls `TrainingApplication.findByIdAndDelete`.
- The trainee’s `TraineeProfile`, assessments, cow assignments, maintenance activities, documents, and other applications are untouched.
- Because the trainee still has an Ongoing profile and an approved application in most cases, they stay in the trainee selectors used by assessments, cow maintenance, and payment recording.

After this change:

- Deleting from the Applications page is understood and labelled as deleting the **trainee’s records**, not just the one application row.
- All applications, uploaded documents, assessments, cow assignments, and maintenance activities for that trainee are removed.
- The trainee disappears from the assessment trainee checklist, both cow-assignment dropdowns, and the Record payment trainee dropdown.
- The login account and `TraineeProfile` are **not deleted**.
- Payment rows are **not deleted or modified**; financial history keeps its full trainee, program, amount, and receipt details.
- Batch capacity is released for approved applications that are removed.
- The action is irreversible and must be confirmed with a clear impact summary.

---

## 2. Current system context

| Area | Current behavior |
| --- | --- |
| `backend/controllers/applicationAdminController.js` → `deleteApplication` | Deletes exactly one `TrainingApplication` by id. Does not delete documents, assessments, cow links, maintenance activities, batch capacity, or other applications. |
| `backend/controllers/traineeAdminController.js` → `deleteTrainee` | Deletes `User`, `TraineeProfile`, and `Assessment` rows; clears cow/maintenance links. **Blocks** when any payment or application exists. Not the endpoint used by the Applications page. |
| `backend/models/TrainingApplication.js` | Every application belongs to one `user`, one `program`, and one `batch`. Documents are GridFS pointers inside `documents[].files[]`. |
| `backend/models/TraineeProfile.js` | One profile per user. `enrollmentStatus` is `Pending`, `Ongoing`, `Completed`, or `Inactive`. |
| `backend/models/Assessment.js` | Assessments belong to one `user`. |
| `backend/models/Cow.js` | `assignedTrainee` points at a `User`; nullable. |
| `backend/models/MaintenanceActivity.js` | `assignedTrainee`, `completedBy`, and `recordedBy` may point at a `User`; `googleCalendarEventId` stores a synced event. |
| `backend/models/Payment.js` | Payments store `user`, `program`, `application`, amounts, receipt number, and date. Payment rows are financial history. |
| `backend/lib/traineeEligibility.js` → `listAssignableTrainees` | Only returns trainees whose `TraineeProfile.enrollmentStatus === "Ongoing"` **and** whose newest approved application points at an `Open` program. Used by the assessment checklist and cow assignment. |
| `backend/lib/paymentAccounts.js` → `buildPaymentAccounts` | Builds one account per trainee + program. `assignable` is true only while `enrollmentStatus === "Ongoing"` and the program is Open. Paid accounts remain in the ledger even when no longer enrolled. |
| `backend/lib/documentUpload.js` | GridFS bucket `applicationDocuments`; `deleteUploadedFiles(fileIds)` already exists. |
| `backend/lib/googleCalendar.js` | Creates and syncs events for maintenance activities, but has no delete-event helper today. |
| `backend/lib/auditLog.js` | `DELETE /api/admin/applications/:id` is already audited as “Deleted a training application”. |
| `frontend/js/admin-applications.js` | Delete opens a confirmation modal, calls the DELETE endpoint, removes the one row from local state, then reloads. |
| `frontend/admin/applications.html` | Delete modal says only the application, answers, notes, and document links are removed. |

### Relevant selector sources

| Selector | UI file | Backend source |
| --- | --- | --- |
| “Select trainees” checklist in Create assessment | `frontend/admin/assessments.html`, `frontend/js/admin-assessments.js` | `GET` assessment trainees → `listAssignableTrainees()` |
| “Assigned trainee” on cow form | `frontend/admin/cow-maintenance.html`, `frontend/js/admin-cow.js` | `listAssignableTrainees()` |
| “Assigned trainee” on maintenance activity form | same as above | `listAssignableTrainees()` |
| “Trainee” in Record payment modal | `frontend/admin/payments.html`, `frontend/js/admin-payments.js` | `buildPaymentAccounts()` rows where `assignable === true` |

---

## 3. Terms used in this spec

- **Target trainee:** the `User` referenced by the application whose Delete button was clicked.
- **Target application:** the `TrainingApplication` whose detail modal is open.
- **Purge:** delete the target trainee’s activity records and remove the trainee from every trainee selector. It does not delete the login account, the `TraineeProfile`, or any `Payment`.
- **Activity records:** all applications, application documents, assessments, maintenance activities, and cow assignments belonging to the target trainee.
- **Kept records:** `User`, `TraineeProfile`, and all `Payment` documents.
- **Trainee selectors:** the three selector families listed in §2; the Trainee management table, dashboard KPIs, and Google Sheets export are **not** selectors for this purpose.

---

## 4. Decisions locked in the interview

| Topic | Decision |
| --- | --- |
| Trigger | The Delete function inside the Applications detail modal. The Trainees page Delete is out of scope and stays unchanged. |
| Semantics | The action is a trainee-level purge, not a single-application delete. |
| Account | Do **not** delete the `User` account. The trainee can still sign in. |
| Profile | Do **not** delete `TraineeProfile`. Keep the row so the account remains visible in Trainee management. |
| Payments | Do **not** delete or modify any `Payment` document. Retain complete financial details. |
| Applications | Delete all `TrainingApplication` rows for the trainee, not only the one whose modal is open. |
| Documents | Delete the GridFS blobs for every deleted application’s CV and Valid ID files. |
| Assessments | Delete every `Assessment` for the trainee. |
| Cow assignments | Clear `assignedTrainee` on every `Cow` assigned to the trainee. |
| Maintenance | Delete the trainee’s `MaintenanceActivity` rows and delete their synced Google Calendar events. |
| Selector removal | Remove the trainee from the assessment checklist, both cow dropdowns, and the payment recording dropdown. |
| Trainee table | Keep the row visible in Trainee management. The row shows the retained account and profile, with no current program once applications are gone. |
| Dashboard/export | Unchanged. The trainee still counts as an account; only status-derived figures change. |
| Batch capacity | Free the slot for every deleted `Approved` application. |
| Confirmation | Impact summary only: show what will be deleted and what will be kept. No “type the name” step. |
| Failure handling | Best-effort sequence with a detailed partial-failure response so the admin can retry. |
| Audit | One administrator audit entry per purge; the existing application-delete rule is updated to describe the purge. |

### Interpretation note

Two interview answers pull in slightly different directions: “keep the account hidden” and “only remove from the three selectors.” This spec resolves them as follows:

- The **login account is retained and not hidden** from Trainee management.
- The trainee is hidden from the three **assignment/recording selectors** only.
- No other list, table, KPI, or export is changed.

This keeps retained payments fully joinable to a real `User` row while satisfying “remove the trainee from the trainee selectors.”

---

## 5. Behavior specification

### 5.1 Trigger and meaning

The Applications detail modal’s Delete button currently reads **Delete**. It becomes **Delete trainee records** to make the wider effect explicit.

Clicking it opens the existing confirmation modal, which now:

1. Names the trainee.
2. Shows an impact summary of every record that will be deleted.
3. States that the login account and payment history will be kept.
4. Warns that the action cannot be undone.

Confirming calls the existing `DELETE /api/admin/applications/:id` endpoint. The endpoint id identifies the target application; the server resolves the linked `User` and purges that trainee.

**Any application delete purges the whole trainee.** If the trainee has multiple applications, all of them are in scope. The confirmation’s application count makes this visible before the admin commits.

### 5.2 What is deleted

Ordered by the server:

1. Every `TrainingApplication` whose `user` is the target trainee.
2. Every GridFS file referenced by those applications’ `documents[].files[].fileId`.
3. Every `Assessment` whose `user` is the target trainee.
4. Every `MaintenanceActivity` whose `assignedTrainee` is the target trainee.
5. The Google Calendar event for each deleted maintenance activity that has a `googleCalendarEventId`.
6. Cow assignments: `Cow.assignedTrainee` is set to `null` for every cow assigned to the trainee.
7. Maintenance references: `MaintenanceActivity.completedBy` and `recordedBy` are set to `null` wherever they point at the trainee, including activities assigned to someone else.
8. Batch capacity: for every batch that had an `Approved` application from this trainee, `filledCount` is recomputed as the count of remaining `Approved` applications for that batch.

### 5.3 What is kept

| Record | Treatment | Reason |
| --- | --- | --- |
| `User` | Untouched | The trainee account is not deleted; the admin can still see and manage it. |
| `TraineeProfile` | Retained; `enrollmentStatus` set to `Inactive` | Removes the trainee from all eligibility and payment-selector checks without deleting the profile. |
| `Payment` | Completely untouched | Financial history must retain the trainee, program, amount, receipt, method, and date. |
| `AuditLog` | Untouched | Historical administrator activity is not trainee history. |
| `Program`, `Batch`, `Counter` | Untouched except batch `filledCount` | Program and batch definitions and trainee ID issuance are independent of one trainee. |

### 5.4 How the trainee leaves the selectors

No selector query needs a new “purged” flag. The existing rules do the work once the cascade has run:

- **Assessment checklist** and **cow assignment** call `listAssignableTrainees()`, which requires:
  - `TraineeProfile.enrollmentStatus === "Ongoing"`, and
  - a newest `Approved` application whose program is still `Open`.
  - After the purge: the profile is `Inactive` and all approved applications are gone. The trainee is excluded.
- **Record payment dropdown** uses `buildPaymentAccounts()` rows where `assignable === true`, which requires `enrollmentStatus === "Ongoing"` and an open program.
  - After the purge: the profile is `Inactive`. The trainee is excluded from the selector.
  - If the trainee has payment rows, `buildPaymentAccounts()` still creates a history account from those rows. That account is visible in the payment ledger but is not `assignable`, so it never appears in the Record payment dropdown.

**Payment history remains visible.** Because the `User` row is kept, populated names and emails in the ledger are unchanged. The trainee’s payment accounts are not deleted.

### 5.5 Trainee management after the purge

The trainee remains in the Trainee management table because that table lists all `User` rows with role `trainee`.

After the purge:

- `enrollmentStatus` displays `Inactive`.
- Program and batch columns are blank because they are derived from the newest approved application, which no longer exists.
- Phone, address, trainee ID, and account status remain as they were.
- The account can still sign in.
- The trainee may submit a new application under the normal rules, because `Inactive` is not a blocking status. A new approval returns the profile to `Ongoing` and the trainee becomes selectable again.

If an administrator wants to prevent re-application, they can separately set the account to `Inactive` in Trainee management.

### 5.6 Batch capacity

For each batch referenced by a deleted `Approved` application:

- Recompute `filledCount` as the number of remaining `Approved` training applications in that batch for all **other** trainees.
- Preserve `slotCapacity` and `status`.
- Increment the batch `__v` version so versioned clients see a change.

Run the recompute **before** deleting the applications, using `user: { $ne: targetUserId }`. This produces the correct post-purge value, is idempotent on retry, and avoids a failure window after the applications are already gone.

Example: batch has `filledCount = 5`; target trainee has two Approved applications in it; remaining Approved applications for other trainees = 3; set `filledCount = 3`.

### 5.7 Documents

- Collect every `fileId` from every application belonging to the trainee before deleting records.
- Call `deleteUploadedFiles(fileIds)` from `backend/lib/documentUpload.js`.
- A missing blob is treated as success. A storage error is logged and does not abort the purge.
- The application rows are deleted regardless of storage cleanup outcome.

### 5.8 Google Calendar

- Add a best-effort `deleteEventForActivity(activity)` helper to `backend/lib/googleCalendar.js`.
- It calls the Calendar API’s `events.delete` with the stored `googleCalendarEventId` and the configured calendar id.
- A `404` or `410` means the event is already gone and counts as success.
- If the integration is disabled, disconnected, or the API call fails, log the failure and continue. Local maintenance records are the source of truth and must still be deleted.
- Only activities being deleted are considered. Activities retained for another trainee have their trainee references cleared but their calendar events kept.

### 5.9 Payments

- **No `Payment` document is written, updated, or deleted.**
- `Payment.application` may point at a deleted application after the purge. This is accepted: the field is optional, the Payments list does not populate it, and the payment’s own `user` and `program` references remain valid.
- Payment totals, receipt numbers, payment dates, methods, references, remarks, and recorded-by values are unchanged.
- The Payments page continues to show the trainee’s history with the same name and email because the `User` row is retained.

### 5.10 Audit and realtime

- The existing audit middleware still records the DELETE request. Update the rule summary from “Deleted a training application” to “Deleted a trainee record and related application data”.
- After the profile is set to `Inactive`, call `notifyRecordUpdated({ resource: "trainee", id: userId, version, actorId })` so the Trainee management page can refresh.
- No audit entry is written for each child record; one administrator action is one audit entry.

---

## 6. Backend design

### 6.1 Endpoint

`DELETE /api/admin/applications/:id` keeps its path, authentication (`protect`, `adminOnly`), and rate limiting (`apiWriteLimiter`).

### 6.2 Success response

```json
{
  "success": true,
  "message": "Trainee records deleted. The account and payment history were kept.",
  "applicationId": "…",
  "userId": "…",
  "deleted": {
    "applications": 2,
    "documents": 5,
    "assessments": 4,
    "cowAssignments": 1,
    "maintenanceActivities": 3,
    "calendarEvents": 2
  },
  "kept": {
    "payments": 6,
    "account": true,
    "profile": true
  },
  "batchesUpdated": [
    { "batchId": "…", "filledCount": 3 }
  ]
}
```

`deleted` counts are the number of documents actually targeted. `calendarEvents` counts activities that had a non-empty `googleCalendarEventId`, not confirmed external deletions.

### 6.3 Partial-failure response

When a step throws, stop and return HTTP `500`:

```json
{
  "success": false,
  "message": "Some trainee records were removed, but the operation stopped before finishing. Retry to complete it.",
  "failedStep": "assessments",
  "completed": {
    "applications": 0,
    "documents": 5,
    "assessments": 0,
    "cowAssignments": 0,
    "maintenanceActivities": 0,
    "calendarEvents": 0
  },
  "userId": "…",
  "applicationId": "…"
}
```

Rules:

- Do not delete the target application until every other step has succeeded, so the same URL remains retryable.
- Steps must tolerate already-completed work: deleting zero assessments is success; missing GridFS blobs are success; already-null cow links are success.
- Document and calendar failures are **warnings**, not fatal steps, because they are external or best-effort. Record them in the server log and continue.
- A failure in a database step is fatal and returns the partial response above.

### 6.4 Sequence

1. Validate the application id is a valid ObjectId.
2. Load the application with its linked `User`.
3. If the application does not exist, return `404` with “Application not found.”
4. If there is no linked user, or the linked user’s role is not `trainee`, delete just the application row and return success with zero cascade counts. This is a legacy-data guard.
5. Build the impact counts for the response.
6. Set the target `TraineeProfile` to `Inactive` and increment `__v`. If no profile exists, skip; the selector rules already exclude a trainee with no profile.
7. Delete Google Calendar events for maintenance activities assigned to the trainee (best effort).
8. Collect document file ids across all of the trainee’s applications and delete the GridFS blobs (best effort).
9. Delete all `Assessment` rows for the trainee.
10. Unset `completedBy` and `recordedBy` on maintenance activities that reference the trainee.
11. Delete all `MaintenanceActivity` rows assigned to the trainee.
12. Clear `assignedTrainee` on all cows assigned to the trainee.
13. Recompute `filledCount` for every batch affected by the trainee’s `Approved` applications.
14. Delete all `TrainingApplication` rows for the trainee.
15. Notify realtime of the trainee profile update.
16. Return the success payload.

All queries are keyed by the trainee’s `_id`, not by the application id, so multiple applications are handled in one purge.

### 6.5 Impact data for the confirmation modal

Extend `GET /api/admin/applications/:id` with a `deleteImpact` object:

```json
{
  "deleteImpact": {
    "applications": 2,
    "documents": 5,
    "assessments": 4,
    "cowAssignments": 1,
    "maintenanceActivities": 3,
    "calendarEvents": 2,
    "paymentsKept": 6
  }
}
```

Counts are computed for the linked trainee:

| Count | Query |
| --- | --- |
| `applications` | `TrainingApplication.countDocuments({ user })` |
| `documents` | sum of `documents[].files.length` across those applications |
| `assessments` | `Assessment.countDocuments({ user })` |
| `cowAssignments` | `Cow.countDocuments({ assignedTrainee: user })` |
| `maintenanceActivities` | `MaintenanceActivity.countDocuments({ assignedTrainee: user })` |
| `calendarEvents` | maintenance activities with a non-empty `googleCalendarEventId` |
| `paymentsKept` | `Payment.countDocuments({ user })` |

The data is informational. The DELETE endpoint recomputes the real counts at delete time.

### 6.6 New / changed code

| File | Change |
| --- | --- |
| `backend/controllers/applicationAdminController.js` | `getApplication` adds `deleteImpact`; `deleteApplication` becomes the purge entry point. |
| `backend/lib/traineePurge.js` (new) | Shared `buildDeleteImpact(userId)` and `purgeTraineeRecords(userId)` so the controller stays readable and the Trainees page can adopt it later. |
| `backend/lib/googleCalendar.js` | Add best-effort `deleteEventForActivity(activity)`. |
| `backend/lib/auditLog.js` | Update the DELETE applications summary. |
| `frontend/js/admin-applications.js` | Render impact, call the endpoint, remove all of the trainee’s rows from local state, show counts in feedback. |
| `frontend/admin/applications.html` | Update the delete button label, modal title, and copy; add the impact list container. |

No model changes are required. `enrollmentStatus = "Inactive"` already exists in the enum and is already the gate used by every relevant selector.

---

## 7. Frontend design

### 7.1 Button and modal

- Detail-modal button: **Delete trainee records** (danger).
- Confirmation title: **Delete trainee records?**
- Confirmation subtitle: “This action cannot be undone.”
- Body copy:

  > The records for **{full name}** will be permanently deleted, and this trainee will be removed from every trainee selector. Their login account and payment history will be kept.

- Impact list (only non-zero rows):

  | Line | Example |
  | --- | --- |
  | Training applications | 2 |
  | Uploaded document files | 5 |
  | Assessments | 4 |
  | Assigned cows | 1 |
  | Maintenance activities | 3 |
  | Google Calendar events | 2 |
  | Payments kept | 6 |

- Confirm button: **Delete records**.
- Cancel returns focus to the Delete button in the detail modal.

### 7.2 After a successful purge

- Close both modals.
- Remove every application whose `user._id` matches the deleted trainee from `state.applications`, not only the selected row.
- Re-render the ledger and table immediately.
- Feedback: `Trainee records deleted. 2 applications, 5 files, 4 assessments, 1 cow assignment, and 3 maintenance activities were removed. 6 payment records were kept.`
- Then reload from the API to resync all counts.

### 7.3 After a partial failure

- Keep the confirmation modal open.
- Show the server message and `failedStep` in `#deleteApplicationError`.
- Do not remove rows from local state.
- Let the admin press **Delete records** again to retry.

### 7.4 Accessibility

- The impact list is a definition list, not a table, so it reads naturally in a dialog.
- The modal keeps the existing focus handling: cancel receives initial focus.
- On success, focus returns to the Applications table heading or the feedback line.
- `aria-live="polite"` on the feedback element already exists and is reused.

---

## 8. Edge cases

| Case | Expected behavior |
| --- | --- |
| Trainee has one application | Purge removes it, plus all linked activity records. |
| Trainee has multiple applications | All applications are removed. The confirmation shows the total. |
| Trainee has an approved application in an open batch | `filledCount` is recomputed and the slot is freed. |
| Trainee has two approved applications in the same batch | `filledCount` drops by two because it is recomputed from remaining other-trainee applications. |
| Trainee has no profile | Skip the profile update; no selector can include them because eligibility requires an Ongoing profile and an approved application. |
| Trainee has no payments | Nothing is retained in the payment ledger; no zero-value account is created because the profile is Inactive. |
| Trainee has payments | Payment rows and the ledger account remain; the account is not assignable. |
| Trainee’s payment points at a deleted application | Left as an optional dangling reference; payment details still render. |
| Google Calendar is disconnected | Local maintenance rows are deleted; the event may remain on the external calendar; the failure is logged. |
| A GridFS blob is already missing | Treated as success. |
| Document storage throws | Log and continue; the purge still completes. |
| Partial database failure | Return `500` with completed counts and `failedStep`; the application row still exists so the same URL can be retried. |
| Two admins delete the same application | The first succeeds; the second gets `404`. If the second request arrives after the application row is deleted but before other cleanup finishes, the records are already gone or the retry is a no-op. |
| An approval races the purge | The approval may recreate an Ongoing profile or add a filled slot after the purge. The purge sets the profile Inactive, so selector removal still holds; batch counts can be corrected by the next purge/approval. Documented limitation of standalone MongoDB without a transaction. |
| Trainee signs in after the purge | Allowed. Portal shows no applications or assessments because those records were deleted. |
| Trainee applies again | Allowed under normal rules while the profile is Inactive. A new approval restores Ongoing status and selector presence. |
| Linked user is not a trainee | Delete only the application row and return success with zero cascade counts. |

---

## 9. Out of scope

- Changing the Delete behavior on the Trainee management page (`DELETE /api/admin/trainees/:userId`). It stays as-is. A follow-up can route it through the same `purgeTraineeRecords` service.
- Deleting the `User` account, password, Google identity, or avatar.
- Deleting or anonymizing `Payment` rows.
- Adding a “purged” badge, archived table, or restore workflow to Trainee management.
- Changing dashboard KPIs or the Google Sheets trainee export.
- A scheduled cleanup or cron job for partially purged records.

---

## 10. Acceptance criteria

- [ ] The Applications detail modal shows **Delete trainee records**, not **Delete**.
- [ ] The confirmation lists accurate counts for applications, documents, assessments, cows, maintenance activities, calendar events, and retained payments.
- [ ] Confirming removes every application for the trainee, not only the one whose modal was open.
- [ ] All GridFS CV/ID blobs for those applications are deleted.
- [ ] All assessments for the trainee are deleted.
- [ ] All maintenance activities assigned to the trainee are deleted.
- [ ] `assignedTrainee` is `null` on every cow that was assigned to the trainee.
- [ ] `completedBy` and `recordedBy` no longer reference the trainee on any retained activity.
- [ ] Google Calendar events for deleted activities are removed when the integration is connected; failures are logged and local deletion still completes.
- [ ] `filledCount` for each affected batch equals the number of remaining Approved applications from other trainees.
- [ ] `User` still exists with the same email, password/Google identity, and account status.
- [ ] `TraineeProfile` still exists with `enrollmentStatus === "Inactive"`.
- [ ] `Payment` rows are byte-for-byte unchanged, and the Payments page still shows their full details.
- [ ] The trainee does not appear in the Create assessment trainee checklist.
- [ ] The trainee does not appear in either cow-assignment dropdown.
- [ ] The trainee does not appear in the Record payment trainee dropdown.
- [ ] The trainee still appears in Trainee management, now as Inactive with no program.
- [ ] The admin audit log contains one entry for the purge with the updated summary.
- [ ] A simulated mid-purge database failure returns `500`, lists the completed steps, and a retry finishes the purge.
- [ ] Existing tests (`npm test` in the backend, if configured) still pass.

### Manual verification script

1. Seed a trainee with two applications (one Approved, one Rejected), CV/ID files on both, four assessments, one assigned cow, three maintenance activities (two with calendar events), and six payments.
2. Open the Approved application on the Applications page and click **Delete trainee records**.
3. Confirm the impact shows 2 applications, 5 files, 4 assessments, 1 cow, 3 activities, 2 calendar events, and 6 payments kept.
4. Confirm the deletion.
5. Verify in MongoDB: `trainingapplications` and `assessments` have zero rows for the user; `maintenanceactivities` has zero rows assigned to the user; the cow’s `assignedTrainee` is `null`; `payments` still has six rows; `users` and `traineeprofiles` still have the account, with the profile Inactive.
6. Verify the GridFS `applicationDocuments.files` collection no longer has the five file ids.
7. Verify the batch `filledCount` dropped by one (only the Approved application held a slot).
8. Open the Assessments page, Cow maintenance page, and Payments page. The trainee must not be selectable in any of the three selector families.
9. Open the Trainees page. The trainee is still listed as Inactive with no program.
10. Open the Payments page. The six historical rows still show the trainee’s name, program, amounts, and receipts.

---

## 11. Risks and assumptions

- **Multi-application assumption:** the spec treats the Delete action as trainee-level even when the trainee has other applications. This is the biggest behavioral change and the reason the impact summary is mandatory. If the intent is “only purge when this is the last application,” the confirmation must instead offer a choice.
- **Account retention:** the trainee can still sign in and apply again. If the office expects a deleted trainee to be unable to return, the account must also be deactivated, which is a separate decision.
- **No transactions:** MongoDB may run as a standalone server. The ordered, retry-safe sequence is the substitute for a multi-document transaction.
- **External calendar drift:** calendar deletion is best-effort. Events can remain if the integration is off or the API fails.
- **Batch drift under concurrency:** an approval landing between the count and the application deletion can leave `filledCount` off by one until the next approval or manual correction.
- **Dangling payment reference:** `Payment.application` can point at a deleted application. This is accepted because the field is optional and unused by the payment views.
