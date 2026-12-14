import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { appsecExample } from "../../scripts/example-fixtures";

const sections = [
  { id: "posture", title: "Security posture", body: "Requests are protected by managed rules. The zone handled 1,000 requests.", items: [
    { text: "The zone handled 1,000 requests.", severity: "info", tag: "Traffic" },
    { text: "Rate limiting rules cover the login path.", severity: "low", tag: "Rules" },
  ] },
  { id: "trends", title: "Key attack trends", body: "Attack traffic was steady.", items: [], topics: [
    { id: "bots", title: "Bots", body: "Automated traffic was 25% of requests.", items: [
      { text: "Automated traffic was 25% of requests.", tag: "Bots" },
      { text: "Verified crawlers made 10% of requests.", tag: "Bots" },
    ] },
  ] },
];

async function openReport(page: Page, appsec = appsecExample() as unknown, neutral = false) {
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/appsec") return route.fulfill({ json: { ok: true, appsec } });
    if (path === "/api/appsec-summary") return route.fulfill({ json: { ok: true, sections, credit: "Written with Cloudflare Workers AI.", radar: { ok: false, reason: "offline" }, generatedAt: "2026-11-18T00:00:00Z" } });
    if (path === "/api/zones") return route.fulfill({ json: { ok: true, zones: [{ id: "1".repeat(32), name: "app.example.com", plan: "Pro" }] } });
    return route.fulfill({ json: { ok: true, email: null } });
  });
  await page.goto("/");
  await page.getByPlaceholder("Paste your Cloudflare API token").fill("synthetic-token");
  await page.getByPlaceholder("32-character hex account ID").fill("0".repeat(32));
  await page.getByRole("button", { name: "Fetch Zones", exact: true }).click();
  await expect(page.locator("select").first()).not.toHaveValue("");
  if (neutral) await page.locator("#isPocCheckbox").uncheck();
  await page.getByRole("button", { name: /Generate .*Report/ }).click();
  await expect(page.getByTestId("exec-summary")).toBeVisible();
  return errors;
}

test("the report contents link to the sections that actually rendered, without page numbers or a fixed period", async ({ page }) => {
  const errors = await openReport(page);
  const contents = page.getByRole("navigation", { name: "Report contents" });
  const links = contents.getByRole("link");
  await expect(links.first()).toHaveText("Executive Summary");
  const hrefs = await links.evaluateAll(nodes => nodes.map(n => n.getAttribute("href")!));
  expect(hrefs.length).toBeGreaterThan(10);
  expect(new Set(hrefs).size).toBe(hrefs.length);
  for (const href of hrefs) await expect(page.locator(href)).toHaveCount(1);
  // Zone settings (and other data-dependent sections) are listed only when they render content.
  const rendered = await page.locator("[data-report-entry]").evaluateAll(nodes => nodes.filter(n => n.querySelector("h2")).map(n => `#${n.id}`));
  expect(hrefs).toEqual(rendered);
  // Contents must not invent page numbers or claim a 30-day window for a 7-day report.
  const text = await contents.innerText();
  expect(text).not.toMatch(/\b\d{1,2}\s*$/m);
  expect(await page.locator("body").innerText()).not.toMatch(/30-day/i);

  await contents.getByRole("link", { name: "Visitor Analytics" }).click();
  await expect(page.locator("#report-visitors")).toBeInViewport();
  expect(errors).toEqual([]);
});

