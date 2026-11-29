# Unified Google Connect — Spec

**Status:** Draft for implementation
**Short name:** `unified-google-connect`
**Request:** "Add one **Connect/Disconnect Google Account** control in System Settings for Google Calendar and Google Sheets. Use the connected account for both services, show each service's connection status, and keep their existing settings. Ignore OAuth client key validation and management."
**Second request folded in:** "Remove redundant explanatory text from the Google Calendar and Google Sheets settings. Keep only essential labels, connection status, account email, and Connect/Disconnect controls. Preserve all functionality and layout."
**No code has been changed.** This file records the decisions from the interview.

**Relationship to existing specs:** `unified-google-account-spec.md` (unimplemented) proposed the same unified control plus connection-history versioning and OAuth field deduplication. This spec **supersedes it for the current scope**: history/versioning and field deduplication are dropped, and token encryption is kept. `google-settings-separation-spec.md` is already implemented and its two-panel structure is preserved here.

---

## 1. Problem and outcome

The backend already stores **one** Google credential (`GoogleCalendarCredential`, `provider: "google"`) that both `googleCalendar.js` and `googleSheets.js` read through `googleConnection.getAuthorizedClient()`. The UI does not reflect that:

- `frontend/admin/settings.html` renders **two** Connect buttons (`#googleCalendarConnectBtn`, `#googleSheetsConnectBtn`) and **two** Disconnect buttons, all operating on the same stored account. Two different entry points imply two connections.
- Both Google panels are collapsible cards that start **collapsed** (`class="settings-card is-collapsed"`, body `inert`), so the only way to connect an account is to expand one of them first.
- Each panel repeats the same story in prose: a panel subtitle, a cross-link notice about the shared OAuth client, two "Shared with …" field hints, and a granted-scopes string. On a page that is five collapsed cards, this is the majority of the visible text in the Google sections.
- The stored refresh token is **plaintext** in MongoDB (`GoogleCalendarCredential.refreshToken: { type: String, required: true }`).

After this change:

- **One** Connect / Reconnect / Disconnect control exists, in the System settings page header, always visible without expanding a card. One consent screen authorizes Calendar + Sheets + email; both services then resolve the same account.
- Each Google panel keeps its toggle, its per-service connection status, its OAuth client fields, and its Validate / Save / Clear actions — with the redundant prose removed.
- The refresh token is encrypted at rest with the project's existing AES-256-GCM envelope, with a one-off migration for existing installs.

---

## 2. Interview decisions (locked)

| # | Topic | Decision |
|---|---|---|
| D1 | Placement | The single control lives **in the page header** of System settings: right-aligned beside `<h1>System settings</h1>`. Not in a new panel, not inside a card. |
| D2 | Semantics | One Connect authorizes both services; both are bound to the same Google account. |
| D3 | Per-card buttons | **Removed.** Neither Google card renders Connect or Disconnect any more. |
| D4 | Header control form | **Inline, always visible.** Status line + actions in the header. No modal, no popover, no expandable detail. |
| D5 | Status display | Header shows the account email; each Google card keeps its own per-service connection status line. |
| D6 | Card content kept | Per-service status line, enable/disable toggle, OAuth Client ID / Client secret fields, Validate / Save / Clear, credential validation status and error line. |
| D7 | Card content removed | Panel subtitles, cross-link notice ("Uses the same Google OAuth client…"), "Open Google … settings" links, per-field "Shared with …" hints, and the read-only account + granted-scopes block. |
| D8 | Account email location | **Header only.** The in-card `Google account` block (email + scopes) is deleted from both panels. |
| D9 | Replacement text | **Nothing** takes the place of the removed notice. No "Managed by the Google account above" line. |
| D10 | Page deck | The page-level sentence "Manage authentication, email, Google integrations, and security for EDTSP." is removed for the same reason. |
| D11 | Disconnect | **One** button acting on both services, behind `window.EDTSP.confirmDestructive`, with copy that names both consequences. |
| D12 | Partial grant | If Google grants only one service's scope, the account stays connected. Header shows the email plus a warning naming the missing service; the working service keeps working; Reconnect re-runs consent. |
| D13 | Account switch | Clicking Reconnect while an account is connected asks for confirmation first, stating that both services will switch to whichever account is chosen next. |
| D14 | Env-managed token | `source: "environment"` renders read-only: "Connected as … (managed by the server)", Connect and Disconnect hidden, short note that the server variable owns the connection. |
| D15 | Toggle ON with no account | **No automatic consent redirect.** The service is enabled and a message points at the header control ("No Google account connected"). |
| D16 | Backend routes | **Reuse** `/api/integrations/google-calendar/{status,connect,disconnect}`. No new namespace, no route migration; only the response gains two fields. |
| D17 | Page coverage | System settings only. Dashboard and cow-maintenance indicators are untouched. |
| D18 | Token encryption | **Yes**, AES-256-GCM via `backend/lib/credentialCrypto.js`. |
| D19 | Connection history | **No.** No version rows, no audit of account switches beyond the existing integration audit writes. |
| D20 | OAuth key management | **Out of scope.** Fields, validation, `saveOverride` / `clearOverride`, and their UI stay exactly as they are. |
| D21 | Legacy plaintext token | One-off **migration script** encrypts existing tokens in place; no reconnect needed and no plaintext fallback. |
| D22 | Missing encryption key | Connect and Disconnect are **blocked** with a clear server-configuration error; never fall back to plaintext. Status stays visible and the actions are disabled. |
| D23 | Verification | Offline `node --test` cases for encryption and status, plus `node --check` on changed front-end JS. Real Google consent and Atlas writes reported as manual checks. |

