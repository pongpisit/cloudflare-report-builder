import { test, expect } from "@playwright/test";
import { summarizeVisitorPqc, classifyKeyExchangeGroup } from "../../shared/pqc";
import { appsecFactPack } from "../../apps/api/src/services/exec-facts";
import { renderAppsecFullReport } from "../../apps/api/src/services/full-report-html";
import { fetchTlsKeyExchangeBreakdown } from "../../apps/api/src/services/cf-graphql";
import { appsecExample } from "../../scripts/example-fixtures";

test("visitor PQC helper distinguishes ML-KEM, obsolete Kyber, observed 0%, no known groups, and unavailable", () => {
  expect(classifyKeyExchangeGroup("X25519MLKEM768")).toBe("mlkem");
  expect(classifyKeyExchangeGroup("X25519Kyber768Draft00")).toBe("legacy-kyber");
  expect(classifyKeyExchangeGroup("X25519")).toBe("classical");
  expect(classifyKeyExchangeGroup("UNK")).toBe("unknown");
  expect(classifyKeyExchangeGroup("NONE")).toBe("unknown");
  expect(classifyKeyExchangeGroup("")).toBe("unknown");

  const mixed = summarizeVisitorPqc([
    { group: "X25519MLKEM768", requests: 450 },
    { group: "X25519Kyber768Draft00", requests: 50 },
    { group: "X25519", requests: 500 },
    { group: "UNK", requests: 1000 },
  ]);
  expect(mixed.status).toBe("measured");
  expect(mixed.adoptionPct).toBe(50);
  expect(mixed.mlkemPct).toBe(45);
  expect(mixed.legacyKyberPct).toBe(5);
  expect(mixed.knownGroupCoveragePct).toBe(50);
  expect(mixed.unknownGroupPct).toBe(50);

  const observedZero = summarizeVisitorPqc([
    { group: "X25519", requests: 800 },
    { group: "UNK", requests: 200 },
  ]);
  expect(observedZero.status).toBe("measured");
  expect(observedZero.adoptionPct).toBe(0);
  expect(observedZero.mlkemPct).toBe(0);
  expect(observedZero.legacyKyberPct).toBe(0);

  const onlyUnknown = summarizeVisitorPqc([{ group: "UNK", requests: 500 }, { group: "NONE", requests: 100 }]);
  expect(onlyUnknown.status).toBe("no-applicable-requests");
  expect(onlyUnknown.adoptionPct).toBeNull();
  expect(onlyUnknown.unknownGroupPct).toBe(100);

  const unavailable = summarizeVisitorPqc([], { unavailable: true });
  expect(unavailable.status).toBe("unavailable");
  expect(unavailable.adoptionPct).toBeNull();
  expect(unavailable.knownGroupCoveragePct).toBeNull();
});

test("fetchTlsKeyExchangeBreakdown rejects on GraphQL failure instead of returning empty data", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ errors: [{ message: "rate limited" }] }), { status: 200 });
  try {
    await expect(fetchTlsKeyExchangeBreakdown("synthetic-token", "0".repeat(32), "2026-11-16T00:00:00Z", "2026-11-16T23:59:59Z")).rejects.toThrow();
  } finally {
    globalThis.fetch = original;
  }
});

test("executive facts and fallback HTML report keep PQC scope honest across measured, no-known-group, and unavailable states", () => {
  const base = appsecExample() as unknown as Record<string, unknown>;

  const measured = {
    ...base,
    tlsKeyExchangeBreakdown: [
      { group: "X25519MLKEM768", requests: 600, pct: 30, isPqc: true, isUnknown: false },
      { group: "X25519Kyber768Draft00", requests: 200, pct: 10, isPqc: true, isUnknown: false },
      { group: "X25519", requests: 200, pct: 10, isPqc: false, isUnknown: false },
      { group: "UNK", requests: 1000, pct: 50, isPqc: false, isUnknown: true },
    ],
  };
  const measuredFact = appsecFactPack(measured as never).pack.sections.find(s => s.id === "posture")!.facts.find(f => f.id === "p-pqc")!.text;
  expect(measuredFact).toContain("80% used hybrid post-quantum key exchange (60% ML-KEM, 20% obsolete Kyber draft)");
  expect(measuredFact).toContain("50% of observed requests had no recorded key exchange group");
  expect(measuredFact).toContain("origin PQC and post-quantum certificate authentication are not measured");

  const unavailable = { ...base, tlsKeyExchangeBreakdown: [], errors: { tlsKeyExchange: "GraphQL failed" } };
  const unavailFact = appsecFactPack(unavailable as never).pack.sections.find(s => s.id === "posture")!.facts.find(f => f.id === "p-pqc")!.text;
  expect(unavailFact).toContain("unavailable");
  expect(unavailFact).not.toContain("0%");

  const html = renderAppsecFullReport(unavailable as never, { scheduleName: "S", message: "", isPoc: false, aiSummary: "" });
  expect(html).toContain("Unavailable");
  expect(html).toContain("Not measured");
  expect(html).not.toContain("PQC adoption is 0%");

  const noKnown = { ...base, tlsKeyExchangeBreakdown: [{ group: "UNK", requests: 500, pct: 100, isPqc: false, isUnknown: true }] };
  const noKnownFact = appsecFactPack(noKnown as never).pack.sections.find(s => s.id === "posture")!.facts.find(f => f.id === "p-pqc")!.text;
  expect(noKnownFact).toContain("No visitor requests recorded a known TLS key exchange group");
  expect(noKnownFact).not.toContain("0%");
});

test("AppSec report page renders PQC panel with request-weighted scope, ML-KEM vs obsolete Kyber, and unmeasured origin/CA disclosure", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  const payload = {
    ...appsecExample(),
    tlsKeyExchangeBreakdown: [
      { group: "X25519MLKEM768", requests: 450, pct: 22.5, isPqc: true, isUnknown: false, pqcClass: "mlkem" },
      { group: "X25519Kyber768Draft00", requests: 50, pct: 2.5, isPqc: true, isUnknown: false, pqcClass: "legacy-kyber" },
      { group: "X25519", requests: 500, pct: 25, isPqc: false, isUnknown: false, pqcClass: "classical" },
      { group: "UNK", requests: 1000, pct: 50, isPqc: false, isUnknown: true, pqcClass: "unknown" },
    ],
    pqcStatus: "measured",
    pqcAdoptionPct: 50,
    pqcMlkemPct: 45,
    pqcLegacyKyberPct: 5,
    pqcApplicableCoveragePct: 50,
    pqcUnknownPct: 50,
  };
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

  const panel = page.getByTestId("pqc-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Visitor → Cloudflare PQC Key Exchange");
  await expect(panel).toContainText("50%");
  await expect(panel).toContainText("45% standardized ML-KEM");
  await expect(panel).toContainText("5% obsolete Kyber draft");
  await expect(panel).toContainText("50% of observed requests had no recorded key exchange group");
  await expect(panel).toContainText("Cloudflare → origin key exchange");
  await expect(panel).toContainText("Not measured");
  await expect(panel).toContainText("Q1 2027");
  await expect(panel).not.toContainText("Post-Quantum Cryptography Readiness");
  expect(errors).toEqual([]);
});
