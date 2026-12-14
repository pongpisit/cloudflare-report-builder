import { test, expect } from "@playwright/test";
import { appsecExample } from "../../scripts/example-fixtures";
import { appsecFactPack } from "../../apps/api/src/services/exec-facts";
import {
  categorizeReferrer,
  fetchCountryDistribution,
  fetchDdosTimeSeries,
  fetchDdosVectors,
  fetchDnsRecordSummary,
  fetchHttpRequestsHourly,
  fetchTopReferrers,
  fetchWafTimeSeries,
  fetchWafTopCountries,
  fetchWafTopPaths,
  formatAiCrawlerShare,
  isSameZoneHost,
} from "../../apps/api/src/services/cf-graphql";
import { generateAppsecData } from "../../apps/api/src/routes/fetch-appsec";

// All data below is synthetic.
const TS = ["2026-11-16T00:00:00Z", "2026-11-17T00:00:00Z"] as const;

type Handler = (query: string, variables: Record<string, unknown>) => unknown;

/** Mocks fetch: GraphQL goes to `gql` (by query text), everything else to `rest` (by URL). */
async function withFetch<T>(
  gql: Handler,
  rest: (url: string) => unknown,
  run: (queries: { query: string; variables: Record<string, unknown> }[]) => Promise<T>
): Promise<T> {
  const original = globalThis.fetch;
  const queries: { query: string; variables: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/graphql")) {
      const body = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
      queries.push(body);
      const zone = gql(body.query, body.variables);
      if (zone instanceof Error) return Response.json({ errors: [{ message: zone.message }] });
      return Response.json({ data: { viewer: { zones: [zone ?? {}] } } });
    }
    const out = rest(url);
    if (out === undefined) return new Response("{}", { status: 500 });
    return Response.json(out);
  }) as typeof fetch;
  try { return await run(queries); } finally { globalThis.fetch = original; }
}

const noRest = () => undefined;

// ─── Unique visitors ──────────────────────────────────────────────────────────

test("hourly HTTP buckets never query or carry per-bucket distinct visitors", async () => {
  const rows = [0, 1].map(i => ({ dimensions: { timeslot: `2026-11-16T0${i}:00:00Z` }, uniq: { uniques: 100 }, sum: { requests: 10, cachedRequests: 1, bytes: 5, cachedBytes: 1, threats: 0, pageViews: 3 } }));
  await withFetch(() => ({ httpRequests1hGroups: rows }), noRest, async queries => {
    const series = await fetchHttpRequestsHourly("t", "z", TS[0], TS[1]);
    expect(series).toHaveLength(2);
    expect(queries[0].query).not.toContain("uniq");
    expect(series.every(d => !("unique" in d))).toBe(true);
  });
});

// ─── Firewall actions, countries, DDoS ────────────────────────────────────────

test("firewall time series maps every challenge variant and ignores unrelated actions", async () => {
  const group = (action: string, count: number) => ({ dimensions: { date: "2026-11-16", action }, count });
  await withFetch(() => ({ firewallEventsAdaptiveGroups: [
    group("block", 10), group("managed_challenge", 4), group("js_challenge", 3), group("jschallenge", 2), group("challenge", 1),
    group("legacy_challenge", 1), group("log", 5), group("skip", 6), group("challenge_solved", 100), group("allow", 100), group("connection_close", 7),
  ] }), noRest, async queries => {
    const [day] = await fetchWafTimeSeries("t", "z", TS[0], TS[1]);
    expect(day).toMatchObject({ block: 10, managed_challenge: 4, challenge: 7, log: 5, skip: 6 });
    // The old 200-row cap truncated 30-day windows; a datetime window needs Time variables.
    expect(queries[0].query).toMatch(/limit: ([5-9]\d{3}|\d{5,})/);
    expect(queries[0].query).toContain("$since: Time!");
  });
});

