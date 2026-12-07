# WhatsPlan 2.0 — requirement change log (SRS Section 8.3, Table 58)

Every change to a baselined requirement is raised as a GitHub issue with the **Requirement change**
template, analysed against the traceability matrix (SRS Table 57), decided at sprint planning, and
recorded here **before** the code changes (NFR-22). Changes to security requirements need a second
reviewer. The SRS gets a new revision-history line and a change-history line in each affected
requirement table.

| Change # | Date | Description of the change | Requirements affected | Decision |
|---|---|---|---|---|
| CR-01 | 15 Nov 2026 | Replace the prototype's browser-held session ID with email and password accounts and server-side sessions. | FR-01 to FR-05, NFR-09 | Accepted |
| CR-02 | 15 Nov 2026 | Lengthen the step-up verification window from 30 seconds to 5 minutes. | FR-10, NFR-18 | Accepted |
| CR-03 | 15 Nov 2026 | Stop the extension from reading website storage; give it its own sign-in and token. | FR-04, FR-25 | Accepted |
| CR-04 | 08 Dec 2026 | Single Nothing-style UI replaces the eight themes. Requested by the product owner: one visual style (the Nothing design language used in the team's phone box project) instead of eight switchable themes on the WhatsApp-green palette. The theme picker, theme badges and theme preference fields are removed; the server rejects `theme`, `accent`, `glow`, `wallpaper` and `themesTried`. WCAG 2.2 AA (NFR-19) still applies to the single style. | SRS 4.4.1 (user interfaces), A.2 (prototype feature inventory: "Eight themes … Kept"), Table 54 (Settings → Appearance), preferences API (docs/API.md) | Accepted |
| CR-05 | 08 Dec 2026 | `POST /api/auth/verify-email` also requires the account password. Closes a race on pending sign-ups: a second sign-up for a still-unverified address replaces the password, so without this the inbox owner could activate an account that carries someone else's password. Security change, second reviewer: orchestrator review of the BE lane. | FR-01, UC-01 (main flow step 5), docs/API.md | Accepted |
