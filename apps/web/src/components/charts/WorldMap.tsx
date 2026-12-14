/**
 * WorldMap — D3-geo choropleth using Natural Earth projection.
 * Inspired by https://observablehq.com/@d3/world-choropleth/2
 *
 * Uses d3-geo for projection + path generation.
 * Uses topojson-client to extract country features.
 * Color scale: sequential Cloudflare orange (cream → tangerine).
 */
import { useMemo, useState, useRef, useEffect } from "react";
import * as d3geo from "d3-geo";
import * as topojson from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { CountryDataRow } from "../../types";
import { alpha2ToNumeric, alpha2ToName } from "../../utils/country-codes";
import { formatNumber } from "../../utils/formatters";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
import geoData from "../../assets/countries-50m.json";

interface Props {
  data: CountryDataRow[];
  height?: number;
  unit?: string;
}

const COLOR_STOPS = [
  "#FEF3E2", "#FDE8C5", "#FAC97A",
  "#F6A633", "#F6821F", "#E06010", "#C04808",
];

function scaleColor(value: number, max: number): string {
  if (!value || max === 0) return COLOR_STOPS[0];
  const t = Math.log1p(value) / Math.log1p(max);
  const idx = t * (COLOR_STOPS.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, COLOR_STOPS.length - 1);
  if (lo === hi) return COLOR_STOPS[lo];
  const f = idx - lo;
  return interpolateHex(COLOR_STOPS[lo], COLOR_STOPS[hi], f);
}

function interpolateHex(a: string, b: string, t: number): string {
  const r1 = parseInt(a.slice(1, 3), 16), g1 = parseInt(a.slice(3, 5), 16), b1p = parseInt(a.slice(5, 7), 16);
  const r2 = parseInt(b.slice(1, 3), 16), g2 = parseInt(b.slice(3, 5), 16), b2p = parseInt(b.slice(5, 7), 16);
  const r = Math.round(r1 + (r2 - r1) * t).toString(16).padStart(2, "0");
  const g = Math.round(g1 + (g2 - g1) * t).toString(16).padStart(2, "0");
  const bl = Math.round(b1p + (b2p - b1p) * t).toString(16).padStart(2, "0");
  return `#${r}${g}${bl}`;
}

/** Projection wrapper that drops projected points closer than `tolerance` px to the previous kept point. */
function simplifiedProjection(projection: d3geo.GeoProjection, tolerance: number): d3geo.GeoStreamWrapper {
  const minSquared = tolerance * tolerance;
  return {
    stream: (output) => {
      let lastX = NaN, lastY = NaN;
      let skipped: [number, number] | null = null;
      return projection.stream({
        point(x: number, y: number) {
          if (Number.isNaN(lastX) || (x - lastX) ** 2 + (y - lastY) ** 2 >= minSquared) {
            output.point(x, y); lastX = x; lastY = y; skipped = null;
          } else skipped = [x, y];
        },
        lineStart() { lastX = NaN; skipped = null; output.lineStart(); },
        // Keep the final point so open lines (graticule) still reach their end.
        lineEnd() { if (skipped) output.point(skipped[0], skipped[1]); output.lineEnd(); },
        polygonStart() { output.polygonStart(); },
        polygonEnd() { output.polygonEnd(); },
        sphere() { output.sphere?.(); },
      });
    },
  };
}

const SPHERE = { type: "Sphere" } as const;
const [[mapWest, mapNorth], [mapEast, mapSouth]] = d3geo.geoPath(d3geo.geoNaturalEarth1().scale(1).translate([0, 0])).bounds(SPHERE);
const MAP_ASPECT = (mapEast - mapWest) / (mapSouth - mapNorth);