test("neutral contents omit absent sections and print the same actual links", async ({ page }) => {
  const data = appsecExample();
  data.zoneSettings = {};
  const errors = await openReport(page, data, true);
  const contents = page.getByRole("navigation", { name: "Report contents" });
  await expect(contents.getByRole("link", { name: "Cost Savings Analysis" })).toHaveCount(0);
  await expect(contents.getByRole("link", { name: "Security Recommendations" })).toHaveCount(0);
  await expect(contents.getByRole("link", { name: "Zone Settings Audit" })).toHaveCount(0);
  await page.emulateMedia({ media: "print" });
  await expect(contents).toBeVisible();
  await expect(contents.getByRole("link", { name: "Executive Summary" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("executive evidence is disclosed once, not repeated beside prose, and prints expanded", async ({ page }) => {
  const errors = await openReport(page);
  const posture = page.locator('[data-section="posture"]');
  // The first item is already a sentence in the prose, so only the new item remains as evidence.
  const evidence = posture.locator("details.exec-evidence");
  await expect(evidence).toHaveCount(1);
  await expect(evidence.locator("summary")).toHaveText("Supporting evidence (1)");
  await expect(evidence.getByText("The zone handled 1,000 requests.")).toHaveCount(0);
  await expect(evidence.getByText("Rate limiting rules cover the login path.")).toBeHidden();
  await evidence.locator("summary").click();
  await expect(evidence.getByText("Rate limiting rules cover the login path.")).toBeVisible();

  const topic = page.locator('[data-topic="bots"]');
  await expect(topic).toContainText("Automated traffic was 25% of requests.");
  await expect(topic.locator("details > summary")).toHaveText("Evidence (1)");
  await expect(topic.locator("details").getByText("Verified crawlers made 10% of requests.")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(topic.locator(".exec-evidence-print").getByText("Verified crawlers made 10% of requests.")).toBeVisible();
  await expect(topic.locator("details")).toBeHidden();
  const pdf = await page.pdf({ format: "A4", printBackground: true });
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  expect(errors).toEqual([]);
});

test("the print strip distinguishes request cache hit from bandwidth cache hit", async ({ page }) => {
  const data = appsecExample();
  data.summary.cacheHitRatePct = 61.2; data.summary.cacheBandwidthHitRatePct = 84.7;
  const errors = await openReport(page, data);
  await page.emulateMedia({ media: "print" });
  const strip = page.getByTestId("print-key-metrics");
  await expect(strip).toBeVisible();
  await expect(strip).toContainText("Request cache hit rate");
  await expect(strip).toContainText("61.2%");
  await expect(strip).toContainText("Bandwidth cache hit rate");
  await expect(strip).toContainText("84.7%");
  expect(errors).toEqual([]);
});

test("missing bandwidth cache data is not replaced with the request rate", async ({ page }) => {
  const data = appsecExample();
  (data.summary as unknown as { cacheBandwidthHitRatePct: number | null }).cacheBandwidthHitRatePct = null;
  data.summary.cacheHitRatePct = 61.2;
  const errors = await openReport(page, data);
  await page.emulateMedia({ media: "print" });
  const strip = page.getByTestId("print-key-metrics");
  await expect(strip.getByText("Request cache hit rate").locator("..")).toContainText("61.2%");
  await expect(strip.getByText("Bandwidth cache hit rate").locator("..")).toContainText("Unavailable");
  expect(errors).toEqual([]);
});

test("saved HTML has the AppSec title, no Recharts measurement helper, and a compact responsive map", async ({ page }) => {
  const errors = await openReport(page);
  await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  const map = page.getByRole("img", { name: /World map of requests by country/ });
  await expect(map).toBeVisible();
  const pathBytes = await map.locator("path").evaluateAll(nodes => nodes.reduce((n, p) => n + (p.getAttribute("d")?.length ?? 0), 0));
  expect(pathBytes).toBeLessThan(650_000); // was about 1.8 MB with the unsimplified 50m geometry
  await expect(map).toHaveAttribute("viewBox", /^0 0 \d+ 300$/);
  await expect(map.locator("path[fill='#F5F5F4']")).toHaveCount(1);
  expect(await map.locator("path").count()).toBeLessThan(20);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Save to HTML/ }).click();
  const file = await (await download).path();
  const html = readFileSync(file!, "utf8");
  expect(html).toMatch(/<title>Application Security &amp; Performance Report — app\.example\.com<\/title>/);
  expect(html).not.toContain("Cloudflare Report Builder</title>");
  expect(html).not.toContain("recharts_measurement_span");
  expect(html).toContain('aria-label="Report contents"');
  // The downloaded document has no scripts; native navigation and disclosure
  // still work, and print reveals its evidence without JavaScript.
  const offline = await page.context().newPage();
  await offline.setContent(html);
  await expect(offline.getByRole("navigation", { name: "Report contents" }).getByRole("link", { name: "Visitor Analytics" })).toHaveAttribute("href", "#report-visitors");
  const disclosure = offline.locator('[data-section="posture"] details.exec-evidence');
  await expect(disclosure.getByText("Rate limiting rules cover the login path.")).toBeHidden();
  await disclosure.locator("summary").click();
  await expect(disclosure.getByText("Rate limiting rules cover the login path.")).toBeVisible();
  await offline.emulateMedia({ media: "print" });
  await expect(offline.locator('[data-section="posture"] .exec-evidence-print').getByText("Rate limiting rules cover the login path.")).toBeVisible();
  await offline.close();
  expect(errors).toEqual([]);
});

test("the PQC donut is drawn fully inside its chart area, clear of the legend", async ({ page }) => {
  const data = appsecExample() as unknown as Record<string, unknown>;
  const total = 196_900_000;
  data.tlsKeyExchangeBreakdown = [
    { group: "X25519MLKEM768", requests: total * 0.854, pct: 85.4, isPqc: true, isUnknown: false },
    { group: "X25519", requests: total * 0.139, pct: 13.9, isPqc: false, isUnknown: false },
    { group: "P-256", requests: total * 0.006, pct: 0.6, isPqc: false, isUnknown: false },
    { group: "X25519Kyber768Draft00", requests: total * 0.001, pct: 0.1, isPqc: true, isUnknown: false },
  ];
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors = await openReport(page, data);
  const panel = page.getByTestId("pqc-panel");
  await panel.scrollIntoViewIfNeeded();
  const geometry = (panel: ReturnType<Page["getByTestId"]>) => panel.evaluate((el) => {
    const surface = el.querySelector("svg.recharts-surface")!.getBoundingClientRect();
    const ring = el.querySelector("path.recharts-sector")!.getBoundingClientRect();
    const legend = el.querySelector('[aria-label="Chart legend"]')!.getBoundingClientRect();
    return { surfaceTop: surface.top, surfaceLeft: surface.left, surfaceRight: surface.right, ringTop: ring.top, ringBottom: ring.bottom, ringLeft: ring.left, ringRight: ring.right, legendTop: legend.top };
  });
  const assertFits = async (chart: typeof panel) => {
    const bounds = await geometry(chart);
    expect(bounds.ringTop).toBeGreaterThanOrEqual(bounds.surfaceTop);
    expect(bounds.ringLeft).toBeGreaterThanOrEqual(bounds.surfaceLeft);
    expect(bounds.ringRight).toBeLessThanOrEqual(bounds.surfaceRight);
    expect(bounds.ringBottom).toBeLessThanOrEqual(bounds.legendTop);
  };
  await assertFits(panel);
  await page.setViewportSize({ width: 375, height: 850 });
  await assertFits(panel);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Save to HTML/ }).click();
  const offline = await page.context().newPage();
  await offline.setViewportSize({ width: 1440, height: 1000 });
  await offline.setContent(readFileSync((await (await download).path())!, "utf8"));
  const exportedPanel = offline.getByTestId("pqc-panel");
  await assertFits(exportedPanel);
  await offline.emulateMedia({ media: "print" });
  await assertFits(exportedPanel);
  await offline.close();
  expect(errors).toEqual([]);
});
