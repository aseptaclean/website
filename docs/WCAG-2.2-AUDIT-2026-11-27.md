# Aseptaclean WCAG 2.2 A/AA and privacy audit

**Audit date:** 2026-11-27  
**Baseline:** GitHub `main` at `1ec09d3288170ee796a134a0b06c7789e2a223ca`  
**Scope:** the previous production audit's 50-page inventory, including 35 off-sitemap pages, plus a separately requested nonexistent URL that exercises the real 404 response.  
**Cloudflare preview:** `https://codex-wcag22-audit-fixes.aseptaclean.pages.dev`  
**Release status:** preview only. No production publication is authorized by this report.

## Outcome

The final isolated-branch run reports **50 inventory pages tested and 0 unique automated WCAG findings** at 1440×900 and 390×844, including initial and open `<details>` states. All 50 pages also passed horizontal-reflow checks at 320 CSS pixels. Representative home, legal, campaign, contact, and FAQ templates passed the 200% text-size check. A nonexistent URL returned HTTP 404 and its rendered experience passed the same axe A/AA scan and structural checks.

This is not a claim of complete WCAG conformance. Automated testing cannot prove conformance, and the real-screen-reader pass remains pending human verification. The keyboard-driven browser and mocked form checks are recorded separately below.

## Resolved production-audit failures

| Affected URL | Visitor impact | Criterion / requirement | Fix | Retest |
| --- | --- | --- | --- | --- |
| `/privacy/`, `/terms/`, `/cookie-policy/` | Termly's policy iframe initiated GTM and Cloudflare browser analytics outside Aseptaclean's consent boundary, so rejecting optional tracking could conflict with reading the policy. | Privacy/consent requirement; supports WCAG 1.3.1, 2.1.1 and 4.1.2 | The current published Termly policy HTML is fetched at build time, active document markup and provider-global styles are rejected/removed, and the wording is rendered on the first-party page. Empty provider anchors are unwrapped and provider inline contrast is overridden without changing policy text. Hosted-policy and email fallbacks remain. | Built HTML contains policy content and contains no `name="termly-embed"` or `embed-policy.min.js`. All three pages pass desktop/mobile axe, 320px reflow, and the representative 200% text check. Preview fresh/rejected readability and consent network checks pass. |
| `/estate-cleanout-san-jose/assessment/` and its thank-you page | The live GTM container emitted `ads_conversion_Submit_lead_form_2` on ordinary page views with advertising denied; loading its connected GA4 Google tag directly reproduced the same remote conversion. The form also carried the stale `request-walkthrough` identity. | Privacy/measurement integrity requirement (not itself a WCAG success criterion) | The form identity now matches `estate-approved-lead-form`. These two routes fail closed with no Google measurement loader until the remote Google configuration is repaired; their first-party consent and form behavior remain active. | Static build verifies the current identity and absence of Google loaders on the two routes. The 24/24 preview matrix verifies no advertising conversion on fresh, rejected, or analytics-only views. |
| `/estate-cleanout-san-jose/assessment/thank-you/` | “Back to the form” targeted a nonexistent `#request-walkthrough` fragment. | WCAG 2.4.4 Link Purpose (In Context) | Link now targets `#estate-approved-lead-form`, the rendered form element. | Build and crawl resolve the fragment. |
| `/rodent-dropping-cleanup-san-jose/assessment/thank-you/` | “Back to the form” targeted a nonexistent `#rodent-form` fragment. | WCAG 2.4.4 Link Purpose (In Context) | Campaign identity and link now target `#rodent-approved-lead-form`, the rendered form element. | Build and crawl resolve the fragment. |
| `/sms-notification-consent/` | The prior audit's blank summary row concealed the actual failure: both Terms links used `/terms-and-conditions`, which returned 404. | WCAG 2.4.4 Link Purpose (In Context) | Both Terms links now use `/terms/`; both Privacy links use the canonical `/privacy/`. | Link targets resolve in the build; page passes desktop/mobile axe and 320px reflow. |

## Additional accessibility defects found and fixed