test("top countries are grouped by country alone: one row each, and the query does not ask for action", async () => {
  await withFetch(() => ({ firewallEventsAdaptiveGroups: [
    { dimensions: { clientCountryName: "Aland" }, count: 50 },
    { dimensions: { clientCountryName: "Borduria" }, count: 20 },
    { dimensions: { clientCountryName: "Aland" }, count: 5 },
  ] }), noRest, async queries => {
    const rows = await fetchWafTopCountries("t", "z", TS[0], TS[1], 10);
    expect(rows).toEqual([{ country: "Aland", count: 55 }, { country: "Borduria", count: 20 }]);
    expect(queries[0].query).not.toMatch(/dimensions \{[^}]*action/);
  });
  await withFetch(() => ({ firewallEventsAdaptiveGroups: [{ dimensions: { clientRequestHTTPHost: "a.example", clientRequestPath: "/x" }, count: 3 }] }), noRest, async queries => {
    expect(await fetchWafTopPaths("t", "z", TS[0], TS[1], 10)).toEqual([{ host: "a.example", path: "/x", url: "a.example/x", count: 3 }]);
    expect(queries[0].query).not.toMatch(/dimensions \{[^}]*action/);
  });
});

test("country distribution counts only blocked or challenged events as threats", async () => {
  await withFetch(query => query.includes("CountryThreats")
    ? { firewallEventsAdaptiveGroups: [
        { dimensions: { clientCountryName: "Aland", action: "block" }, count: 10 },
        { dimensions: { clientCountryName: "Aland", action: "managed_challenge" }, count: 5 },
        { dimensions: { clientCountryName: "Aland", action: "log" }, count: 1000 },
        { dimensions: { clientCountryName: "Aland", action: "skip" }, count: 1000 },
      ] }
    : { httpRequestsAdaptiveGroups: [{ dimensions: { clientCountryName: "Aland" }, count: 500, sum: { edgeResponseBytes: 1 }, avg: { sampleInterval: 1 } }] },
  noRest, async () => {
    const rows = await fetchCountryDistribution("t", "z", TS[0], TS[1], 20);
    const aland = rows.find(r => r.clientCountryName === "Aland");
    expect(aland?.threats).toBe(15);
  });
});

test("DDoS series and vectors count mitigating actions only, not log-only detections", async () => {
  await withFetch(() => ({ firewallEventsAdaptiveGroups: [
    { dimensions: { date: "2026-11-16", action: "block" }, count: 7 },
    { dimensions: { date: "2026-11-16", action: "managed_challenge" }, count: 3 },
    { dimensions: { date: "2026-11-16", action: "log" }, count: 1000 },
    { dimensions: { date: "2026-11-17", action: "log" }, count: 50 },
  ] }), noRest, async () => {
    expect(await fetchDdosTimeSeries("t", "z", TS[0], TS[1])).toEqual([{ date: "2026-11-16", mitigated: 10 }]);
  });
  await withFetch(() => ({ firewallEventsAdaptiveGroups: [
    { dimensions: { ruleId: "v1", action: "block" }, count: 4 },
    { dimensions: { ruleId: "v1", action: "managed_challenge" }, count: 1 },
    { dimensions: { ruleId: "v2", action: "log" }, count: 99 },
  ] }), noRest, async () => {
    const vectors = await fetchDdosVectors("t", "z", TS[0], TS[1], 10);
    expect(vectors.map(v => [v.vector, v.count])).toEqual([["v1", 5]]);
  });
});

// ─── DNS pagination ───────────────────────────────────────────────────────────

test("DNS records are paged so proxied counts and the denominator come from the same records", async () => {
  const records = Array.from({ length: 1500 }, (_, i) => ({ type: i % 5 === 0 ? "TXT" : "A", proxied: i % 5 !== 0 && i % 2 === 0 }));
  const seenPages: string[] = [];
  await withFetch(() => ({}), url => {
    const u = new URL(url);
    const page = Number(u.searchParams.get("page") ?? 1), perPage = Number(u.searchParams.get("per_page"));
    seenPages.push(`${page}/${perPage}`);
    return { success: true, result: records.slice((page - 1) * perPage, page * perPage), result_info: { total_count: records.length, total_pages: Math.ceil(records.length / perPage) } };
  }, async () => {
    const summary = await fetchDnsRecordSummary("t", "z");
    expect(seenPages.length).toBeGreaterThan(1);
    expect(summary.totalRecords).toBe(1500);
    expect(summary.scannedRecords).toBe(1500);
    expect(summary.partial).toBe(false);
    expect(summary.proxiedCount + summary.dnsOnlyCount).toBe(1500);
    expect(summary.proxiedCount).toBe(records.filter(r => r.proxied).length);
    expect(summary.byType.reduce((t, r) => t + r.count, 0)).toBe(1500);
  });
});

