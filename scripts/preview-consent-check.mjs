import { chromium } from "playwright-core";

const target = process.env.QA_ORIGIN;
if (!target) throw new Error("Set QA_ORIGIN to the Cloudflare preview origin");
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const optionalRequest = /(?:google-analytics\.com|googletagmanager\.com|googleadservices\.com|googlesyndication\.com|doubleclick\.net|cloudflareinsights\.com|\/cdn-cgi\/rum)/;
const advertisingRequest = /(?:googleadservices\.com|googlesyndication\.com|doubleclick\.net|ads_conversion_)/;
const optionalCookie = /^(?:_ga(?:_|$)|_gid$|_gat(?:_|$)|_gac_|_gcl_)/;
const checks = [];
const check = (name, pass, detail = "") => checks.push({ name, pass: Boolean(pass), detail });

const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const observe = async (context, path) => {
  const page = await context.newPage();
  const requests = [];
  page.on("request", (request) => {
    if (optionalRequest.test(request.url())) requests.push(request.url());
  });
  const response = await page.goto(target + path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  return { page, requests, status: response?.status() };
};
const gate = (page) => page.evaluate(() => ({
  termly: window.Termly?.getConsentState?.() || null,
  site: window.aseptaAnalytics?.getConsent?.() || null,
  cookies: document.cookie
}));

// Fresh policy visits must be readable without the provider viewer and without optional tracking.
for (const path of ["/privacy/", "/terms/", "/cookie-policy/"]) {
  const context = await browser.newContext();
  const run = await observe(context, path);
  check(`${path} returns 200`, run.status === 200, String(run.status));
  check(`${path} renders first-party policy text`, await run.page.locator(".legal__policy-content").count() === 1);
  check(`${path} has no Termly policy iframe`, await run.page.locator('[name="termly-embed"], iframe[src*="termly"]').count() === 0);
  check(`${path} fresh visit sends no optional request`, run.requests.length === 0, JSON.stringify(run.requests));
  await context.close();
}

// Reject and revisit all policies in the same state.
{
  const context = await browser.newContext();
  const first = await observe(context, "/privacy/");
  await first.page.getByRole("button", { name: "Decline", exact: true }).click();
  await first.page.waitForTimeout(1000);
  const rejected = await gate(first.page);
  check("reject all denies analytics and advertising", rejected.site?.analytics === false && rejected.site?.advertising === false, JSON.stringify(rejected));
  for (const path of ["/privacy/", "/terms/", "/cookie-policy/"]) {
    const run = await observe(context, path);
    check(`${path} remains readable after rejection`, await run.page.locator(".legal__policy-content").count() === 1);
    check(`${path} rejection sends no optional request`, run.requests.length === 0, JSON.stringify(run.requests));
    await run.page.close();
  }
  await context.close();
}

// Analytics-only must not emit an advertising conversion on either estate route.
{
  const context = await browser.newContext();
  const run = await observe(context, "/estate-cleanout-san-jose/assessment/");
  await run.page.getByRole("button", { name: "Preferences", exact: true }).first().click();
  await run.page.locator("label").filter({ hasText: "Analytics and Customization Cookies" }).click();
  await run.page.getByRole("button", { name: "Save and Finish", exact: true }).click();
  await run.page.waitForTimeout(2500);
  const current = await gate(run.page);
  check("analytics-only grants analytics and denies advertising", current.site?.analytics === true && current.site?.advertising === false, JSON.stringify(current));
  check("estate assessment analytics-only sends no advertising conversion", !run.requests.some((url) => advertisingRequest.test(url)), JSON.stringify(run.requests));
  const thankYou = await observe(context, "/estate-cleanout-san-jose/assessment/thank-you/");
  check("estate thank-you analytics-only sends no advertising conversion", !thankYou.requests.some((url) => advertisingRequest.test(url)), JSON.stringify(thankYou.requests));
  await context.close();
}

// Accept, then withdraw both optional categories and confirm optional cookies are deleted.
{
  const context = await browser.newContext();
  const run = await observe(context, "/");
  await run.page.getByRole("button", { name: "Accept", exact: true }).click();
  await run.page.waitForTimeout(1500);
  await run.page.evaluate(() => {
    document.cookie = "_ga=wcag-preview-test; Path=/";
    document.cookie = "_gcl_au=wcag-preview-test; Path=/";
  });
  await run.page.getByRole("button", { name: "Cookie Preferences", exact: true }).click();
  await run.page.locator("label").filter({ hasText: "Analytics and Customization Cookies" }).click();
  await run.page.locator("label").filter({ hasText: "Advertising Cookies" }).click();
  await run.page.getByRole("button", { name: "Save and Finish", exact: true }).click();
  await run.page.waitForLoadState("domcontentloaded").catch(() => {});
  await run.page.waitForTimeout(1500);
  const withdrawn = await gate(run.page);
  const names = withdrawn.cookies.split("; ").filter(Boolean).map((item) => item.split("=")[0]);
  check("withdrawal denies analytics and advertising", withdrawn.site?.analytics === false && withdrawn.site?.advertising === false, JSON.stringify(withdrawn));
  check("withdrawal deletes applicable optional cookies", !names.some((name) => optionalCookie.test(name)), names.join(", "));
  await context.close();
}

await browser.close();
const failures = checks.filter((item) => !item.pass);
console.log(`${checks.length - failures.length}/${checks.length} preview consent checks passed.`);
for (const failure of failures) console.error(`FAIL ${failure.name}: ${failure.detail}`);
if (failures.length) process.exitCode = 1;
