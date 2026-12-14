/**
 * WAF / rule inventory for the report UI (and anything else that has to describe what a zone configures).
 *
 * "Rules" in a Cloudflare zone live in several unrelated places and must not be merged into one number:
 *   - custom firewall rules   (Rulesets engine, phase http_request_firewall_custom)
 *   - rate limiting, modern   (Rulesets engine, phase http_ratelimit)
 *   - rate limiting, legacy   (the old zone /rate_limits API)
 *   - Super Bot Fight Mode    (Rulesets engine, phase http_request_sbfm)
 *
 * "Could not be read" is not zero. A failed or missing source is marked unavailable;
 * consumers must not present partial counts as the complete inventory.
 *
 * Rate limiting totals come from `rateLimitCoverage` so every surface agrees on "configured / enabled / enforcing".
 */
import { rateLimitCoverage, type RateLimitCoverage } from "./rate-limiting";

export const CUSTOM_FIREWALL_PHASE = "http_request_firewall_custom";
export const RATE_LIMIT_PHASE = "http_ratelimit";
export const SBFM_PHASE = "http_request_sbfm";

/** Actions that stop or challenge traffic. Mirrors the set used by rateLimitCoverage. */
const ENFORCING_ACTIONS = new Set(["block", "challenge", "managed_challenge", "js_challenge", "legacy_challenge", "drop"]);
const CHALLENGE_ACTIONS = new Set(["challenge", "managed_challenge", "js_challenge", "legacy_challenge"]);

export interface InventoryRule {
  id: string;
  description: string;
  action: string;
  enabled: boolean;
  expression?: string;
  phase?: string;
  rulesetName?: string;
  ratelimit?: { characteristics?: string[]; period?: number; requests_per_period?: number; mitigation_timeout?: number; counting_expression?: string };
}

export interface InventoryLegacyRateLimit {
  id: string;
  description: string;
  threshold: number;
  period: number;
  action: string;
  enabled: boolean;
}

export interface WafInventoryInput {
  customWafRules?: readonly InventoryRule[] | null;
  rateLimitRules?: readonly InventoryLegacyRateLimit[] | null;
  errors?: Record<string, string> | null;
}

export interface RuleGroup<T extends { enabled: boolean; action: string }> {
  rules: T[];
  configured: number;
  enabled: number;
  disabled: number;
  /** Enabled rules that block, challenge or drop. */
  enforcing: number;
  /** Enabled rules whose action is block/drop. */
  blocking: number;
  /** Enabled rules whose action is a challenge variant. */
  challenging: number;
  /** Enabled rules that only log. */
  logOnly: number;
  /** Enabled rules by action, e.g. { block: 4, skip: 1 }. */
  byAction: Record<string, number>;
}

export interface WafInventory {
  /** The custom/ratelimit/sbfm ruleset read failed: those counts are unknown, not zero. */
  rulesUnavailable: boolean;
  legacyUnavailable: boolean;
  customFirewall: RuleGroup<InventoryRule>;
  modernRateLimit: RuleGroup<InventoryRule>;
  legacyRateLimit: RuleGroup<InventoryLegacyRateLimit>;
  /** Super Bot Fight Mode and any other zone ruleset phase that is neither firewall nor rate limiting. */
  otherRules: RuleGroup<InventoryRule>;
  /** Same figures rateLimitCoverage gives the executive summary (legacy + modern together). */
  rateLimit: RateLimitCoverage & {
    /** legacy configured / modern configured, so the split can be shown next to the totals */
    legacyConfigured: number;
    modernConfigured: number;
    /** True when either source could not be read; active/total then cover only the available source. */
    partial: boolean;
  };
}

function group<T extends { enabled: boolean; action: string }>(rules: T[]): RuleGroup<T> {
  const on = rules.filter(r => r.enabled);
  const byAction: Record<string, number> = {};
  for (const r of on) byAction[r.action] = (byAction[r.action] ?? 0) + 1;
  return {
    rules,
    configured: rules.length,
    enabled: on.length,
    disabled: rules.length - on.length,
    enforcing: on.filter(r => ENFORCING_ACTIONS.has(r.action)).length,
    blocking: on.filter(r => r.action === "block" || r.action === "drop").length,
    challenging: on.filter(r => CHALLENGE_ACTIONS.has(r.action)).length,
    logOnly: on.filter(r => r.action === "log").length,
    byAction,
  };
}

export function wafInventory(input: WafInventoryInput): WafInventory {
  const rulesUnavailable = Boolean(input.errors?.customWafRules) || !Array.isArray(input.customWafRules);
  const legacyUnavailable = Boolean(input.errors?.rateLimitRules) || !Array.isArray(input.rateLimitRules);
  const zoneRules = rulesUnavailable ? [] : [...(input.customWafRules ?? [])];
  const legacy = legacyUnavailable ? [] : [...(input.rateLimitRules ?? [])];

  const customFirewall = group(zoneRules.filter(r => r.phase === CUSTOM_FIREWALL_PHASE));
  const modernRateLimit = group(zoneRules.filter(r => r.phase === RATE_LIMIT_PHASE));
  const otherRules = group(zoneRules.filter(r => r.phase !== CUSTOM_FIREWALL_PHASE && r.phase !== RATE_LIMIT_PHASE));
  const legacyRateLimit = group(legacy);

  const coverage = rateLimitCoverage({ legacy, rules: zoneRules });
  return {
    rulesUnavailable,
    legacyUnavailable,
    customFirewall,
    modernRateLimit,
    legacyRateLimit,
    otherRules,
    rateLimit: { ...coverage, legacyConfigured: legacy.length, modernConfigured: modernRateLimit.configured, partial: rulesUnavailable || legacyUnavailable },
  };
}

/** "60" → "1m", "3600" → "1h", "90" → "90s". Never produces fractional minutes/hours ("1.5m"). */
export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export interface EffectivenessRow {
  ruleId: string;
  description: string;
  totalHits: number;
  blocks: number;
  challenges: number;
  logs: number;
  blockRate?: number;
}

export interface ActionBreakdown {
  block: number;
  challenge: number;
  log: number;
  /** Everything not block/challenge/log (skip, allow, ...). Derived: hits minus the three known actions. */
  other: number;
  total: number;
  /** Percent of events per action, one decimal; sums to ~100. */
  pct: { block: number; challenge: number; log: number; other: number };
}

const pct1 = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);

/** Per-rule action mix from the rule-effectiveness data. Never negative, never divides by zero. */
export function actionBreakdown(row: EffectivenessRow): ActionBreakdown {
  const nz = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
  const block = nz(row.blocks), challenge = nz(row.challenges), log = nz(row.logs);
  const known = block + challenge + log;
  const total = Math.max(nz(row.totalHits), known);
  const other = total - known;
  return { block, challenge, log, other, total, pct: { block: pct1(block, total), challenge: pct1(challenge, total), log: pct1(log, total), other: pct1(other, total) } };
}