---

## 3. Current-state audit (do not rebuild)

| Area | Fact |
|---|---|
| Shared credential | `backend/models/GoogleCalendarCredential.js` — one document keyed by `provider: "google"` (unique). Model name is historical. |
| Shared OAuth client | `googleConnection.getOAuthClient()` resolves `clientId` / `clientSecret` from the `google-calendar` card (`GOOGLE_CALENDAR_CLIENT_ID` / `_SECRET` or encrypted DB override). |
| Single seam | `getAuthorizedClient({ service })` is used by `backend/lib/googleCalendar.js` and `backend/lib/googleSheets.js`; both read the same stored token. |
| Scope gating | `backend/lib/integrations/googleScopes.js` → `SERVICE_SCOPES`, `SCOPES`, `hasServiceAccess()`. Consent requests `calendar.events`, `userinfo.email`, `drive.file`. |
| Service switches | `isServiceEnabled()` reads `googleCalendarEnabled` / `googleSheetsEnabled` from `SystemSettings`; independent by design. |
| Routes | `backend/routes/googleCalendarRoutes.js` mounted at `/api/integrations/google-calendar`: public `GET /callback`; `protect + adminOnly` on `GET /status`, `GET /connect`, `POST /disconnect`, `POST /sync`, `POST /import`. |
| Status shape | `googleCalendarController.getStatus` returns `{ success, ...calendar, calendar, sheets }`. Top-level `accountConnected`, `accountEmail`, `version`, `configured`, `needsReconnect` come from `getCalendarStatus`; `scopes` too. **`source` is not exposed** (it exists in `buildConnectionStatus` but is dropped by `getCalendarStatus` / `getSheetsStatus`). |
| Concurrency | `backend/lib/versioning.js` (`__v`, `versionFilter`, `currentVersionOf`); `requireVersion` + `sendVersionConflict` in `backend/lib/settingsVersion.js`. Connect/disconnect send `version`; stale → `409 VERSION_CONFLICT`. |
| Signed state | `signState` / `verifyState` — JWT, 10 min, `purpose: "google-integration-oauth"`, `adminId`, `version`, `returnTo`. |
| Post-connect validation | `validateGoogleCardsAfterConnect` re-validates both cards and writes `IntegrationValidationStatus` + audit rows. It reads `readConnection().refreshToken` — **every token read must go through the decrypted path**. |
| Dead token handling | `isDeadCredentialError` → `forgetInvalidCredential` clears the token and returns `needsReconnect`. |
| Env token | `GOOGLE_CALENDAR_REFRESH_TOKEN` used when no DB token; disconnect returns `409 env_locked`. |
| Crypto | `backend/lib/credentialCrypto.js` — `parseMasterKey`, `encryptionConfigured`, `encryptFields(storageKey, fields, key)`, `decryptFields(storageKey, record, key)`; AES-256-GCM, 12-byte IV, key version 1, AAD `edtsp:integration:<storageKey>:v<n>`. |
| Master key access | `backend/lib/integrationCredentials.js` has an internal cached `masterKey()` but **exports only `encryptionConfigured`**, so `googleConnection.js` must use `parseMasterKey` from `credentialCrypto` (or `integrationCredentials` gains an export). |
| Settings API encryption flag | `GET /api/system-settings` already returns `encryptionConfigured`; the Google status endpoint does not. |
| Front-end wiring | `frontend/js/admin-settings.js`: `CALENDAR_API_URL`, `loadGoogleStatus()`, `renderGoogleStatus()`, `statusText()`, `startGoogleConnect(service)`, `disconnectGoogleAccount(button, service)`, `renderGoogleToken(card)`, `handleGoogleReturn()`. Lookups and handlers are id/`data-*` based. |
| Page header | `.page__head` is already `display:flex; justify-content:space-between; align-items:flex-start; gap:24px` in the redesign cascade (`portal.css` ~4104), and collapses to a column ≤~640px. |
| Current settings markup | `settings.html` ~287 page head; Calendar panel ~635–848; Sheets panel ~854–1050; page deck ~290; Calendar `#googleCalendarStatus` ~686; buttons ~693–707; notice ~713–721; token block ~723–732; field hints ~762, ~806; Sheets mirrors. |
| Existing tests | `backend/tests/settingsConcurrencyOffline.test.js` asserts disconnect `$unset`s `refreshToken` and that results never contain it. Both assertions must be updated, not weakened: the token must still never appear, and the unset must now cover the encrypted fields. |

