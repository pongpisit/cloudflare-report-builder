/**
 * Report page — renders the assembled AppSec report with print/PDF controls.
 * Professional PDF-first layout: cover → TOC → exec summary → sections.
 */
import ExecSummarySections, { embeddedExecSummary } from "../components/ExecSummarySections";
import RadarNews, { type RadarNewsPayload } from "../components/RadarNews";
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  Printer, RefreshCw, Shield, Clock, Globe, User,
  Loader2, CheckCircle, AlertCircle, Sparkles, FileText,
} from "lucide-react";
import type { AppSecData, ReportInput } from "../types";
import { fetchAppsecSummary, saveAuditReport } from "../services/api";
import { saveToPdf, saveToHtml, captureReportHtml } from "../utils/pdf-export";
import { formatDate } from "../utils/formatters";
import CoverGraphic from "../components/CoverGraphic";

import OverviewSection from "./sections/OverviewSection";
import SecurityScoreSection from "./sections/SecurityScoreSection";
import GeoMapSection from "./sections/GeoMapSection";
import VisitorAnalyticsSection from "./sections/VisitorAnalyticsSection";
import PerformanceSection from "./sections/PerformanceSection";
import WafSection from "./sections/WafSection";
import DDoSBotSection from "./sections/DDoSBotSection";
import AiCrawlerSection from "./sections/AiCrawlerSection";
import ThreatIntelSection from "./sections/ThreatIntelSection";
import CacheCdnSection from "./sections/CacheCdnSection";
import ContentAnalysisSection from "./sections/ContentAnalysisSection";
import TrafficSourcesSection from "./sections/TrafficSourcesSection";
import SecurityPostureSection from "./sections/SecurityPostureSection";
import ZoneSettingsSection from "./sections/ZoneSettingsSection";
import EnterpriseIntelSection from "./sections/EnterpriseIntelSection";
import EmailSecuritySection from "./sections/EmailSecuritySection";
import SpeedOptimizationSection from "./sections/SpeedOptimizationSection";
import DnsSummarySection from "./sections/DnsSummarySection";
import CostSavingsSection from "./sections/CostSavingsSection";
import RecommendationsSection from "./sections/RecommendationsSection";
import ApiShieldSection from "./sections/ApiShieldSection";
import SuspiciousActivitySection from "./sections/SuspiciousActivitySection";
import AiSecuritySection from "./sections/AiSecuritySection";
import RulesSection from "./sections/RulesSection";
import cfLogo from "../assets/cf-logo";

const compactCount = (n: number | null | undefined): string =>
  typeof n !== "number" || !Number.isFinite(n) ? "Unavailable"
    : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n);
const percentLabel = (n: number | null | undefined): string =>
  typeof n !== "number" || !Number.isFinite(n) ? "Unavailable" : `${Number(n.toFixed(1))}%`;

interface Props {
  data: AppSecData;
  input: ReportInput;
  onReset: () => void;
  userEmail?: string | null;
}

function ReportEntry({ id, title, children }: { id: string; title?: string; children: ReactNode }) {
  return <div id={id} data-report-entry data-report-title={title} tabIndex={-1} className="scroll-mt-24 empty:hidden">{children}</div>;
}

