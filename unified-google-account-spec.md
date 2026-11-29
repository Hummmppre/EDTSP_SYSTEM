# Unified Google Account Connection — Spec

**Status:** Draft for implementation
**Short name:** `unified-google-account`
**Scope surface:** Admin → System settings (`frontend/admin/settings.html`), Google integration backend (`backend/lib/googleConnection.js`, `backend/controllers/*`), MongoDB Atlas persistence.

---

## 1. Summary

One Google account connects both **Google Calendar** (maintenance activity events) and
**Google Sheets** (record exports). The admin gets a single connection control in the
System settings page header instead of one per integration card.

Each connection change is versioned in MongoDB Atlas: a new version is written when the
connected Google account changes, and every version's metadata is kept for audit while
only the active version ever holds a usable token. Refresh tokens are encrypted at rest
with the project's existing AES-256-GCM credential envelope, never returned to the
browser or written to logs.

---

## 2. Interview decisions (already agreed)

| # | Decision | Detail |
|---|---|---|
| D1 | Placement | Connect control sits **in the page header row**, right-aligned with the "System settings" `<h1>`. Title left, Google account control right. |
| D2 | Semantics | One Connect action authorizes **both** services. On success, Calendar and Sheets are both bound to that account. |
| D3 | Legacy per-service buttons | **Removed entirely.** Service cards no longer render Connect / Disconnect. |
| D4 | Credentials fields | The duplicated OAuth Client ID / Client secret field sets on the Calendar and Sheets cards **stay as-is** (both write to shared storage). Out of scope for this change. |
| D5 | Service toggles | `googleCalendarEnabled` and `googleSheetsEnabled` remain **independent** switches. |
| D6 | Connected state in top bar | **Email only** ("Connected as name@example.com") plus actions; no per-service checkmarks in the top bar. |
| D7 | Consent scope | Consent **always requests both** services' scopes in one screen, regardless of toggle state. |
| D8 | Missing scope | Top bar shows an explicit **Reconnect** prompt explaining which service is unavailable. |
| D9 | Disconnect | **One** Disconnect button that disconnects both, behind a confirmation explaining both stop working. |
| D10 | Toggle ON with no account | **Auto-start** the Google consent flow (keeps current behavior). |
| D11 | Not configured server-side | Connect button is **hidden**; a short inline notice tells the admin to save the OAuth client credentials first. |
| D12 | Status endpoint | New `GET /api/integrations/google/status` returning one unified connection object. |
| D13 | Service-card connection area | Replaced by a single line: "Managed by the Google account above", anchoring to the top control. |
| D14 | Cross-link notices | The "Uses the same Google OAuth client… Open Google Sheets settings" notices are **removed**. |
| D15 | Spec detail level | UI states + API contract + acceptance criteria + test plan. |

---

## 3. Current-state audit

### 3.1 What already exists (do not rebuild)

| Area | Fact |
|---|---|
| Shared credential record | `backend/models/GoogleCalendarCredential.js` holds **one** document (`provider: "google"`, unique) used by both services. The model name is historical. |
| Shared OAuth client | `backend/lib/googleConnection.js#getOAuthClient` resolves `clientId` / `clientSecret` from the `google-calendar` card (env `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` or encrypted DB override). |
| Shared authorized client | `getAuthorizedClient({ service })` is the single entry point used by `googleCalendar.js` and `googleSheets.js`. |
| Per-service scope gating | `backend/lib/integrations/googleScopes.js` defines `SERVICE_SCOPES` and `hasServiceAccess(service, scopes)`; `getAuthorizedClient` throws `missing_scope` when the stored grant lacks the service. |
| Service kill-switches | `isServiceEnabled()` reads `googleCalendarEnabled` / `googleSheetsEnabled` from `SystemSettings`. |
| OAuth routes | `backend/routes/googleCalendarRoutes.js`: public `GET /callback`, protected `GET /status`, `GET /connect`, `POST /disconnect`, `POST /sync`, `POST /import`. Mounted at `/api/integrations/google-calendar`. |
| Signed OAuth state | `signState` / `verifyState` (JWT, 10-minute expiry, `purpose: "google-integration-oauth"`, `adminId`, `version`, `returnTo`). |
| Concurrency control | `__v` optimistic versioning via `backend/lib/versioning.js`; connect/callback/disconnect all use `versionFilter`, and mismatches raise `VERSION_CONFLICT` (409). |
| Post-connect validation | `validateGoogleCardsAfterConnect` re-validates both `google-calendar` and `google-sheets` cards and writes `IntegrationValidationStatus` + audit entries. |
| Token-invalid handling | `isDeadCredentialError` / `markConnectionInvalid` clear the credential on `invalid_grant`; `isMissingScopeError` produces `missing_scope`. |
| Existing consumers to preserve | `frontend/js/admin-settings.js`, `frontend/js/admin-dashboard.js` and `frontend/js/admin-cow.js` all call the legacy `.../google-calendar/status` endpoint. |
| Existing tests | `backend/tests/settingsConcurrencyOffline.test.js`, `integrationCredentials.test.js`, `integrationValidation.test.js` (Node `node --test`, no network). |

