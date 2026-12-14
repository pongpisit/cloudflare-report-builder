/**
 * RulesSection — rule inventory for the zone, one group per rule family:
 *   - Custom firewall rules       (Rulesets engine, http_request_firewall_custom)
 *   - Rate limiting, modern       (Rulesets engine, http_ratelimit)
 *   - Rate limiting, legacy       (older zone rate_limits API)
 *   - Bot / other zone rules      (e.g. Super Bot Fight Mode)
 *
 * The families are never merged into one count. "Enabled" and "configured" follow rateLimitCoverage (the same
 * figures the executive summary uses), and rules that could not be read are shown as unavailable, not as zero.
 *
 * Rule rows are disclosures (aria-expanded) with a labelled status/action/search filter. In print every expression
 * is expanded and the screen-only scroll caps and filter controls are removed, so evidence is not lost on paper.
 */
import { useId, useMemo, useState } from "react";
import { ShieldCheck, Clock, ChevronDown, ChevronRight, CheckCircle2, XCircle, AlertTriangle, Bot } from "lucide-react";
import type { AppSecData, CustomWafRule, RateLimitRule } from "../../types";
import SectionHeader from "../../components/SectionHeader";
import { wafInventory, formatSeconds, type RuleGroup } from "../../../../../shared/waf-inventory";

interface Props { data: AppSecData }

// Action → color
const ACTION_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  block:              { bg: "#FEE2E2", text: "#DC2626", border: "#FECACA" },
  ban:                { bg: "#FEE2E2", text: "#DC2626", border: "#FECACA" },
  drop:               { bg: "#FEE2E2", text: "#B91C1C", border: "#FECACA" },
  managed_challenge:  { bg: "#FEF3C7", text: "#D97706", border: "#FDE68A" },
  js_challenge:       { bg: "#FEF9C3", text: "#CA8A04", border: "#FEF08A" },
  challenge:          { bg: "#FEF9C3", text: "#B45309", border: "#FEF08A" },
  log:                { bg: "#DBEAFE", text: "#2563EB", border: "#BFDBFE" },
  simulate:           { bg: "#DBEAFE", text: "#2563EB", border: "#BFDBFE" },
  skip:               { bg: "#F3F4F6", text: "#6B7280", border: "#E5E7EB" },
  allow:              { bg: "#DCFCE7", text: "#16A34A", border: "#BBF7D0" },
};

// Phase → human label (used for the "other rules" group, where phases are mixed)
const PHASE_LABEL: Record<string, string> = {
  http_request_firewall_custom: "WAF Custom Rule",
  http_ratelimit:               "Rate Limiting",
  http_request_sbfm:            "Super Bot Fight Mode",
};

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-orange";

const label = (s: string) => s.replace(/_/g, " ");

function ActionBadge({ action }: { action: string }) {
  const c = ACTION_COLORS[action] ?? ACTION_COLORS["skip"];
  return (
    <span
      className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap"
      style={{ backgroundColor: c.bg, color: c.text, borderColor: c.border }}
    >
      {label(action)}
    </span>
  );
}

/** Icon plus text, so status never depends on colour or an unlabeled glyph alone. */
function StatusBadge({ enabled }: { enabled: boolean }) {
  return enabled ? (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-700">
      <CheckCircle2 size={13} aria-hidden="true" /> Enabled
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cf-gray-500">
      <XCircle size={13} aria-hidden="true" /> Disabled
    </span>
  );
}

/** "block 4 · managed challenge 2 · skip 1" for the enabled rules of a group. */
function actionSummary(byAction: Record<string, number>): string {
  return Object.entries(byAction)
    .sort((a, b) => b[1] - a[1])
    .map(([action, n]) => `${label(action)} ${n}`)
    .join(" · ");
}

function groupSubtitle(g: RuleGroup<{ enabled: boolean; action: string }>): string {
  const mix = actionSummary(g.byAction);
  return `${g.enabled} of ${g.configured} enabled${mix ? ` · enabled rules: ${mix}` : ""}`;
}