test("a DNS scan cut short by a failing page is an error, never a partial count presented as complete", async () => {
  await withFetch(() => ({}), url => {
    const page = Number(new URL(url).searchParams.get("page") ?? 1);
    if (page > 1) return undefined;
    return { success: true, result: Array.from({ length: 1000 }, () => ({ type: "A", proxied: true })), result_info: { total_count: 2500, total_pages: 3 } };
  }, async () => {
    await expect(fetchDnsRecordSummary("t", "z")).rejects.toThrow(/HTTP 500/);
  });
});

// ─── Fact pack ────────────────────────────────────────────────────────────────

const base = () => appsecExample() as unknown as Record<string, unknown> & { summary: Record<string, unknown>; meta: { days: number } };
const text = (data: unknown) => appsecFactPack(data as never).pack.sections.flatMap(s => s.facts.map(f => `${s.id}| ${f.text}`)).join("\n");

test("unavailable unique visitors are omitted, not rendered as zero or as a sum of buckets", () => {
  const data = base();
  delete data.summary.uniqueVisitors;
  expect(text(data)).not.toMatch(/unique visitors/i);
  expect(text(data)).not.toMatch(/from 0 /);
});

test("firewall events are described as events, split by action, and never as threats or a share of requests", () => {
  const data = base();
  data.meta.days = 7;
  data.wafTimeSeries = [{ date: "2026-11-16", block: 400, challenge: 10, managed_challenge: 90, log: 1, skip: 1 }];
  data.summary.totalThreatsBlocked = 400;
  data.summary.totalThreatsChallenged = 100;
  data.summary.totalRequests = 1000;
  const out = text(data);
  expect(out).toContain("400 blocked firewall events and 100 challenged firewall events");
  expect(out).not.toMatch(/threats, which is|blocked or mitigated \d+ threats|% of requests\./);
  const snapshot = appsecFactPack(data as never).snapshot.metrics;
  expect(snapshot).toMatchObject({ wafBlockedEvents: 400, wafChallengedEvents: 100 });
  // The legacy combined key is not written, so a new report is never compared against an old combined snapshot.
  expect(snapshot).not.toHaveProperty("threatsBlocked");
});

test("a firewall data failure is not turned into zero blocked events", () => {
  const data = base();
  data.wafTimeSeries = [];
  data.summary.totalThreatsBlocked = 0;
  delete data.summary.totalThreatsChallenged;
  data.errors = { wafSeries: "GraphQL failed" };
  expect(text(data)).not.toContain("blocked firewall");
  expect(appsecFactPack(data as never).snapshot.metrics).not.toHaveProperty("wafBlockedEvents");
});

test("legacy reports without the new fields still produce a fact pack, with blocks separated from challenges", () => {
  const data = base();
  data.wafTimeSeries = [{ date: "2026-11-16", block: 30, challenge: 0, managed_challenge: 20, log: 0, skip: 0 }];
  data.summary.totalThreatsBlocked = 999; // legacy combined figure, not used when a series exists
  delete data.summary.totalThreatsChallenged;
  expect(text(data)).toContain("30 blocked firewall events and 20 challenged firewall events");
});

test("countries are listed once each, and are non-allow events rather than blocked traffic", () => {
  const data = base();
  data.wafTopCountries = [{ country: "Aland", countryName: "Aland", count: 30 }, { country: "Aland", countryName: "Aland", count: 20 }, { country: "Borduria", countryName: "Borduria", count: 10 }];
  const line = text(data).split("\n").find(l => l.startsWith("trends|") && l.includes("Aland"))!;
  expect(line).toContain("Aland (50)");
  expect(line.match(/Aland/g)).toHaveLength(1);
  expect(line).not.toMatch(/Most blocked traffic/);
  expect(line).toContain("non-allow security events");
});