### 3.2 Gaps against the new requirements

| Gap | Evidence | Consequence |
|---|---|---|
| **G1 — Refresh token is stored in plaintext** | `GoogleCalendarCredential.refreshToken: { type: String }`, written raw in `googleConnection.exchangeCode`. | Violates "encrypt refresh tokens at rest". Requires envelope encryption (`credentialCrypto`) + migration. |
| **G2 — No connection history/versions** | Only `__v` counter on the single document; a new connect overwrites the previous token and email. | "Create a new version, preserve prior connection history" is unimplemented. |
| **G3 — No record of who connected** | `GoogleCalendarCredential` has no `connectedBy`. | Audit requirement unmet. |
| **G4 — Two competing connect/disconnect UIs** | `settings.html` has `googleCalendarConnectBtn` + `googleSheetsConnectBtn` and two disconnect buttons, all hitting the same shared connection. | Confusing; duplicated consent entry points. |
| **G5 — Status endpoint is Calendar-shaped** | `getStatus` returns `{...calendar, calendar, sheets}`. | No single account-level object (account email, active version, scope completeness) for a unified control. |
| **G6 — Scope set is inconsistent** | Consent requests `calendar.events`, `userinfo.email`, `drive.file`; `SERVICE_SCOPES.sheets` lists `spreadsheets`, `drive.file`, `drive`, and `hasServiceAccess` passes on any one. | Sheets "authorized" state is ambiguous; `spreadsheets.create` relies on `drive.file`. |
| **G7 — No account-switch warning** | Callback silently replaces the account. | Requirement: explain that both services will use the new account. |
| **G8 — Disconnect does not clear a revoked-but-present token path** | Disconnect requires a connected DB token; env-token connections throw `env_locked`. | Needs explicit UI state (see §10.4). |

---

## 4. Goals / non-goals

**Goals**
1. A single Connect / Reconnect / Disconnect control for one Google account.
2. Versioned connection history in MongoDB Atlas; one explicit active version.
3. Encrypted refresh token at rest; zero token exposure to browser/API/logs.
4. Calendar and Sheets always resolve tokens from the active version only.
5. Clear admin-facing errors for every failure mode without disturbing a working connection.
6. Admin-only mutations, verified identity from Google.

**Non-goals (explicitly out of scope)**
- Redesigning the Calendar/Sheets cards, their subtitles, toggles, or credential/validation blocks.
- Deduplicating the OAuth client credential fields (D4).
- New "connection history" UI. History is stored for audit only; if a lightweight list is added later it must live inside the existing Settings page design.
- Changing the Sheets export or Calendar sync product flows.
- Changing Google *login* (`google-auth` card / `GOOGLE_CLIENT_ID`), which is a separate OAuth client.
- Revoking the grant remotely at Google on disconnect (current behavior is local unlink only; keep it).

---

## 5. Target design

### 5.1 Concept

```
SystemSettings (googleCalendarEnabled, googleSheetsEnabled)   ← feature switches only
        │
        ▼
GoogleConnection (single active document, encrypted token)    ← the active version
        │  __v = optimistic concurrency (API "version")
        │  activeVersion = human-readable connection version number
        ▼
GoogleConnectionVersion (append-only history, metadata only, never tokens)
        │
        ▼
googleConnection.js  →  googleCalendar.js / googleSheets.js   ← unchanged call sites
```

`googleConnection.js` remains the single seam: `getAuthorizedClient`, `getConnectionStatus`,
`buildAuthUrl`, `exchangeCode`, `disconnect`, `signState`, `verifyState` keep their names so
`googleCalendar.js`, `googleSheets.js`, `googleCalendarController.js` and
`adminExportController.js` need minimal edits.

### 5.2 Requested OAuth scopes (minimum for existing features)

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/calendar.events` | Create/list the portal's maintenance events. |
| `https://www.googleapis.com/auth/drive.file` | Create the exported spreadsheet (`spreadsheets.create` accepts `drive.file`) and access only files the app created. |
| `https://www.googleapis.com/auth/userinfo.email` | Display the connected account email. |

