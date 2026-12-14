import { test, expect, type Page } from "@playwright/test";
import { wafInventory, actionBreakdown, formatSeconds } from "../../shared/waf-inventory";
import { rateLimitCoverage } from "../../shared/rate-limiting";
import { appsecExample } from "../../scripts/example-fixtures";

const rule = (id: string, phase: string, action: string, enabled = true, extra: Record<string, unknown> = {}) =>
  ({ id, description: `rule ${id}`, action, enabled, expression: `http.host eq "${id}.example.com"`, phase, rulesetName: "x", ...extra });

const mixedRules = () => [
  rule("f1", "http_request_firewall_custom", "block"),
  rule("f2", "http_request_firewall_custom", "managed_challenge"),
  rule("f3", "http_request_firewall_custom", "log"),
  rule("f4", "http_request_firewall_custom", "skip"),
  rule("f5", "http_request_firewall_custom", "block", false),
  rule("f6", "http_request_firewall_custom", "block"),
  rule("f7", "http_request_firewall_custom", "challenge"),
  rule("m1", "http_ratelimit", "block", true, { ratelimit: { requests_per_period: 100, period: 60, characteristics: ["ip.src"], mitigation_timeout: 600 } }),
  rule("m2", "http_ratelimit", "log"),
  rule("m3", "http_ratelimit", "block", false),
  rule("b1", "http_request_sbfm", "managed_challenge"),
];
const legacy = () => [
  { id: "l1", description: "Old login limit", threshold: 50, period: 60, action: "ban", enabled: true },
  { id: "l2", description: "Old API limit", threshold: 500, period: 90, action: "simulate", enabled: false },
];

test("inventory keeps custom firewall, modern rate limiting, legacy rate limiting and other rules apart", () => {
  const inv = wafInventory({ customWafRules: mixedRules(), rateLimitRules: legacy() });
  expect(inv.customFirewall).toMatchObject({ configured: 7, enabled: 6, disabled: 1, enforcing: 4, blocking: 2, challenging: 2, logOnly: 1, byAction: { block: 2, managed_challenge: 1, log: 1, skip: 1, challenge: 1 } });
  expect(inv.modernRateLimit).toMatchObject({ configured: 3, enabled: 2, enforcing: 1, logOnly: 1 });
  expect(inv.legacyRateLimit).toMatchObject({ configured: 2, enabled: 1 });
  expect(inv.otherRules).toMatchObject({ configured: 1, enabled: 1 });
  expect(inv.rulesUnavailable).toBe(false);
});

test("rate limiting totals are exactly rateLimitCoverage over both sources", () => {
  const rules = mixedRules(), old = legacy();
  const inv = wafInventory({ customWafRules: rules, rateLimitRules: old });
  const cov = rateLimitCoverage({ legacy: old, rules });
  expect(inv.rateLimit).toMatchObject(cov);
  expect(inv.rateLimit).toMatchObject({ active: 3, total: 5, legacyConfigured: 2, modernConfigured: 3, partial: false });
});

test("rules that could not be read are flagged partial instead of reading as zero", () => {
  const inv = wafInventory({ customWafRules: [], rateLimitRules: legacy(), errors: { customWafRules: "Could not list the zone's rulesets" } });
  expect(inv.rulesUnavailable).toBe(true);
  expect(inv.rateLimit.partial).toBe(true);
  expect(inv.rateLimit.legacyConfigured).toBe(2);
  expect(wafInventory({ customWafRules: [] }).rulesUnavailable).toBe(false);
});

test("action breakdown derives Other, never goes negative and never divides by zero", () => {
  expect(actionBreakdown({ ruleId: "r", description: "", totalHits: 100, blocks: 60, challenges: 10, logs: 5 })).toMatchObject({ block: 60, challenge: 10, log: 5, other: 25, total: 100, pct: { block: 60, challenge: 10, log: 5, other: 25 } });
  // Inconsistent upstream data (known actions exceed hits) is clamped, not reported as negative.
  expect(actionBreakdown({ ruleId: "r", description: "", totalHits: 5, blocks: 8, challenges: 0, logs: 0 })).toMatchObject({ other: 0, total: 8 });
  expect(actionBreakdown({ ruleId: "r", description: "", totalHits: 0, blocks: 0, challenges: 0, logs: 0 })).toMatchObject({ total: 0, pct: { block: 0, other: 0 } });
});