test("a partial DNS scan is labelled partial and never produces a low-proxied finding", () => {
  const data = base();
  data.dnsRecordSummary = { totalRecords: 5000, proxiedCount: 10, dnsOnlyCount: 990, byType: [], scannedRecords: 1000, partial: true };
  const out = text(data);
  expect(out).toContain("10 of 1000 inspected DNS records");
  expect(out).toContain("partial scan");
  expect(out).not.toContain("Only 0%");
  const pack = appsecFactPack(data as never);
  expect(pack.snapshot.risks).not.toContain("dnsproxy");
  expect(pack.snapshot.metrics).not.toHaveProperty("dnsProxiedPct");
});

test("a failed DNS read neither claims 100% proxied nor 0 records", () => {
  const data = base();
  delete data.dnsRecordSummary;
  data.errors = { dnsRecordSummary: "DNS records HTTP 500" };
  const out = text(data);
  expect(out).not.toMatch(/DNS records are proxied/);
  expect(appsecFactPack(data as never).snapshot.metrics).not.toHaveProperty("dnsProxiedPct");
});

test("a complete DNS scan reports the proxied share without treating non-proxyable records as exposure", () => {
  const data = base();
  data.dnsRecordSummary = { totalRecords: 10, proxiedCount: 2, dnsOnlyCount: 8, byType: [], scannedRecords: 10, partial: false };
  expect(text(data)).toContain("2 of 10 DNS records are proxied through Cloudflare (20%)");
  expect(appsecFactPack(data as never).snapshot.risks).not.toContain("dnsproxy");
});

test("a tiny non-zero AI crawler share stays visibly non-zero", () => {
  expect(formatAiCrawlerShare(0.004)).toBe("less than 0.01%");
  expect(formatAiCrawlerShare(0.04)).toBe("0.04%");
  expect(formatAiCrawlerShare(12.34)).toBe("12.3%");
  expect(formatAiCrawlerShare(0)).toBe("0%");
  const data = base();
  data.summary.totalRequests = 25_000_000;
  data.aiCrawlerSummary = { totalRequests: 1000, pctOfTotal: 0.004, uniqueBots: 1, topBot: "ExampleBot", allowedRequests: 900, blockedRequests: 50, paymentRequiredRequests: 0, otherErrorRequests: 50, categoryBreakdown: [] };
  const ai = text(data).split("\n").find(l => l.includes("generative AI"))!;
  expect(ai).toContain("less than 0.01% of traffic");
  expect(ai).toContain("1 generative AI crawler made");
  expect(ai).not.toMatch(/\(0% of traffic\)/);
});

test("zombie and authentication facts are qualified as signals, not proven findings", () => {
  const data = base();
  data.apiZombieEndpointsTotalCount = 3;
  data.apiRiskLabels = [{ label: "cf-risk-missing-auth", operationCount: 2 }, { label: "cf-risk-mixed-auth", operationCount: 2 }];
  const risks = appsecFactPack(data as never).pack.sections.find(s => s.id === "risks")!.facts;
  const zombie = risks.find(f => f.id === "risk-zombie")!;
  expect(zombie.text).toContain("labeled 3 zombie API endpoints");
  expect(zombie.text).toContain("confirm with the owning team");
  expect(zombie.text).not.toMatch(/remain exposed/);
  const auth = risks.find(f => f.id === "risk-noauth")!;
  expect(auth.severity).not.toBe("high");
  expect(auth.text).toContain("2 labeled missing-auth and 2 labeled mixed-auth");
  expect(auth.text).toContain("may include intentionally public endpoints");
  // The two label counts are different endpoint sets and are not summed into one "N endpoints" claim.
  expect(auth.text).not.toMatch(/\b4 API endpoints\b/);
});