---

## 4. Goals / non-goals

**Goals**
1. Exactly one Connect / Reconnect / Disconnect control in System settings, visible without expanding a card.
2. One consent flow that authorizes Calendar, Sheets and email; both services then use that account.
3. Clear per-service connection state in each panel, and clear account-level state in the header.
4. Remove the redundant explanatory prose from the two Google panels without changing any behaviour, id, toggle, credential control, or layout relationship.
5. Refresh token encrypted at rest, existing installs migrated without a reconnect.
6. No plaintext token path anywhere once shipped.

**Non-goals**
- Connection history / versioning (`activeVersion`, `GoogleConnectionVersion`).
- Deduplicating or relocating OAuth client ID/secret fields (D20).
- Changing credential validation, `saveOverride`, `clearOverride`, or their copy.
- New `/api/integrations/google/*` namespace.
- Dashboard / cow-maintenance UI changes.
- Remote grant revocation at Google on disconnect (keep local unlink only).
- Merging the Google **login** client (`google-auth`, `GOOGLE_CLIENT_ID`) with the integration client.

---

## 5. Target design

### 5.1 Structure

```
frontend/admin/settings.html
  header.page__head
    div                      → h1 "System settings" (deck removed)
    div#googleAccountControl → label + status + warning/notice + actions   ← NEW
  div.grid
    Authentication  (unchanged)
    Email           (unchanged)
    #google-calendar-settings  → h2, toggle, [status line], credentials (no notice, no token block, no hints)
    #google-sheets-settings    → same shape
    Security        (unchanged)
  #integrationEncryptionNotice (keep)
  #settingsMessage             (keep)
```

Backend: no new route. `GET /status` gains `source` and `encryptionConfigured`; `GET /connect` and `POST /disconnect` gain an encryption precondition.

### 5.2 Header markup

Inserted as the second child of `header.page__head` in `frontend/admin/settings.html` (~line 287):

```html
<header class="page__head settings-page__head">
  <div>
    <h1>System settings</h1>
  </div>

  <div class="google-account" id="googleAccountControl">
    <div class="google-account__meta">
      <span class="google-account__label">Google account</span>
      <p class="google-account__status" id="googleAccountStatus" role="status" aria-live="polite">
        Checking the Google connection…
      </p>
      <p class="google-account__warning" id="googleAccountWarning" role="status" hidden></p>
      <p class="google-account__notice" id="googleAccountNotice" hidden></p>
    </div>

    <div class="google-account__actions">
      <button class="btn btn--primary btn--sm" id="googleAccountConnectBtn" type="button" hidden>
        Connect Google account
      </button>
      <button class="btn btn--ghost btn--sm" id="googleAccountDisconnectBtn" type="button" hidden>
        Disconnect
      </button>
    </div>
  </div>
</header>
```

- `#googleAccountConnectBtn` carries the Reconnect semantics — one button, label changes. No third button.
- No `data-action` attribute on either button: `updateCardControls()` disables every `[data-action]` element during credential requests, and these are not credential actions.
- Because the page header is `<h1>`-centered by its flex rules, the control right-aligns on desktop and stacks under the title below ~640px (existing `.page__head` media rules). No structural change to the grid.

### 5.3 Header states

| Condition | `#googleAccountStatus` | Warning / notice | Connect btn | Disconnect btn |
|---|---|---|---|---|
| Status not yet loaded | "Checking the Google connection…" | hidden | hidden | hidden |
| `configured === false` (no client id/secret/redirect URI) | "Google isn't configured on the server." | hidden | hidden | hidden |
| Status request failed | "Google connection status is unavailable." | hidden | hidden | hidden |
| Configured, no account | "No Google account connected." | hidden | **Connect Google account** | hidden |
| Connected, both services authorized | "Connected as name@example.com" | hidden | **Reconnect** | visible |
| Connected, one service scope missing | "Connected as name@example.com" | warning: "Google Sheets access is missing." (named per service, joined with " and " if both) | **Reconnect** | visible |
| Connected, `needsReconnect` | "The saved Google connection expired or was revoked. Reconnect to resume." | hidden | **Reconnect** | hidden |
| Connected, `source === "environment"` | "Connected as name@example.com (managed by the server)" | notice: "This connection comes from the server's `GOOGLE_CALENDAR_REFRESH_TOKEN`. Remove it on the server to disconnect." | hidden | hidden |
| `encryptionConfigured === false` (any connected/unconnected state) | state text above unchanged | notice: "Connecting a Google account is disabled until server encryption is configured." | **disabled** | **disabled** |
| Request in flight | unchanged | unchanged | "Opening Google…" disabled | disabled |

Copy rules:
- Status strings are single sentences, no trailing explanation.
- The warning only names services (`Google Calendar access is missing.` / `Google Sheets access is missing.` / both joined with "and").
- `#googleAccountWarning` is not shown when `needsReconnect` is true (the status line already explains it).
- Header must never print `scopes`, client ids, or tokens.

