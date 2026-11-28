import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { chromium } from "playwright-core";

const chromePath =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const outputDir = process.env.QA_OUTPUT_DIR || "artifacts/hoarding-landing-v13";
const route = "/hoarding-cleanup-santa-clara-san-mateo-counties/";
const referenceRoute = "/__locked_reference__/index.html";
const checks = [];

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8"
};

const server = await new Promise((resolve) => {
  const instance = createServer(async (request, response) => {
    try {
      let pathname = normalize(decodeURIComponent(new URL(request.url, "http://localhost").pathname));
      if (pathname.endsWith("/")) pathname += "index.html";
      let filename = pathname.startsWith("/__locked_reference__/")
        ? join("src/reference/hoarding-landing-v13", pathname.replace("/__locked_reference__/", ""))
        : join("dist", pathname);
      try {
        if ((await stat(filename)).isDirectory()) filename = join(filename, "index.html");
      } catch {
        if (pathname.startsWith("/__locked_reference__/")) {
          filename = join("public/assets/hoarding-landing-v13", pathname.replace("/__locked_reference__/", ""));
        } else if (!extname(filename)) {
          filename = join("dist", `${pathname}/index.html`);
        }
      }
      const content = await readFile(filename);
      response.writeHead(200, { "content-type": mime[extname(filename)] || "application/octet-stream" });
      response.end(content);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  instance.listen(0, "127.0.0.1", () => resolve(instance));
});

const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: chromePath, headless: true });
await mkdir(outputDir, { recursive: true });

const record = (name, pass, detail = undefined) => checks.push({ name, pass, detail });
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function inspect(pathname, viewport, screenshotPath) {
  const page = await browser.newPage({ viewport });
  await page.route("**/*", (requestRoute) => {
    const url = new URL(requestRoute.request().url());
    if (url.origin === origin) requestRoute.continue();
    else requestRoute.abort();
  });
  const response = await page.goto(`${origin}${pathname}`, { waitUntil: "networkidle" });
  await page.evaluate(async () => document.fonts.ready);
  const result = await page.evaluate(() => ({
    statusText: document.body.innerText,
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    h1: document.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim(),
    faqCount: document.querySelectorAll("#questions details").length,
    faq: [...document.querySelectorAll("#questions details")].map((item) => ({
      question: item.querySelector("summary")?.textContent?.trim(),
      answer: item.querySelector("p")?.textContent?.trim()
    })),
    contactLinks: [...document.querySelectorAll("a.btn")].map((link) => link.href),
    phoneLinks: [...document.querySelectorAll('a[href^="tel:"]')].map((link) => link.getAttribute("href")),
    heroGap: document.querySelector(".hero .sup").getBoundingClientRect().top -
      document.querySelector(".mast").getBoundingClientRect().bottom,
    buttons: [...document.querySelectorAll("a.btn")].map((link) => {
      const rect = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      const verticalOrigin = (link.closest(".hero")
        ? document.querySelector(".hero .sup")
        : link.closest("section")).getBoundingClientRect().top;
      return {
        text: link.textContent?.trim(),
        rect: [rect.x, rect.y - verticalOrigin, rect.width, rect.height].map((value) => Math.round(value * 100) / 100),
        display: style.display,
        visibility: style.visibility,
        color: style.color,
        background: style.backgroundColor
      };
    }),
    imageFailures: [...document.images].filter((image) => image.complete && !image.naturalWidth).map((image) => image.src),
    canonical: document.querySelector('link[rel="canonical"]')?.href,
    robots: document.querySelector('meta[name="robots"]')?.content,
    sections: [...document.querySelectorAll("main > section")].map((section) => section.id || section.className)
  }));
  const screenshot = await page.screenshot({ path: screenshotPath, fullPage: true });
  return { page, response, result, screenshot };
}

const viewports = [
  { label: "desktop-1440", width: 1440, height: 900, compare: true },
  { label: "tablet-820", width: 820, height: 900 },
  { label: "mobile-390", width: 390, height: 844, compare: true },
  { label: "narrow-320", width: 320, height: 760 },
  { label: "zoom-200-effective-720", width: 720, height: 900 }
];

for (const viewport of viewports) {
  const actualPath = join(outputDir, `${viewport.label}--implementation.png`);
  const actual = await inspect(route, viewport, actualPath);
  record(`${viewport.label} route returns 200`, actual.response?.status() === 200, actual.response?.status());
  record(`${viewport.label} has no horizontal overflow`, actual.result.overflow <= 1, actual.result.overflow);
  record(`${viewport.label} images load`, actual.result.imageFailures.length === 0, actual.result.imageFailures);
  record(`${viewport.label} one locked H1`, actual.result.h1 === "Get your home cleared and cleaned without sorting through it all yourself.", actual.result.h1);
  record(`${viewport.label} all 17 FAQs`, actual.result.faqCount === 17, actual.result.faqCount);
  const ranges = actual.result.statusText.match(/\$2,500–\$30,000\+?/g);
  record(`${viewport.label} corrected project range appears once`,
    ranges?.length === 1 && ranges[0] === "$2,500–$30,000+" &&
    (await actual.page.locator("#cost .lead").innerText()) === "$2,500–$30,000+ per project.", ranges);
  record(`${viewport.label} assessment CTAs target Contact`, actual.result.contactLinks.length === 6 && actual.result.contactLinks.every((href) => href === "https://aseptaclean.com/contact/"), actual.result.contactLinks);
  record(`${viewport.label} click-to-call targets`, actual.result.phoneLinks.length === 4 && actual.result.phoneLinks.every((href) => href === "tel:+14087857588"), actual.result.phoneLinks);

  if (viewport.compare) {
    const referencePath = join(outputDir, `${viewport.label}--reference.png`);
    const reference = await inspect(referenceRoute, viewport, referencePath);
    const implementationText = actual.result.statusText.replace("Cookie Preferences", "").replace(/\n{3,}/g, "\n\n").trim();
    const approvedText = reference.result.statusText.trim().replace(
      "the crew has to lift, haul and dispose of.",
      "our crew lifts and removes and how much a third-party hauler transports and disposes of."
    ).replaceAll("$2,500–$30,000 per project.", "$2,500–$30,000+ per project.");
    record(`${viewport.label} rendered copy matches reference with the approved copy adjustments`, implementationText === approvedText);
    record(`${viewport.label} four pricing factors`, await actual.page.locator("#cost li").count() === 4);
    record(`${viewport.label} FAQ copy matches reference`, JSON.stringify(actual.result.faq) === JSON.stringify(reference.result.faq));
    record(`${viewport.label} CTA geometry relative to its section and styles match reference`, JSON.stringify(actual.result.buttons) === JSON.stringify(reference.result.buttons), {
      implementation: actual.result.buttons,
      reference: reference.result.buttons,
      screenshotHashes: {
        implementation: sha256(actual.screenshot),
        reference: sha256(reference.screenshot)
      }
    });
    const reduction = 1 - actual.result.heroGap / reference.result.heroGap;
    record(`${viewport.label} approved hero gap reduction`, viewport.width >= 1024
      ? reduction >= 0.30 && reduction <= 0.36
      : reduction > 0 && reduction < 0.30,
    { before: reference.result.heroGap, after: actual.result.heroGap });
    await reference.page.close();
  }

  if (viewport.label === "desktop-1440") {
    const expectedTabs = {
      Belongings: ["What should we keep an eye out for?", "Tell us what matters to you and who should get it.", "We write down where to set those things aside.", "If we’re unsure about an item, we check with the person you named."],
      Removal: ["What needs to come out?", "Show us what can go and which rooms you need to reach.", "We list what we’ll carry out and what disposal is included.", "You review the list before we start."],
      Cleaning: ["What will you clean once the room is clear?", "Tell us about spoiled food, droppings or floors you can’t reach.", "We list the rooms and surfaces we’ll clean.", "If we find more work underneath, we talk to you before adding it."]
    };
    for (const [tab, expected] of Object.entries(expectedTabs)) {
      await actual.page.locator(`[data-room="${tab}"]`).click();
      const state = await actual.page.locator("#sample .scope-row span").allTextContents();
      record(`${tab} written-plan tab state`, JSON.stringify(state) === JSON.stringify(expected), state);
    }
    await actual.page.goto(`${origin}${route}#coverage`);
    record("direct FAQ hash opens answer", await actual.page.locator("#coverage").getAttribute("open") !== null);
  }
  await actual.page.close();
}

const metadataPage = await browser.newPage();
const metadataResponse = await metadataPage.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
const metadata = await metadataPage.evaluate(() => ({
  canonical: document.querySelector('link[rel="canonical"]')?.href,
  robots: document.querySelector('meta[name="robots"]')?.content,
  title: document.title
}));
record("production canonical", metadata.canonical === `https://aseptaclean.com${route}`, metadata.canonical);
record("production indexing policy retained", metadata.robots === "index, follow", metadata.robots);
record("locked title retained", metadata.title === "Hoarding Cleanup in San Jose, South Bay & Peninsula | Aseptaclean", metadata.title);
record("metadata route returns 200", metadataResponse?.status() === 200, metadataResponse?.status());
await metadataPage.close();

const sitemap = await (await fetch(`${origin}/sitemap.xml`)).text();
record("sitemap contains new campaign route", sitemap.includes(`https://aseptaclean.com${route}`));
record("sitemap omits former campaign route", !sitemap.includes("https://aseptaclean.com/hoarding-cleanup-san-jose/assessment/"));

await browser.close();
server.close();

const failures = checks.filter((check) => !check.pass);
await writeFile(join(outputDir, "results.json"), JSON.stringify({ route, checks, failures }, null, 2));
console.log(`${checks.length - failures.length}/${checks.length} checks passed.`);
console.log(`Results: ${join(outputDir, "results.json")}`);
if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure.name}: ${JSON.stringify(failure.detail)}`));
  process.exit(1);
}