test("certificate wording is grammatical for one and several, and does not assume a replacement exists", () => {
  const one = base(); one.certificates = [{ id: "a", hosts: ["a.example"], type: "universal", status: "active", expiresOn: "2026-12-20T00:00:00Z", daysUntilExpiry: 5 }];
  const oneRisk = appsecFactPack(one as never).pack.sections.find(s => s.id === "risks")!.facts.find(f => f.id === "risk-certs")!.text;
  expect(oneRisk).toContain("1 certificate expires within 30 days");
  expect(oneRisk).toContain("does not confirm whether a replacement");
  expect(text(one)).toContain("1 certificate is managed and 1 expires within 30 days");
  const many = base(); many.certificates = [one.certificates, one.certificates].flat();
  const manyRisk = appsecFactPack(many as never).pack.sections.find(s => s.id === "risks")!.facts.find(f => f.id === "risk-certs")!.text;
  expect(manyRisk).toContain("2 certificates expire within 30 days");
  expect(text(many)).not.toContain("certificate(s)");
});

// ─── generateAppsecData: assembly and recommendations ─────────────────────────

const ZONE = "z".repeat(32);

function gqlFor(extra: Record<string, unknown> = {}): Handler {
  return query => {
    for (const [name, zone] of Object.entries(extra)) if (query.includes(`query ${name}(`)) return zone;
    if (query.includes("query HttpHourly(") || query.includes("query HttpTimeSeries(")) {
      return {
        httpRequests1hGroups: [{ dimensions: { timeslot: "2026-11-16T00:00:00Z" }, sum: { requests: 1000, cachedRequests: 100, bytes: 10, cachedBytes: 1, threats: 0, pageViews: 1 } }],
        httpRequests1dGroups: [{ dimensions: { date: "2026-11-16" }, sum: { requests: 1000, cachedRequests: 100, bytes: 10, cachedBytes: 1, threats: 0, pageViews: 1 } }],
      };
    }
    return {};
  };
}

const restFor = (tlsMin: string, certExpiry?: string[]) => (url: string): unknown => {
  if (url.includes("/settings/min_tls_version")) return { success: true, result: { id: "min_tls_version", value: tlsMin } };
  if (url.includes("/ssl/certificate_packs")) {
    return { success: true, result: certExpiry ? [{ id: "pack", hosts: ["a.example"], type: "universal", status: "active", certificates: certExpiry.map((expires_on, i) => ({ id: `c${i}`, expires_on, issuer: "x", subject: "x", hosts: ["a.example"] })) }] : [] };
  }
  if (url.includes("/dns_records")) return { success: true, result: [], result_info: { total_count: 0, total_pages: 1 } };
  return undefined;
};

const generate = () => generateAppsecData({ token: "t", zoneId: ZONE, accountId: "a".repeat(32), days: 7, tzOffset: 0 });

test("assembled summary omits unique visitors, separates blocks from challenges, and does not double count DDoS", async () => {
  await withFetch(gqlFor({
    WafTimeSeries: { firewallEventsAdaptiveGroups: [
      { dimensions: { date: "2026-11-16", action: "block" }, count: 100 },
      { dimensions: { date: "2026-11-16", action: "managed_challenge" }, count: 40 },
      { dimensions: { date: "2026-11-16", action: "js_challenge" }, count: 10 },
    ] },
    DDoSSeries: { firewallEventsAdaptiveGroups: [{ dimensions: { date: "2026-11-16", action: "block" }, count: 30 }] },
  }), restFor("1.2"), async () => {
    const data = await generate();
    const summary = data.summary as unknown as Record<string, unknown>;
    expect(summary).not.toHaveProperty("uniqueVisitors");
    expect(summary.totalThreatsBlocked).toBe(100);
    expect(summary.totalThreatsChallenged).toBe(50);
    expect(data.ddosTimeSeries).toEqual([{ date: "2026-11-16", mitigated: 30 }]);
  });
});

