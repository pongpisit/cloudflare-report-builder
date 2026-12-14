/**
 * Visitor-to-Cloudflare Post-Quantum Cryptography (PQC) key exchange summary.
 *
 * Counts HTTP requests from Cloudflare's GraphQL `clientTLSKeyExchangeGroup`
 * dimension (not distinct TLS handshakes) and keeps unavailable telemetry,
 * requests with no recorded key exchange group, and observed 0% adoption
 * distinct. Does not claim origin PQC or post-quantum certificate coverage.
 */

export type PqcGroupClass = "mlkem" | "legacy-kyber" | "classical" | "unknown";

export type PqcMeasurementStatus =
  | "measured"
  | "no-applicable-requests"
  | "unavailable";

export interface TlsKeyExchangeInputRow {
  group: string;
  requests: number;
}

export interface TlsKeyExchangeBreakdownRow {
  group: string;
  requests: number;
  pct: number;
  isPqc: boolean;
  isUnknown: boolean;
  pqcClass: PqcGroupClass;
}

export interface VisitorPqcSummary {
  status: PqcMeasurementStatus;
  /** Share (%) of requests with a known key exchange group that used any hybrid PQC group. Null when unmeasured or none applicable. */
  adoptionPct: number | null;
  /** Share (%) of requests with a known key exchange group that used ML-KEM (`X25519MLKEM768`). */
  mlkemPct: number | null;
  /** Share (%) of requests with a known key exchange group that used the obsolete Kyber draft (`X25519Kyber768Draft00`). */
  legacyKyberPct: number | null;
  /** Share (%) of all observed requests that carried a known key exchange group. */
  knownGroupCoveragePct: number | null;
  /** Share (%) of all observed requests where no key exchange group was recorded (`UNK`, `NONE`, empty). */
  unknownGroupPct: number | null;
  totalRequests: number;
  knownGroupRequests: number;
  unknownGroupRequests: number;
  pqcRequests: number;
  mlkemRequests: number;
  legacyKyberRequests: number;
  breakdown: TlsKeyExchangeBreakdownRow[];
}

export function classifyKeyExchangeGroup(group: string | null | undefined): PqcGroupClass {
  const raw = (group ?? "").trim();
  const upper = raw.toUpperCase();
  if (upper === "" || upper === "UNK" || upper === "UNKNOWN" || upper === "NONE") {
    return "unknown";
  }
  if (upper.includes("MLKEM")) return "mlkem";
  if (upper.includes("KYBER")) return "legacy-kyber";
  return "classical";
}

export function isPqcClass(c: PqcGroupClass): boolean {
  return c === "mlkem" || c === "legacy-kyber";
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

export function summarizeVisitorPqc(
  rows: readonly TlsKeyExchangeInputRow[] | null | undefined,
  options?: { unavailable?: boolean }
): VisitorPqcSummary {
  if (options?.unavailable || rows == null) {
    return {
      status: "unavailable",
      adoptionPct: null,
      mlkemPct: null,
      legacyKyberPct: null,
      knownGroupCoveragePct: null,
      unknownGroupPct: null,
      totalRequests: 0,
      knownGroupRequests: 0,
      unknownGroupRequests: 0,
      pqcRequests: 0,
      mlkemRequests: 0,
      legacyKyberRequests: 0,
      breakdown: [],
    };
  }

  const valid = rows
    .filter((r) => Number.isFinite(r.requests) && r.requests > 0)
    .map((r) => {
      const pqcClass = classifyKeyExchangeGroup(r.group);
      return {
        group: r.group || "unknown",
        requests: r.requests,
        pqcClass,
      };
    });

  const totalRequests = valid.reduce((sum, r) => sum + r.requests, 0);
  if (totalRequests === 0) {
    return {
      status: "no-applicable-requests",
      adoptionPct: null,
      mlkemPct: null,
      legacyKyberPct: null,
      knownGroupCoveragePct: null,
      unknownGroupPct: null,
      totalRequests: 0,
      knownGroupRequests: 0,
      unknownGroupRequests: 0,
      pqcRequests: 0,
      mlkemRequests: 0,
      legacyKyberRequests: 0,
      breakdown: [],
    };
  }

  const breakdown: TlsKeyExchangeBreakdownRow[] = valid
    .map((r) => ({
      group: r.group,
      requests: r.requests,
      pct: round1((r.requests / totalRequests) * 100),
      isPqc: isPqcClass(r.pqcClass),
      isUnknown: r.pqcClass === "unknown",
      pqcClass: r.pqcClass,
    }))
    .sort((a, b) => b.requests - a.requests);

  const unknownGroupRequests = breakdown
    .filter((r) => r.isUnknown)
    .reduce((sum, r) => sum + r.requests, 0);
  const knownGroupRequests = totalRequests - unknownGroupRequests;
  const mlkemRequests = breakdown
    .filter((r) => r.pqcClass === "mlkem")
    .reduce((sum, r) => sum + r.requests, 0);
  const legacyKyberRequests = breakdown
    .filter((r) => r.pqcClass === "legacy-kyber")
    .reduce((sum, r) => sum + r.requests, 0);
  const pqcRequests = mlkemRequests + legacyKyberRequests;

  const knownGroupCoveragePct = round1((knownGroupRequests / totalRequests) * 100);
  const unknownGroupPct = round1((unknownGroupRequests / totalRequests) * 100);

  if (knownGroupRequests === 0) {
    return {
      status: "no-applicable-requests",
      adoptionPct: null,
      mlkemPct: null,
      legacyKyberPct: null,
      knownGroupCoveragePct,
      unknownGroupPct,
      totalRequests,
      knownGroupRequests: 0,
      unknownGroupRequests,
      pqcRequests: 0,
      mlkemRequests: 0,
      legacyKyberRequests: 0,
      breakdown,
    };
  }

  return {
    status: "measured",
    adoptionPct: round1((pqcRequests / knownGroupRequests) * 100),
    mlkemPct: round1((mlkemRequests / knownGroupRequests) * 100),
    legacyKyberPct: round1((legacyKyberRequests / knownGroupRequests) * 100),
    knownGroupCoveragePct,
    unknownGroupPct,
    totalRequests,
    knownGroupRequests,
    unknownGroupRequests,
    pqcRequests,
    mlkemRequests,
    legacyKyberRequests,
    breakdown,
  };
}