### 5.4 Card cleanup — exact removals

In **both** `#google-calendar-settings` and `#google-sheets-settings`:

1. **Panel subtitle** — delete the `<p class="panel__sub">…</p>` inside `.settings-card__identity`. The `h2` and the toggle/chevron cluster stay.
2. **Connection block** — inside `<div class="settings-card__connection">`, delete the `<div class="integration-actions">…</div>` holding the Connect and Disconnect buttons. Keep the wrapper and the `<p class="integration-status settings-panel__status" id="googleCalendarStatus|googleSheetsStatus" role="status">` line: the wrapper supplies `padding: 12px 0 14px` and the status line is required by D5.
3. **Cross-link notice** — delete the whole `<div class="settings-panel__notice">…</div>` (the "Uses the same Google OAuth client and connected account as …" paragraph plus the `Open Google … settings` link).
4. **Account block** — delete `<div class="integration-token" data-token>…</div>` (label "Google account", `[data-token-account]`, `[data-token-scopes]`) from `data-credentials`.
5. **Field hints** — delete both `<p class="field-note integration-field__help" id="integration-google-…-help">Shared with …</p>` paragraphs and remove their `aria-describedby="…-help"` attributes from the Client ID and Client secret inputs. The inputs keep `id`, `name`, `type`, placeholders, `autocomplete`, `spellcheck`, `data-secret-input`, and the labels keep their `source-badge` spans.
6. **Placeholder copy stays** ("Enter a new client ID" / "Enter a new client secret") — those are field labels, not prose.

Kept verbatim: `h2`, `id` / `data-integration` / `aria-labelledby`, the toggle, the chevron button and collapse behaviour, `data-credentials`, fields, `Validate` / `Save` / `Clear saved key` buttons, `data-status` (including its "Not validated yet." placeholder and JS-written state text), `data-error`.

### 5.5 Page deck

Delete the `<p class="page__deck">Manage authentication, email, Google integrations, and security for EDTSP.</p>` under the `h1`. Nothing replaces it; `.page__head` keeps its border-bottom, padding, and margin, so the page rhythm is unchanged.

### 5.6 CSS

Add one block to the redesign cascade in `frontend/css/portal.css` (near the Settings section ~5325–5400). No existing rule is modified, so layout elsewhere is untouched:

```css
/* ---------- Google account control (page header) ---------- */
.google-account {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 10px 14px;
  min-width: 0;
}

.google-account__meta {
  display: grid;
  gap: 2px;
  min-width: 0;
  text-align: right;
}

.google-account__label {
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}

.google-account__status,
.google-account__warning,
.google-account__notice {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.google-account__warning { color: #a4262c; }

.google-account__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-width: 640px) {
  .google-account,
  .google-account__actions { width: 100%; }
  .google-account__meta { text-align: left; }
}
```

- `align-items: flex-end` on `.google-account` aligns the buttons with the baseline of the status text; `.page__head` already sets `align-items: flex-start` for the title block, which is unaffected.
- Buttons reuse `.btn .btn--sm`; no new button styles.
- `.settings-panel__notice` and `.integration-token` rules stay in the stylesheet: other panels/pages still use the notice pattern, and removing rules is unnecessary churn.
- After the notice is deleted, `.integration-credentials` still owns its own dashed top border and 14px top padding (`portal.css` 2553), so the visual divider between the status line and the fields is preserved. The `.settings-panel__notice + .integration-credentials` margin override simply stops matching.

### 5.7 Accessibility

- `#googleAccountStatus` uses `role="status"` + `aria-live="polite"`; `#googleAccountWarning` does the same; `#googleAccountNotice` is plain text.
- Button labels are the visible text: "Connect Google account", "Reconnect", "Disconnect". When the connect button reads "Reconnect", add `aria-label="Reconnect Google account"` so screen-reader output is unambiguous.
- Disabled buttons use the real `disabled` attribute (not `aria-disabled` only) so keyboard users cannot trigger a blocked request.
- Focus order: `<h1>` → header control → grid. It is the first interactive element on the page.
- Removing the in-card account block removes `data-token-account` / `data-token-scopes` text nodes only; nothing has `aria-describedby` pointing at them, so no dangling references.
- Collapsed cards stay `inert`; the header control is the only always-reachable Google action.

---

## 6. Front-end behaviour (`frontend/js/admin-settings.js`)

### 6.1 Element lookups

Remove: `googleCalendarConnectBtn`, `googleCalendarDisconnectBtn`, `googleSheetsConnectBtn`, `googleSheetsDisconnectBtn`.
Add: `googleAccountControl`, `googleAccountStatus`, `googleAccountWarning`, `googleAccountNotice`, `googleAccountConnectBtn`, `googleAccountDisconnectBtn`.

### 6.2 `renderGoogleStatus()` → `renderGoogleAccount()` + per-service status

