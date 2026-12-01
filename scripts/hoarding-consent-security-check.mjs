import { chromium } from "playwright-core";

const origin = process.env.QA_ORIGIN || "http://127.0.0.1:8788";
const route = "/hoarding-cleanup-santa-clara-san-mateo-counties/";
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const checks = [];
const record = (name, pass, detail = undefined) => checks.push({ name, pass, detail });
const googlePattern = /(?:google-analytics\.com|googletagmanager\.com|googleadservices\.com|doubleclick\.net|cloudflareinsights\.com)/;
const optionalCookiePattern = /^(?:_ga(?:_|$)|_gid$|_gat(?:_|$)|_gac_|_gcl_)/;
const gtmStub = `window.google_tag_manager=window.google_tag_manager||{};window.google_tag_manager["GTM-WSSQ62BN"]={};`;

const browser = await chromium.launch({ executablePath: chromePath, headless: true });

async function visit({ context = null, javaScriptEnabled = true, termlyUnavailable = false } = {}) {
  context ||= await browser.newContext({ javaScriptEnabled });
  const page = await context.newPage();
  const google = [];
  const termly = [];
  page.on("request", (request) => {
    if (googlePattern.test(request.url())) google.push(request.url());
    if (request.url().includes("app.termly.io")) termly.push(request.url());
  });
  await page.route("https://www.googletagmanager.com/**", (request) =>
    request.fulfill({ status: 200, contentType: "text/javascript", body: gtmStub })
  );
  if (termlyUnavailable) {
    await page.route("https://app.termly.io/**", (request) => request.abort("failed"));
  }
  await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(javaScriptEnabled ? 2500 : 300);
  return { context, page, google, termly };
}

const state = (page) => page.evaluate(() => ({
  consent: window.Termly?.getConsentState?.() || null,
  gate: window.aseptaAnalytics?.getConsent?.() || null,
  dataLayer: (window.dataLayer || []).map((item) =>
    JSON.parse(JSON.stringify(item, (_key, value) => typeof value === "function" ? "[function]" : value))
  ),
  cookies: document.cookie,
  localStorage: Object.keys(localStorage),
  sessionStorage: Object.keys(sessionStorage)
}));

const assessment = (page) => page.locator('a.btn[href="https://aseptaclean.com/contact/#contact-form"]').first();
const preventNavigation = (page) => page.evaluate(() => {
  window.addEventListener("click", (event) => {
    if (event.target?.closest?.("a")) event.preventDefault();
  }, true);
});

// Fresh visit: only Termly/essential requests, no queue, and navigation remains usable.
{
  const run = await visit();
  const current = await state(run.page);
  record("fresh visit sends no optional Google or Cloudflare beacon request", run.google.length === 0, run.google);
  record("fresh visit starts analytics and advertising denied", current.gate?.analytics === false && current.gate?.advertising === false, current.gate);
  record("fresh visit exposes no site event queue", !current.dataLayer.some((item) => item?.event === "handoff_plan_click"), current.dataLayer);
  record("fresh visit keeps assessment and phone links usable", await assessment(run.page).getAttribute("href") === "https://aseptaclean.com/contact/#contact-form" && await run.page.locator('a[href="tel:+14087857588"]').count() > 0);
  await run.context.close();
}

// Reject, then return in the same browser state.
{
  const run = await visit();
  await run.page.getByRole("button", { name: "Decline", exact: true }).click();
  await run.page.waitForTimeout(1000);
  const rejected = await state(run.page);
  record("reject all leaves optional categories denied", rejected.consent?.analytics === false && rejected.consent?.advertising === false, rejected.consent);
  record("reject all sends no Google request", run.google.length === 0, run.google);
  const returned = await visit({ context: run.context });
  const returnState = await state(returned.page);
  record("return visit after rejection stays untracked", returned.google.length === 0 && returnState.gate?.analytics === false, { google: returned.google, gate: returnState.gate });
  await run.context.close();
}

// Analytics only: GTM may load, Advertising must remain blocked, and a post-consent click fires once.
{
  const run = await visit();
  await preventNavigation(run.page);
  await run.page.getByRole("button", { name: "Preferences", exact: true }).first().click();
  await run.page.locator("label").filter({ hasText: "Analytics and Customization Cookies" }).click();
  await run.page.getByRole("button", { name: "Save and Finish", exact: true }).click();
  await run.page.waitForTimeout(2000);
  await assessment(run.page).click();
  const current = await state(run.page);
  const handoffs = current.dataLayer.filter((item) => item?.event === "handoff_plan_click");
  const ads = current.dataLayer.filter((item) => item?.[0] === "config" && item?.[1] === "AW-18340008320");
  record("analytics-only loads analytics but not advertising", current.gate?.analytics === true && current.gate?.advertising === false && ads.length === 0, { gate: current.gate, ads });
  record("eligible assessment click fires once after analytics approval", handoffs.length === 1, handoffs);
  await run.context.close();
}

// Accept all and withdraw. The consent save reloads the page so already-loaded trackers stop.
{
  const run = await visit();
  await run.page.getByRole("button", { name: "Accept", exact: true }).click();
  await run.page.waitForTimeout(1500);
  const accepted = await state(run.page);
  record("accept all grants analytics and advertising", accepted.gate?.analytics === true && accepted.gate?.advertising === true, accepted.gate);
  await run.page.evaluate(() => {
    document.cookie = "_ga=optional-test; Path=/";
    document.cookie = "_gcl_au=optional-test; Path=/";
  });
  await run.page.getByRole("button", { name: "Cookie Preferences", exact: true }).click();
  await run.page.locator("label").filter({ hasText: "Analytics and Customization Cookies" }).click();
  await run.page.locator("label").filter({ hasText: "Advertising Cookies" }).click();
  await run.page.getByRole("button", { name: "Save and Finish", exact: true }).click();
  await run.page.waitForLoadState("domcontentloaded").catch(() => {});
  await run.page.waitForTimeout(1500);
  const withdrawn = await state(run.page);
  record("withdrawal stops future optional tracking", withdrawn.gate?.analytics === false && withdrawn.gate?.advertising === false, withdrawn.gate);
  record("withdrawal clears applicable first-party optional cookies", !withdrawn.cookies.split("; ").some((cookie) => optionalCookiePattern.test(cookie.split("=")[0])), withdrawn.cookies);
  await run.context.close();
}

// Failure-safe and no-JavaScript paths.
{
  const failed = await visit({ termlyUnavailable: true });
  const failedState = await state(failed.page);
  record("Termly unavailable keeps optional tracking off", failed.google.length === 0 && failedState.gate?.analytics === false, { google: failed.google, gate: failedState.gate });
  record("Termly unavailable keeps conversion links usable", await assessment(failed.page).getAttribute("href") === "https://aseptaclean.com/contact/#contact-form");
  await failed.context.close();

  const disabled = await visit({ javaScriptEnabled: false });
  record("JavaScript disabled makes no Google noscript request", disabled.google.length === 0, disabled.google);
  record("JavaScript disabled keeps phone and assessment links usable", await assessment(disabled.page).getAttribute("href") === "https://aseptaclean.com/contact/#contact-form" && await disabled.page.locator('a[href="tel:+14087857588"]').count() > 0);
  await disabled.context.close();
}

await browser.close();
const failures = checks.filter((check) => !check.pass);
console.log(`${checks.length - failures.length}/${checks.length} consent and security checks passed.`);
for (const failure of failures) console.error(`FAIL ${failure.name}: ${JSON.stringify(failure.detail)}`);
if (failures.length) process.exit(1);