export default function ReportPage({ data, input, onReset, userEmail }: Props) {
  const [aiSummary, setAiSummary] = useState<string>("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string>("");
  // Structured summary (five sections + topic notes) and general Radar news, as in the scheduled email.
  const [structured, setStructured] = useState<{ sections: import("../components/ExecSummarySections").ExecSummaryPayload["sections"]; credit: string } | null>(null);
  const [radar, setRadar] = useState<RadarNewsPayload | undefined>(undefined);
  const [htmlExporting, setHtmlExporting] = useState(false);
  const [auditSaved, setAuditSaved] = useState<string | null>(null); // key of saved report
  const reportRef = useRef<HTMLDivElement>(null);
  const [contents, setContents] = useState<{ id: string; title: string }[]>([]);

  useEffect(() => {
    // Scheduled attachments already carry their own document title.
    if ((window as { __EMBEDDED_REPORT__?: unknown }).__EMBEDDED_REPORT__) return;
    const previous = document.title;
    document.title = `Application Security & Performance Report — ${data.meta.zoneName}`;
    return () => { document.title = previous; };
  }, [data.meta.zoneName]);

  // Some sections return null depending on the data. Build the contents from
  // the rendered headings, rather than duplicating their availability rules.
  useLayoutEffect(() => {
    const entries = Array.from(reportRef.current?.querySelectorAll<HTMLElement>("[data-report-entry]") ?? [])
      .flatMap(node => {
        const heading = node.querySelector("h2");
        const title = node.dataset.reportTitle ?? heading?.textContent?.trim();
        return heading && title ? [{ id: node.id, title }] : [];
      });
    setContents(entries);
  }, [data, input.isPoc, radar]);

  // Report framing: POC (default) shows recommendations, cost/sizing
  // calculator, and "Proof-of-Concept"/"POC" wording. Unchecked = neutral
  // assessment report without those sections/wording.
  const isPoc = input.isPoc !== false;

  // Auto-fetch AI summary on mount. Skipped in embedded (scheduled attachment)
  // mode: the summary was generated by the Worker at send time and travels
  // with the file; there is no backend to call and nothing to archive.
  const EMBEDDED = (window as { __EMBEDDED_REPORT__?: { aiSummary?: string } }).__EMBEDDED_REPORT__;
  // Scheduled attachments carry titled sections; show their real titles, not position-based labels.
  const embeddedSummary = embeddedExecSummary();
  useEffect(() => {
    if (EMBEDDED) { setAiSummary(EMBEDDED.aiSummary ?? ""); return; }
    generateSummary();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generateSummary() {
    setAiLoading(true);
    setAiError("");
    try {
      const result = await fetchAppsecSummary(data, isPoc);
      setStructured({ sections: result.sections, credit: result.credit });
      setRadar(result.radar);
      // The flat text form is what the audit snapshot and the attachment summary use.
      setAiSummary(result.sections.map(s => `${s.title}\n${s.body}`).join("\n\n"));
      // Auto-save audit snapshot after AI summary is ready (DOM is fully rendered)
      // Small delay to let React commit the summary text to the DOM first
      setTimeout(() => saveAudit(result.sections.map(s => `${s.title}\n${s.body}`).join("\n\n")), 1500);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
      // Save audit even if AI summary fails — report data is still complete
      setTimeout(() => saveAudit(""), 1500);
    } finally {
      setAiLoading(false);
    }
  }

  async function saveAudit(summary: string) {
    try {
      const html = await captureReportHtml();
      const result = await saveAuditReport({
        email:       userEmail ?? "anonymous",
        hostname:    data.meta.zoneName,
        zoneName:    data.meta.zoneName,
        days:        data.meta.days ?? 7,
        generatedAt: data.meta.generatedAt,
        html:        summary
                       ? html
                       // If no AI summary yet, still save — it will be in the DOM
                       : html,
      });
      if (result?.key) setAuditSaved(result.key);
    } catch {
      // Silent — audit save failure must never block the user
    }
  }

  const generatedAt = new Date(data.meta.generatedAt).toLocaleString("en-US", {
    dateStyle: "long", timeStyle: "short",
  });

  const dateRange = `${formatDate(data.meta.since)} – ${formatDate(data.meta.until)}`;
  // Use meta.days as the single authoritative source for the period count.
  // meta.days is set by the backend from the validated input — always correct.
  const days = data.meta.days ?? input.days;
  const periodLabel = data.meta.periodLabel ?? (days ? (days === 1 ? "1-Day" : `${days}-Day`) : "Selected-Period");

  const reportNoun = isPoc ? "POC Report" : "Security Report";
  const coverBadge = isPoc ? `${periodLabel} Proof-of-Concept Report` : `${periodLabel} Security Assessment Report`;

  return (
    <div className="min-h-screen bg-cf-gray-50 print:bg-white">


      {/* ── Toolbar (hidden on print) ─────────────────────────────────────── */}
      <div className="print:hidden sticky top-0 z-50 bg-white border-b border-cf-gray-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
          <div className="flex items-center gap-2 text-cf-navy font-semibold text-sm flex-1">
            <img src={cfLogo} alt="Cloudflare" className="h-5 object-contain" />
            {periodLabel} {reportNoun} · {data.meta.zoneName}
          </div>
          {/* Cloudflare Access authenticated user */}
          {userEmail && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cf-gray-100 border border-cf-gray-200">
              <User size={11} className="text-cf-orange flex-shrink-0" />
              <span className="text-xs text-cf-gray-600 font-medium">{userEmail}</span>
            </div>
          )}
          <button
            onClick={onReset}
            className="flex items-center gap-1.5 text-xs text-cf-gray-500 hover:text-cf-navy transition px-3 py-1.5 rounded-lg hover:bg-cf-gray-100"
          >
            <RefreshCw size={12} /> New Report
          </button>
          {/* Audit saved indicator */}
          {auditSaved && (
            <div className="flex items-center gap-1.5 text-xs text-green-600">
              <CheckCircle size={12} /> Audit saved
            </div>
          )}
          {/* Save to HTML — self-contained offline file */}
          <button
            onClick={async () => {
              setHtmlExporting(true);
              try {
                await saveToHtml(data.meta.zoneName);
              } finally {
                setHtmlExporting(false);
              }
            }}
            disabled={htmlExporting}
            className="flex items-center gap-1.5 text-xs bg-cf-gray-800 text-white px-3 py-1.5 rounded-lg hover:bg-cf-navy transition disabled:opacity-60 disabled:cursor-wait"
          >
            {htmlExporting
              ? <><Loader2 size={12} className="animate-spin" /> Exporting…</>
              : <><FileText size={12} /> Save to HTML</>
            }
          </button>
          {/* Save to PDF — browser print dialog → Save as PDF */}
          <button
            onClick={saveToPdf}
            className="flex items-center gap-1.5 text-xs bg-cf-orange text-white px-3 py-1.5 rounded-lg hover:bg-cf-orange-dark transition"
          >
            <Printer size={12} /> Save to PDF
          </button>
        </div>
      </div>

      {/* ── Report Content ────────────────────────────────────────────────── */}
      <div id="report-content" ref={reportRef} className="max-w-5xl mx-auto px-4 py-6 print:px-0 print:py-0 space-y-6 print:space-y-0">

        {/* ══════════════════════════════════════════════════════════════════
            COVER PAGE — A4-proportioned on screen, full-page on print
        ══════════════════════════════════════════════════════════════════ */}
        {/* COVER PAGE — Light orange Cloudflare brand theme */}
        <div className="cover-screen-preview overflow-hidden rounded-2xl print:rounded-none print:print-cover relative"
          style={{ background: "linear-gradient(135deg, #ffffff 0%, #FEF3E2 100%)" }}>

          {/* CoverGraphic — CF logo + geometric decoration, right half */}
          <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-2xl print:rounded-none">
            <div className="absolute inset-y-0 right-0" style={{ width: "65%" }}>
              <CoverGraphic
                width={620}
                height={560}
                color="#F6821F"
              />
            </div>
          </div>

          {/* Orange accent bar — top edge */}
          <div className="h-2 w-full bg-cf-orange print:h-3 relative z-10" />

          <div className="relative z-10 h-full flex flex-col justify-between print:print-cover-inner"
            style={{ padding: "2.5rem 3.5rem" }}>

            {/* ── Top bar: CF logo left, Confidential right ─────────────── */}
            <div className="flex items-center justify-between">
              {/* Cloudflare logo */}
              <img src={cfLogo} alt="Cloudflare" className="h-10 object-contain" />
              <span className="text-cf-gray-400 text-[10px] font-semibold uppercase tracking-widest">
                Confidential
              </span>
            </div>

            {/* ── Center: Title + Client logo side by side ─────────────── */}
            <div className="flex-1 flex flex-col justify-center py-6">

              {/* Client logo — large, prominent, transparent background */}
              {input.clientLogo && (
                <div className="mb-8">
                  <div
                    className="inline-flex items-center justify-center rounded-2xl"
                    style={{
                      background: "transparent",
                      padding: "18px 36px",
                    }}
                  >
                    <img
                      src={input.clientLogo}
                      alt="Client logo"
                      style={{
                        height: "clamp(56px, 8vw, 88px)",
                        maxWidth: "320px",
                        objectFit: "contain",
                        display: "block",
                        mixBlendMode: "multiply",
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="mb-6">
                <span className="inline-block px-4 py-1.5 bg-cf-orange text-white text-[10px] font-bold rounded-full uppercase tracking-widest shadow-sm">
                  {coverBadge}
                </span>
              </div>
              <h1 className="font-black leading-none tracking-tight text-cf-navy print:text-7xl"
                style={{ fontSize: "clamp(2.4rem, 5vw, 3.8rem)" }}>
                Application<br />
                <span className="text-cf-orange">Security</span><br />
                <span className="text-cf-gray-500">&amp; Performance</span><br />
                <span className="text-cf-gray-500">Analysis</span>
              </h1>
              <div className="flex items-center gap-4 my-8">
                <div className="h-px flex-1 bg-cf-gray-200" />
                <div className="w-2 h-2 rounded-full bg-cf-orange" />
                <div className="h-px flex-1 bg-cf-gray-200" />
              </div>
              <div className="grid grid-cols-2 gap-8">
                <div>
                  <p className="text-cf-orange text-[9px] font-black uppercase tracking-[0.15em] mb-2">Prepared for</p>
                  <p className="text-cf-navy font-bold leading-tight print:text-3xl"
                    style={{ fontSize: "clamp(1.1rem, 2.5vw, 1.6rem)" }}>
                    {input.clientName || data.meta.zoneName}
                  </p>
                  {input.clientName && (
                    <p className="text-cf-gray-400 text-xs font-mono mt-1">{data.meta.zoneName}</p>
                  )}
                </div>
                <div>
                  <p className="text-cf-gray-400 text-[9px] font-black uppercase tracking-[0.15em] mb-2">Delivered by</p>
                  <p className="text-cf-gray-700 font-bold leading-tight"
                    style={{ fontSize: "clamp(1.1rem, 2.5vw, 1.6rem)" }}>
                    {input.partnerName || "Cloudflare"}
                  </p>
                </div>
              </div>
            </div>

            {/* ── Bottom: Metadata strip ────────────────────────────────── */}
            <div className="pt-5 border-t border-cf-gray-200 grid grid-cols-3 gap-4">
              <div>
                <p className="text-cf-orange text-[9px] font-black uppercase tracking-widest mb-1">Analysis Period</p>
                <p className="text-cf-navy text-sm font-semibold">{dateRange}</p>
              </div>
              <div>
                <p className="text-cf-orange text-[9px] font-black uppercase tracking-widest mb-1">Zone</p>
                <p className="text-cf-navy text-sm font-mono">{data.meta.zoneName}</p>
              </div>
              <div>
                <p className="text-cf-orange text-[9px] font-black uppercase tracking-widest mb-1">Report Date</p>
                <p className="text-cf-navy text-sm font-semibold">{generatedAt}</p>
              </div>
            </div>

            {/* Retention honesty note — set by the backend when the selected
                period is older than some fine-grained datasets keep (~30
                days), so empty detail sections never read as a bug. */}
            {data.meta.rangeNote && (
              <div className="mt-4 p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2">
                <AlertCircle size={13} className="text-amber-600 flex-shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed text-amber-800">{data.meta.rangeNote}</p>
              </div>
            )}
          </div>
        </div>

        {/* Linked contents also works in script-free HTML snapshots and printed PDFs. */}
        <nav aria-label="Report contents" className="bg-white rounded-2xl border border-cf-gray-200 p-6 print:rounded-none print:border-0 print:p-8 print:break-after-page">
          <h2 className="text-lg font-bold text-cf-navy mb-3">Contents</h2>
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-sm print:grid-cols-2 print:text-[9pt]">
            {contents.map(({ id, title }) => <li key={id}>
              <a className="text-cf-navy underline decoration-cf-orange underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cf-orange" href={`#${id}`}>{title}</a>
            </li>)}
          </ol>
          <p className="mt-4 text-xs text-cf-gray-500">Analysis period: {dateRange} · Cloudflare GraphQL Analytics and Zone REST APIs</p>
        </nav>

        {/* ══════════════════════════════════════════════════════════════════
            EXECUTIVE SUMMARY
        ══════════════════════════════════════════════════════════════════ */}
        <div id="report-executive-summary" data-report-entry tabIndex={-1} className="scroll-mt-24 bg-white rounded-2xl shadow-sm border border-cf-gray-200 p-6 print:rounded-none print:border-0 print:shadow-none print-exec-summary print:p-14">
          <div className="flex items-center justify-between mb-6 print:mb-10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-cf-orange rounded-lg flex items-center justify-center print:w-12 print:h-12">
                <Sparkles size={16} className="text-white print:hidden" />
                <Sparkles size={22} className="text-white hidden print:block" />
              </div>
              <div>
                <h2 className="text-base font-bold text-cf-navy print:text-2xl">Executive Summary</h2>
                <p className="text-xs text-cf-gray-400 print:text-sm print:mt-1">
                  AI-generated · Workers AI · {dateRange}
                </p>
              </div>
            </div>
            {!aiLoading && (
              <button
                onClick={generateSummary}
                className="print:hidden flex items-center gap-1.5 text-xs text-cf-gray-400 hover:text-cf-orange transition"
              >
                <RefreshCw size={12} /> Regenerate
              </button>
            )}
          </div>

          {aiLoading && (
            <div className="flex items-center gap-3 py-8 text-cf-gray-400">
              <Loader2 size={18} className="animate-spin text-cf-orange" />
              <span className="text-sm">Writing executive summary…</span>
            </div>
          )}

          {aiError && (
            <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle size={16} className="text-red-500 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-red-700">AI summary unavailable</p>
                <p className="text-xs text-red-600 mt-0.5">{aiError}</p>
              </div>
            </div>
          )}

          {embeddedSummary && <ExecSummarySections summary={embeddedSummary} />}
          {!embeddedSummary && structured && !aiLoading && <ExecSummarySections summary={{ ...structured, sections: structured.sections }} />}
          {!embeddedSummary && !structured && aiSummary && !aiLoading && (
            <div>
              <div className="space-y-5 print:space-y-6">
                {aiSummary.split("\n\n").filter(Boolean).map((para, i) => {
                  // Labels and accent colors per paragraph position
                  const META = [
                    { label: "Traffic & Protection",   color: "#2563EB", bg: "#EFF6FF" },
                    { label: "What's Working Well",    color: "#16A34A", bg: "#F0FDF4" },
                    { label: "What Needs Attention",   color: "#DC2626", bg: "#FEF2F2" },
                    { label: "Performance & Cost Value", color: "#D97706", bg: "#FFFBEB" },
                    { label: "Recommended Next Steps", color: "#7C3AED", bg: "#F5F3FF" },
                  ];
                  const m = META[i] ?? META[0];
                  return (
                    <div key={i}
                      className="rounded-xl border-l-4 px-4 py-3 print:rounded-none print:border-l-4 print:px-5 print:py-4"
                      style={{ borderColor: m.color, backgroundColor: m.bg }}
                    >
                      <p className="text-[10px] font-black uppercase tracking-widest mb-1.5 print:text-[8pt] print:mb-2"
                        style={{ color: m.color }}>
                        {m.label}
                      </p>
                      <p className="text-cf-gray-700 leading-relaxed text-sm print:text-[10.5pt] print:leading-relaxed print:text-gray-800">
                        {para.trim()}
                      </p>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-1.5 mt-5 text-xs text-green-600 print:hidden">
                <CheckCircle size={12} /> Generated by Cloudflare Workers AI
              </div>
            </div>
          )}

          {/* Key metrics strip — visible in print exec summary */}
          <div data-testid="print-key-metrics" className="hidden print:grid print:grid-cols-4 print:gap-4 print:mt-10 print:pt-8 print:border-t print:border-cf-gray-200">
            {[
              { label: "Total requests", value: compactCount(data.summary.totalRequests), color: "text-cf-navy" },
              { label: "Firewall block events", value: compactCount(data.summary.totalThreatsBlocked), color: "text-red-600" },
              { label: "Request cache hit rate", value: percentLabel(data.summary.cacheHitRatePct), color: "text-green-600" },
              { label: "Bandwidth cache hit rate", value: percentLabel(data.summary.cacheBandwidthHitRatePct), color: "text-green-600" },
            ].map(({ label, value, color }) => (
              <div key={label} className="text-center">
                <p className={`text-3xl font-bold ${color}`}>{value}</p>
                <p className="text-[9pt] text-cf-gray-500 mt-1 uppercase tracking-wide">{label}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── Report Metadata Strip (screen only) ───────────────────────── */}
        <div className="print:hidden bg-white rounded-xl border border-cf-gray-200 px-5 py-3 flex flex-wrap gap-4 text-xs text-cf-gray-500">
          <span className="flex items-center gap-1.5">
            <Globe size={12} className="text-cf-orange" />
            Zone: <strong className="text-cf-navy ml-1">{data.meta.zoneName}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <Clock size={12} className="text-cf-teal" />
            Period: <strong className="text-cf-navy ml-1">{data.meta.since} → {data.meta.until}</strong>
          </span>
          <span className="flex items-center gap-1.5">
            <Shield size={12} className="text-cf-orange" />
            Data: <strong className="text-cf-navy ml-1">Cloudflare Zone Analytics GraphQL + REST API</strong>
          </span>
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            SECTION ORDER — Logical grouping by topic

            1. TRAFFIC OVERVIEW    — KPIs, geo, visitors, performance
            2. SECURITY            — security evidence, WAF, DDoS/bot,
                                     threat intel, enterprise ML intel
            3. CDN & DELIVERY      — cache, content types, traffic sources,
                                     speed optimisation
            4. NETWORK & DNS       — DNS records, query analytics
            5. POSTURE & EMAIL     — security posture, zone settings, email
            6. VALUE               — cost savings, recommendations
        ══════════════════════════════════════════════════════════════════ */}

        {/* ── 1. TRAFFIC OVERVIEW ────────────────────────────────────────── */}
        {/* KPI row, horizon chart, geographic distribution, visitor         */}
        {/* analytics (device / browser / hostname), TTFB performance        */}
        <ReportEntry id="report-overview"><OverviewSection data={data} /></ReportEntry>
        <ReportEntry id="report-geography"><GeoMapSection data={data} /></ReportEntry>
        <ReportEntry id="report-visitors"><VisitorAnalyticsSection data={data} /></ReportEntry>
        <ReportEntry id="report-performance"><PerformanceSection data={data} /></ReportEntry>

        {/* ── 2. SECURITY ────────────────────────────────────────────────── */}
        {/* Security posture radar + request flow Sankey, WAF rules/events,  */}
        {/* DDoS mitigation + bot management, top threat IPs/ASNs,           */}
        {/* enterprise ML attack score + security events by service          */}
        <ReportEntry id="report-security-score"><SecurityScoreSection data={data} /></ReportEntry>
        <ReportEntry id="report-waf"><WafSection data={data} /></ReportEntry>
        <ReportEntry id="report-rules"><RulesSection data={data} /></ReportEntry>
        <ReportEntry id="report-radar-news"><RadarNews radar={radar} /></ReportEntry>
        <ReportEntry id="report-ddos-bots" title="DDoS Protection & Bot Management"><DDoSBotSection data={data} /></ReportEntry>
        <ReportEntry id="report-ai-crawlers"><AiCrawlerSection data={data} /></ReportEntry>
        <ReportEntry id="report-threat-intelligence"><ThreatIntelSection data={data} /></ReportEntry>
        <ReportEntry id="report-enterprise-intelligence"><EnterpriseIntelSection data={data} /></ReportEntry>
        <ReportEntry id="report-api-shield"><ApiShieldSection data={data} /></ReportEntry>
        <ReportEntry id="report-suspicious-activity"><SuspiciousActivitySection data={data} /></ReportEntry>
        <ReportEntry id="report-ai-security"><AiSecuritySection data={data} /></ReportEntry>

        {/* ── 3. CDN & DELIVERY ──────────────────────────────────────────── */}
        {/* Cache hit rate, bandwidth savings, content-type breakdown,       */}
        {/* traffic sources (referrers, methods), speed optimisations        */}
        <ReportEntry id="report-cache"><CacheCdnSection data={data} /></ReportEntry>
        <ReportEntry id="report-content-analysis"><ContentAnalysisSection data={data} /></ReportEntry>
        <ReportEntry id="report-traffic-sources"><TrafficSourcesSection data={data} /></ReportEntry>
        <ReportEntry id="report-speed"><SpeedOptimizationSection data={data} /></ReportEntry>

        {/* ── 4. NETWORK & DNS ───────────────────────────────────────────── */}
        {/* DNS record inventory, proxied vs DNS-only, query analytics       */}
        <ReportEntry id="report-dns"><DnsSummarySection data={data} /></ReportEntry>

        {/* ── 5. POSTURE & EMAIL ─────────────────────────────────────────── */}
        {/* TLS / cert health, detection tools, zone settings audit,         */}
        {/* DMARC / SPF / DKIM posture, MX routing, Cloudflare Email Security */}
        <ReportEntry id="report-security-posture"><SecurityPostureSection data={data} /></ReportEntry>
        <ReportEntry id="report-email-security"><EmailSecuritySection data={data} /></ReportEntry>
        <ReportEntry id="report-zone-settings"><ZoneSettingsSection data={data} /></ReportEntry>

        {/* ── 6. VALUE & RECOMMENDATIONS ─────────────────────────────────── */}
        {/* AWS vs Cloudflare cost comparison, bandwidth ROI, action items   */}
        {/* Only shown for POC reports — hidden for neutral assessment reports */}
        {isPoc && <ReportEntry id="report-cost-savings"><CostSavingsSection data={data} /></ReportEntry>}
        {isPoc && <ReportEntry id="report-recommendations"><RecommendationsSection data={data} /></ReportEntry>}

        {/* ── Footer (screen only) ─────────────────────────────────────── */}
        <div className="print:hidden border-t border-cf-gray-200 pt-6 text-center text-xs text-cf-gray-400 pb-8">
          <p>
            Cloudflare {reportNoun} · Generated {generatedAt} ·{" "}
            Data source: Cloudflare Zone Analytics API · Analysis period: {dateRange}
          </p>
          <p className="mt-1">
            This report is confidential and intended for authorized recipients only.
          </p>
        </div>
      </div>
    </div>
  );
}