- Keep the per-service status rendering. `statusText(label, status)` keeps its existing branches: not configured, `needsReconnect`, connected (email), connected-without-scope, no account. Called for `googleStatus.calendar` and `googleStatus.sheets` as today.
- Delete the four button-visibility blocks and both `renderGoogleToken(...)` calls.
- Add `renderGoogleAccount(googleStatus)` implementing §5.3:
  - `configured`, `accountConnected`, `accountEmail`, `needsReconnect`, `source`, `encryptionConfigured`.
  - Warning derived from `calendar.authorized` / `sheets.authorized` when `accountConnected` is true and `needsReconnect` is false.
  - Buttons: hidden when unconfigured / failed / env-managed; disabled when `encryptionConfigured === false`; Disconnect hidden unless `accountConnected && !needsReconnect && source !== "environment"`.
- `loadGoogleStatus()` keeps its single `GET ${CALENDAR_API_URL}/status` call and its failure branch; the failure branch now hides the header buttons and sets the header status to the unavailable text instead of the old per-card button hides.

### 6.3 Connect / reconnect

`startGoogleConnect()` takes no service argument and operates on `#googleAccountConnectBtn`:

1. If `googleStatus?.accountConnected`, first `await window.EDTSP.confirmDestructive({ title: "Switch Google account?", message: "Both Calendar and Sheets will use whichever Google account you choose next.", action: "Continue" })`. Abort if declined. First-time connect skips the dialog.
2. Set `disabled = true`, text "Opening Google…".
3. `GET ${CALENDAR_API_URL}/connect?version=<googleStatus.version>&returnTo=<current URL minus hash/search>` with the bearer token.
4. On `authUrl`, `window.location.href = authUrl`. On failure, restore label/disabled and `showMessage(error.message, true)`.
5. Handle `503` `encryption_not_configured` by setting `encryptionConfigured = false`, re-rendering the control, and showing the server message — no navigation.

`handleGoogleReturn()` is unchanged (it already cleans `google` / `calendar` query params and shows the banner).

### 6.4 Disconnect

- Delete `DISCONNECT_MESSAGES` and the per-service argument.
- One handler on `#googleAccountDisconnectBtn`:
  - Confirm: title "Disconnect Google account?", message "Calendar events and Sheets exports will stop immediately, and both services will need this account reconnected.", action "Disconnect".
  - `POST ${CALENDAR_API_URL}/disconnect` with JSON `{ version }` (keep the existing `Blob` body form so Express parses it).
  - On success: `showMessage(data.message)` and `await loadGoogleStatus()`.
  - On `409 VERSION_CONFLICT`: show the server message and reload status.
  - On `409 env_locked`: show the server message and reload status.
  - On `503 encryption_not_configured`: set `encryptionConfigured = false`, re-render, show the message.
  - Restore the button in `finally`.

### 6.5 Toggle behaviour

- Keep `saveSettings("calendar" | "sheets")` after each toggle.
- Replace the auto-connect branch (currently `await startGoogleConnect(connectService)` at the end of `saveSettings`, ~line 340–350) with:
  - If the just-enabled service needs an account and `!googleStatus?.accountConnected`, do **not** redirect. `showMessage("No Google account connected. Use Connect Google account in the page header.")`.
  - If the account is connected but that service lacks its scope, `showMessage` names the service and points at Reconnect. Do not auto-redirect.
- Toggles remain independent and independent of `accountConnected`.

### 6.6 Removed code

- `renderGoogleToken()` and its two calls (no `data-token-*` nodes remain).
- Per-card connect/disconnect listeners and lookups.
- Per-service disconnect copy map.

---

## 7. Backend contract (no new routes)

### 7.1 `GET /api/integrations/google-calendar/status`

Add two fields to the existing response, keeping every current key for `admin-dashboard.js` / `admin-cow.js`:

| Field | Source | Purpose |
|---|---|---|
| `source` | `connection.source` from `buildConnectionStatus` | `"database"` / `"environment"` / `""` — lets the header render the read-only env state. Add it to `getCalendarStatus()` and `getSheetsStatus()` return objects. |
| `encryptionConfigured` | `encryptionConfigured()` from `backend/lib/integrationCredentials.js` | Lets the header disable Connect/Disconnect before a request fails. |

Unchanged, and used by the header: `configured`, `accountConnected`, `accountEmail`, `version`, `calendar`, `sheets`, and per-service `enabled`, `authorized`, `connected`, `needsReconnect`, `reconnectReason`, `scopes`.

`accountConnected` (not the top-level `connected`, which is Calendar-scope-specific) is the account-level truth. `accountEmail` is populated whenever the account is connected, even if a scope is missing.

### 7.2 `GET /connect`

