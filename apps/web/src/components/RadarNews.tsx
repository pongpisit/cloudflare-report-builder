/** General Cloudflare Radar Zero Wire briefings. Not site-specific findings. */
export type RadarNewsPayload =
  | { ok: false; reason: string }
  | { ok: true; fetchedAt: string; briefings: { title: string; label: string; summary: string; action: string; coverage: string; cves: string[]; tags: string[]; published: string; reviewed: string | null; url: string }[] };

export default function RadarNews({ radar }: { radar: RadarNewsPayload | undefined }) {
  if (!radar) return null;
  return (
    <section aria-labelledby="radar-news-title" data-testid="radar-news" className="rounded-2xl border border-cf-gray-200 bg-white px-5 py-6 print:rounded-none print:mb-6 sm:px-6">
      <header className="mb-4 print:break-after-avoid">
        <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cf-gray-500">Threat briefing · Cloudflare Radar Zero Wire</p>
        <h2 id="radar-news-title" className="text-lg font-bold text-cf-navy">Recent vulnerabilities and attacks</h2>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-cf-gray-600">
          Latest briefings as of report generation, not limited to the report period. These are not specific to your environment. Cloudflare’s published coverage does not confirm that a protection is enabled on this zone or replace patching.
        </p>
      </header>
      {!radar.ok ? (
        <p className="text-sm text-cf-gray-600">Zero Wire briefings are unavailable ({radar.reason}). The rest of this report is unaffected.</p>
      ) : (
        <ol className="divide-y divide-cf-gray-200 border-y border-cf-gray-200">
          {radar.briefings.map(b => (
            <li key={b.url} className="grid min-w-0 gap-2 py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-4 print:break-inside-avoid">
              <div className="text-xs text-cf-gray-600">
                <time dateTime={b.published} className="font-mono font-semibold text-cf-navy">{b.published}</time>
                {b.label && <p className="mt-1">{b.label}</p>}
              </div>
              <div className="min-w-0 space-y-2">
                <h3 className="text-sm font-bold text-cf-navy">
                  <a href={b.url} target="_blank" rel="noreferrer" className="underline decoration-cf-orange underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cf-orange">{b.title}</a>
                </h3>
                {b.cves.length > 0 && <ul aria-label="CVE identifiers" className="flex flex-wrap gap-1.5">
                  {b.cves.map(cve => <li key={cve} className="rounded bg-cf-gray-50 px-1.5 py-0.5 font-mono text-[11px] text-cf-gray-700">{cve}</li>)}
                </ul>}
                <p className="text-[13px] leading-relaxed text-cf-gray-700">{b.summary}</p>
                <p className="border-l-2 border-cf-orange pl-2.5 text-[13px] leading-relaxed text-cf-gray-700">
                  <strong className="text-cf-navy">Cloudflare product coverage: </strong>
                  {b.coverage || "Not stated in this briefing."}
                </p>
                {b.action && <p className="text-xs leading-relaxed text-cf-gray-600"><strong>Recommended action: </strong>{b.action}</p>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