export default function WorldMap({ data, height = 340, unit = "requests" }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  const [tooltip, setTooltip] = useState<{
    x: number; y: number; name: string; code: string; requests: number;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const measure = () => { if (container.offsetWidth > 0) setWidth(container.offsetWidth); };
    const ro = new ResizeObserver(measure);
    ro.observe(container);
    measure();
    return () => ro.disconnect();
  }, []);

  const mapHeight = Math.min(height, width / MAP_ASPECT);

  const requestByNumeric = useMemo(() => {
    const m = new Map<string, { requests: number; code: string }>();
    for (const row of data) {
      const num = alpha2ToNumeric(row.clientCountryName);
      if (num && num !== "000") {
        m.set(num, { requests: row.requests, code: row.clientCountryName });
      }
    }
    return m;
  }, [data]);

  const maxRequests = useMemo(
    () => Math.max(...Array.from(requestByNumeric.values()).map((v) => v.requests), 1),
    [requestByNumeric]
  );

  const projection = useMemo(() => d3geo.geoNaturalEarth1().fitSize([width, mapHeight], SPHERE), [width, mapHeight]);

  // A tenth of a pixel is more than enough for this map and dramatically
  // reduces the path text embedded in offline HTML and print exports.
  const pathGen = useMemo(
    () => d3geo.geoPath().projection(projection).digits(1),
    [projection]
  );

  // Drop nearby points from the grid and countries without data. Preserve
  // the detailed outline for measured countries so small ones stay visible.
  const contextGen = useMemo(
    () => d3geo.geoPath(simplifiedProjection(projection, 0.5)).digits(1),
    [projection]
  );

  const topo = geoData as unknown as Topology;

  const countries = useMemo(() => {
    const collection = topojson.feature(
      topo,
      topo.objects.countries as GeometryCollection
    );
    return (collection as GeoJSON.FeatureCollection).features;
  }, [topo]);

  const spherePath = useMemo(
    () => pathGen(SPHERE) ?? "",
    [pathGen]
  );

  const graticule = useMemo(() => d3geo.geoGraticule()(), []);
  const graticulePath = useMemo(
    () => contextGen(graticule) ?? "",
    [contextGen, graticule]
  );

  const countryId = (feature: GeoJSON.Feature) =>
    String((feature as GeoJSON.Feature & { id?: string | number }).id ?? "").padStart(3, "0");

  // All countries without data share one path.
  const contextPath = useMemo(
    () => countries.filter((f) => !requestByNumeric.has(countryId(f))).map((f) => contextGen(f) ?? "").join(""),
    [countries, requestByNumeric, contextGen]
  );

  const mapLabel = useMemo(() => {
    const top = [...data].sort((a, b) => b.requests - a.requests).slice(0, 5)
      .map((r) => `${alpha2ToName(r.clientCountryName)} ${formatNumber(r.requests)}`);
    return `World map of ${unit} by country${top.length ? `. Highest: ${top.join(", ")}` : ""}`;
  }, [data, unit]);

  return (
    <div ref={containerRef} className="relative w-full" style={{ height: mapHeight + 32 }}>
      <svg
        width={width}
        height={mapHeight}
        viewBox={`0 0 ${width} ${mapHeight}`}
        role="img"
        aria-label={mapLabel}
        style={{ display: "block", maxWidth: "100%", height: "auto" }}
        onMouseLeave={() => setTooltip(null)}
      >
        {/* Ocean */}
        <path d={spherePath} fill="#EFF6FF" />
        {/* Graticule */}
        <path d={graticulePath} fill="none" stroke="#DBEAFE" strokeWidth={0.35} />

        {/* Countries without data share one path */}
        <path d={contextPath} fill="#F5F5F4" stroke="#ffffff" strokeWidth={0.5} />

        {/* Countries with data */}
        {countries.map((feature) => {
          const numId = countryId(feature);
          const info = requestByNumeric.get(numId);
          if (!info) return null;
          const fill = scaleColor(info.requests, maxRequests);
          const d = pathGen(feature);
          if (!d) return null;
          return (
            <path
              key={numId}
              d={d}
              fill={fill}
              stroke="#ffffff"
              strokeWidth={0.5}
              style={{ cursor: info ? "pointer" : "default" }}
              onMouseEnter={(e) => {
                if (info) {
                  setTooltip({
                    x: e.clientX, y: e.clientY,
                    name: alpha2ToName(info.code),
                    code: info.code,
                    requests: info.requests,
                  });
                }
              }}
              onMouseMove={(e) => {
                if (info) setTooltip((t) => t ? { ...t, x: e.clientX, y: e.clientY } : null);
              }}
            />
          );
        })}

        {/* Globe border */}
        <path d={spherePath} fill="none" stroke="#93C5FD" strokeWidth={1} />
      </svg>

      {/* Legend */}
      <div className="flex items-center gap-2 mt-1 px-1">
        <span className="text-[10px] text-cf-gray-400">Low</span>
        <div style={{ display: "flex", height: 10, width: 180, borderRadius: 4, overflow: "hidden" }}>
          {COLOR_STOPS.map((c, i) => (
            <div key={i} style={{ flex: 1, backgroundColor: c }} />
          ))}
        </div>
        <span className="text-[10px] text-cf-gray-400">High</span>
        <span className="text-[10px] text-cf-gray-400 ml-1">{unit} (log scale)</span>
      </div>

      {/* Tooltip */}
      {tooltip && (
        <div
          className="fixed z-50 pointer-events-none bg-cf-navy text-white text-xs rounded-lg px-3 py-2 shadow-xl whitespace-nowrap"
          style={{ left: tooltip.x + 12, top: tooltip.y - 8 }}
        >
          <p className="font-semibold">
            {tooltip.name}{" "}
            <span className="text-white/50 font-mono">({tooltip.code})</span>
          </p>
          <p className="text-cf-orange-light mt-0.5">
            {formatNumber(tooltip.requests)} {unit}
          </p>
        </div>
      )}
    </div>
  );
}
