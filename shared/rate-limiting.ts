/**
 * Rate limiting can be configured two ways, and a zone can use either or both:
 *   - the legacy zone rate_limits API, and
 *   - rules in the "http_ratelimit" phase of the Rulesets engine (the current way).
 * Counting only the legacy list reported "no rate limiting" for a zone with 43 active rules.
 */
export interface RateLimitSources {
  /** Legacy rate_limits entries. `simulate` observes without blocking/challenging. */
  legacy: { enabled: boolean; action?: string }[];
  /** Custom rules from the zone's rulesets; rate limiting rules have phase "http_ratelimit". */
  rules: { phase?: string; enabled: boolean; action?: string }[];
}

export interface RateLimitCoverage {
  /** Enabled rules across both sources. */
  active: number;
  /** All rules across both sources, enabled or not. */
  total: number;
  legacyActive: number;
  rulesetActive: number;
  /** Enabled rules that block or challenge (log-only / simulate rules observe but do not stop traffic). */
  enforcing: number;
  logOnly: number;
}

const ENFORCING = new Set(["block", "challenge", "managed_challenge", "js_challenge", "legacy_challenge", "ban", "drop"]);
const LOG_ONLY = new Set(["log", "simulate"]);

export function rateLimitCoverage(sources: RateLimitSources): RateLimitCoverage {
  const rulesetRules = sources.rules.filter(r => r.phase === "http_ratelimit");
  const activeLegacy = sources.legacy.filter(r => r.enabled);
  const activeRules = rulesetRules.filter(r => r.enabled);
  const legacyEnforcing = activeLegacy.filter(r => !r.action || ENFORCING.has(String(r.action))).length;
  const legacyLogOnly = activeLegacy.filter(r => r.action && LOG_ONLY.has(String(r.action))).length;
  return {
    active: activeLegacy.length + activeRules.length,
    total: sources.legacy.length + rulesetRules.length,
    legacyActive: activeLegacy.length,
    rulesetActive: activeRules.length,
    enforcing: activeRules.filter(r => ENFORCING.has(String(r.action))).length + legacyEnforcing,
    logOnly: activeRules.filter(r => LOG_ONLY.has(String(r.action))).length + legacyLogOnly,
  };
}