test("a failed DNS read is reported as an error with no zeroed summary", async () => {
  await withFetch(gqlFor(), () => undefined, async () => {
    const data = await generate() as unknown as Record<string, unknown> & { errors: Record<string, string> };
    expect(data.errors.dnsRecordSummary).toBeTruthy();
    expect(data.dnsRecordSummary).toBeUndefined();
  });
});

test("a minimum TLS of 1.2 raises no TLS 1.3 or PCI recommendation; 1.0 asks for 1.2", async () => {
  const titles = async (tls: string) => withFetch(gqlFor(), restFor(tls), async () => (await generate()).recommendations.map(r => `${r.priority}|${r.title}|${r.description}|${r.benefit}`).join("\n"));
  const modern = await titles("1.2");
  expect(modern).not.toMatch(/Upgrade Minimum TLS to 1\.3|PCI/i);
  expect(modern).not.toMatch(/Minimum TLS/);
  const legacy = await titles("1.0");
  expect(legacy).toContain("high|Raise Minimum TLS Version to 1.2|");
  expect(legacy).not.toMatch(/PCI|TLS 1\.3 minimum|to 1\.3/);
});

test("expiring certificate recommendation reports the earliest expiry, uses correct grammar and infers no replacement", async () => {
  const soon = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const later = new Date(Date.now() + 200 * 86_400_000).toISOString();
  await withFetch(gqlFor(), restFor("1.2", [later, soon]), async () => {
    const data = await generate();
    expect(data.certificates[0].daysUntilExpiry).toBeLessThan(10);
    const rec = data.recommendations.find(r => /Expires? Within 30 Days/.test(r.title))!;
    expect(rec.title).toBe("1 Certificate Expires Within 30 Days");
    expect(rec.description).toContain("1 certificate expires within 30 days");
    expect(rec.description).not.toMatch(/certificate\(s\)|has been replaced|already replaced/);
    expect(rec.description).toContain("does not confirm that a renewed or replacement certificate is in place");
  });
});

