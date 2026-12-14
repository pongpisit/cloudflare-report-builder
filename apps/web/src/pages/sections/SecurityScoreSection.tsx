import { ShieldCheck } from "lucide-react";
import type { AppSecData } from "../../types";
import { formatNumber } from "../../utils/formatters";
import SectionHeader from "../../components/SectionHeader";

interface Props { data: AppSecData }

/** Keep request analytics and firewall events separate: they do not describe a single flow. */
export default function SecurityScoreSection({ data }: Props) {
  const { summary, errors } = data;
  const count = (value?: number) => value == null ? "Unavailable" : formatNumber(value);
  const share = (value: number, denominator: number) => errors?.httpSeries
    ? "Unavailable"
    : denominator > 0 ? value > 0 && value < 0.1 ? "<0.1%" : `${value}%` : "Not applicable";

  return (
    <section className="report-section space-y-4">
      <SectionHeader
        icon={<ShieldCheck size={20} />}
        title="Security & Traffic Evidence"
        subtitle="Observed metrics from separate Cloudflare datasets, not a posture score"
        printBreak
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <EvidenceGroup title="Firewall events" note="A request can generate more than one event. These counts are not shares of HTTP requests; DDoS events are not added again.">
          <Metric label="Block events" value={count(summary.totalThreatsBlocked)} />
          <Metric label="Challenge events" value={count(summary.totalThreatsChallenged)} />
        </EvidenceGroup>
        <EvidenceGroup title="HTTP cache analytics" note="Request and bandwidth hit rates have different denominators. A request not counted as a cache hit does not prove origin contact.">
          <Metric label="Request cache hit rate" value={share(summary.cacheHitRatePct, summary.totalRequests)} />
          <Metric label="Bandwidth cache hit rate" value={share(summary.cacheBandwidthHitRatePct, summary.totalBandwidthBytes)} />
        </EvidenceGroup>
      </div>
    </section>
  );
}

function EvidenceGroup({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-cf-gray-200 bg-white p-5">
      <h3 className="text-sm font-semibold text-cf-navy">{title}</h3>
      <dl className="my-3 space-y-2">{children}</dl>
      <p className="text-xs text-cf-gray-500">{note}</p>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-cf-gray-600">{label}</dt>
      <dd className="font-semibold text-cf-navy">{value}</dd>
    </div>
  );
}