Decisions:
- **Drop `drive` from `SERVICE_SCOPES.sheets`** so the "Sheets authorized" check reflects what consent actually grants (`drive.file`). Keep `spreadsheets` in the list as an accepted alternative for installs that granted it.
- **Widen** `SERVICE_SCOPES.sheets` matching stays "any scope grants access" (existing `hasServiceAccess` behavior).
- `access_type=offline` + `prompt=consent` stay: background work (pending-activity sync when no admin is signed in, exports) needs a refresh token.
- `include_granted_scopes=true` stays, so a prior narrower grant is topped up rather than replaced.

### 5.3 Data model

**`GoogleConnection`** — new model (file `backend/models/GoogleConnection.js`), replacing
`GoogleCalendarCredential` as the authoritative record. Keep `GoogleCalendarCredential` as a
deprecated alias export during migration if convenient, but do **not** dual-write.

```js
{
  provider: { type: String, unique: true, default: "google" },

  // human-visible connection version; monotonically increasing, starts at 1
  activeVersion: { type: Number, default: 0 },

  accountEmail: { type: String, default: "" },
  scopes: { type: [String], default: [] },          // scopes Google actually granted

  // encrypted refresh token envelope (see credentialCrypto)
  refreshTokenCiphertext: String,
  refreshTokenIv: String,
  refreshTokenAuthTag: String,
  tokenKeyVersion: { type: Number, default: 1 },

  connectedAt: Date,
  connectedBy: { type: ObjectId, ref: "User", default: null },

  status: { type: String, enum: ["active", "disconnected", "revoked"], default: "active" },
  lastVerifiedAt: Date,
  lastVerifyError: { type: String, default: "" },

  __v: Number     // optimistic concurrency, unchanged contract
}
```

**`GoogleConnectionVersion`** — append-only history (file
`backend/models/GoogleConnectionVersion.js`). **No token fields, ever.**

```js
{
  provider: { type: String, default: "google" },
  version: { type: Number, required: true },        // 1, 2, 3…
  accountEmail: String,
  scopes: [String],
  connectedAt: Date,
  connectedBy: { type: ObjectId, ref: "User" },
  supersededAt: Date,                               // null while active
  status: { type: String, enum: ["active", "superseded", "disconnected", "revoked"] },
  reason: { type: String, enum: ["initial_connect", "account_switch", "scope_update", "reconnect", "disconnect", "revoked"] },
  previousVersion: { type: Number, default: 0 },
  createdAt, updatedAt
}
```

Indexes: `{ provider: 1, version: 1 }` unique; `{ provider: 1, status: 1 }`.

### 5.4 Versioning rules (must be implemented exactly)

| Event | Active doc | History |
|---|---|---|
| First successful connect | `activeVersion = 1`, status `active` | Row v1, reason `initial_connect`, status `active` |
| Reconnect **same email**, same or superset scopes | Token replaced in place, `__v + 1`, `connectedAt` refreshed | **No new version** (reason `reconnect` is only recorded when token validity was the problem — see below) |
| Reconnect **same email**, scope set changed (gained or lost a service scope) | Token replaced, scopes updated, `activeVersion + 1` | New row, reason `scope_update`, previous row → `superseded` + `supersededAt` |
| Reconnect **same email** after revocation | Token replaced, status `active` | New row, reason `reconnect` (this documents a real outage), previous → `superseded` |
| Connect a **different email** | New token/email/scopes, `activeVersion + 1`, status `active` | New row, reason `account_switch`; previous → `superseded` + `supersededAt`; previous token destroyed (overwritten, never retained) |
| Token refresh (access token) | No write to `activeVersion`; `lastVerifiedAt` only | None |
| Disconnect | Status `disconnected`, encrypted token fields `$unset`, `__v + 1` | New row, reason `disconnect`, status `disconnected`; no `supersededAt` |
| Google reports `invalid_grant` | Status `revoked`, encrypted token `$unset`, `__v + 1` | New row, reason `revoked`, status `revoked` |
| Failed attempt (denied consent, invalid state, exchange error, no refresh token, userinfo failure) | **No write at all** | None |

Additional rules:
- `activeVersion` is the only "current" pointer; `getAuthorizedClient` reads that single document, so Calendar and Sheets can never mix accounts.
- Old versions never keep usable tokens: prior rows contain no token fields by construction, and the overwritten token is destroyed by the same atomic update.
- Version numbers are per-`provider`, assigned inside the same transaction (`$inc: { activeVersion: 1 }` + history insert).