test("a tiny non-zero AI crawler share is stored unrounded and shown as non-zero in the recommendation", async () => {
  const hourly = { dimensions: { timeslot: "2026-11-16T00:00:00Z" }, sum: { requests: 50_000_000, cachedRequests: 0, bytes: 1, cachedBytes: 0, threats: 0, pageViews: 0 } };
  const daily = { dimensions: { date: "2026-11-16" }, sum: { requests: 50_000_000, cachedRequests: 0, bytes: 1, cachedBytes: 0, threats: 0, pageViews: 0 } };
  await withFetch(gqlFor({
    HttpHourly: { httpRequests1hGroups: [hourly] },
    HttpTimeSeries: { httpRequests1dGroups: [daily] },
    AiCrawlerBots: { httpRequestsAdaptiveGroups: [{ dimensions: { userAgent: "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)" }, sum: { edgeResponseBytes: 10 }, count: 1000 }] },
    AiCrawlerStatus: { httpRequestsAdaptiveGroups: [{ dimensions: { edgeResponseStatus: 200 }, count: 1000 }] },
  }), restFor("1.2"), async () => {
    const data = await generate();
    expect(data.aiCrawlerSummary.totalRequests).toBe(1000);
    expect(data.aiCrawlerSummary.pctOfTotal).toBeCloseTo(0.002, 6);
    const rec = data.recommendations.find(r => /AI Crawler/.test(r.title))!;
    expect(rec.title).toContain("less than 0.01% of requests");
    expect(rec.title).not.toMatch(/\(0%/);
    expect(rec.description).not.toMatch(/training on|no explicit allow\/block policy/);
  });
});

// ─── Referrers, managed ruleset wording, and REST error propagation ───────────

test("same-zone referrers match the apex and dot-boundary subdomains only", async () => {
  expect(isSameZoneHost("example.com", "example.com")).toBe(true);
  expect(isSameZoneHost("shop.example.com", "example.com")).toBe(true);
  expect(isSameZoneHost("A.B.EXAMPLE.COM:443", "example.com")).toBe(true);
  expect(isSameZoneHost("notexample.com", "example.com")).toBe(false);
  expect(isSameZoneHost("example.com.evil.test", "example.com")).toBe(false);
  expect(categorizeReferrer("google.example.com", "example.com")).toBe("same_zone");
  expect(categorizeReferrer("www.google.com", "example.com")).toBe("search");
  expect(categorizeReferrer("notexample.com", "example.com")).toBe("referral");
  expect(categorizeReferrer("", "example.com")).toBe("direct");

  await withFetch(() => ({
    httpRequestsAdaptiveGroups: [
      { dimensions: { clientRefererHost: "" }, avg: { sampleInterval: 1 }, count: 10 },
      { dimensions: { clientRefererHost: "example.com" }, avg: { sampleInterval: 1 }, count: 40 },
      { dimensions: { clientRefererHost: "app.example.com" }, avg: { sampleInterval: 1 }, count: 15 },
      { dimensions: { clientRefererHost: "notexample.com" }, avg: { sampleInterval: 1 }, count: 25 },
      { dimensions: { clientRefererHost: "www.google.com" }, avg: { sampleInterval: 1 }, count: 5 },
    ],
  }), noRest, async () => {
    const res = await fetchTopReferrers("t", "z", TS[0], TS[1], 10, "example.com");
    expect(res.categoryTotals).toEqual({ direct: 10, same_zone: 55, search: 5, social: 0, referral: 25 });
    expect(res.topHosts.find(r => r.refererHost === "app.example.com")?.category).toBe("same_zone");
    expect(res.topHosts.find(r => r.refererHost === "notexample.com")?.category).toBe("referral");
  });
});

test("managed WAF rulesets are described as listed, and failed legacy rate-limit reads suppress exact totals and missing-rule findings", () => {
  const data = base();
  data.wafManagedRules = [
    { id: "a", name: "Cloudflare Managed Ruleset", phase: "http_request_firewall_managed", enabled: true },
    { id: "b", name: "Cloudflare OWASP Core Ruleset", phase: "http_request_firewall_managed", enabled: true },
  ];
  data.customWafRules = [];
  data.rateLimitRules = [];
  data.errors = { rateLimitRules: "Legacy rate limiting rules unavailable" };
  const pack = appsecFactPack(data as never);
  const rulesFact = pack.pack.sections.find(s => s.id === "posture")!.facts.find(f => f.id === "p-rules")!.text;
  expect(rulesFact).toContain("2 managed WAF rulesets are listed");
  expect(rulesFact).not.toContain("deployed");
  expect(rulesFact).toContain("Legacy rate limiting rules could not be read");
  expect(rulesFact).not.toMatch(/0 rate limiting rules enabled/);
  expect(pack.snapshot.risks).not.toContain("ratelimit");
});

test("generateAppsecData reads zone rate limits from Rulesets without querying the retired API", async () => {
  let legacyCalls = 0;
  await withFetch(gqlFor({
    TopReferrers: {
      httpRequestsAdaptiveGroups: [
        { dimensions: { clientRefererHost: "checkout.shop.example" }, avg: { sampleInterval: 1 }, count: 30 },
        { dimensions: { clientRefererHost: "badshop.example" }, avg: { sampleInterval: 1 }, count: 12 },
      ],
    },
  }), url => {
    if (url.endsWith(`/zones/${ZONE}`)) return { success: true, result: { id: ZONE, name: "shop.example", status: "active", plan: { name: "Enterprise" } } };
    if (url.includes("/rate_limits")) { legacyCalls++; return undefined; }
    if (url.endsWith(`/zones/${ZONE}/rulesets`)) return { success: true, result: [{ id: "limits", kind: "zone", phase: "http_ratelimit" }] };
    if (url.endsWith(`/zones/${ZONE}/rulesets/limits`)) return { success: true, result: { rules: [
      { id: "on", enabled: true, action: "block" }, { id: "off", enabled: false, action: "log" },
    ] } };
    if (url.includes("/settings/min_tls_version")) return { success: true, result: { id: "min_tls_version", value: "1.2" } };
    if (url.includes("/dns_records")) return { success: true, result: [], result_info: { total_count: 0, total_pages: 1 } };
    // /settings/ciphers returns 500 via undefined
    return undefined;
  }, async () => {
    const data = await generate() as unknown as Record<string, unknown> & {
      errors: Record<string, string>;
      referrerCategoryTotals: Record<string, number>;
      topReferrers: Array<{ refererHost: string; category: string }>;
      customWafRules: Array<{ id: string; phase: string; enabled: boolean }>;
    };
    expect(data.errors.cipherSuites).toBeTruthy();
    expect(legacyCalls).toBe(0);
    expect(data.errors.rateLimitRules).toBeUndefined();
    expect(data.errors.customWafRules).toBeUndefined();
    expect(data.customWafRules).toEqual([
      expect.objectContaining({ id: "on", phase: "http_ratelimit", enabled: true }),
      expect.objectContaining({ id: "off", phase: "http_ratelimit", enabled: false }),
    ]);
    expect(data.referrerCategoryTotals).toMatchObject({ same_zone: 30, referral: 12 });
    expect(data.topReferrers.find(r => r.refererHost === "checkout.shop.example")?.category).toBe("same_zone");
    expect(data.topReferrers.find(r => r.refererHost === "badshop.example")?.category).toBe("referral");

  });
});

test("all GraphQL queries declare Time! (never Date!) for ISO timestamp windows and surface upstream failures instead of hiding them", async () => {
  const seenQueries: Array<{ op: string; query: string }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/graphql")) {
      const body = JSON.parse(String(init?.body)) as { query: string; variables?: Record<string, unknown> };
      const op = body.query.match(/query\s+(\w+)/)?.[1] ?? "anonymous";
      seenQueries.push({ op, query: body.query });
      return Response.json({ errors: [{ message: `synthetic gql error for ${op}` }] });
    }
    return new Response("{}", { status: 503 });
  }) as typeof fetch;

  try {
    const data = await generateAppsecData({ token: "t", zoneId: ZONE, accountId: "a".repeat(32), days: 7, tzOffset: 0 }) as unknown as {
      errors: Record<string, string>;
      recommendations: Array<{ title: string }>;
    };

    // Every GraphQL query that uses datetime_geq must declare $since: Time! or $since: string!, never Date!.
    const dateTypeBugs = seenQueries.filter(
      ({ query }) => query.includes("datetime_geq") && /\$since:\s*Date!/.test(query)
    );
    expect(dateTypeBugs.map(q => q.op)).toEqual([]);

    // Previously silently swallowed GraphQL & REST failures now surface in data.errors.
    for (const key of [
      "topClientIps", "ja3", "ja4", "sourceBrowsers", "sourceOs", "sourceAsns",
      "apiTrafficSeries", "apiTopPaths", "apiMethods", "apiStatus",
      "wafAttackClassif", "wafRuleEffect", "nxdomainHotspots",
      "aiCrawlerSeries", "aiCrawlerBots", "aiCrawlerStatus", "aiCrawlerTopPaths", "aiReferralTraffic",
      "apiSchemas", "apiJwtConfigs", "leakedCredentialStatus", "contentScanningStatus", "aiSecurityStatus",
      "zoneSettings", "alwaysHttps", "tls13", "apiShieldConfig", "cipherSuites",
    ]) {
      expect(data.errors[key], `expected data.errors.${key} to be recorded`).toBeTruthy();
    }

    // Must not generate "Enable X" recommendations when the config endpoint for X failed.
    const recTitles = data.recommendations.map(r => r.title);
    for (const forbidden of [
      'Enable "Always Use HTTPS"',
      "Enable TLS 1.3",
      "Enable HTTP/3",
      "Enable Brotli",
      "Enable Early Hints",
      "Enable API Shield",
      "Leaked Credential Check Not Enabled",
      "AI Security for Apps Not Enabled",
      "Malicious Upload Scanning Not Enabled",
    ]) {
      expect(recTitles.some(t => t.includes(forbidden)), `unexpected recommendation "${forbidden}" when config read failed`).toBe(false);
    }
  } finally {
    globalThis.fetch = original;
  }
});