function Card({ icon, title, subtitle, children, headingId }: {
  icon: React.ReactNode; title: string; subtitle: string; children: React.ReactNode; headingId: string;
}) {
  return (
    <section aria-labelledby={headingId} className="bg-white rounded-xl shadow-sm border border-cf-gray-200 overflow-hidden print:shadow-none">
      <div className="px-5 py-4 print:py-2 border-b border-cf-gray-100 flex items-center gap-2">
        {icon}
        <div>
          <h3 id={headingId} className="text-sm font-semibold text-cf-navy">{title}</h3>
          <p className="text-[10px] text-cf-gray-500 mt-0.5">{subtitle}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

type StatusFilter = "all" | "enabled" | "disabled";

/** Disclosure list of ruleset-engine rules with a labelled filter. */
function RuleList({ rules, showPhase, noun }: { rules: CustomWafRule[]; showPhase: boolean; noun: string }) {
  const uid = useId();
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [status, setStatus] = useState<StatusFilter>("all");
  const [action, setAction] = useState("all");
  const [query, setQuery] = useState("");

  const actions = useMemo(() => Array.from(new Set(rules.map(r => r.action))).sort(), [rules]);
  const q = query.trim().toLowerCase();
  const visible = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) =>
      (status === "all" || (status === "enabled") === rule.enabled) &&
      (action === "all" || rule.action === action) &&
      (!q || `${rule.description} ${rule.expression} ${rule.rulesetName}`.toLowerCase().includes(q)));
  const filtered = visible.length !== rules.length;
  const showFilter = rules.length > 5;

  const toggle = (i: number) => setOpen(prev => { const next = new Set(prev); next.has(i) ? next.delete(i) : next.add(i); return next; });
  const expandable = visible.filter(({ rule }) => rule.expression).map(({ index }) => index);
  const allOpen = expandable.length > 0 && expandable.every(i => open.has(i));

  const statusButton = (value: StatusFilter, text: string) => (
    <button
      type="button"
      aria-pressed={status === value}
      onClick={() => setStatus(value)}
      className={`px-2.5 py-1 text-[11px] border ${FOCUS} ${status === value ? "bg-cf-navy text-white border-cf-navy" : "bg-white text-cf-gray-600 border-cf-gray-300 hover:bg-cf-gray-50"}`}
    >{text}</button>
  );

  return (
    <div>
      {showFilter && (
        <div className="print:hidden px-5 py-3 border-b border-cf-gray-100 bg-cf-gray-50 flex flex-wrap items-end gap-x-4 gap-y-2">
          <div role="group" aria-label={`Filter ${noun} by status`} className="flex">
            {statusButton("all", "All")}
            {statusButton("enabled", "Enabled")}
            {statusButton("disabled", "Disabled")}
          </div>
          <label className="text-[11px] text-cf-gray-600 flex flex-col gap-0.5">
            Action
            <select value={action} onChange={e => setAction(e.target.value)} className={`border border-cf-gray-300 bg-white px-2 py-1 text-[11px] ${FOCUS}`}>
              <option value="all">All actions</option>
              {actions.map(a => <option key={a} value={a}>{label(a)}</option>)}
            </select>
          </label>
          <label className="text-[11px] text-cf-gray-600 flex flex-col gap-0.5 flex-1 min-w-[160px]">
            Search description or expression
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              className={`border border-cf-gray-300 bg-white px-2 py-1 text-[11px] ${FOCUS}`}
            />
          </label>
          {expandable.length > 0 && (
            <button
              type="button"
              onClick={() => setOpen(prev => {
                const next = new Set(prev);
                expandable.forEach(i => (allOpen ? next.delete(i) : next.add(i)));
                return next;
              })}
              className={`px-2.5 py-1 text-[11px] border border-cf-gray-300 bg-white text-cf-gray-700 hover:bg-cf-gray-100 ${FOCUS}`}
            >{allOpen ? "Collapse all expressions" : "Expand all expressions"}</button>
          )}
        </div>
      )}
      <p
        className="px-5 py-1.5 text-[10px] text-cf-gray-500 print:hidden"
        role="status"
        aria-live="polite"
      >
        {filtered ? `Filtered: showing ${visible.length} of ${rules.length} ${noun}` : `Showing all ${rules.length} ${noun}`}
        {" · expressions are shown in full when printed"}
      </p>

      {visible.length === 0 && (
        <p className="px-5 py-6 text-center text-xs text-cf-gray-500 print:hidden">No {noun} match the current filter.</p>
      )}
        <ul className="divide-y divide-cf-gray-100 max-h-[640px] overflow-y-auto print:max-h-none print:overflow-visible">
          {rules.map((rule, index) => {
            const expanded = open.has(index);
            const panelId = `${uid}-rule-${index}`;
            const rl = rule.ratelimit;
            const rate = rl?.requests_per_period != null && rl.period != null
              ? `${rl.requests_per_period.toLocaleString()} requests / ${formatSeconds(rl.period)}`
              : null;
            const head = (
              <>
                <span className="text-cf-gray-400 font-mono text-[11px] w-7 flex-shrink-0 mt-0.5">{index + 1}</span>
                <span className="w-[68px] flex-shrink-0 mt-0.5"><StatusBadge enabled={rule.enabled} /></span>
                <span className="flex-1 min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-cf-navy leading-tight">{rule.description}</span>
                    {showPhase && (
                      <span className="text-[9px] font-medium text-cf-gray-500 bg-cf-gray-100 px-1.5 py-0.5">
                        {PHASE_LABEL[rule.phase] ?? rule.phase}
                      </span>
                    )}
                    {rate && <span className="text-[10px] text-cf-gray-500 font-mono">{rate}</span>}
                  </span>
                </span>
                <ActionBadge action={rule.action} />
              </>
            );
            return (
              <li key={`${rule.id}-${index}`} className={`${visible.some(item => item.index === index) ? "" : "hidden"} print:block print:break-inside-avoid`}>
                {rule.expression ? (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    onClick={() => toggle(index)}
                    className={`w-full flex items-start gap-3 px-5 py-3 print:py-1 hover:bg-cf-gray-50 transition text-left ${FOCUS}`}
                  >
                    {head}
                    <span className="flex-shrink-0 mt-0.5 print:hidden" aria-hidden="true">
                      {expanded ? <ChevronDown size={14} className="text-cf-gray-400" /> : <ChevronRight size={14} className="text-cf-gray-400" />}
                    </span>
                    <span className="sr-only">{expanded ? "Hide expression" : "Show expression"}</span>
                  </button>
                ) : (
                  <div className="w-full flex items-start gap-3 px-5 py-3 print:py-1">{head}</div>
                )}

                {rule.expression && (
                  <div
                    id={panelId}
                    className={`${expanded ? "block" : "hidden"} print:block px-5 pb-3 print:pb-1.5 bg-cf-gray-50 print:bg-white`}
                  >
                    <p className="text-[10px] text-cf-gray-500 mb-1 font-semibold uppercase tracking-wide">Expression</p>
                    <code className="block text-[11px] font-mono bg-cf-gray-900 text-green-400 rounded-lg px-4 py-3 leading-relaxed break-all whitespace-pre-wrap print:bg-white print:text-black print:border print:border-cf-gray-300 print:text-[7.5pt] print:px-2 print:py-1">
                      {rule.expression}
                    </code>
                    {rule.phase === "http_ratelimit" && rl && (
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-cf-gray-600">
                        {rate && <span><strong className="text-cf-navy">{rate}</strong></span>}
                        {rl.characteristics && rl.characteristics.length > 0 && (
                          <span>Tracked by: <strong className="text-cf-navy font-mono">{rl.characteristics.join(", ")}</strong></span>
                        )}
                        {rl.mitigation_timeout != null && (
                          <span>
                            Mitigation: {rl.mitigation_timeout === 0 ? "throttle only (no duration)" : `${formatSeconds(rl.mitigation_timeout)} duration`}
                          </span>
                        )}
                        {rl.counting_expression && (
                          <span className="basis-full">Counting expression: <code className="font-mono break-all">{rl.counting_expression}</code></span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
    </div>
  );
}

function LegacyRateLimitTable({ rules }: { rules: RateLimitRule[] }) {
  return (
    <div className="overflow-x-auto overflow-y-auto max-h-[400px] print:max-h-none print:overflow-visible">
      <table className="w-full text-xs">
        <caption className="sr-only">Legacy rate limiting rules</caption>
        <thead className="sticky top-0 print:static">
          <tr className="bg-cf-gray-50 text-cf-gray-500 uppercase tracking-wide text-[10px]">
            <th scope="col" className="px-4 py-2.5 print:py-1 text-left font-semibold w-6">#</th>
            <th scope="col" className="px-4 py-2.5 print:py-1 text-left font-semibold">Rule</th>
            <th scope="col" className="px-4 py-2.5 print:py-1 text-center font-semibold">Threshold</th>
            <th scope="col" className="px-4 py-2.5 print:py-1 text-center font-semibold">Period</th>
            <th scope="col" className="px-4 py-2.5 print:py-1 text-center font-semibold">Action</th>
            <th scope="col" className="px-4 py-2.5 print:py-1 text-center font-semibold">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-cf-gray-100">
          {rules.map((rule, i) => (
            <tr key={`${rule.id}-${i}`} className={i % 2 === 0 ? "bg-white" : "bg-cf-gray-50/40"}>
              <td className="px-4 py-2.5 print:py-1 text-cf-gray-400 font-mono text-[11px]">{i + 1}</td>
              <td className="px-4 py-2.5 print:py-1">
                <span className="text-xs font-medium text-cf-navy">{rule.description || "(no description)"}</span>
              </td>
              <td className="px-4 py-2.5 print:py-1 text-center">
                <span className="font-mono font-bold text-cf-navy text-[11px]">{rule.threshold.toLocaleString()}</span>
                <span className="text-[10px] text-cf-gray-400 ml-0.5">req</span>
              </td>
              <td className="px-4 py-2.5 print:py-1 text-center">
                <span className="font-mono text-[11px] text-cf-gray-600">{formatSeconds(rule.period)}</span>
              </td>
              <td className="px-4 py-2.5 print:py-1 text-center"><ActionBadge action={rule.action} /></td>
              <td className="px-4 py-2.5 print:py-1 text-center"><StatusBadge enabled={rule.enabled} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function RulesSection({ data }: Props) {
  const inv = useMemo(() => wafInventory({
    customWafRules: data.customWafRules,
    rateLimitRules: data.rateLimitRules,
    errors: data.errors,
  }), [data.customWafRules, data.rateLimitRules, data.errors]);

  const { customFirewall, modernRateLimit, legacyRateLimit, otherRules, rateLimit, rulesUnavailable, legacyUnavailable } = inv;
  const configuredAnywhere = customFirewall.configured + modernRateLimit.configured + legacyRateLimit.configured + otherRules.configured;
  const readError = (data.errors?.customWafRules ?? "").slice(0, 160);

  const header = (
    <SectionHeader
      icon={<ShieldCheck size={20} />}
      title="Security Rules"
      subtitle="Zone-level custom firewall, rate limiting and bot rules — account-level rulesets are not included"
      printBreak
    />
  );

  const unavailableNotice = (rulesUnavailable || legacyUnavailable) && (
    <div role="note" className="flex items-start gap-2 bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
      <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
      <p>
        <strong>Rules could not be read.</strong>{" "}
        {rulesUnavailable && <>Custom firewall, modern rate limiting and bot rules are unavailable{readError ? ` (${readError})` : ""}. </>}
        {legacyUnavailable && <>Legacy rate limiting rules are unavailable. </>}
        The missing figures are not zero, they are unknown.
        {!legacyUnavailable && legacyRateLimit.configured > 0 ? " Legacy rate limiting rules are listed separately." : ""}
      </p>
    </div>
  );

  if (configuredAnywhere === 0) {
    return (
      <section className="report-section">
        {header}
        {unavailableNotice}
        {!rulesUnavailable && !legacyUnavailable && (
          <div className="bg-white rounded-xl border border-cf-gray-200 p-8 text-center print:p-3">
            <ShieldCheck size={32} className="text-cf-gray-300 mx-auto mb-3 print:hidden" aria-hidden="true" />
            <p className="text-cf-gray-500 text-sm font-medium">No custom, rate limiting or bot rules configured</p>
            <p className="text-cf-gray-400 text-xs mt-1">
              Create WAF custom rules and rate limiting rules in the Cloudflare dashboard to protect your zone.
            </p>
          </div>
        )}
      </section>
    );
  }

  // Enforcing = custom firewall + all rate limiting (legacy and modern, from rateLimitCoverage).
  const enforcing = customFirewall.enforcing + rateLimit.enforcing;
  const logOnly = customFirewall.logOnly + rateLimit.logOnly;
  const unavailable = "Unavailable";

  const kpis: { label: string; value: string | number; sub: string; color: string }[] = [
    {
      label: "Custom firewall rules",
      value: rulesUnavailable ? unavailable : customFirewall.enabled,
      sub: rulesUnavailable ? "rules could not be read" : `enabled of ${customFirewall.configured} configured`,
      color: "#DC2626",
    },
    {
      label: "Rate limiting rules",
      value: rateLimit.partial ? unavailable : rateLimit.active,
      sub: rateLimit.partial
        ? rulesUnavailable && legacyUnavailable ? "modern and legacy rules unavailable" : rulesUnavailable
          ? `modern rules unreadable · legacy API: ${legacyRateLimit.enabled} of ${legacyRateLimit.configured} enabled`
          : `legacy rules unreadable · modern: ${modernRateLimit.enabled} of ${modernRateLimit.configured} enabled`
        : `enabled of ${rateLimit.total} configured · ${rateLimit.modernConfigured} modern, ${rateLimit.legacyConfigured} legacy`,
      color: "#8B5CF6",
    },
    {
      label: "Enforcing rules",
      value: rateLimit.partial ? unavailable : enforcing,
      sub: rateLimit.partial ? "rules could not be read" : "enabled · block or challenge",
      color: "#EF4444",
    },
    {
      label: "Log-only rules",
      value: rateLimit.partial ? unavailable : logOnly,
      sub: rateLimit.partial ? "rules could not be read" : "enabled · observe, do not stop traffic",
      color: "#2563EB",
    },
  ];

  return (
    <section className="report-section">
      {header}

      <div className="space-y-4 print:space-y-2">
        {unavailableNotice}

        {/* ── KPI summary ───────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 print:gap-2">
          {kpis.map((k) => (
            <div key={k.label} className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-4 print:p-2 print:shadow-none">
              <p className="text-[10px] font-semibold text-cf-gray-500 uppercase tracking-wide mb-1">{k.label}</p>
              <p className={`${typeof k.value === "string" ? "text-lg" : "text-2xl"} font-black`} style={{ color: k.color }}>{k.value}</p>
              <p className="text-[10px] text-cf-gray-500 mt-0.5">{k.sub}</p>
            </div>
          ))}
        </div>

        {/* ── Custom firewall ───────────────────────────────────────────── */}
        {customFirewall.configured > 0 && (
          <Card
            headingId="rules-custom-firewall"
            icon={<ShieldCheck size={15} className="text-red-500" aria-hidden="true" />}
            title="Custom firewall rules"
            subtitle={groupSubtitle(customFirewall)}
          >
            <RuleList rules={customFirewall.rules as CustomWafRule[]} showPhase={false} noun="custom firewall rules" />
          </Card>
        )}

        {/* ── Rate limiting (modern) ────────────────────────────────────── */}
        {modernRateLimit.configured > 0 && (
          <Card
            headingId="rules-rate-limit-modern"
            icon={<Clock size={15} className="text-purple-500" aria-hidden="true" />}
            title="Rate limiting rules"
            subtitle={`${groupSubtitle(modernRateLimit)} · rulesets engine`}
          >
            <RuleList rules={modernRateLimit.rules as CustomWafRule[]} showPhase={false} noun="rate limiting rules" />
          </Card>
        )}

        {/* ── Rate limiting (legacy) ────────────────────────────────────── */}
        {legacyRateLimit.configured > 0 && (
          <Card
            headingId="rules-rate-limit-legacy"
            icon={<Clock size={15} className="text-purple-400" aria-hidden="true" />}
            title="Legacy rate limiting rules"
            subtitle={`${legacyRateLimit.enabled} of ${legacyRateLimit.configured} enabled · older zone rate limits API`}
          >
            <LegacyRateLimitTable rules={data.rateLimitRules ?? []} />
          </Card>
        )}

        {/* ── Bot / other zone rules ────────────────────────────────────── */}
        {otherRules.configured > 0 && (
          <Card
            headingId="rules-other"
            icon={<Bot size={15} className="text-cf-gray-500" aria-hidden="true" />}
            title="Bot and other zone rules"
            subtitle={groupSubtitle(otherRules)}
          >
            <RuleList rules={otherRules.rules as CustomWafRule[]} showPhase noun="bot and other zone rules" />
          </Card>
        )}
      </div>
    </section>
  );
}
