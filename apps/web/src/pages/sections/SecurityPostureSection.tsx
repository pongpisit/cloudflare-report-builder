/**
 * Security Posture Section — config badges, cipher suites, TLS pie, HTTP protocol pie,
 * certificates table, rate limiting table, and data availability warnings.
 */
import {
  Lock, Globe, AlertTriangle, CheckCircle, Shield, Zap, Bot, Code2, FileSearch, CreditCard, Atom,
} from "lucide-react";
import type { AppSecData } from "../../types";
import { formatNumber } from "../../utils/formatters";
import { summarizeVisitorPqc } from "../../../../../shared/pqc";
import { rateLimitCoverage } from "../../../../../shared/rate-limiting";
import SectionHeader from "../../components/SectionHeader";
import PieBreakdownChart from "../../components/charts/PieBreakdownChart";
import CertificateTable from "../../components/tables/CertificateTable";

// ─── Color palette ───────────────────────────────────────────────────────────
const TLS_COLORS = ["#10B981", "#3B82F6", "#F6821F", "#8B5CF6", "#9CA3AF"];
const PQC_COLORS = ["#7C3AED", "#9CA3AF", "#6B7280", "#D1D5DB"];

// ─── Helpers ─────────────────────────────────────────────────────────────────
function securityLevelBadge(level: string | null | undefined) {
  const styles: Record<string, string> = {
    essentially_off: "bg-gray-100 text-gray-600",
    low: "bg-blue-50 text-blue-700",
    medium: "bg-yellow-50 text-yellow-700",
    high: "bg-orange-50 text-orange-700",
    under_attack: "bg-red-50 text-red-700 font-bold",
  };
  const labels: Record<string, string> = {
    essentially_off: "Off",
    low: "Low",
    medium: "Medium",
    high: "High",
    under_attack: "Under Attack Mode",
  };
  const key = level ?? "medium";
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-xs ${styles[key] ?? styles.medium}`}>
      {labels[key] ?? level}
    </span>
  );
}

function BoolBadge({ val, trueLabel = "Enabled", falseLabel = "Disabled" }: {
  val?: boolean; trueLabel?: string; falseLabel?: string;
}) {
  return val ? (
    <span className="inline-flex items-center gap-1 text-xs text-green-700 font-medium">
      <CheckCircle size={12} /> {trueLabel}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-cf-gray-400 font-medium">
      <AlertTriangle size={12} /> {falseLabel}
    </span>
  );
}

export default function SecurityPostureSection({ data }: { data: AppSecData }) {
  const {
    certificates, rateLimitRules, tlsVersionBreakdown, errors,
  } = data;

  const expiringSoon = certificates.filter(
    (c) => c.daysUntilExpiry >= 0 && c.daysUntilExpiry < 30,
  ).length;

  // TLS pie
  const tlsPieData = tlsVersionBreakdown.map((t) => ({
    name: t.version,
    value: t.requests,
    pct: t.pct,
  }));

  // Visitor-to-Cloudflare PQC key exchange (request-weighted via clientTLSKeyExchangeGroup).
  // Recompute via the shared helper so older archived payloads and failed queries
  // stay consistent: unavailable != no known group != observed 0%.
  const pqcUnavailable = Boolean(data.errors?.tlsKeyExchange) || data.pqcStatus === "unavailable";
  const pqcSummary = summarizeVisitorPqc(data.tlsKeyExchangeBreakdown, { unavailable: pqcUnavailable });
  const keyExchangeGroupLabel = (group: string, pqcClass: string, isUnknown: boolean) => {
    if (isUnknown) return "No Key Exchange Group Recorded (HTTP / TLS 1.2 / Resumed)";
    if (pqcClass === "mlkem") return `${group} (PQC · ML-KEM)`;
    if (pqcClass === "legacy-kyber") return `${group} (PQC · Obsolete Kyber draft)`;
    return group;
  };

  // Merge multiple raw "unknown" buckets (e.g. "UNK", "NONE", empty) into one display row.
  const knownKeyExchangeRows = pqcSummary.breakdown.filter((k) => !k.isUnknown);
  const unknownKeyExchangeRows = pqcSummary.breakdown.filter((k) => k.isUnknown);
  const tlsKeyExchangeBreakdown = unknownKeyExchangeRows.length === 0
    ? knownKeyExchangeRows
    : [
        ...knownKeyExchangeRows,
        {
          group: "UNK",
          requests: unknownKeyExchangeRows.reduce((s, k) => s + k.requests, 0),
          pct: Math.round(unknownKeyExchangeRows.reduce((s, k) => s + k.pct, 0) * 10) / 10,
          isPqc: false,
          isUnknown: true,
          pqcClass: "unknown" as const,
        },
      ].sort((a, b) => b.requests - a.requests);

  // Chart focuses on requests with a known key exchange group; unknown share is shown explicitly beside it.
  const pqcPieData = tlsKeyExchangeBreakdown
    .filter((k) => !k.isUnknown)
    .map((k) => ({
      name: keyExchangeGroupLabel(k.group, k.pqcClass, false),
      value: k.requests,
    }));

  const hasErrors = Object.keys(errors).length > 0;

  // Detection tools — derived from active config
  const ap = data as AppSecData & Record<string, unknown>;
  const managedWafPhases = new Set(["http_request_firewall_managed", "http_response_firewall_managed"]);
  const managedWafListed = (data.wafManagedRules ?? []).filter(
    (r) => managedWafPhases.has(r.phase ?? "") && r.name !== "default" && !/^entrypoint/i.test(r.name ?? "")
  );
  const wafEnabled = managedWafListed.length > 0;
  const ddosActive = (data.ddosTimeSeries ?? []).length > 0; // always on
  const botActive = !!(ap["botManagementConfig"]);
  const apiShieldActive = !!(ap["apiShieldEnabled"]);
  const pageShieldActive = !!(ap["pageShieldEnabled"]);
  const rateLimitSummary = rateLimitCoverage({
    legacy: data.rateLimitRules ?? [],
    rules: data.customWafRules ?? [],
  });
  const rateLimitUnknown = Boolean(errors.customWafRules) && Boolean(errors.rateLimitRules);
  const rateLimitPartial = Boolean(errors.customWafRules) !== Boolean(errors.rateLimitRules);
  const rateLimitActive = !rateLimitUnknown && rateLimitSummary.active > 0;

  const detectionTools = [
    { label: "Web app exploits", icon: <Shield size={14} />, active: wafEnabled,      count: managedWafListed.length, desc: "Managed WAF Rulesets (listed)", unavailable: false, partial: false },
    { label: "DDoS attacks",     icon: <Zap size={14} />,    active: ddosActive,      count: null, desc: "Always-on L3/L4/L7", unavailable: false, partial: false },
    { label: "Bot traffic",      icon: <Bot size={14} />,     active: botActive,       count: null, desc: "Bot Management", unavailable: false, partial: false },
    { label: "API abuse",        icon: <Code2 size={14} />,   active: apiShieldActive, count: null, desc: "API Shield", unavailable: false, partial: false },
    { label: "Client-side abuse",icon: <FileSearch size={14} />, active: pageShieldActive, count: (ap["pageShieldScripts"] as unknown[])?.length ?? 0, desc: "Page Shield", unavailable: false, partial: false },
    { label: "Rate limiting",    icon: <CreditCard size={14} />, active: rateLimitActive, count: rateLimitUnknown ? null : rateLimitSummary.active, desc: rateLimitPartial ? "Rate Limit Rules (partial)" : "Rate Limit Rules", unavailable: rateLimitUnknown, partial: rateLimitPartial },
  ];

  return (
    <div className="report-section space-y-8 print:space-y-0">
      {/* ── Detection Tools ───────────────────────────────────────────────── */}
      <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-5">
        <h3 className="text-sm font-semibold text-cf-navy mb-1 flex items-center gap-2">
          <Shield size={14} className="text-cf-orange" />
          Detection Tools
        </h3>
        <p className="text-xs text-cf-gray-500 mb-4">Active security detection and mitigation capabilities on this zone</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {detectionTools.map((tool) => (
            <div key={tool.label}
              className={`rounded-lg border p-3 flex items-start gap-3 ${tool.active ? "border-green-200 bg-green-50/40" : "border-cf-gray-200 bg-cf-gray-50/40"}`}>
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${tool.active ? "bg-green-100 text-green-600" : "bg-cf-gray-100 text-cf-gray-400"}`}>
                {tool.icon}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-cf-navy truncate">{tool.label}</p>
                <p className={`text-[10px] mt-0.5 ${tool.active ? "text-green-600 font-semibold" : "text-cf-gray-400"}`}>
                  {tool.unavailable ? "Unavailable" : tool.active ? "Active" : "Not active"}
                  {tool.count !== null && tool.count > 0 && ` · ${tool.count}`}
                </p>
                <p className="text-[10px] text-cf-gray-400">{tool.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Security Posture Section ─────────────────────────────────────── */}
      <div className="print-section-break pt-8 print:pt-14">
        <SectionHeader
          title="Security Posture"
          subtitle="TLS encryption, certificate hygiene, and protocol security"
          icon={<Lock size={18} />}
          printBreak
        />

        {/* Security config badges */}
        <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-5 mb-4">
          <h3 className="text-sm font-semibold text-cf-navy mb-4">Security Configuration</h3>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">Security Level</span>
              {securityLevelBadge(data.securityLevel)}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">TLS 1.3</span>
              <BoolBadge val={data.tls13Enabled} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">Always HTTPS</span>
              <BoolBadge val={data.alwaysHttps} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">Min TLS Version</span>
              <span className="text-xs font-semibold text-cf-navy">{data.tlsMinVersion ?? "N/A"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">SSL Mode</span>
              <span className="text-xs font-semibold text-cf-navy capitalize">{data.sslMode ?? "N/A"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600">API Shield</span>
              <BoolBadge val={data.apiShieldEnabled} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-cf-gray-600 flex items-center gap-1">
                <Atom size={12} className="text-purple-500" /> Visitor → Edge PQC
              </span>
              {pqcSummary.status === "measured" && pqcSummary.adoptionPct !== null ? (
                <span className={`text-xs font-semibold ${pqcSummary.adoptionPct > 0 ? "text-purple-700" : "text-cf-gray-500"}`}>
                  {pqcSummary.adoptionPct}%
                </span>
              ) : (
                <span className="text-xs font-medium text-cf-gray-400">
                  {pqcSummary.status === "unavailable" ? "Unavailable" : "N/A"}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Cipher Suite table */}
        {(data.cipherSuites?.length ?? 0) > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-5 mb-4">
            <h3 className="text-sm font-semibold text-cf-navy mb-3">Enabled TLS Cipher Suites</h3>
            <div className="flex flex-wrap gap-2">
              {(data.cipherSuites ?? []).map((cipher) => {
                // Colour-code by strength: CHACHA20 and AES-256 = strong green, AES-128 = blue, others = gray
                const isStrong = cipher.includes("CHACHA20") || cipher.includes("AES256") || cipher.includes("AES-256");
                const isMedium = cipher.includes("AES128") || cipher.includes("AES-128");
                const badgeClass = isStrong
                  ? "bg-green-50 border-green-200 text-green-800"
                  : isMedium
                  ? "bg-blue-50 border-blue-200 text-blue-800"
                  : "bg-cf-gray-50 border-cf-gray-200 text-cf-gray-600";
                return (
                  <span
                    key={cipher}
                    className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-mono font-medium ${badgeClass}`}
                  >
                    {cipher}
                  </span>
                );
              })}
            </div>
            <p className="text-xs text-cf-gray-400 mt-3">
              All enabled ciphers support Perfect Forward Secrecy (PFS) via ECDHE key exchange.
            </p>
          </div>
        )}

        {/* TLS version pie + protocol pie */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <PieBreakdownChart
            data={tlsPieData}
            title="TLS Version Distribution"
            subtitle="Requests by TLS protocol version"
            colors={TLS_COLORS}
            height={260}
          />
          {(data.httpProtocolBreakdown?.length ?? 0) > 0 ? (
            <PieBreakdownChart
              data={(data.httpProtocolBreakdown ?? []).map((d) => ({
                name: d.protocol,
                value: d.requests,
              }))}
              title="HTTP Protocol Distribution"
              subtitle="HTTP/1.1 vs HTTP/2 vs HTTP/3 adoption"
              colors={["#3B82F6", "#F6821F", "#10B981"]}
              height={260}
            />
          ) : (
            <div className="bg-cf-gray-50 rounded-xl border border-cf-gray-200 p-5 flex items-center justify-center">
              <p className="text-sm text-cf-gray-400">HTTP protocol breakdown unavailable</p>
            </div>
          )}
        </div>

        {/* Post-Quantum Cryptography (PQC) — scope-bounded view */}
        <div data-testid="pqc-panel" className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          {pqcSummary.status === "measured" && pqcPieData.length > 0 ? (
            <PieBreakdownChart
              data={pqcPieData}
              title="Visitor → Cloudflare Key Exchange (Known Groups)"
              subtitle={`Hybrid PQC vs classical across the ${pqcSummary.knownGroupCoveragePct}% of visitor requests with a recorded key exchange group`}
              colors={PQC_COLORS}
              height={220}
              legendPosition="bottom"
            />
          ) : (
            <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-5 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-semibold text-cf-navy mb-1">Visitor → Cloudflare Key Exchange</h3>
                <p className="text-xs text-cf-gray-500 leading-relaxed">
                  {pqcSummary.status === "unavailable"
                    ? "Key exchange group telemetry (clientTLSKeyExchangeGroup) could not be fetched for this period. Unavailable data is not counted as 0%."
                    : "No visitor requests in this period recorded a known TLS key exchange group (all observed traffic was plaintext HTTP, TLS 1.2 without an ephemeral group, or resumed sessions), so PQC share cannot be calculated."}
                </p>
              </div>
              <p className="text-[11px] text-cf-gray-400 mt-4">
                Source: Cloudflare HTTP Requests GraphQL (<code className="font-mono">clientTLSKeyExchangeGroup</code>, request-weighted).
              </p>
            </div>
          )}

          <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 p-5">
            <div className="flex items-center gap-2 mb-1">
              <Atom size={14} className="text-purple-600" />
              <h3 className="text-sm font-semibold text-cf-navy">Visitor → Cloudflare PQC Key Exchange</h3>
            </div>
            <p className="text-xs text-cf-gray-500 mb-3">
              Measures hybrid post-quantum key agreement on visitor-to-Cloudflare TLS 1.3 requests using{" "}
              <span className="font-mono">X25519MLKEM768</span> (standardized ML-KEM) or{" "}
              <span className="font-mono">X25519Kyber768Draft00</span> (obsolete draft). Request-weighted — not distinct TLS handshakes.
            </p>

            {pqcSummary.status === "measured" && pqcSummary.adoptionPct !== null ? (
              <>
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-3xl font-black text-purple-700">{pqcSummary.adoptionPct}%</span>
                  <span className="text-xs text-cf-gray-500">
                    of visitor requests with a known key exchange group used hybrid PQC
                  </span>
                </div>
                {pqcSummary.legacyKyberPct !== null && pqcSummary.legacyKyberPct > 0 && (
                  <p className="text-[11px] text-amber-700 mb-1">
                    Breakdown: {pqcSummary.mlkemPct}% standardized ML-KEM · {pqcSummary.legacyKyberPct}% obsolete Kyber draft.
                  </p>
                )}
                {pqcSummary.unknownGroupPct !== null && pqcSummary.unknownGroupPct > 0 && (
                  <p className="text-[11px] text-cf-gray-500 mb-3">
                    {pqcSummary.unknownGroupPct}% of observed requests had no recorded key exchange group ({pqcSummary.knownGroupCoveragePct}% known; HTTP, TLS 1.2 static ciphers, or resumed sessions).
                  </p>
                )}
              </>
            ) : (
              <div className="flex items-baseline gap-2 mb-3">
                <span className="text-2xl font-black text-cf-gray-400">
                  {pqcSummary.status === "unavailable" ? "Unavailable" : "Not applicable"}
                </span>
                <span className="text-xs text-cf-gray-500">
                  {pqcSummary.status === "unavailable"
                    ? "telemetry query failed for this period"
                    : "no requests with a known key exchange group"}
                </span>
              </div>
            )}

            {tlsKeyExchangeBreakdown.length > 0 && (
              <div className="space-y-2 mb-4">
                {tlsKeyExchangeBreakdown.slice(0, 6).map((k) => (
                  <div key={k.group}>
                    <div className="flex justify-between text-xs mb-0.5">
                      <span className={`font-mono ${k.pqcClass === "mlkem" ? "font-semibold text-purple-700" : k.pqcClass === "legacy-kyber" ? "font-semibold text-amber-700" : k.isUnknown ? "text-cf-gray-400 italic" : "text-cf-gray-600"}`}>
                        {keyExchangeGroupLabel(k.group, k.pqcClass, k.isUnknown)}
                      </span>
                      <span className="text-cf-gray-500">{formatNumber(k.requests)} ({k.pct}%)</span>
                    </div>
                    <div className="h-1.5 bg-cf-gray-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${k.pct}%`,
                          backgroundColor: k.pqcClass === "mlkem" ? "#7C3AED" : k.pqcClass === "legacy-kyber" ? "#D97706" : k.isUnknown ? "#D1D5DB" : "#9CA3AF",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="border-t border-cf-gray-100 pt-3 space-y-1.5 text-[11px] text-cf-gray-500">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-cf-navy">Cloudflare → origin key exchange</span>
                <span className="font-mono text-[10px] uppercase tracking-wide text-cf-gray-400">Not measured</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-cf-navy">Origin PQ authentication (ML-DSA AOP / COTS)</span>
                <span className="font-mono text-[10px] uppercase tracking-wide text-cf-gray-400">Not measured</span>
              </div>
              <p className="text-[11px] text-cf-gray-400 pt-1">
                Edge certificates in this report do not establish post-quantum signatures. Cloudflare CA targets Q1 2027 for its first production Merkle Tree Certificates.
              </p>
            </div>
          </div>
        </div>

        {/* Certificates */}
        <CertificateTable certs={certificates} />

        {/* Expiry alerts */}
        {expiringSoon > 0 && (
          <div className="mt-4 flex items-start gap-3 bg-orange-50 border border-orange-200 rounded-xl p-4">
            <AlertTriangle size={20} className="text-orange-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-orange-800">
                {expiringSoon} certificate{expiringSoon > 1 ? "s" : ""} expiring within 30 days
              </p>
              <p className="text-xs text-orange-700 mt-0.5">
                Cloudflare Universal SSL auto-renews certificates automatically. For custom/dedicated certificates, manual renewal action may be required.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* ── Rate Limiting ─────────────────────────────────────────────────── */}
      {rateLimitRules.length > 0 && (
        <div>
          <h3 className="text-base font-semibold text-cf-navy mb-4 flex items-center gap-2">
            <Globe size={16} className="text-cf-teal" /> Rate Limiting Rules
          </h3>
          <div className="bg-white rounded-xl shadow-sm border border-cf-gray-200 overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-cf-gray-50 border-b border-cf-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-cf-gray-600">Description</th>
                  <th className="text-right px-4 py-3 font-semibold text-cf-gray-600">Threshold</th>
                  <th className="text-right px-4 py-3 font-semibold text-cf-gray-600">Period</th>
                  <th className="text-center px-4 py-3 font-semibold text-cf-gray-600">Action</th>
                  <th className="text-center px-4 py-3 font-semibold text-cf-gray-600">Status</th>
                </tr>
              </thead>
              <tbody>
                {rateLimitRules.map((r) => (
                  <tr key={r.id} className="border-b border-cf-gray-50 hover:bg-cf-gray-50">
                    <td className="px-4 py-3 text-cf-navy">
                      {r.description || <span className="text-cf-gray-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right text-cf-navy font-medium">
                      {r.threshold.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right text-cf-gray-600">{r.period}s</td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-block px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 font-medium">
                        {r.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      {r.enabled ? (
                        <span className="inline-flex items-center gap-1 text-green-600 font-medium">
                          <CheckCircle size={12} /> Active
                        </span>
                      ) : (
                        <span className="text-cf-gray-400">Disabled</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Data Availability Warnings ──────────────────────────────────── */}
      {hasErrors && (
        <div className="bg-cf-gray-50 border border-cf-gray-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-cf-gray-600 mb-2">
            Some data sections were unavailable (check token permissions):
          </p>
          <ul className="space-y-1">
            {Object.entries(errors).map(([k, v]) => (
              <li key={k} className="text-xs text-cf-gray-500">
                <span className="font-medium text-cf-gray-700">{k}:</span> {v}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