| Affected URL/template | Visitor impact | WCAG criterion | Fix | Retest |
| --- | --- | --- | --- | --- |
| Contact form | Contact-method radios rendered at 18×18px. | 2.5.8 Target Size (Minimum) | Shared control size and the higher-specificity contact override now render 24×24px. | axe `target-size`: pass desktop and mobile. |
| Mobile navigation | The contact template's inherited link color overrode the navy CTA's light text, producing 1.16:1 contrast. | 1.4.3 Contrast (Minimum) | The shared mobile CTA explicitly retains its approved light text color. | Open mobile-menu axe state: pass. |
| Estate and rodent campaign process/pricing elements | White process numerals and one pricing eyebrow did not meet 4.5:1. | 1.4.3 Contrast (Minimum) | Darkened the existing approved blue/gray tones without changing layout or wording. | axe contrast: pass. |
| Policy content | Termly output included low-contrast inline gray, empty focusable anchors, and narrow-width overflow. | 1.4.3, 1.4.10, 2.4.4, 4.1.2 | Scoped presentation overrides, empty-anchor unwrapping, and bounded/scrollable tables. | axe desktop/mobile, 320px and 200% representative checks: pass. |
| SMS page footer | Footer text did not meet minimum contrast. | 1.4.3 Contrast (Minimum) | Darkened the existing gray. | axe contrast: pass. |

## Automated evidence

- Reproducible command: `npm run build:local && npm run qa:wcag22` (the build requires the public Termly IDs already listed in `wrangler.toml`).
- Inventory fixture: `scripts/fixtures/production-site-audit-inventory.json`.
- Machine result: `artifacts/wcag22-audit/results.json` (generated locally and intentionally ignored by Git).
- Screenshots: `artifacts/wcag22-audit/screenshots/`, including changed routes at 1440, 820, 390 and 320 CSS pixels and the real 404 experience.
- Scan states: initial DOM, every native disclosure opened, and the mobile navigation state where present.
- Checks: WCAG 2.0/2.1/2.2 A and AA axe tags; one H1; one main landmark; missing image alternatives; unnamed visible links; horizontal overflow; actual 404 status.
- Before/after cleanup photos: not applicable. The audited pages contain illustrative/context images, not verified paired before/after project photos. No captions were invented.

## Keyboard and form journeys

The local form harness used a production build, real rendered forms, keyboard traversal, and an intercepted `/api/lead` response. It did not contact Aseptaclean or create a fake inquiry. It covered 35 installed inquiry forms across the shared compact form, campaign form, legacy handoff form, and city-page patterns.

Final result: **963/963 checks passed across 35 installed inquiry forms**.

Verified in the mocked browser flow:

- fields, consent, and submit are reachable in logical keyboard order;
- invalid email and ZIP entries remain on the form and expose the correction state;
- required consent is enforced;
- selected photo state and bytes reach the mocked multipart request where uploads are offered;
- rejected requests preserve entered text and selected files;
- rapid repeated submit creates one mocked request;
- successful mocked responses reach the configured confirmation route;
- success analytics contain no submitted name, email, or ZIP;
- with third-party loaders blocked, local tracking is either consent-gated or queues no more than one matched event pair.

This is a keyboard-driven automated browser pass, not a claim that a human manually completed all 35 flows.

## Manual and third-party verification status

### Completed

- Visual inspection evidence captured for affected pages at 1440, 820, 390 and 320 CSS pixels.
- Automated keyboard focus-return check for the mobile navigation close action.
- Native FAQ/disclosure open states scanned.
- Termly policy viewer replacement verified in compiled first-party markup.
- Mocked upload, validation, failure, success, and confirmation flows completed without external delivery.

### Pending human verification

- **Real screen reader:** VoiceOver/Safari or NVDA/supported-browser testing was not available in this execution environment. Announcement of labels, required state, error summaries, upload status, consent choices, Turnstile state, and submission confirmation remains pending human verification for each distinct form pattern.
- **Human manual keyboard pass:** the automated browser used real Tab/Escape input, but a human keyboard-only pass through the full consent → mobile menu → invalid correction → upload → confirmation journey remains pending on the preview.
- **Turnstile:** widget presence and layout can be inspected on preview. Real challenge completion and delivery were not attempted because doing so could create an inquiry. The successful end-to-end result in this audit is mocked, not proof of challenge completion or business delivery.

Preview verification completed **24/24** consent checks: fresh/no choice, reject all, rejected-policy readability, analytics only, optional acceptance, withdrawal, and deletion of analytics/advertising cookies.

Therefore, the assessment journey is verified as keyboard-operable in the automated mocked flow. It is **not yet verified with a real screen reader**, so this report does not state that a screen-reader user can complete the journey until the pending human pass is recorded.

## Release gate

Do not publish to production from this report. Review the Cloudflare preview, attach the preview consent matrix and human screen-reader results, then obtain explicit production authorization.
