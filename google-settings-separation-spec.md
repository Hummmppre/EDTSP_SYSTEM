# Google Settings Separation — Spec

**Status:** Draft, ready for review
**Requested:** "ask user questions, seperate the google calendar and google sheets sections in the system settings UI"
**Agreed scope (interview):** split the single "Integration settings" panel into two full-width sibling panels (Google Calendar, Google Sheets), fold panel headers across all settings panels, give Sheets its own Disconnect action, and move integration activity out of Settings into a new admin **Audit log** page linked from every admin sidebar.
**Short name:** `google-settings-separation`
**No code has been changed.** This file records the decisions only.

---

## 1. Problem and outcome

`frontend/admin/settings.html` currently groups two independent services inside one panel:

- `.grid.grid--split` → `section.panel` "Integration settings" (line 542) contains two cards:
  - `#integration-google-calendar` (line 552) — Connect, Disconnect, toggle, account block, shared OAuth fields, Test/Save/Clear, validation status.
  - `#integration-google-sheets` (line 720) — Connect, toggle, account block, shared OAuth fields, Test/Save/Clear, validation status. **No Disconnect.**
- A third full-width panel `#integrationAuditPanel` (line 1013) duplicates an activity table inside Settings.

The two services share one OAuth client pair and one Google account token, but the UI presents them as sub-rows of one panel, so:

- Sheets has no way to disconnect the account it depends on.
- The page heading "Integration settings" says nothing about which services are covered.
- The header row (`strong` + status) is repeated inside a panel that already has a heading.
- The activity table competes with the settings it describes.

After this change:

- Google Calendar and Google Sheets are two separate, full-width, directly linkable panels, each with its own heading, description, live connection status, and controls.
- Both panels disclose that the OAuth client and connected account are shared, and link to each other.
- Sheets gains a Disconnect button with a Sheets-first confirmation message.
- All five settings panels share one header pattern (heading, one-line description, controls), removing duplicated titles.
- Integration activity lives on its own admin page, reachable from every admin page's sidebar.

---

## 2. Current state (reference)

| File | What matters |
| --- | --- |
| `frontend/admin/settings.html` | 4 panels in `.grid.grid--split` (lines 287–1011) + audit panel (1013–1076) + `#settingsMessage` (1077) |
| `frontend/js/admin-settings.js` | Toggles, Google status/connect/disconnect, credential Test/Save/Clear, clear modal, **and** audit loading/rendering/pagination |
| `frontend/css/portal.css` | Base settings styles at 2431–2697; a later redesign cascade at 3481+ with `.panel__head`, `.panel__sub`, `.panel__head-actions`, `.text-link`, and Settings/integration overrides at 5066 |
| `frontend/css/auth.css` | Unrelated to this request (login/signup shell only) — not touched |
| Backend | `GET /api/system-settings`, `/api/system-settings/integrations/:card[/test]`, `/api/system-settings/integrations/audit?limit=20&before=` — **no changes needed** |

Facts the design must respect:

- `.grid--split` is two columns above 980px (`portal.css` 967, 2754, 4497 region) and one column at ≤980px.
- Each admin page repeats its own sidebar markup; there is no include/partial system and no build step.
- Sidebar nav search (`frontend/js/portal.js` 596–620) indexes `a.nav__link` only, so a new nav link becomes searchable automatically and page sections are not indexed.
- Every admin page marks its own nav link with `is-active`; Settings is not in the sidebar at all (only the user menu).
- `.panel__head` already supports `h2` + `.panel__sub` + `.panel__head-actions`/`.text-link`, as used on `frontend/admin/dashboard.html` (lines 400–410). Reuse this pattern rather than inventing a new one.
- `admin-settings.js` binds behavior by **id and `data-*` attributes**, never by class name:
  - `[data-integration]`, `[data-credentials]`, `[data-field]`, `[data-source]`, `[data-secret-input]`, `[data-status]`, `[data-error]`, `[data-action]`, `[data-toggle-visibility]`, `[data-token-account]`, `[data-token-scopes]`.
  - Ids: `googleAuthToggle`, `emailToggle`, `recaptchaToggle`, `googleCalendarToggle`, `googleSheetsToggle`, `googleCalendarStatus`, `googleSheetsStatus`, `googleCalendarConnectBtn`, `googleCalendarDisconnectBtn`, `googleSheetsConnectBtn`, `settingsMessage`, and the clear-modal ids.
- Two different status concepts exist and must not be merged:
  1. **Connection status** — `<p id="googleCalendarStatus" role="status">` / `#googleSheetsStatus`, written by `renderGoogleStatus()`.
  2. **Credential validation status** — `<p class="integration-status" data-status data-state="unverified">`, written by `renderStatus()`.
- The card-level ids `#integration-google-auth`, `#integration-google-calendar`, `#integration-google-sheets`, `#integration-brevo`, `#integration-recaptcha` are referenced nowhere outside `settings.html` (only in `integration-key-validation-spec.md`), so they can be renamed safely.

---

## 3. Decisions locked in the interview

