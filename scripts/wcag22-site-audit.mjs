import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const root = process.cwd();
const dist = resolve(root, "dist");
const fixture = JSON.parse(await readFile(resolve(root, "scripts/fixtures/production-site-audit-inventory.json"), "utf8"));
const inventory = fixture.inventory;
const outDir = resolve(root, "artifacts/wcag22-audit");
const shotDir = resolve(outDir, "screenshots");
await mkdir(shotDir, { recursive: true });

const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".xml": "application/xml" };
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url || "/", "http://local").pathname);
    let file = pathname === "/" ? join(dist, "index.html") : join(dist, pathname);
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) file = join(file, "index.html");
    else if (!info && !extname(file)) file = join(file, "index.html");
    const body = await readFile(file);
    response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    response.end(await readFile(join(dist, "404.html")));
  }
});
await new Promise((resolveListen) => server.listen(4334, "127.0.0.1", resolveListen));

const base = "http://127.0.0.1:4334";
const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const results = [];
const failures = [];
const axe = async (page) => (await new AxeBuilder({ page }).withTags(tags).analyze()).violations.map(({ id, impact, help, helpUrl, nodes }) => ({ id, impact, help, helpUrl, nodes: nodes.map(({ target, html, failureSummary }) => ({ target, html, failureSummary })) }));
const state = (page) => page.evaluate(() => ({
  title: document.title,
  h1Count: [...document.querySelectorAll("h1")].filter((heading) => !heading.closest("[hidden]")).length,
  mainCount: document.querySelectorAll("main").length,
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  imagesWithoutAlt: [...document.querySelectorAll("img:not([alt])")].map((image) => image.getAttribute("src")),
  emptyLinks: [...document.querySelectorAll("a[href]")].filter((link) => {
    const rect = link.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && !(link.textContent || "").trim() && !link.getAttribute("aria-label") && !link.querySelector("img[alt]:not([alt=''])");
  }).map((link) => link.getAttribute("href"))
}));
const recordFailure = (path, viewport, pageState, violations, suffix = "") => {
  if (pageState.h1Count !== 1) failures.push(`${path} ${viewport}${suffix}: ${pageState.h1Count} H1 elements`);
  if (pageState.mainCount !== 1) failures.push(`${path} ${viewport}${suffix}: ${pageState.mainCount} main landmarks`);
  if (pageState.overflow > 1) failures.push(`${path} ${viewport}${suffix}: horizontal overflow ${pageState.overflow}px`);
  if (pageState.imagesWithoutAlt.length) failures.push(`${path} ${viewport}${suffix}: image missing alt`);
  if (pageState.emptyLinks.length) failures.push(`${path} ${viewport}${suffix}: empty accessible link`);
  for (const violation of violations) failures.push(`${path} ${viewport}${suffix}: axe ${violation.id}`);
};

try {
  for (const viewport of [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:4334)/, (route) => route.abort());
    const page = await context.newPage();
    for (const path of inventory) {
      const response = await page.goto(base + path, { waitUntil: "domcontentloaded" });
      await page.evaluate(() => document.fonts.ready);
      const initialState = await state(page);
      const initialAxe = await axe(page);
      recordFailure(path, viewport.name, initialState, initialAxe);
      await page.locator("details").evaluateAll((items) => items.forEach((item) => { item.open = true; }));
      const openAxe = await axe(page);
      for (const violation of openAxe) failures.push(`${path} ${viewport.name} open: axe ${violation.id}`);
      let menu = null;
      if (viewport.name === "mobile") {
        const trigger = page.locator("button[aria-expanded][aria-controls]:visible").first();
        if (await trigger.count()) {
          await trigger.click();
          const menuAxe = await axe(page);
          await page.keyboard.press("Escape");
          menu = { axe: menuAxe, focusReturned: await trigger.evaluate((element) => document.activeElement === element) };
          for (const violation of menuAxe) failures.push(`${path} mobile menu: axe ${violation.id}`);
        }
      }
      results.push({ path, viewport: viewport.name, status: response?.status(), initial: initialState, axeInitial: initialAxe, axeOpen: openAxe, menu });
      if (response?.status() !== 200) failures.push(`${path} ${viewport.name}: HTTP ${response?.status()}`);
    }
    await context.close();
  }

  const narrowContext = await browser.newContext({ viewport: { width: 320, height: 800 } });
  await narrowContext.route(/^https?:\/\/(?!127\.0\.0\.1:4334)/, (route) => route.abort());
  const narrow = await narrowContext.newPage();
  for (const path of inventory) {
    await narrow.goto(base + path, { waitUntil: "domcontentloaded" });
    const current = await state(narrow);
    results.push({ path, viewport: "320-reflow", initial: current });
    if (current.overflow > 1) failures.push(`${path} 320px: horizontal overflow ${current.overflow}px`);
  }
  await narrowContext.close();

  const resizeContext = await browser.newContext({ viewport: { width: 640, height: 900 } });
  await resizeContext.route(/^https?:\/\/(?!127\.0\.0\.1:4334)/, (route) => route.abort());
  const resize = await resizeContext.newPage();
  for (const path of ["/", "/privacy/", "/estate-cleanout-san-jose/assessment/", "/contact/", "/faq/"]) {
    await resize.goto(base + path, { waitUntil: "domcontentloaded" });
    await resize.addStyleTag({ content: "html { font-size: 200% !important; }" });
    const current = await state(resize);
    results.push({ path, viewport: "200%-text", initial: current });
    if (current.overflow > 1) failures.push(`${path} 200% text: horizontal overflow ${current.overflow}px`);
  }
  await resizeContext.close();

  const notFoundContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const notFound = await notFoundContext.newPage();
  const response = await notFound.goto(base + "/ac-wcag-nonexistent/", { waitUntil: "domcontentloaded" });
  const notFoundState = await state(notFound);
  const notFoundAxe = await axe(notFound);
  results.push({ path: "/ac-wcag-nonexistent/", viewport: "actual-404", status: response?.status(), initial: notFoundState, axeInitial: notFoundAxe });
  if (response?.status() !== 404) failures.push(`actual 404 returned ${response?.status()}`);
  recordFailure("actual 404", "desktop", notFoundState, notFoundAxe);
  await notFound.screenshot({ path: join(shotDir, "actual-404-1440.png"), fullPage: true });
  await notFoundContext.close();

  const routes = ["/privacy/", "/estate-cleanout-san-jose/assessment/", "/rodent-dropping-cleanup-san-jose/assessment/", "/sms-notification-consent/"];
  for (const viewport of [{ name: "1440", width: 1440, height: 900 }, { name: "820", width: 820, height: 1000 }, { name: "390", width: 390, height: 844 }, { name: "320", width: 320, height: 800 }]) {
    const context = await browser.newContext({ viewport });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:4334)/, (route) => route.abort());
    const page = await context.newPage();
    for (const path of routes) {
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      const name = path.replace(/^\/|\/$/g, "").replaceAll("/", "-");
      await page.screenshot({ path: join(shotDir, `${name}-${viewport.name}.png`), fullPage: true });
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}

const uniqueFailures = [...new Set(failures)];
await writeFile(join(outDir, "results.json"), JSON.stringify({ generatedAt: new Date().toISOString(), priorGithubMain: fixture.githubMain, inventoryCount: inventory.length, inventory, results, failures: uniqueFailures }, null, 2));
console.log(`${inventory.length} inventory pages audited; ${uniqueFailures.length} unique automated findings.`);
for (const failure of uniqueFailures) console.log(`FAIL ${failure}`);
if (uniqueFailures.length) process.exitCode = 1;