### 5.5 Encrypted token storage

- Reuse `backend/lib/credentialCrypto.js` (`encryptFields` / `decryptFields`, AES-256-GCM,
  12-byte IV, key version 1, AAD bound to a storage key).
- Add a **new storage key `google-account`** used as the AAD namespace. Do **not** reuse
  `google-oauth`: `saveOverride("google-calendar")` clears `google-oauth` via
  `getStorageKeys`, which would silently wipe the connection.
- Use a dedicated token envelope, e.g. `encryptFields("google-account", { refreshToken }, masterKey)`,
  so the columns map cleanly onto `refreshTokenCiphertext` / `refreshTokenIv` / `refreshTokenAuthTag` / `tokenKeyVersion`.
- `INTEGRATION_ENCRYPTION_KEY` is required for connecting/disconnecting once this ships. If it is
  missing: status still reads, Connect fails with the existing `encryption_not_configured` (503)
  message and the top bar shows the encryption notice.
- Never log tokens; `resultPage`, status payloads and history payloads must be token-free
  (extend the existing assertion style in `settingsConcurrencyOffline.test.js`).

---

## 6. OAuth flow

1. `GET /api/integrations/google/connect?version=<__v>&returnTo=<url>` (admin-only)
   - Validate `version` via `requireVersion`; compare to current `__v`; 409 on mismatch.
   - Reject when OAuth client or `GOOGLE_CALENDAR_REDIRECT_URI` is missing (`not_configured`).
   - Sign state `{ purpose: "google-integration-oauth", adminId, version, returnTo }`, 10-minute expiry.
   - Return `{ success: true, authUrl }` with `access_type=offline`, `prompt=consent`, both services' scopes.
2. Google consent screen (browser).
3. `GET /api/integrations/google/callback?code&state` (public; state is the proof)
   - `verifyState` → 400 page on invalid/expired state (no writes).
   - `error=access_denied` → "Google access was cancelled." (no writes).
   - Missing `code` → 400 page (no writes).
   - Exchange the code. **Require `refresh_token`**; otherwise abort with
     "Google did not return a refresh token. Reconnect and allow offline access."
   - Read identity via `oauth2.userinfo.get()`; **abort without writing** if the email cannot
     be resolved (the account email is required for versioning and the UI). Treat a transient
     userinfo failure as a failed attempt, not as an anonymous connect.
   - In one MongoDB transaction: version check (`versionFilter`), compute the version event per
     §5.4, write encrypted token + metadata, insert the history row, mark the previous row
     `superseded` when a new version is created.
   - `returnTo` redirect appends `google=connected` (or `google=error&googleReason=…`).
4. Post-connect: `validateGoogleCardsAfterConnect(adminId, ip)` re-validates both cards and
   writes validation status + audit entries (existing behavior, keep).

Failure atomicity: every check happens **before** the transaction; a failed attempt leaves the
current active connection and token untouched (acceptance criterion AC-11).

---

## 7. API contract

### 7.1 New — `GET /api/integrations/google/status` (admin-only)

```json
{
  "success": true,
  "configured": true,
  "connected": true,
  "source": "database",
  "accountEmail": "trainer@example.com",
  "version": 4,
  "connectionVersion": 3,
  "status": "active",
  "connectedAt": "2026-11-29T02:10:00.000Z",
  "connectedBy": { "id": "…", "email": "admin@example.com" },
  "scopes": ["…/calendar.events", "…/drive.file", "…/userinfo.email"],
  "needsReconnect": false,
  "reconnectReason": "",
  "services": {
    "calendar": { "enabled": true, "authorized": true, "available": true, "reason": "" },
    "sheets": { "enabled": true, "authorized": false, "available": false,
                "reason": "Google Sheets access was not granted. Reconnect and approve it." }
  }
}
```