| Topic | Decision |
| --- | --- |
| Meaning of "separate" | Two sibling `<section class="panel">` elements, each with its own heading and description. The "Integration settings" umbrella panel is deleted. |
| Shared OAuth fields | Client ID / client secret remain on **both** Google panels, as today (one shared `google-oauth` record behind them). |
| Sheets Disconnect | Added — Sheets gets its own Disconnect button acting on the shared account token. |
| Grid | Calendar and Sheets are full-width rows; Security is also full-width; Authentication and Email stay paired. |
| Panel headings | `Google Calendar` and `Google Sheets`, matching the current card titles. |
| Security placement | Auth + Email share row 1; Calendar, Sheets, and Security each take a full-width row in that order. |
| Shared disclosure | A short notice in **both** panels, each linking to the other panel. |
| Panel intro | Static one-line description **plus** the live connection status underneath. |
| Header structure | Fold into the panel head: service name as `h2`, description, status, and controls (Connect, Disconnect, toggle) on the right. |
| Consistency | Apply the folded-header treatment to **every** settings panel, not just the two Google panels. |
| Provider titles on other panels | Keep the category heading and add a compact provider row in the body naming the provider and holding its toggle/controls. |
| Toggle labeling | No change: no new visible label, no new aria text, no markup change to the switches themselves. |
| Shared-field hints | Keep the existing per-field "Shared with Google Sheets / Google Calendar." helper text alongside the panel notice. |
| Clear credentials | "Clear saved key" stays on both Google panels; each dialog states both services lose the saved pair. |
| Account block | Duplicated in both panels (account email + per-service granted scopes). |
| Sibling refresh | After a save/clear, only the panel acted on updates. No new cross-panel refresh request. |
| Disconnect confirmation | Tailored per section: names that section's consequence first, then mentions the other. |
| JS scope | Minimal additive JS: new Sheets button id + one listener reusing the existing disconnect routine. |
| Page copy | Update the page deck and add static descriptions to all panels. |
| Deep links | Add `#google-calendar-settings` and `#google-sheets-settings` panel ids; no new nav, no hash scroll behavior. |
| Mobile order | Unchanged: Authentication, Email, Google Calendar, Google Sheets, Security. |
| Audit placement | New admin page `frontend/admin/audit-log.html`, titled "Audit log". |
| Audit nav | New sidebar link below the last nav link (after "Cow maintenance"), added to **every** admin page. |
| Settings → audit pointer | None. The audit panel is removed with nothing in its place. |
| Audit page shape | Always-open table, same columns and "Load more" pagination, no collapse toggle. |
| Audit JS | New `frontend/js/admin-audit-log.js`, loaded only by the new page. |
| Audit page shell | Full admin shell (sidebar, topbar, search, notifications, user menu, logout modal). |
| Cleanup | Delete the audit markup from Settings plus the now-unused audit JS and toggle handlers. |
| Verification | Markup + CSS review, confirming JS ids and `data-*` attributes are unchanged. Not a browser pass. |

---

## 4. Target page structure (`frontend/admin/settings.html`)

Page order, top to bottom:

1. `header.page__head` — `h1` "System settings" + updated deck.
2. `div.grid.grid--split`:
   1. **Authentication settings** — half width (row 1, column 1)
   2. **Email settings** — half width (row 1, column 2)
   3. **Google Calendar** — full width, `id="google-calendar-settings"`
   4. **Google Sheets** — full width, `id="google-sheets-settings"`
   5. **Security settings** — full width
3. `#settingsMessage` live region (unchanged).
4. `footer.page__foot` (unchanged).

The `#integrationAuditPanel` section is removed entirely (moved to the Audit log page).

### 4.1 Panel headers

**Pattern A — provider is the panel subject (Google Calendar, Google Sheets):**

```html
<section class="panel panel--wide"
         id="google-calendar-settings"
         data-integration="google-calendar"
         aria-labelledby="google-calendar-title">
  <header class="panel__head settings-panel__head">
    <div>
      <h2 id="google-calendar-title">Google Calendar</h2>
      <p class="panel__sub">Create and update training events on the connected Google calendar.</p>
      <p class="settings-panel__status" id="googleCalendarStatus" role="status">
        Checking the Google Calendar connection…
      </p>
    </div>
    <div class="panel__head-actions settings-panel__controls">
      <button class="btn btn--ghost btn--sm" id="googleCalendarConnectBtn" type="button" hidden>Connect Google</button>
      <button class="btn btn--ghost btn--sm" id="googleCalendarDisconnectBtn" type="button" hidden>Disconnect</button>
      <label class="settings-switch">
        <input type="checkbox" id="googleCalendarToggle" />
        <span class="settings-slider"></span>
      </label>
    </div>
  </header>

  <div class="settings-panel__notice">
    <p>Uses the same Google OAuth client and connected account as Google Sheets. Saving or clearing credentials here affects both.</p>
    <a class="text-link" href="#google-sheets-settings">Open Google Sheets settings</a>
  </div>

  <div class="integration-credentials" data-credentials>
    … account block, fields, actions, validation status, error (unchanged internals) …
  </div>
</section>
```

Sheets mirrors this with `id="google-sheets-settings"`, `data-integration="google-sheets"`, `#googleSheetsStatus`, `#googleSheetsConnectBtn`, **new** `#googleSheetsDisconnectBtn`, `#googleSheetsToggle`, and a link to `#google-calendar-settings`.

**Pattern B — category panel with a provider row (Authentication, Email, Security):**

```html
<section class="panel" aria-labelledby="authentication-settings-title">
  <header class="panel__head">
    <div>
      <h2 id="authentication-settings-title">Authentication settings</h2>
      <p class="panel__sub">Control how people sign in to EDTSP.</p>
    </div>
  </header>

  <div class="settings-provider" id="integration-google-auth" data-integration="google-auth">
    <div class="settings-provider__body">
      <strong>Google Authentication</strong>
      <p>Allow trainees to sign in using their Google accounts.</p>
    </div>
    <div class="settings-provider__controls">
      <label class="settings-switch">
        <input type="checkbox" id="googleAuthToggle" />
        <span class="settings-slider"></span>
      </label>
    </div>
  </div>

  <div class="integration-credentials" data-credentials> … </div>
</section>
```

Same shape for Email (`#integration-brevo`, `#emailToggle`), and Security (`#integration-recaptcha`, `#recaptchaToggle`).

Because the toggle stays in the provider row for these three panels and moves into the head for the Google panels, the header pattern is uniform while the control position differs. **This asymmetry is intended** and follows the interview answers; both patterns share head padding, divider, and typography.

### 4.2 Content order inside each Google panel body