test("period formatting is exact and never fractional", () => {
  expect([formatSeconds(10), formatSeconds(60), formatSeconds(90), formatSeconds(600), formatSeconds(3600), formatSeconds(5400), formatSeconds(undefined)])
    .toEqual(["10s", "1m", "90s", "10m", "1h", "90m", "—"]);
});

// ─── Browser rendering ────────────────────────────────────────────────────────

async function openReport(page: Page, payload: unknown) {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/appsec") return route.fulfill({ json: { ok: true, appsec: payload } });
    if (path === "/api/appsec-summary") return route.fulfill({ json: { ok: true, sections: [], credit: "", radar: { ok: false, reason: "offline" }, generatedAt: "2026-11-18T00:00:00Z" } });
    if (path === "/api/zones") return route.fulfill({ json: { ok: true, zones: [{ id: "1".repeat(32), name: "app.example.com", plan: "Pro" }] } });
    return route.fulfill({ json: { ok: true, email: null } });
  });
  await page.goto("/");
  await page.getByPlaceholder("Paste your Cloudflare API token").fill("synthetic-token");
  await page.getByPlaceholder("32-character hex account ID").fill("0".repeat(32));
  await page.getByRole("button", { name: "Fetch Zones", exact: true }).click();
  await expect(page.locator("select").first()).not.toHaveValue("");
  await page.getByRole("button", { name: /Generate .*Report/ }).click();
  return errors;
}

const rulesSection = (page: Page) => page.locator("section.report-section", { has: page.getByRole("heading", { name: "Security Rules" }) });