Rules:
- `version` = `__v` (optimistic concurrency, what the UI sends back).
- `connectionVersion` = `activeVersion` (human-readable history number).
- Never include token/ciphertext fields.
- `source: "environment"` when the server's `GOOGLE_CALENDAR_REFRESH_TOKEN` is used instead of a DB record.
- One token verification per request is allowed (matches today's `verify: true`); on `invalid_grant`
  mark `revoked`, clear the token, and return `needsReconnect: true` with `reconnectReason`.

### 7.2 New — `GET /api/integrations/google/connect`, `POST /api/integrations/google/disconnect`, `GET /api/integrations/google/callback`

Mounted via `backend/routes/googleRoutes.js` at `/api/integrations/google`:

```
GET  /callback    public (signed state)
GET  /status      protect, adminOnly
GET  /connect     protect, adminOnly
POST /disconnect  apiWriteLimiter, protect, adminOnly   body: { version }
```

Disconnect response: `{ success, message, disconnected, accountEmail }` (no token material).
409 `env_locked` when the connection is server-managed; 409 `VERSION_CONFLICT` when stale.

### 7.3 Legacy endpoints (keep, delegate)

`/api/integrations/google-calendar/{status,connect,disconnect,callback,sync,import}` remain
mounted and functional because `admin-dashboard.js` and `admin-cow.js` depend on them. They
delegate to the same unified service, so both surfaces report identical state. Document in the
route file that the `google` namespace is the canonical one.

Optional (only if cheap): have `googleCalendarController.getStatus` build its legacy
`{...calendar, calendar, sheets}` shape from the new unified status function.

### 7.4 Access control

- `status` / `connect` / `disconnect`: `protect` + `adminOnly` (CRUD admins only).
- `callback`: public by necessity; the signed state (purpose, adminId, version, 10-min expiry)
  is the authorization proof, and identity comes from Google's userinfo response.
- Add a test asserting 401 (no token) and 403 (trainee token) on the three protected routes.

---

## 8. UI specification

### 8.1 Layout

In `frontend/admin/settings.html`, inside `<header class="page__head">`, place a control group
to the right of the title block:

```
┌───────────────────────────────────────────────────────────────────────────┐
│ System settings                     ● Connected as trainer@example.com    │
│ Manage authentication, email, …              [Reconnect]  [Disconnect]    │
└───────────────────────────────────────────────────────────────────────────┘
```

- Element ids: container `#googleAccountControl`, status `#googleAccountStatus`,
  buttons `#googleAccountConnectBtn`, `#googleAccountDisconnectBtn`, notice `#googleAccountNotice`.
- `display:flex; justify-content:space-between; align-items:flex-start; gap:…; flex-wrap:wrap`
  on `.page__head`; the control right-aligns on desktop and wraps full-width under the title
  below ~640px.
- Add a small "Google account" eyebrow/label so the control is self-describing.
- `#googleAccountControl` is the anchor target for §8.3 links.

### 8.2 States

| State | Status line | Connect btn | Disconnect btn | Notes |
|---|---|---|---|---|
| Not configured (no client id/secret or redirect URI) | hidden | hidden | hidden | `#googleAccountNotice` visible: "Save the Google OAuth client ID and secret in the Google Calendar card to enable connecting an account." |
| Configured, no account | "No Google account connected." | **Connect Google** | hidden | |
| Connected, both services authorized | "Connected as name@example.com" | **Reconnect** | visible | |
| Connected, a service missing scope | "Connected as name@example.com — Sheets access is missing." | **Reconnect** | visible | Reason text from `services.[x].reason`. |
| Revoked / expired token | "The saved Google connection expired or was revoked. Reconnect the Google account to resume." | **Reconnect** | hidden | |
| Env-managed token | "Connected as name@example.com (managed by the server)." | hidden | hidden | Notice: "This connection comes from the server's GOOGLE_CALENDAR_REFRESH_TOKEN variable. Remove it on the server to disconnect." |
| Status fetch failed | "Google integration status is unavailable right now." | hidden | hidden | |
| Busy | unchanged | "Opening Google…" disabled | disabled | Restore label on error. |

Copy rules: keep the existing `showMessage` banner for success/error outcomes
(`?google=connected` / `?google=error`), and add a switch confirmation:

> **Switch Google account?** Calendar events and Sheets exports will both use
> `new@example.com`. Your previous connection stays in the history for audit.

shown when Reconnect is clicked while connected **and** the resulting account differs — since
the new email is only known after consent, the pre-consent dialog says "both services will use
whichever account you choose next".

### 8.3 Service-card changes

In both `#google-calendar-settings` and `#google-sheets-settings`:

1. **Delete** the Connect and Disconnect buttons and their `settings-panel__connection` wrapper.
2. **Delete** the cross-link notice blocks ("Uses the same Google OAuth client…").
3. Insert one muted line inside the card body where the connection block was:
   > Managed by the <a href="#googleAccountControl">Google account</a> above.
4. Leave untouched: title, subtitle, enable toggle, credentials fields, validation status,
   Validate / Save / Clear buttons, and the collapsed-card behavior.
5. Remove the now-unused `renderGoogleToken` calls for the two cards only if the token display
   block is removed; otherwise keep it read-only. **Decision:** keep the read-only account/scopes
   token display inside the credentials block (it is part of the credentials UI, not the
   connection controls) but drive it from the unified status.

### 8.4 JavaScript (`frontend/js/admin-settings.js`)

- Point the connection logic at `API_URL`-style constants for the new namespace
  (`GOOGLE_API_URL = ".../api/integrations/google"`).
- `loadGoogleStatus()` → fetch the unified endpoint, store `googleStatus`, call `renderGoogleAccount()`.
- `renderGoogleAccount()` implements the §8.2 table (visibility, labels, ARIA).
- `startGoogleConnect()` → single-argument unified connect, using `googleStatus.version` and the
  current page URL as `returnTo` (strip hash/search as today).
- `disconnectGoogleAccount()` → single confirmation dialog text:
  "Disconnect this Google account? Calendar events and Sheets exports stop immediately until an
  account is reconnected." Uses `window.EDTSP.confirmDestructive` as today.
- Toggle handlers keep `saveSettings("calendar" | "sheets")`; the auto-connect branch after a
  successful save calls `startGoogleConnect()` when `!googleStatus?.connected`. If the account is
  connected but the service lacks scope, also re-run consent (D8).
- Delete the per-card button listeners and `DISCONNECT_MESSAGES` per-service copy.
- Keep `handleGoogleReturn()` (cleans `google`/`calendar` query params, shows the banner).

### 8.5 Accessibility

- `#googleAccountStatus` uses `role="status"` + `aria-live="polite"`.
- Buttons have explicit labels: "Connect Google account", "Reconnect Google account",
  "Disconnect Google account"; disabled state during requests.
- `aria-describedby` links the status line to the reason text; the switch confirmation is a
  modal with focus trap (reuse `window.EDTSP.confirmDestructive`).
- Full keyboard path: header control is reachable first in DOM order after the `<h1>`; the
  in-card "Google account" link returns focus to `#googleAccountConnectBtn`.

---

## 9. Edge cases / error matrix

| Situation | Expected behavior |
|---|---|
| Admin cancels Google consent (`access_denied`) | Redirect with "Google access was cancelled."; active connection untouched. |
| State expired (>10 min) or tampered | 400 result page; no writes. |
| Concurrent admin completed connect first | `VERSION_CONFLICT`; result page "Google connection changed. Refresh and reconnect."; nothing overwritten. |
| Code reused / exchange fails | Generic "Google could not be connected. Please try again."; no writes. |
| Google omits `refresh_token` | "Google did not return a refresh token. Reconnect and allow offline access."; no writes. |
| Userinfo call fails | Abort, no writes, admin-facing retry message. |
| Token revoked between loads | Status marks `revoked`, clears token, top bar shows Reconnect; Calendar/Sheets calls raise `needs_reconnect`. |
| Connected but Sheets scope missing | Top bar shows Reconnect prompt; Sheets export returns the existing `missing_scope` message; Calendar keeps working. |
| OAuth client credentials replaced while connected | Connection still valid for existing grant; post-connect validation records the new client state. No version change unless the account changes. |
| Disconnect while env token present | 409 `env_locked`; UI hides Disconnect and explains the server variable. |
| Encryption key missing | Connect/Disconnect return 503 `encryption_not_configured`; existing encryption notice already on the page. |
| Two tabs open, one switches account | Second tab sends stale `version` → 409 with `currentVersion`; UI refreshes status. |
| Sheets export running during account switch | Export resolves the client once at start; in-flight call may fail with `needs_reconnect`; no partial version state. |
| `activeVersion` history row count grows | Metadata-only rows; no pruning requirement, but index by `provider, version` for reads. |

---

## 10. Security & retention

1. **Token at rest:** AES-256-GCM envelope via `credentialCrypto`, AAD namespace
   `edtsp:integration:google-account:v1`, key version stored per record for future rotation.
2. **Token in transit:** only the authorization URL and redirects cross the browser; tokens are
   exchanged server-side. `authorization_code` / `refresh_token` never enter client JS.
3. **Redaction:** status, history and disconnect payloads are allowlisted field maps; add an
   assertion that serialized responses never contain `refreshToken`, `ciphertext`, `iv` or `authTag`.
4. **Logs:** `console.warn` messages stay message-only (as today); never log response bodies
   from Google token endpoints.
5. **Retention:** history keeps metadata (email, scopes, timestamps, actor, reason) indefinitely;
   tokens exist only in the active document and are destroyed on switch/disconnect/revocation.
   No "old usable tokens" are retained, per the requirement.
6. **Authorization:** admin-only mutations; the callback trusts only a JWT signed with
   `JWT_SECRET` and binds `adminId` + connection `version`.
7. **Env token:** server-managed connections are read-only in the UI and cannot be disconnected
   from the portal (existing `env_locked` semantics).

---

## 11. Migration plan

1. **Create collections** `GoogleConnection` and `GoogleConnectionVersion` (Mongoose models +
   indexes; no Atlas console work required).
2. **Backfill script** `backend/scripts/migrateGoogleConnection.js`:
   - If a `GoogleCalendarCredential` document has a `refreshToken`, encrypt it with
     `INTEGRATION_ENCRYPTION_KEY` into a `GoogleConnection` document
     (`activeVersion: 1`, status `active`, `connectedAt` from the old record).
   - Insert history row v1, reason `initial_connect`, `connectedBy: null` (unknown for legacy).
   - Write the encrypted fields first, verify round-trip decryption, then `$unset` the plaintext
     `refreshToken` on the legacy document (or delete the legacy document once verified).
   - Idempotent: re-running skips records already migrated; abort loudly if the key is missing.
   - Log counts only, never token values.
3. **Startup guard (recommended):** if a legacy plaintext token is present, log a warning naming
   the script; do not auto-migrate on boot.
4. **Env fallback:** `GOOGLE_CALENDAR_REFRESH_TOKEN` continues to work with no DB record and is
   reported as `source: "environment"`.
5. **Rollback:** keep reading `GoogleCalendarCredential` for one release if the new document is
   absent, so a failed deploy does not break Calendar sync.
6. Update `README.md` env table to document the new storage, the migration script, and the
   `google-account` namespacing.

---

## 12. Acceptance criteria

- **AC-1** System settings shows exactly one Google account control in the page header; no
  Connect/Disconnect buttons remain in either service card.
- **AC-2** One Connect action produces one consent screen requesting Calendar + Sheets +
  email scopes, and on success both services report `authorized: true`.
- **AC-3** Connected state shows the account email; a service missing its scope shows a
  Reconnect prompt naming that service.
- **AC-4** `GET /api/integrations/google/status` returns the §7.1 shape and contains no token,
  ciphertext, IV or auth tag.
- **AC-5** The refresh token is unreadable in MongoDB Atlas (encrypted envelope + key version),
  and `GoogleCalendarCredential.refreshToken` is empty/absent after migration.
- **AC-6** Connecting a different email creates version N+1 (`reason: account_switch`), marks
  the previous row `superseded` with `supersededAt`, and records `connectedBy`.
- **AC-7** Reconnecting the same email with the same scopes creates **no** new version but does
  rotate the stored token.
- **AC-8** A scope change on the same account creates a `scope_update` version.
- **AC-9** Token refresh and read-only status checks never create versions.
- **AC-10** Disconnect requires confirmation, clears the encrypted token, marks status
  `disconnected`, and appends a `disconnect` history row.
- **AC-11** Denied consent, invalid/expired state, exchange failure, missing refresh token or
  failed userinfo lookup leave the active connection, token and version untouched.
- **AC-12** Calendar sync and Sheets export both use the active connection; after switching,
  no request uses the old account (asserted in tests).
- **AC-13** Non-admin users receive 403 on status/connect/disconnect; unauthenticated receives 401;
  the callback rejects unsigned/foreign state.
- **AC-14** Toggling a service on with no account triggers consent; toggling with a connected
  account but missing scope triggers reconnect; toggles remain independent.
- **AC-15** `admin-dashboard.js` and `admin-cow.js` continue to work against the legacy endpoint.

---

## 13. Test plan

Framework: Node's built-in `node --test` (`cd backend && npm test`), following the existing
offline/mocking style in `backend/tests/settingsConcurrencyOffline.test.js`. No live network.

### 13.1 New unit tests — `backend/tests/googleConnectionVersioning.test.js`
1. First connect writes v1 (`initial_connect`), sets `activeVersion = 1`, stores ciphertext and
   no plaintext token.
2. Same email + same scopes → no new version row, token rotated, `__v` incremented.
3. Same email + changed scopes → v2 (`scope_update`), v1 `superseded`.
4. Different email → v2 (`account_switch`), email/scopes updated, v1 superseded, prior token gone.
5. Disconnect → status `disconnected`, token fields unset, v-next row `disconnect`.
6. Revoked token path (`invalid_grant`) → status `revoked`, token cleared, `needsReconnect` true.
7. Stale version on exchange/disconnect → `VERSION_CONFLICT`, no writes.
8. Serialized status/history/disconnect results contain none of the token fields.

### 13.2 New unit tests — `backend/tests/googleOAuthFailure.test.js`
1. `access_denied` → no write, friendly reason.
2. Tampered/expired state → 400, no write.
3. Missing `refresh_token` → no write, message.
4. `userinfo` failure → no write, message (this changes current behavior; assert explicitly).
5. Working connection preserved after each failure (read active doc before/after).

### 13.3 New unit tests — `backend/tests/googleConnectionAccess.test.js`
1. `protect` + `adminOnly` enforced on the three routes (401/403).
2. Callback accepts only `purpose: "google-integration-oauth"` state.
3. Encrypted token round-trips with the master key; wrong key → `unreadable_credential`.

### 13.4 Extended existing tests
- `settingsConcurrencyOffline.test.js`: replace `GoogleCalendarCredential` mocks with
  `GoogleConnection`; keep the token-redaction assertion.
- `integrationCredentials.test.js`: assert clearing `google-calendar` credentials does **not**
  clear the `google-account` connection.
- Add a migration test for `migrateGoogleConnection.js` (plaintext → encrypted, idempotent,
  aborts without a key).

### 13.5 Manual / infrastructure-dependent (report, cannot run in CI)
- Real Google consent round-trip needs a project with the Calendar API, Drive/Sheets API and the
  redirect URI registered → verify scopes granted and email displayed.
- MongoDB Atlas write + read of the encrypted document (needs `MONGO_URI`), including
  transaction support on the Atlas tier.
- Revocation simulation from the Google account security page → next status refresh flips to
  `needsReconnect`.
- Visual check of the header control at desktop/mobile widths (not covered by tests).

### 13.6 Commands
```
cd backend && npm test
node --check frontend/js/admin-settings.js
```
Report any suite that cannot run without Atlas credentials as a limitation, not a pass.

---

## 14. Proposed defaults for the open interview topics

These were not answered in the interview; implement as below unless corrected.

1. **Env-managed token:** show connected + email, hide Disconnect, show the server-managed
   notice (§8.2). Alternative: disabled button with the `env_locked` explanation.
2. **Verification policy:** verify once per status load (current behavior, simplest).
   Optional later: short-lived in-process cache.
3. **Audit routing:** keep writing `google-calendar` + `google-sheets` validation/audit records
   via the existing `validateGoogleCardsAfterConnect` path, and add one account-level entry
   (`card: "google-account"`, actions `connect` / `switch` / `disconnect`) so history is visible
   in the existing Integration activity panel.
4. **Page scope:** System settings only; dashboard and cow pages keep their current indicators.

---

## 15. File touch list (for implementation)

| File | Change |
|---|---|
| `backend/models/GoogleConnection.js` | **new** — active connection + encrypted token |
| `backend/models/GoogleConnectionVersion.js` | **new** — append-only history, no tokens |
| `backend/models/IntegrationCredential.js` | add `google-account` to the `integration` enum |
| `backend/lib/credentialCrypto.js` | no algorithm change; document/allow the `google-account` namespace |
| `backend/lib/googleScopes.js` | align `SERVICE_SCOPES.sheets` with granted scopes (§5.2) |
| `backend/lib/googleConnection.js` | encrypt/decrypt token, versioning writes, revocation/status, unified status builder |
| `backend/controllers/googleAccountController.js` | **new** — `getStatus`, `getConnectUrl`, `handleCallback`, `disconnect` |
| `backend/routes/googleRoutes.js` | **new** — `/api/integrations/google/*` |
| `backend/server.js` | mount the new router |
| `backend/controllers/googleCalendarController.js` | delegate legacy handlers to the unified service |
| `backend/lib/googleCalendar.js`, `backend/lib/googleSheets.js` | adapt to the new credential model (no behavior change) |
| `backend/scripts/migrateGoogleConnection.js` | **new** — plaintext → encrypted migration |
| `frontend/admin/settings.html` | header control, remove per-card buttons/notices, add "managed by" line |
| `frontend/js/admin-settings.js` | unified status/connect/disconnect, remove per-service wiring |
| `frontend/css/portal.css` | header control layout + responsive rules |
| `backend/tests/*` | new + updated suites (§13) |
| `README.md` | env/connection documentation update |

---

## 16. Out of scope / follow-ups

- Deduplicating the OAuth client ID/secret fields across the two cards (D4).
- A visible connection-history UI (data is stored; UI only if it fits the existing design).
- Remote grant revocation at Google on disconnect.
- Merging the Google *login* OAuth client with the integration client.
- Caching/verifying status with a TTL.
