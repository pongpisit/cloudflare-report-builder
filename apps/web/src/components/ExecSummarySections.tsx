import { CheckCircle } from "lucide-react";

type Item = { text: string; severity?: string; tag?: string };

/** Structured scheduled-email summary, carried inside the embedded report payload. */
export interface ExecSummaryPayload {
  sections: { id: string; title: string; body: string; items: Item[]; topics?: { id: string; title: string; body: string; items: Item[] }[] }[];
  credit: string;
}

const ACCENT: Record<string, { color: string; bg: string }> = {
  posture: { color: "#2563EB", bg: "#EFF6FF" },
  risks: { color: "#DC2626", bg: "#FEF2F2" },
  changes: { color: "#0E7490", bg: "#ECFEFF" },
  trends: { color: "#D97706", bg: "#FFFBEB" },
  actions: { color: "#7C3AED", bg: "#F5F3FF" },
};
const SEVERITY: Record<string, { label: string; color: string }> = {
  critical: { label: "Critical", color: "#ba0816" }, high: { label: "High", color: "#d1570f" },
  medium: { label: "Medium", color: "#8a6d00" }, low: { label: "Low", color: "#5d5e65" }, info: { label: "Note", color: "#5d5e65" },
};

const normalise = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Evidence worth disclosing: items whose wording is not already in the prose
 * shown above them and that have not been listed earlier in the same section.
 */
function newEvidence(items: Item[], shown: string[], seen: Set<string>): Item[] {
  return items.filter(item => {
    const key = normalise(item.text);
    if (!key || seen.has(key) || shown.some(text => text.includes(key))) return false;
    seen.add(key);
    return true;
  });
}

// Native disclosures work without scripts. A print-only copy of the evidence
// is needed because browsers do not reliably print closed <details> content.
const PRINT_CSS = ".exec-evidence-print { display: none; } @media print { .exec-evidence { display: none !important; } .exec-evidence-print { display: block; } }";

function EvidenceItems({ items, color, size }: { items: Item[]; color?: string; size: string }) {
  return <ul className="mt-1.5 space-y-1" style={{ listStyle: "none", padding: 0 }}>
    {items.map((item, k) => {
      const sev = item.severity ? SEVERITY[item.severity] ?? SEVERITY.info : undefined;
      return <li key={k} className={size} style={{ display: "flex", gap: 8 }}>
        <strong style={{ color: sev?.color ?? color, textTransform: "uppercase", letterSpacing: ".06em", fontSize: 10, minWidth: 74 }}>{item.tag ?? sev?.label ?? SEVERITY.info.label}</strong>
        <span style={{ color: "#374151" }}>{item.text}</span>
      </li>;
    })}
  </ul>;
}

function EvidenceDisclosure({ items, id, label, color, size }: { items: Item[]; id: string; label: string; color: string; size: string }) {
  return <>
    <details className="exec-evidence mt-3" data-evidence={id}>
      <summary className="cursor-pointer text-xs font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2" style={{ color }}>{label} ({items.length})</summary>
      <EvidenceItems items={items} color={color} size={size} />
    </details>
    <div className="exec-evidence-print mt-2">
      <p className="text-xs font-semibold" style={{ color }}>{label}</p>
      <EvidenceItems items={items} color={color} size={size} />
    </div>
  </>;
}

/** The real section title is shown for each paragraph, never a position-based label. */
export default function ExecSummarySections({ summary, compact = false }: { summary: ExecSummaryPayload; compact?: boolean }) {
  return <div data-testid="exec-summary">
    <style>{PRINT_CSS}</style>
    <div className="space-y-5 print:space-y-6">
      {summary.sections.map((section, i) => {
        const accent = ACCENT[section.id] ?? ACCENT.posture;
        const seen = new Set<string>();
        const topics = (section.topics ?? []).map(topic => ({ topic, evidence: newEvidence(topic.items, [normalise(section.body), normalise(topic.body)], seen) }));
        const evidence = newEvidence(section.items, [normalise(section.body), ...topics.map(t => normalise(t.topic.body))], seen);
        return <div key={section.id} data-section={section.id} className="rounded-xl border-l-4 px-4 py-3 print:rounded-none print:border-l-4 print:px-5 print:py-4" style={{ borderColor: accent.color, backgroundColor: accent.bg, breakInside: "avoid" }}>
          <p className="text-[10px] font-black uppercase tracking-widest mb-1.5 print:text-[8pt] print:mb-2" style={{ color: accent.color }}>{i + 1}. {section.title}</p>
          <p className={`leading-relaxed ${compact ? "text-[13px]" : "text-sm"} print:text-[10.5pt] print:leading-relaxed`} style={{ color: "#374151" }}>{section.body}</p>
          {topics.map(({ topic, evidence: topicEvidence }) => <div key={topic.id} data-topic={topic.id} className="mt-3 rounded-lg px-3 py-2" style={{ backgroundColor: "rgba(255,255,255,.65)", borderLeft: `3px solid ${accent.color}`, breakInside: "avoid" }}>
            <p className="text-[10px] font-black uppercase tracking-widest mb-1" style={{ color: accent.color }}>{topic.title}</p>
            <p className="text-[13px] leading-relaxed" style={{ color: "#374151" }}>{topic.body}</p>
            {topicEvidence.length > 0 && <EvidenceDisclosure items={topicEvidence} id={topic.id} label="Evidence" color={accent.color} size="text-[11px]" />}
          </div>)}
          {evidence.length > 0 && <EvidenceDisclosure items={evidence} id={section.id} label="Supporting evidence" color={accent.color} size="text-xs print:text-[9pt]" />}
        </div>;
      })}
    </div>
    {summary.credit && <div className="flex items-start gap-1.5 mt-5 text-xs text-green-700"><CheckCircle size={12} style={{ marginTop: 2, flexShrink: 0 }} /> <span>{summary.credit}</span></div>}
  </div>;
}

export function embeddedExecSummary(): ExecSummaryPayload | undefined {
  const raw = (window as { __EMBEDDED_REPORT__?: { execSummary?: ExecSummaryPayload } }).__EMBEDDED_REPORT__?.execSummary;
  return raw && Array.isArray(raw.sections) && raw.sections.length ? raw : undefined;
}