1. Shared notice + link (new).
2. `.integration-token` account block: "Google account" label, email/`Not connected`, granted scopes for **that** service.
3. `.integration-fields` — Client ID (with `Shared with …` badge + hint), Client secret (with Show/Hide and `Shared with …` hint).
4. `.integration-actions` — Test, Save, Clear saved key (unchanged behavior).
5. `.integration-status[data-status]` — credential validation result.
6. `.integration-error[data-error]` — request errors.

No `strong` service title and no duplicated description remain in the body.

---

## 5. Google Sheets Disconnect

- New markup: `<button class="btn btn--ghost btn--sm" id="googleSheetsDisconnectBtn" type="button" hidden>Disconnect</button>`, placed between `#googleSheetsConnectBtn` and `#googleSheetsToggle`, mirroring Calendar.
- **It must not carry `data-action`** — `updateCardControls()` disables every `[data-action]` element during credential requests, and connect/disconnect are not credential actions.
- Visibility: hidden unless `googleStatus.configured` **and** `googleStatus.accountConnected` — the same rule as Calendar. The `loadGoogleStatus()` failure branch must also hide it.
- Minimal JS change (`frontend/js/admin-settings.js`):
  1. Add the `googleSheetsDisconnectBtn` lookup next to the existing button lookups.
  2. Extract the body of the current inline Calendar disconnect handler into one local `async function disconnectGoogleAccount(button)`, operating on the passed button for label/`disabled` state and for choosing the confirmation copy.
  3. Attach it to both buttons with `event.currentTarget`.
  4. Keep `window.confirm` (no new modal), keep the existing `POST /api/calendar/disconnect` call, `showMessage(data.message)`, and `await loadGoogleStatus()`.
- Confirmation copy is chosen by the trigger button's id:

| Trigger | Copy |
| --- | --- |
| Calendar | "Disconnect this Google account? Calendar events stop immediately, and Sheets exports stop too, until an account is reconnected." |
| Sheets | "Disconnect this Google account? Sheets exports stop immediately, and calendar events stop too, until an account is reconnected." |

---

## 6. Shared-state communication

- Panel notice in both Google panels, as worded in §4.1, with an in-page link to the sibling panel id.
- Per-field hints are **kept**: "Shared with Google Sheets." on both Calendar fields; "Shared with Google Calendar." on both Sheets fields.
- Clear-credentials dialog copy is unchanged (it already states the shared client affects both cards).
- The Calendar panel's account block and the Sheets panel's account block both render, each with that service's scopes, because `renderGoogleToken()` already reads `googleStatus.calendar` / `googleStatus.sheets` separately.

### 6.1 Sibling refresh policy

- After a credential **save**, only the acted panel's metadata is refreshed (`applyMetadata(card, …)` as today).
- After a **clear**, the API response already contains metadata for both Google cards (`data.integrations`), and `performClear()` already applies all of them. Keep that — it is the same response, not a new cross-panel request.
- Do **not** add a fetch/refresh that updates the sibling panel after a save. The sibling catches up on page reload.
- Backend staleness ("Credentials changed since this check — validate again.") is unchanged.

---

## 7. CSS work (`frontend/css/portal.css`)

Add to the redesign cascade (Settings/integration block at ~5066, layout grids at ~4497), not to the older base block at 2431:

- `.panel--wide { grid-column: 1 / -1; }` — full-width rows inside `.grid--split`; harmless at ≤980px where the grid is one column.
- `.settings-panel__status` — small muted status line under `.panel__sub`; preserve `role="status"` behavior; keep existing tone handling for `[data-state]` untouched.
- `.settings-panel__controls` — flex, wrap, `align-items: center`, gap 12px (override `.panel__head-actions`' `align-items: baseline` for controls).
- `.settings-provider` — flex row, space-between, `align-items: center`, gap 18px, `padding: 12px 0 14px`, **no border** (the credentials block supplies the single divider; see §8.4).
- `.settings-provider__body strong` / `p` — reuse the existing typography (12.5px title, 11.5px muted description).
- `.settings-provider__controls` — flex, `flex: none`.
- `.settings-panel__notice` — muted 11.5px block, `padding: 12px 0 14px`, no border, wrapping text, 4px stack gap, link via existing `.text-link`.
- Remove the inline `style="display: flex; …"` currently on the Calendar and Sheets `.settings-option__side` (lines ~563 and ~731) in favor of classes.

Keep unchanged: `.integration-credentials`, `.integration-fields`, `.integration-field*`, `.source-badge`, `.integration-actions`, `.integration-status`, `.integration-error`, `.integration-token*`, `#integrationAudit*` rules (still used by the new page).

After the change, `.settings-option` / `.settings-option--integration` / `.settings-option__body` / `.settings-option__side` are unused on this page. `settings.html` is the only consumer in the repo, so removing those rules is safe cleanup — optional, not required.

---

## 8. Responsive and visual specification

Reuse the existing tokens and rules below; do not introduce new spacing numbers where a token already exists. Only the classes named in §7 are new.

### 8.1 Shared metrics

| Metric | Value | Source |
| --- | --- | --- |
| Page max width | 1400px, padding included | `.page` |
| Page padding | `28px 32px 48px` | `.page` |
| Page padding ≤1280 | inline 24px | `.page` |
| Page padding ≤900 | `22px 18px 40px` | `.page` |
| Page padding ≤480 | inline 14px | `.page` |
| Sidebar | 248px; 84px collapsed rail ≥1081px; off-canvas ≤1080px | `--sidebar-w`, `.shell.is-collapsed` |
| Grid gap / bottom margin | 20px / 24px | `.grid` (redesign cascade) |
| Grid columns | `repeat(2, minmax(0, 1fr))`, `align-items: start`; one column ≤980px | `.grid--split` |
| Panel padding | `20px 22px` | `.panel` |
| Panel padding ≤760 / ≤480 | 18px / 16px | `.panel` |
| Panel radius, border, shadow | 16px, 1px `--line`, `--shadow-card` | `.panel` |
| Head gap, padding-bottom, margin-bottom | 16px, 16px, 18px | `.panel__head` |
| Head actions gap | 12px | `.panel__head-actions` |
| Panel title | 16px/700, −0.02em, `--ink-2` | `.panel__head h2` |
| Panel description | 12.5px/1.45, `--muted`, 4px above | `.panel__sub` |
| Status line | 11.5px/1.5, 6px above, one reserved line | `.integration-status` + `.settings-panel__status` |
| Buttons | 40px min height, radius 10; small: 32px, padding-inline 11px, 11.5px, radius 8 | `.btn`, `.btn--sm` |
| Switch | 42px wide, 42×24 track, 44px minimum hit height | `.settings-switch`, `.settings-slider` |
| Credential block | dashed top rule, 14px padding-top, 12px gaps | `.integration-credentials` |
| Field gaps | 12px | `.integration-fields` |
| Account block | `10px 12px`, 8px gap, 10px radius | `.integration-token` |
| Source badge | 9.5px, `2px 7px`, pill | `.source-badge` |
| Body/status/error text | 11.5px/1.5 | `.integration-status`, `.integration-error` |
| Table | 12.5px, `min-width: 760px`, scroll wrapper | `.data-table`, `.table-wrap` |
| Table cells | 12px padding; head 10.5px uppercase | `.data-table th/td` |
| Empty state | 12px, 18px block padding, `--muted` | `.empty-state` |
| Inline link | 12px/600, `--maroon` | `.text-link` |

### 8.2 Panel widths per breakpoint

Widths assume the sidebar is expanded; the 84px collapsed rail adds 164px of content width at ≥1081px. "Inner" is the content box inside `.page` padding after subtracting the sidebar.

| Viewport | Grid | Inner width | Auth / Email column | Google + Security panels |
| --- | --- | --- | --- | --- |
| 1648+ | 2 columns | 1336px (capped) | 658px | 1336px |
| 1440 | 2 columns | 1128px | 554px | 1128px |
| 1280 | 2 columns | 984px | 482px | 984px |
| 1081 | 2 columns | 785px | 382px | 785px |
| 1080 | 2 columns (sidebar off-canvas) | 1032px | 506px | 1032px |
| 981 | 2 columns | 933px | 456px | 933px |
| 980 | 1 column | 932px | 932px | 932px |
| 900 | 1 column | 864px | 864px | 864px |
| 760 | 1 column | 724px | 724px | 724px |
| 480 | 1 column | 452px | 452px | 452px |
| 360 | 1 column | 332px | 332px | 332px |

Rules:

- `.panel--wide` only declares `grid-column: 1 / -1`. No new widths, no `max-width` on panels, no fixed heights.
- Nothing inside a panel gets a fixed width; `.integration-field__control input` already flexes (`flex: 1 1 auto; min-width: 0`).
- `.grid--split` keeps `align-items: start`, so Authentication and Email keep their natural heights and the shorter one leaves whitespace beneath. Do not stretch them to equal height.
- The jump from 785px (at 1081) to 1032px (at 1080) is expected: the sidebar becomes off-canvas and the grid stays two columns until 980px.

### 8.3 Head alignment

```
┌──────────────────────────────────────────────────────────────┐
│ Google Calendar                [Connect] [Disconnect]  ( o ) │
│ Create and update training events…                           │
│ Connected as ops@example.com.                                │
└──────────────────────────────────────────────────────────────┘
   left block (min-width: 0)          right controls (flex: none)
```

- Left block: `.settings-panel__head > div { min-width: 0; }` (class added on both Google panel heads) so a long description, account email, or scope list wraps instead of pushing the controls out of the panel. `h2` → 4px → `.panel__sub` → 6px → status.
- Right controls (`.settings-panel__controls`): `display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 12px; flex: none;`. Use `center`, not the inherited `baseline`, because the 44px switch is taller than the 32px buttons.
- Order is fixed: **Connect → Disconnect → toggle**. Buttons stay `.btn--ghost.btn--sm`; the switch is never shrunk.
- `.panel__head` `align-items: center` centers the whole controls group against the left block, so the switch sits on the optical middle of the title + description + status stack.
- Status line: `class="integration-status settings-panel__status"` so it inherits 11.5px muted type and state colors; `min-height: 17px` reserves one line so switching from "Checking…" to "Connected as …" does not shift the panel.
- ≤760px: `.panel__head` wraps (already `flex-wrap: wrap; align-items: flex-start`), controls take a full-width second row (`justify-content: flex-start; width: 100%; margin-top: 10px`). They stay in order and stay left-aligned.
- ≤480px: controls gap drops to 8px; buttons may wrap onto two rows; the switch keeps its 44px hit area.
- Pattern B panels (Authentication, Email, Security) keep `h2` + description across the full head width with no right-side group. Their provider row keeps `justify-content: space-between`, so the switch lands on the same right edge as the Google panels' controls — the toggle column stays visually straight down the page.

### 8.4 Vertical rhythm inside a panel

- The head's solid `1px` bottom rule is the only solid divider. In the body, only `.integration-credentials` draws a rule (its existing dashed `border-top`). No double hairlines.
- Pattern A: head → notice (`padding: 12px 0 14px`, no border) → credentials (dashed top, 14px padding-top).
- Pattern B: head → provider row (`padding: 12px 0 14px`, no border) → credentials.
- Inside `.integration-credentials` the grid gap of 12px is uniform: account block → fields → actions → status → error.
- `hidden` elements leave the grid flow entirely, so a hidden error or the arranged state does not add a phantom 12px gap.
- The last visible child sits flush with the 20px panel padding; no trailing margin-bottom is added.
- Notice stack: paragraph, then link, 4px apart. The link is inline text, not a button.

### 8.5 Breakpoint behavior

| Breakpoint | Changes | Must not change |
| --- | --- | --- |
| ≥1281px | Page padding 32px | Panel order; Google panels full width; head on one row |
| 1081–1280px | Page padding 24px | Same structure |
| ≤1080px | Sidebar off-canvas, content widens | Panel internals unchanged |
| ≤980px | `.grid--split` becomes one column; Authentication and Email stack full width | `.panel--wide` becomes inert; order stays Authentication → Email → Calendar → Sheets → Security |
| ≤900px | Page padding-inline 18px (block 22px) | — |
| ≤760px | Panel padding 18px; panel head wraps and controls move to a left-aligned second row; page head stacks | Button order, labels, and toggle position within the group |
| ≤640px | Topbar search collapses to an icon (shell behavior) | Settings content |
| ≤480px | Panel padding 16px, page padding-inline 14px; controls may wrap to two rows | No horizontal page scroll; status/notice text still wraps |

### 8.6 Audit log page visuals

- Same `.page` metrics and one full-width panel; no new layout rules.
- `.data-table` keeps `min-width: 760px`. When the inner width is below 760px (roughly under an 800px viewport), the table scrolls horizontally inside `.table-wrap`; the page itself never scrolls sideways.
- Cell padding 12px, uppercase 10.5px headings, hover row `--surface-2`, row dividers `--line`.
- The Result cell is plain text (`Success · ok`, `Failure · invalid_credentials`) — no colored badge, so failures stay legible without new tokens.
- The table has no sticky header and no fixed height; the page scrolls.

### 8.7 Rules

- Add no breakpoints: reuse the existing 1280 / 1100 / 1080 / 980 / 900 / 760 / 640 / 480 steps.
- No fixed heights on panels, heads, or status lines (the one-line status `min-height` is the only exception).
- No truncation: panel descriptions, shared notices, status text, and account emails wrap.
- No horizontal scrolling anywhere except the audit table wrapper.
- New CSS goes after the existing Settings/integration rules in the redesign cascade so it wins the cascade without `!important`.

## 9. New admin page: Audit log

### 9.1 Files

| File | Purpose |
| --- | --- |
| `frontend/admin/audit-log.html` (new) | Full admin shell + page head + full-width panel containing the activity table |
| `frontend/js/admin-audit-log.js` (new) | Audit fetch, render, pagination, retry, empty/error states, 401 handling |
| `frontend/admin/*.html` (9 existing pages) | Add the sidebar link |
| `frontend/admin/settings.html` | Remove the audit panel + audit markup |
| `frontend/js/admin-settings.js` | Remove audit state/functions/listeners + `refreshAuditIfLoaded()` calls |

### 9.2 Page content

- `<title>Audit log | EDTSP</title>`, same `theme-color`, `portal.css`, `admin.js`, `portal.js`, plus `admin-audit-log.js` (all `defer`).
- Shell copied from `settings.html`: sidebar, scrim, topbar (sidebar toggle, breadcrumb), portal search, notifications, profile icon, user menu, logout modal `#adminLogoutModal`.
- Breadcrumb: `Administration` → **Audit log**.
- Page head: `h1` "Audit log"; deck "Credential tests, saves, clears, and failures from the last 12 months."
- One full-width `section.panel#integrationAuditPanel` with `panel__head` (`h2` "Integration activity" + `panel__sub` "Who tested, saved, or cleared an integration credential, and what the provider returned.") and **no collapse control**.
- No filter controls, no search box, no CSV export (not requested).
- The table is the page's only content; no summary cards, counts, or charts.

### 9.3 Exact table markup

```html
<section class="panel" id="integrationAuditPanel" aria-labelledby="integrationAuditTitle">
  <header class="panel__head">
    <div>
      <h2 id="integrationAuditTitle">Integration activity</h2>
      <p class="panel__sub">
        Who tested, saved, or cleared an integration credential, and what the
        provider returned.
      </p>
    </div>
  </header>

  <div id="integrationAuditBody">
    <div class="table-wrap" id="integrationAuditTableWrap">
      <table class="data-table" aria-labelledby="integrationAuditTitle">
        <caption class="sr-only">
          Integration credential activity from the last 12 months
        </caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Integration</th>
            <th scope="col">Action</th>
            <th scope="col">Result</th>
            <th scope="col">Administrator</th>
            <th scope="col">IP</th>
          </tr>
        </thead>
        <tbody id="integrationAuditRows"></tbody>
      </table>
    </div>

    <p class="empty-state" id="integrationAuditLoading" role="status">
      Loading activity…
    </p>
    <p class="empty-state" id="integrationAuditEmpty" hidden>
      No integration activity yet.
    </p>
    <p class="integration-error" id="integrationAuditError" role="alert" hidden></p>

    <div class="integration-actions" id="integrationAuditActions" hidden>
      <button class="btn btn--ghost btn--sm" type="button" id="integrationAuditRetry" hidden>
        Retry
      </button>
      <button class="btn btn--ghost btn--sm" type="button" id="integrationAuditMore" hidden>
        Load more
      </button>
    </div>

    <p class="empty-state" id="integrationAuditEnd" hidden>
      End of activity from the last 12 months.
    </p>
  </div>
</section>
```

Notes:

- `.sr-only` already exists in `portal.css` (line 169); `caption` is for screen readers only and must not become a visible heading.
- `#integrationAuditBody` is kept purely as the stack wrapper: its existing rule (`display: grid; gap: 12px; padding-top: 14px;`) supplies the rhythm between the table, states, and actions. It is always visible; only its children are toggled.
- `#integrationAuditTableWrap` is new and exists so the table wrapper can be hidden with the `hidden` attribute when there are no rows; `.table-wrap` itself stays scrollable when rows exist.
- `#integrationAuditLoading` and `#integrationAuditEnd` are new; both reuse `.empty-state`. `Loading activity…` is visible only during the first load and ships **visible** in the markup so a slow API does not show an empty page.
- `#integrationAuditRetry` and `#integrationAuditMore` sit in one `.integration-actions` flex row. Both start `hidden`, and the row itself starts `hidden` with `id="integrationAuditActions"`; JS hides the row whenever neither button applies, so an empty row never leaves a 12px gap and trailing whitespace. The existing global `[hidden] { display: none !important; }` rule makes this work despite `display: flex`.
- The panel id, body, table body, empty, error, retry, and more ids are kept from the current Settings markup so the existing CSS (`#integrationAuditPanel`, `#integrationAuditBody`, `#integrationAuditMore`) applies unchanged. `#integrationAuditToggle` is the only audit id intentionally dropped.

### 9.4 Row markup and states

Row template (built with `textContent`, never `innerHTML`):

```html
<tr>
  <td>11/21/2026, 9:00:00 AM</td>
  <td>Google Calendar</td>
  <td>Tested</td>
  <td>Success · ok</td>
  <td>admin@example.com</td>
  <td>203.0.113.7</td>
</tr>
```

| Column | Source | Fallback |
| --- | --- | --- |
| Time | `new Date(entry.createdAt).toLocaleString()` | `—` when the date is unparsable |
| Integration | `INTEGRATION_LABELS[entry.integration]` | raw `entry.integration` |
| Action | Tested / Saved / Cleared | raw action |
| Result | `Success · <code>` or `Failure · <code>` | `—` for a missing code |
| Administrator | `entry.adminEmail` | `unknown` |
| IP | `entry.ip` | `—` |

State matrix — exactly one of these is the page's dominant state at a time:

| State | Trigger | Table wrap | Loading | Empty | Error | Retry | Load more | End note |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Initial load | page open | `hidden` | visible | hidden | hidden | hidden | hidden | hidden |
| Loaded, rows | success, entries > 0 | visible | hidden | hidden | hidden | hidden | visible **iff** `nextBefore` | hidden |
| Loaded, last page | success, `nextBefore === null` | visible | hidden | hidden | hidden | hidden | hidden | visible |
| Loaded, no rows | success, entries = 0 | `hidden` | hidden | visible | hidden | hidden | hidden | hidden |
| First-load error | failure, no rows rendered | `hidden` | hidden | hidden | visible | visible | hidden | hidden |
| Load-more error | failure, rows already rendered | visible | hidden | hidden | visible | visible | hidden (cursor kept) | hidden |
| Loading more | `loadAudit()` in flight | visible | hidden | hidden | previous error cleared | hidden | disabled, label "Loading…" | hidden |
| Session expired | 401 | untouched | — | — | — | — | — | — |

State rules:

- `#integrationAuditLoading` is shown only while the **first** request is in flight; subsequent pages use the Load more button label instead, so the table is never blanked mid-pagination.
- Empty is shown only after a successful response with zero entries — never while loading and never on error.
- Error text comes from the API `message` or a fixed fallback ("Activity could not be loaded."), never a raw provider body.
- Retry clears the previous error before the request. After a failed first load it restarts from page 1; after a failed Load more it retries the same cursor (rows stay rendered and `nextBefore` is kept), so no entries are skipped.
- On initial success with rows, `#integrationAuditEnd` appears only once the final page has loaded; it never appears alongside the empty state.
- 401 clears `edtspToken`/`edtspUser` from both storages and redirects to `../login.html`; no state message is worth rendering because the page is about to unload.
- Pagination contract: 20 rows per request, `limit=20`, `before=<ISO of the oldest rendered entry>`, API maximum 100. Guard against a duplicate request with the `loading` flag already used in `admin-settings.js`.

### 9.5 JS behavior (new file)

- Same API URL constants (`http://localhost:5000/api/system-settings/integrations/audit`).
- Token from `localStorage.edtspToken` or `sessionStorage.edtspToken`; if missing, redirect to `../login.html` with a visible message (same pattern as `admin-settings.js`).
- Load page 1 on `DOMContentLoaded` (no collapse gate).
- `Load more` appends using `before=<nextBefore>`; `Retry` reloads from the start.
- On 401: clear `edtspToken`/`edtspUser` from both storages and redirect to `../login.html` (duplicate of `handleAuthExpired()`; the frontend has no module system, so a small duplication is accepted rather than a shared script).
- `INTEGRATION_LABELS` mapping and `relativeTime`-free date formatting copied as needed; labels must remain `google-calendar` → "Google Calendar" and `google-sheets` → "Google Sheets" so the split stays visible in the log.
- Implement every visibility toggle from §9.4 in a single `render()` pass so the state matrix has one source of truth, rather than scattering `hidden` assignments through the fetch handlers.
- Disable `Load more` while a request is in flight and label it "Loading…"; clear the previous error before each request.

### 9.6 Sidebar link (all admin pages)

Insert after the "Cow maintenance" link, still inside the existing `<nav class="nav" aria-label="Administration">`:

```html
<a class="nav__link" href="audit-log.html">
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 9h6M9 13h6M9 17h3" />
  </svg>
  <span>Audit log</span>
</a>
```

- Add to all nine admin pages: dashboard, trainees, applications, programs, assessments, payments, cow-maintenance, profile, settings, plus the new page.
- On `audit-log.html`, the link gets `class="nav__link is-active"`.
- No new nav group label; Settings stays out of the sidebar (unchanged).
- `portal.js` picks the link up for search automatically; no JS change required.

---

## 10. Settings page cleanup

Remove from `frontend/admin/settings.html`:

- The entire `#integrationAuditPanel` section, including `#integrationAuditToggle`, `#integrationAuditBody`, table, `#integrationAuditEmpty`, `#integrationAuditError`, `#integrationAuditRetry`, `#integrationAuditMore`.
- The "Integration settings" panel wrapper and its `<h2>`/description.

Remove from `frontend/js/admin-settings.js`:

- `auditToggle`, `auditBody`, `auditRows`, `auditEmpty`, `auditError`, `auditMore`, `auditRetry` lookups and `auditState`.
- `auditActionLabel()`, `renderAudit()`, `loadAudit()`, `refreshAuditIfLoaded()`.
- The audit toggle/more/retry listeners.
- The three `await refreshAuditIfLoaded();` calls in `testCard()`, `saveCard()`, `performClear()`.

Keep in `admin-settings.js`: `integrationFetch`, `collectError`, `applyRequestError`, `handleAuthExpired`, the clear modal, all credential logic, Google status/connect/disconnect, `settingsMessage`, and the logout block at the end of the file.

---

## 11. Preserved contracts (do not rename)

These must survive the markup rewrite exactly, or `admin-settings.js` breaks:

| Kind | Values |
| --- | --- |
| Ids | `googleAuthToggle`, `emailToggle`, `recaptchaToggle`, `googleCalendarToggle`, `googleSheetsToggle`, `googleCalendarStatus`, `googleSheetsStatus`, `googleCalendarConnectBtn`, `googleCalendarDisconnectBtn`, `googleSheetsConnectBtn`, `settingsMessage`, `integrationClearModal`, `integrationClearTitle`, `integrationClearCopy`, `integrationClearConfirm`, `integrationClearCancel`, `integrationClearClose`, `logoutBtn`, `userMenuButton`, `adminLogoutModal`, `closeAdminLogoutModal`, `cancelAdminLogout`, `confirmAdminLogout`, `topbarName`, `topbarInitials`, `navSearchInput`, `navSearchResults`, `sidebarToggle`, `sidebar` |
| Data attributes | `data-integration` (on each card root), `data-credentials`, `data-field`, `data-source`, `data-secret-input`, `data-status`, `data-error`, `data-action="test\|save\|clear"`, `data-toggle-visibility`, `data-token-account`, `data-token-scopes`, `data-nav-search`, `data-nav-search-input`, `data-nav-search-results`, `data-notify*`, `data-user-menu*`, `data-portal-modal`, `data-pending-count` |
| Structure | `[data-status]` and `[data-error]` must stay inside the same `[data-integration]` root; each `[data-field]` must wrap exactly one `[data-secret-input]` and one `.integration-field__help` |

New id: `googleSheetsDisconnectBtn` (add the lookup in `admin-settings.js`).

Renamed ids: panel roots become `google-calendar-settings` / `google-sheets-settings` (replacing `integration-google-calendar` / `integration-google-sheets`); the three other card ids keep their current values.

---

## 12. Copy deck (draft, for review)

| Location | Text |
| --- | --- |
| Page deck | "Manage authentication, email, Google integrations, and security for EDTSP." |
| Authentication panel description | "Control how people sign in to EDTSP." |
| Google Authentication row | "Allow trainees to sign in using their Google accounts." (unchanged) |
| Email panel description | "Outgoing trainee notifications and the sender that delivers them." |
| Brevo row | "Send welcome, application, and assessment emails to trainees." (unchanged) |
| Google Calendar title / description | "Google Calendar" / "Create and update training events on the connected Google calendar." |
| Google Sheets title / description | "Google Sheets" / "Export trainee, program, and payment records to Google Sheets." |
| Calendar shared notice | "Uses the same Google OAuth client and connected account as Google Sheets. Saving or clearing credentials here affects both." + "Open Google Sheets settings" |
| Sheets shared notice | "Uses the same Google OAuth client and connected account as Google Calendar. Saving or clearing credentials here affects both." + "Open Google Calendar settings" |
| Security panel description | "Protection against automated and unauthorized access." |
| reCAPTCHA row | "Enable bot verification on login and registration forms." (unchanged) |
| Field hints | "Shared with Google Sheets." / "Shared with Google Calendar." (kept) |
| Status placeholders | "Checking the Google Calendar connection…" / "Checking the Google Sheets connection…" (unchanged) |
| Audit page deck | "Credential tests, saves, clears, and failures from the last 12 months." |
| Audit panel description | "Who tested, saved, or cleared an integration credential, and what the provider returned." |

Existing helper text for each credential field, the reCAPTCHA pairing caveat, the Brevo sender caveat, the clear dialog copy, and all API messages are unchanged.

---

## 13. Accessibility

- Each `<section class="panel">` gets `aria-labelledby` pointing at its own `h2` id (`authentication-settings-title`, `email-settings-title`, `google-calendar-title`, `google-sheets-title`, `security-settings-title`).
- One `h1`, `h2` per panel, no skipped levels; the provider row is **not** a heading (it is a `strong` inside the card).
- `#googleCalendarStatus` / `#googleSheetsStatus` keep `role="status"`; `[data-status]` keeps `role="status" aria-live="polite"`; `[data-error]` keeps `role="alert"`.
- Connect/Disconnect remain `type="button"` with real text labels; hidden state stays the `hidden` attribute (so they leave the tab order).
- The shared-notice link is a real `<a href="#…">`, reachable by keyboard; the target panel must not be `tabindex="-1"` unless focus-on-hash is added (it is not, per decision).
- The toggle markup and its labeling are unchanged, as decided. Be aware this leaves each switch with **no accessible name** (its wrapping `<label>` contains only the slider, with no text and no `aria-label`). That gap predates this change and is accepted by the "leave the toggles as-is" decision, not introduced by the split.
- The new nav link matches the existing nav pattern (`svg aria-hidden="true"` + visible label).

---

## 14. Edge cases

| Case | Behavior |
| --- | --- |
| Google not configured on the server | Both panels show "Not configured on the server."; Connect/Disconnect stay hidden; toggles and Test/Save still work. |
| Status request fails | Both panels show "Google integration status is unavailable right now."; all Google buttons, including the new Sheets Disconnect, stay hidden. |
| Account connected, Sheets not granted | Sheets shows the sign-in-but-no-access message; Connect shows "Reconnect Google"; Disconnect visible (account is connected). |
| Disconnect triggered from Sheets | Same backend call; both panels update after `loadGoogleStatus()`; success/error message appears in `#settingsMessage`. |
| Disconnect request fails | Button re-enabled with its original label; error shown; no state change. |
| Clear from either panel | Clears the shared `google-oauth` record for both; API returns both cards' metadata, which both panels apply (existing behavior, §6.1). |
| Save from one panel | Only that panel's metadata/status refresh; the sibling updates on reload. |
| Panel ids and hash | `#google-calendar-settings` / `#google-sheets-settings` are stable link targets; no scroll/highlight behavior is added. |
| Very narrow screens | Panels stack in the fixed order Authentication → Email → Calendar → Sheets → Security; `grid-column: 1 / -1` is inert in one column. |
| Long account email / scopes | `.integration-token` already wraps; the notice and status must wrap rather than truncate. |
| JS loaded before new ids exist | All new lookups use null checks, matching the existing defensive style. |
| Audit page with no entries | "No integration activity yet." |
| Audit page unauthenticated / non-admin | `admin.js` redirects to login; 401 during fetch also redirects after clearing storage. |
| Audit API failure | First load: empty table area, error text, Retry shown. Load-more failure: rows stay, error text, Retry shown, `nextBefore` kept so Retry resumes from the same cursor. |
| Another admin acts meanwhile | Audit page shows what the server returns on the next load; no live polling. |
| Two tabs open | Each page holds its own state; no cross-tab sync is added. |

---

## 15. Implementation order

1. `settings.html`: introduce `.panel--wide`, the five new panel structures (Pattern A/B), the two panel ids, the shared notices, the new Sheets Disconnect button, and remove the audit section. Keep every id/data attribute from §11.
2. `portal.css`: add the `.panel--wide`, `.settings-panel__*`, and `.settings-provider*` rules in the redesign cascade per §8, including the ≤760px head-wrap rule and the one-line status reservation; drop the inline flex styles.
3. `admin-settings.js`: add the Sheets Disconnect lookup/visibility/listener, extract the shared disconnect routine, and remove the audit code and its calls.
4. `audit-log.html` + `admin-audit-log.js`: build the page from the Settings shell and the extracted audit logic, using the exact markup in §9.3 and the state matrix in §9.4 (always-open table, first-load loading line, empty/error/pagination/end states).
5. All nine admin pages: insert the Audit log sidebar link. Ensure no other page's `is-active` state changes.
6. Clean up unused `.settings-option*` CSS if it is confirmed unreferenced (optional).

No backend, API, model, or env changes. No changes to `frontend/css/auth.css`.

---

## 16. Verification

Per the interview decision, this is a markup and CSS review, not a browser pass:

- Grep `settings.html` for every id/data attribute in §11 and confirm each still exists exactly once in a valid position.
- Confirm each `[data-integration]` root still contains its `[data-status]`, `[data-error]`, `[data-field]` elements, and that no credential action button lacks `[data-action]` text.
- Confirm `googleSheetsDisconnectBtn` has **no** `data-action`, is `hidden` by default, and is referenced in both the success and failure paths of `renderGoogleStatus()`.
- Confirm `admin-settings.js` no longer references `integrationAudit*` ids or `refreshAuditIfLoaded`.
- Confirm the audit page loads each script once, contains no `#integrationAuditToggle`, and includes every id from §9.3 (panel, body, table wrap, rows, loading, empty, error, actions, retry, more, end).
- Confirm the state matrix in §9.4 is reachable: no state leaves both the empty message and the table visible, and the actions row hides when both buttons are hidden.
- Confirm the new CSS sits after the existing Settings/integration rules so the cascade applies, that no rule is duplicated in the older base block, and that no breakpoint other than 1280 / 1100 / 1080 / 980 / 900 / 760 / 640 / 480 is introduced.
- Confirm `.panel--wide` is the only grid-span rule and that Authentication/Email are not stretched to equal heights.
- Confirm all ten admin pages contain the Audit log link exactly once, and that only `audit-log.html` marks it active.
- Optional static check: `npx prettier --check` on the touched HTML/JS if the repo's formatter is available (`.prettierignore` exists).

Not performed unless requested: browser rendering at breakpoints, exercising Connect/Disconnect/Save/Test, and end-to-end audit pagination.

---

## 17. Out of scope

- Any backend, API, model, encryption, or env change; the audit endpoint and its 20-entry pagination are reused as-is.
- Filters, search, CSV export, or retention changes on the Audit log page.
- Adding Settings to the sidebar or a new nav group.
- A pointer/link from Settings to the Audit log page.
- Visible toggle labels or new accessible names for the switches.
- Hash-based scrolling, highlighting, or a section jump-nav.
- Cross-panel auto-refresh after saves.
- Changing reCAPTCHA, Brevo, or Google Authentication behavior beyond the structural restyle.
- Mobile-specific reordering or new mobile-only layouts.
- Removing `.settings-option*` CSS is optional, not required, for acceptance.

---

## 18. Assumptions to confirm before implementation

1. The Audit log link goes after "Cow maintenance" inside the existing Records nav, with no new group heading.
2. `window.confirm` remains the disconnect confirmation mechanism; no modal is added.
3. The Sheets Disconnect button follows Calendar's exact position and styling (Connect, Disconnect, toggle).
4. Clear keeps applying both cards' metadata from the single API response; only *saves* are single-panel.
5. `admin-audit-log.js` may duplicate the small token/401/error helpers rather than extracting a shared script.
6. `.settings-option*` markup is fully replaced on this page; other pages are unaffected because they do not use it.
7. Panel description wording in §12 is a first draft open to copy edits.
8. The Google panel `h2` is exactly "Google Calendar" / "Google Sheets" with no suffix, while category panels keep "settings" in their headings.
9. Retiring `#integration-google-calendar` / `#integration-google-sheets` is acceptable (no external references exist).
10. The audit page keeps the `integrationAudit*` ids so its existing CSS applies unchanged.