test("Security Rules shows each family separately, with enabled-of-configured matching rateLimitCoverage", async ({ page }) => {
  const payload = { ...appsecExample(), customWafRules: mixedRules(), rateLimitRules: legacy(), errors: {} };
  const errors = await openReport(page, payload);
  const section = rulesSection(page);
  await expect(section).toBeVisible();

  const kpi = (name: string) => section.locator("div.rounded-xl", { has: page.getByText(name, { exact: true }) }).first();
  await expect(kpi("Custom firewall rules")).toContainText("6");
  await expect(kpi("Custom firewall rules")).toContainText("enabled of 7 configured");
  await expect(kpi("Rate limiting rules")).toContainText("3");
  await expect(kpi("Rate limiting rules")).toContainText("enabled of 5 configured · 3 modern, 2 legacy");

  await expect(section.getByRole("heading", { name: "Custom firewall rules" })).toBeVisible();
  await expect(section.getByRole("heading", { name: "Rate limiting rules", exact: true })).toBeVisible();
  await expect(section.getByRole("heading", { name: "Legacy rate limiting rules" })).toBeVisible();
  await expect(section.getByRole("heading", { name: "Bot and other zone rules" })).toBeVisible();
  // Modern rate limiting rules are no longer mixed into the custom firewall list.
  const custom = section.locator("section", { has: page.getByRole("heading", { name: "Custom firewall rules" }) });
  await expect(custom.getByText("rule m1")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("rule rows are accessible disclosures and the filter narrows the list with a live count", async ({ page }) => {
  await openReport(page, { ...appsecExample(), customWafRules: mixedRules(), rateLimitRules: [], errors: {} });
  const custom = rulesSection(page).locator("section", { has: page.getByRole("heading", { name: "Custom firewall rules" }) });

  const row = custom.getByRole("button", { name: /rule f1/ });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  const panelId = await row.getAttribute("aria-controls");
  await expect(page.locator(`[id="${panelId}"]`)).toBeHidden();
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`[id="${panelId}"]`)).toBeVisible();
  await expect(page.locator(`[id="${panelId}"]`)).toContainText('http.host eq "f1.example.com"');

  const statusGroup = custom.getByRole("group", { name: "Filter custom firewall rules by status" });
  await statusGroup.getByRole("button", { name: "Disabled" }).click();
  await expect(statusGroup.getByRole("button", { name: "Disabled" })).toHaveAttribute("aria-pressed", "true");
  await expect(custom.getByRole("status")).toContainText("Filtered: showing 1 of 7 custom firewall rules");
  await expect(custom.getByRole("button", { name: /rule f5/ })).toBeVisible();
  await expect(custom.getByRole("button", { name: /rule f1/, includeHidden: true })).toBeHidden();

  await statusGroup.getByRole("button", { name: "All" }).click();
  await custom.getByLabel("Search description or expression").fill("f6.example");
  await expect(custom.getByRole("status")).toContainText("showing 1 of 7");
  await custom.getByLabel("Search description or expression").fill("nothing-matches");
  await expect(custom).toContainText("No custom firewall rules match the current filter.");
});

test("print keeps every expression visible and drops the screen-only filter", async ({ page }) => {
  await openReport(page, { ...appsecExample(), customWafRules: mixedRules(), rateLimitRules: [], errors: {} });
  const custom = rulesSection(page).locator("section", { has: page.getByRole("heading", { name: "Custom firewall rules" }) });
  await expect(custom.getByText('http.host eq "f1.example.com"')).toBeHidden();
  await custom.getByLabel("Search description or expression").fill("f1.example");
  await expect(custom.getByText('http.host eq "f7.example.com"')).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await expect(custom.getByText('http.host eq "f1.example.com"')).toBeVisible();
  await expect(custom.getByText('http.host eq "f7.example.com"')).toBeVisible();
  await expect(custom.getByRole("group", { name: "Filter custom firewall rules by status" })).toBeHidden();
});

test("unreadable rules are reported as unavailable, never as zero or as 'no rules configured'", async ({ page }) => {
  await openReport(page, { ...appsecExample(), customWafRules: [], rateLimitRules: legacy(), errors: { customWafRules: "Could not list the zone's rulesets" } });
  const section = rulesSection(page);
  await expect(section).toContainText("Rules could not be read");
  await expect(section).toContainText("not zero, they are unknown");
  await expect(section.getByText("Unavailable").first()).toBeVisible();
  await expect(section).not.toContainText("No custom, rate limiting or bot rules configured");
  await expect(section).toContainText("modern rules unreadable · legacy API: 1 of 2 enabled");
  await expect(section.getByRole("heading", { name: "Legacy rate limiting rules" })).toBeVisible();
});

test("a zone with nothing configured (and nothing unreadable) says so", async ({ page }) => {
  await openReport(page, { ...appsecExample(), customWafRules: [], rateLimitRules: [], errors: {} });
  await expect(rulesSection(page)).toContainText("No custom, rate limiting or bot rules configured");
});

test("WAF card makes no managed-deployment claim from the ruleset list, and rule effectiveness shows the action mix", async ({ page }) => {
  const payload = {
    ...appsecExample(),
    wafManagedRules: [
      { id: "a", name: "Cloudflare Managed Ruleset", phase: "http_request_firewall_managed", enabled: true },
      { id: "b", name: "Cloudflare OWASP Core Ruleset", phase: "http_request_firewall_managed", enabled: true },
      { id: "c", name: "DDoS L7 ruleset", phase: "ddos_l7", enabled: true },
      { id: "d", name: "default", phase: "http_ratelimit", enabled: true },
    ],
    wafAttackClassification: [],
    wafRuleEffectiveness: [{ ruleId: "r1", description: "Example mixed rule", totalHits: 1000, blocks: 600, challenges: 100, logs: 50, blockRate: 60 }],
    errors: {},
  };
  await openReport(page, payload);
  const waf = page.locator("div.report-section", { has: page.getByRole("heading", { name: "WAF & Firewall Events" }) });
  await expect(waf.getByText("Managed WAF Deployment", { exact: true })).toBeVisible();
  await expect(waf).toContainText("Not verified");
  await expect(waf).not.toContainText("Active Rulesets");
  await expect(waf).not.toContainText("of 4 rulesets");

  const table = waf.getByRole("table", { name: /rule effectiveness/i });
  await expect(table).toBeVisible();
  for (const h of ["Block", "Chall.", "Log", "Other", "Block %"]) await expect(table.getByRole("columnheader", { name: h, exact: true })).toBeVisible();
  const row = table.getByRole("row").nth(1);
  await expect(row.getByRole("cell").nth(2)).toHaveText("600");
  await expect(row.getByRole("cell").nth(3)).toHaveText("100");
  await expect(row.getByRole("cell").nth(4)).toHaveText("50");
  await expect(row.getByRole("cell").nth(5)).toHaveText("250"); // skip/allow/etc. = 1000 - 600 - 100 - 50
  await expect(row.getByRole("cell").nth(6)).toHaveText("60%");
});

test("an unread WAF event series is Unavailable, not 0", async ({ page }) => {
  await openReport(page, { ...appsecExample(), wafTimeSeries: [], errors: { wafSeries: "GraphQL failed" } });
  const waf = page.locator("div.report-section", { has: page.getByRole("heading", { name: "WAF & Firewall Events" }) });
  await expect(waf.getByText("Unavailable").first()).toBeVisible();
  await expect(waf).toContainText("Event data could not be read");
});