Keep `requireVersion`, the version conflict check, `safeReturnTo`, `signState`, and `buildAuthUrl` (both services' scopes, `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`).

Add, before building the URL:

```js
if (!encryptionConfigured()) {
  return res.status(503).json({ success: false, code: "encryption_not_configured",
    message: "Google account connections are disabled until the server has a 32-byte INTEGRATION_ENCRYPTION_KEY." });
}
```

### 7.3 `POST /disconnect`

Same encryption precondition, `409 env_locked` when `source === "environment"`, `409 VERSION_CONFLICT` via the existing path, and the existing success message ("Google account disconnected from x@y.com. Calendar and Sheets will stop using it."). No token material in the response.

### 7.4 `GET /callback`

Unchanged except that the persisted token is now encrypted (§8). Failure behaviour stays as today: invalid state / `access_denied` / missing code / missing `refresh_token` / exchange failure all leave the stored connection untouched.

### 7.5 Access control

Unchanged: `protect + adminOnly` on status/connect/disconnect; the callback is public and trusts only the signed state.

---

## 8. Refresh token encryption

### 8.1 Model (`backend/models/GoogleCalendarCredential.js`)

```js
refreshToken: { type: String, required: false, select: false },  // legacy only; never written again
refreshTokenCiphertext: String,
refreshTokenIv: String,
refreshTokenAuthTag: String,
tokenKeyVersion: { type: Number, default: 1 },
```

- `required: false` because encrypted records have no plaintext field, and the migration removes it.
- `select: false` so ordinary reads (`.lean()` without an explicit select) can never accidentally log or return it. Only the migration script selects it with `.select("+refreshToken")`.
- No new collection, no rename, no index change. `provider` stays unique.

### 8.2 Envelope

- Use `credentialCrypto.encryptFields("google-account", { refreshToken }, masterKey)`.
- AAD namespace **`google-account`** — deliberately not `google-oauth`: clearing the `google-calendar` card deletes `IntegrationCredential` rows for `google-oauth` / `google-calendar`, and the token must not live there or be affected by it. Because the AAD namespace is just a string, `IntegrationCredential`'s enum needs no change.
- Map `ciphertext → refreshTokenCiphertext`, `iv → refreshTokenIv`, `authTag → refreshTokenAuthTag`, `keyVersion → tokenKeyVersion`.
- Master key: `parseMasterKey(process.env.INTEGRATION_ENCRYPTION_KEY)` via a small cached helper inside `googleConnection.js` (mirroring `integrationCredentials.masterKey`), or add `masterKey` to `integrationCredentials`' exports and import it. Do not duplicate the parsing rules.

### 8.3 Read path

`readConnection()` becomes the only place that opens the envelope:

```
credential = findOne({ provider: "google" }).lean()
if (credential has ciphertext + iv + authTag):
    refreshToken = decryptFields("google-account", credential, key).refreshToken
    source = "database"
else if (credential has plaintext refreshToken):
    // never use plaintext once this ships
    log warning naming backend/scripts/migrateGoogleTokenEncryption.js
    refreshToken = ""; source = ""; legacyMigrationRequired = true
else if (env GOOGLE_CALENDAR_REFRESH_TOKEN):
    refreshToken = env value; source = "environment"
else:
    refreshToken = ""; source = ""
```

- Decryption failure (`unreadable_credential`, wrong/missing key) sets `unreadable: true` and no `refreshToken`.
- `getConnectionStatus()`: if `unreadable`, return `connected: false`, `needsReconnect: true`, reason "The saved Google connection could not be read. Reconnect the Google account."
- `getAuthorizedClient({ service })`: if `unreadable`, throw `integrationError(..., "needs_reconnect")` so the existing Calendar/Sheets controllers keep returning `409` with a usable message. If only a plaintext legacy token exists, throw `not_connected` with the current "Connect a Google account in System settings." message.
- Consumers that used `readConnection().refreshToken` (notably `validateGoogleCardsAfterConnect`) automatically receive the decrypted value — no call-site changes.

### 8.4 Write path

`exchangeCode(code, version)`:

- Keep the version precondition and the `getToken` / `refresh_token` / userinfo steps.
- Replace the plaintext `$set` with:

```js
const sealed = encryptFields("google-account", { refreshToken: tokens.refresh_token }, masterKey());
$set: {
  refreshTokenCiphertext: sealed.ciphertext,
  refreshTokenIv: sealed.iv,
  refreshTokenAuthTag: sealed.authTag,
  tokenKeyVersion: sealed.keyVersion,
  scopes: grantedScopes,
  accountEmail,
  connectedAt: new Date(),
},
$unset: { refreshToken: 1 },
$inc: { __v: 1 }
```

- If `encryptionConfigured()` is false, throw `IntegrationCryptoError("encryption_not_configured")` **before** exchanging the code, so a denied key never burns an authorization code or half-writes a record.

`forgetInvalidCredential()` and `disconnect()`: `$unset` `refreshTokenCiphertext`, `refreshTokenIv`, `refreshTokenAuthTag`, `tokenKeyVersion` alongside the existing metadata fields, and keep `$inc: { __v: 1 }`. They must not attempt decryption.

### 8.5 Migration script

`backend/scripts/migrateGoogleTokenEncryption.js`, run from `backend/`:

```
node scripts/migrateGoogleTokenEncryption.js [--dry-run]
```

Behaviour:

1. Resolve the master key with `parseMasterKey`; on missing/malformed key, print the configuration error and `process.exit(1)` — never migrate to plaintext.
2. Load the single `provider: "google"` document with `.select("+refreshToken")`.
3. If there is no document, or it already has `refreshTokenCiphertext`, print `nothing to migrate` and exit `0`.
4. If there is a plaintext `refreshToken`: encrypt it, then **verify** by decrypting the result and comparing to the original. Abort without writing on mismatch.
5. Write with `updateOne({ _id, __v }, { $set: {…encrypted…}, $unset: { refreshToken: 1 } })` — no `$inc` on `__v`, so open admin tabs are not invalidated by a schema-only migration. A version mismatch means a concurrent connect happened; abort and report.
6. `--dry-run` performs steps 2–4 and prints what it would do without writing.
7. Log counts and ids only — never the token, ciphertext, IV, or auth tag.
8. Re-running is a no-op.

Deploy order (documented in `README.md`):

1. Set `INTEGRATION_ENCRYPTION_KEY` (32 bytes, base64 or 64 hex).
2. Deploy the code change.
3. Run the migration immediately. Until it runs, the connection reports as disconnected (plaintext is never read) — a short, visible gap, not a security gap.
4. Verify the status endpoint shows the account email and no `refreshToken` field exists in the document.

### 8.6 Missing key at runtime

- Status still renders from database metadata **without** verifying the token (no key = no decryption), and reports `encryptionConfigured: false`.
- `GET /connect` and `POST /disconnect` return `503 encryption_not_configured` with the message from §7.2.
- The header disables both buttons and shows the notice from §5.3.
- The existing `#integrationEncryptionNotice` block stays for credential saving; its copy does not need to change, but it already names `INTEGRATION_ENCRYPTION_KEY` and the restart step.
- Never fall back to plaintext under any condition.

---

## 9. Error and edge-case matrix

| Situation | Expected behaviour |
|---|---|
| Admin cancels consent (`access_denied`) | Redirect with "Google access was cancelled."; stored connection untouched. |
| State expired (>10 min) or tampered | 400 result page; no writes; header unchanged. |
| Concurrent admin connected first | `409 VERSION_CONFLICT`; nothing overwritten; UI shows the message and reloads status. |
| Code exchange fails / code reused | "Google could not be connected. Please try again."; no writes. |
| Google omits `refresh_token` | "Google did not return a refresh token. Reconnect and allow offline access."; no writes. |
| Only Calendar scope granted | Account connected; header warns Sheets access is missing; Sheets export returns its existing `missing_scope` message; Calendar works. |
| Only Sheets scope granted | Mirror of the above. |
| Token revoked between loads | Status flips to `needsReconnect`, token is unset, header shows Reconnect, Cards show the existing reconnect guidance. |
| Wrong/rotated encryption key | `unreadable_credential` on decrypt → `needsReconnect` with the "could not be read" reason; header offers Reconnect only. |
| Legacy plaintext token present | Never used; log warning names the migration script; connection reports as disconnected until the script runs. |
| Env token present | Header read-only, buttons hidden; direct API disconnect still returns `409 env_locked`. |
| Encryption key missing | Status visible, both buttons disabled with the notice; connect/disconnect return `503`. |
| Toggle ON, no account | Service enabled, message points at the header control, no redirect. |
| Toggle ON, account connected, scope missing | Service enabled, message names the missing service and points at Reconnect. |
| Two tabs, one switches account | Second tab sends a stale `version` → 409; it reloads status on the next action. |
| Sheets export in flight during account switch | Export resolved a client at start; it may fail with `needs_reconnect`; no partial credential state. |
| Client ID/secret cleared while connected | Unchanged behaviour: clearing `google-calendar` credentials does not touch the stored Google account token (separate documents). |

---

## 10. Acceptance criteria

- **AC-1** System settings shows exactly one Google Connect/Disconnect control, in the page header, visible with all cards collapsed.
- **AC-2** No Connect or Disconnect button remains inside `#google-calendar-settings` or `#google-sheets-settings`.
- **AC-3** One Connect action opens one consent screen requesting Calendar + Sheets + email scopes; on success both services report authorized and both use that account.
- **AC-4** Header states match §5.3 for: unconfigured, unconnected, connected, partial grant, revoked, env-managed, encryption-disabled, request failure.
- **AC-5** Each Google panel still shows its own connection status, toggle, client fields, Validate/Save/Clear, and validation status; all ids and `data-*` hooks used by `admin-settings.js` still exist.
- **AC-6** The panel subtitles, cross-link notices and links, field "Shared with …" hints, account/scopes block, and page deck are gone; no replacement prose was added.
- **AC-7** Reconnect while connected asks for confirmation naming both services before leaving the page.
- **AC-8** Disconnect asks for confirmation naming Calendar and Sheets, and unlinks the account for both.
- **AC-9** The stored refresh token is only present as AES-256-GCM ciphertext (`refreshTokenCiphertext` + IV + auth tag + key version); the plaintext `refreshToken` field is absent after connect and after migration.
- **AC-10** `GET /status`, `GET /connect`, `POST /disconnect`, and the migration log contain no token, ciphertext, IV, or auth tag.
- **AC-11** The migration script converts an existing plaintext token in place, is idempotent, refuses to run without a key, and leaves `__v` unchanged.
- **AC-12** With no `INTEGRATION_ENCRYPTION_KEY`, connect/disconnect return 503, the header buttons are disabled, status is still readable, and no token is ever stored in plaintext.
- **AC-13** Toggle and credential-save behaviour are otherwise unchanged; enabling a service without an account does not auto-redirect.
- **AC-14** `admin-dashboard.js` and `admin-cow.js` continue to work against `/api/integrations/google-calendar/status` with the added fields.
- **AC-15** Non-admin → 403, unauthenticated → 401 on status/connect/disconnect.

---

## 11. Test plan

Framework: Node's built-in `node --test` (`cd backend && npm test`), following the offline/mocked style of `backend/tests/settingsConcurrencyOffline.test.js` (no network, no Atlas).

### 11.1 New — `backend/tests/googleTokenEncryption.test.js`

1. `encryptFields("google-account", { refreshToken }, key)` → `decryptFields` round-trips the same token.
2. `readConnection()` with an encrypted record returns the decrypted token and `source: "database"`.
3. `readConnection()` with only a plaintext `refreshToken` returns no token, `source: ""`, and flags legacy migration (mock `console.warn` and assert the script name appears).
4. Wrong key / corrupted envelope → `unreadable: true`, and `getConnectionStatus()` returns `needsReconnect: true`.
5. `exchangeCode()` writes `refreshTokenCiphertext`/`Iv`/`AuthTag`/`tokenKeyVersion`, `$unset`s `refreshToken`, and leaves no plaintext in the update object (mock the model writes and assert on the update payload).
6. `disconnect()` and the revoked path unset all four encrypted fields.
7. Serialized results from status/disconnect contain none of: `refreshToken`, `refreshTokenCiphertext`, `refreshTokenIv`, `refreshTokenAuthTag`.

### 11.2 Extended — `backend/tests/settingsConcurrencyOffline.test.js`

- Update the "Google disconnect erases token" case: `$unset` now covers the encrypted fields; the redaction assertion stays and must still pass.
- Keep the stale-version and signed-state cases as-is; they run before any provider call and must still reject.

### 11.3 Front-end syntax

```
node --check frontend/js/admin-settings.js
```

### 11.4 Manual / infrastructure-dependent (report, cannot run offline)

- Real Google consent round-trip (Calendar API + Sheets/Drive API + registered redirect URI): verify one consent grants both, email is displayed, and both services work.
- Atlas write/read of the encrypted document, including the migration script against a real document.
- Revocation from the Google account security page → next status load shows Reconnect.
- Env-token install (`GOOGLE_CALENDAR_REFRESH_TOKEN`, no DB record) → read-only header state.
- Header layout at 1440px, 1024px, and 390px, with all cards collapsed (not covered by tests).

---

## 12. File touch list

| File | Change |
|---|---|
| `frontend/admin/settings.html` | Add header control; remove page deck; remove per-card Connect/Disconnect, notices, token blocks, field hints, panel subtitles. |
| `frontend/js/admin-settings.js` | New header element lookups, `renderGoogleAccount()`, unified `startGoogleConnect()`, unified disconnect, remove `renderGoogleToken()` and per-service wiring, change the toggle auto-connect branch. |
| `frontend/css/portal.css` | Add the `.google-account*` block and its ≤640px rule. |
| `backend/models/GoogleCalendarCredential.js` | `refreshToken` optional + `select: false`; add the four encrypted fields. |
| `backend/lib/googleConnection.js` | Encrypt on connect, decrypt on read, unset on disconnect/revoke, `source` in status, encryption preconditions, legacy-token handling. |
| `backend/lib/googleCalendar.js` | Include `source` in `getCalendarStatus()`. |
| `backend/lib/googleSheets.js` | Include `source` in `getSheetsStatus()`. |
| `backend/controllers/googleCalendarController.js` | Add `encryptionConfigured` to the status response; 503 preconditions on connect/disconnect; keep legacy payload keys. |
| `backend/scripts/migrateGoogleTokenEncryption.js` | **New** — plaintext → encrypted migration, idempotent, `--dry-run`. |
| `backend/tests/googleTokenEncryption.test.js` | **New** — encryption, read path, write path, redaction. |
| `backend/tests/settingsConcurrencyOffline.test.js` | Update the disconnect `$unset` assertion. |
| `README.md` | Document the key requirement, the migration script, and the deploy order. |

---

## 13. Out of scope / follow-ups

- Connection version history and account-switch audit rows (`unified-google-account-spec.md` §5.3–5.4, dropped).
- Deduplicating or relocating the OAuth client fields, and any change to client key validation.
- A `/api/integrations/google/*` namespace.
- Dashboard and cow-maintenance connection indicators.
- Remote grant revocation at Google on disconnect.
- Merging the Google login OAuth client with the integration client.
- A TTL cache for status verification.
