"use client";

import { useState, useMemo, useCallback, useRef } from "react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronDown, Copy, Check, Image } from "lucide-react";
import { cn } from "@/lib/utils";
import { ExportPngDialog } from "./export-png-dialog";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  LabelList,
} from "recharts";
import type { DashboardMetrics, SpaceSessionData } from "@/types/dashboard";
import { ChartInsights } from "./chart-insights";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface SummaryTilesProps {
  metrics: DashboardMetrics[];
  spaceSessionData: SpaceSessionData[];
  sessionBucketMaxes: number[];
  onSessionBucketMaxesChange: (maxes: number[]) => void;
  loading: boolean;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// 6 accent colors for the bucket tiles
const BUCKET_ACCENT_COLORS = [
  "#EA2161", // Red – shortest sessions
  "#FF6118", // Orange
  "#FED703", // Yellow
  "#9AA5B4", // Slate 300
  "#00B65E", // Green
  "#533AFD", // Blurple – longest sessions
];

// Brand palette for space-type breakdown (distinct colors, no grays)
const FUNCTION_COLORS: Record<string, string> = {
  "Conference Room": "#533AFD",
  "Phone Booth": "#FF6118",
  "Meeting Room": "#0EA5E9",
  "Open Collaboration": "#F34BCC",
  "Lounge": "#8B5CF6",
  "Desk": "#06B6D4",
  "Huddle Room": "#EC4899",
  "Training Room": "#14B8A6",
  "Board Room": "#F59E0B",
  "Focus Room": "#6366F1",
};

const FUNCTION_COLOR_FALLBACKS = [
  "#533AFD", "#0EA5E9", "#F34BCC", "#8B5CF6", "#06B6D4",
  "#EC4899", "#14B8A6", "#F59E0B", "#6366F1", "#FF6118",
];

function getFunctionColor(type: string, index: number): string {
  return FUNCTION_COLORS[type] ?? FUNCTION_COLOR_FALLBACKS[index % FUNCTION_COLOR_FALLBACKS.length];
}

const LABEL_TEXT_COLORS: Record<string, string> = {
  "#533AFD": "#fff",
  "#FF6118": "#fff",
  "#0EA5E9": "#fff",
  "#F34BCC": "#fff",
  "#8B5CF6": "#fff",
  "#06B6D4": "#fff",
  "#EC4899": "#fff",
  "#14B8A6": "#fff",
  "#F59E0B": "#fff",
  "#6366F1": "#fff",
  "#00B65E": "#fff",
  "#EA2161": "#fff",
};

const CHART_SIZES = {
  compact: { chartHeight: 240, rowPy: "py-3", numText: "text-3xl", label: "Compact" },
  half: { chartHeight: 320, rowPy: "py-4", numText: "text-4xl", label: "Half Slide" },
  full: { chartHeight: 420, rowPy: "py-5", numText: "text-5xl", label: "Full Slide" },
} as const;

type ChartSize = keyof typeof CHART_SIZES;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatSpaceType(type: string | null): string {
  if (!type) return "Other";
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function pluralize(label: string, count: number): string {
  if (count === 1) return label;
  if (label.endsWith("s") || label.endsWith("x")) return label + "es";
  if (label.endsWith("y") && !/[aeiou]y$/i.test(label))
    return label.slice(0, -1) + "ies";
  return label + "s";
}

interface FunctionGroup {
  label: string;
  count: number;
  spaces: SpaceSessionData[];
}

function groupByFunction(spaces: SpaceSessionData[]): FunctionGroup[] {
  const map = new Map<string, SpaceSessionData[]>();
  for (const s of spaces) {
    const key = formatSpaceType(s.function);
    const arr = map.get(key);
    if (arr) arr.push(s);
    else map.set(key, [s]);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([label, group]) => ({ label, count: group.length, spaces: group }));
}

function renderBarLabel(fillColor: string) {
  const textColor = LABEL_TEXT_COLORS[fillColor] ?? "#fff";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (props: any) => {
    const { x, y, width, height, value } = props;
    if (!value || value === 0 || width < 24) return null;
    return (
      <text
        x={x + width / 2}
        y={y + height / 2}
        fill={textColor}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={11}
        fontWeight={600}
      >
        {value}
      </text>
    );
  };
}

/**
 * Build bucket labels from maxes array.
 * e.g. [5,10,15,30,60] -> ["0–5 min", "5–10 min", ..., "60+ min"]
 */
function buildBucketLabels(maxes: number[]): string[] {
  const labels: string[] = [];
  let prev = 0;
  for (const max of maxes) {
    labels.push(`${prev}–${max} min`);
    prev = max;
  }
  labels.push(`${prev}+ min`);
  return labels;
}

/**
 * Assigns each space to one bucket based on its average session duration.
 * Returns an array of arrays (one per bucket).
 */
function assignSpacesToBuckets(
  spaces: SpaceSessionData[],
  maxes: number[]
): SpaceSessionData[][] {
  const bucketCount = maxes.length + 1;
  const result: SpaceSessionData[][] = Array.from({ length: bucketCount }, () => []);
  const boundaries = [0, ...maxes, Infinity];

  for (const space of spaces) {
    if (space.totalSessions === 0) {
      // Spaces with no sessions go in the first bucket
      result[0].push(space);
      continue;
    }
    const avg = space.avgSessionMinutes;
    for (let i = 0; i < boundaries.length - 1; i++) {
      if (avg >= boundaries[i] && avg < boundaries[i + 1]) {
        result[i].push(space);
        break;
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SummaryTiles({
  metrics,
  spaceSessionData,
  sessionBucketMaxes,
  onSessionBucketMaxesChange,
  loading,
}: SummaryTilesProps) {
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const [chartSize, setChartSize] = useState<ChartSize>("compact");
  const [hoveredBucket, setHoveredBucket] = useState<number | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Export dialog state
  const [exportOpen, setExportOpen] = useState(false);

  const bucketLabels = useMemo(
    () => buildBucketLabels(sessionBucketMaxes),
    [sessionBucketMaxes]
  );

  // Assign spaces to buckets based on avg session duration
  const buckets = useMemo(
    () => assignSpacesToBuckets(spaceSessionData, sessionBucketMaxes),
    [spaceSessionData, sessionBucketMaxes]
  );

  // All unique function types for consistent chart stacking
  const allFunctionTypes = useMemo(() => {
    const typeSet = new Set<string>();
    for (const bucket of buckets) {
      for (const s of bucket) {
        typeSet.add(formatSpaceType(s.function));
      }
    }
    return Array.from(typeSet).sort();
  }, [buckets]);

  // Key takeaways for the composed chart
  const chartInsights = useMemo(() => {
    if (spaceSessionData.length === 0) return [];
    const insights: string[] = [];

    // 1. Which duration bucket has the most spaces
    let maxCount = 0;
    let maxIdx = 0;
    buckets.forEach((b, i) => {
      if (b.length > maxCount) {
        maxCount = b.length;
        maxIdx = i;
      }
    });
    if (maxCount > 0) {
      const pct = ((maxCount / spaceSessionData.length) * 100).toFixed(0);
      insights.push(
        `The "${bucketLabels[maxIdx]}" bucket has the most spaces (${maxCount}, ${pct}% of total).`
      );
    }

    // 2. Percentage of spaces with very short sessions (first bucket)
    if (buckets[0].length > 0) {
      const shortPct = ((buckets[0].length / spaceSessionData.length) * 100).toFixed(0);
      insights.push(
        `${shortPct}% of spaces (${buckets[0].length}) have very short avg sessions (${bucketLabels[0]}).`
      );
    }

    // 3. Bucket with the highest average occupancy (if notable)
    let bestOcc = 0;
    let bestOccIdx = -1;
    buckets.forEach((spaces, i) => {
      const withOcc = spaces.filter((s) => s.totalSessions > 0);
      if (withOcc.length === 0) return;
      const avg =
        withOcc.reduce((sum, s) => sum + s.avgOccupancy, 0) / withOcc.length;
      if (avg > bestOcc) {
        bestOcc = avg;
        bestOccIdx = i;
      }
    });
    if (bestOccIdx >= 0 && bestOcc > 0) {
      insights.push(
        `Spaces in the "${bucketLabels[bestOccIdx]}" bucket have the highest avg occupancy (${bestOcc.toFixed(1)}).`
      );
    }

    return insights.slice(0, 3);
  }, [buckets, bucketLabels, spaceSessionData]);

  // Chart data: one entry per bucket with function-type counts + avg occupancy
  const chartData = useMemo(() => {
    return buckets.map((spaces, i) => {
      const groups = groupByFunction(spaces);
      const entry: Record<string, string | number> = { name: bucketLabels[i] };

      for (const ft of allFunctionTypes) {
        const g = groups.find((gr) => gr.label === ft);
        entry[ft] = g ? g.count : 0;
      }

      // Avg occupancy across spaces in this bucket
      const spacesWithOcc = spaces.filter((s) => s.totalSessions > 0);
      entry["Avg Occupancy"] =
        spacesWithOcc.length > 0
          ? Math.round(
              (spacesWithOcc.reduce((sum, s) => sum + s.avgOccupancy, 0) /
                spacesWithOcc.length) *
                10
            ) / 10
          : 0;

      return entry;
    });
  }, [buckets, bucketLabels, allFunctionTypes]);

  const updateMax = (index: number, value: number) => {
    const next = [...sessionBucketMaxes];
    next[index] = value;
    onSessionBucketMaxesChange(next);
  };

  const toggleExpand = (index: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleBarClick = useCallback(
    (bucketIndex: number) => {
      // Expand the tile and scroll to it
      setExpanded((prev) => {
        const next = new Set(prev);
        next.add(bucketIndex);
        return next;
      });
      // Scroll to tile after a tick (to let expansion render)
      setTimeout(() => {
        tileRefs.current[bucketIndex]?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 50);
    },
    []
  );

  const handleCopySummary = useCallback(() => {
    const lines: string[] = [];
    lines.push(
      `Session Duration Summary (${spaceSessionData.length} total spaces)`
    );
    lines.push("");

    buckets.forEach((spaces, i) => {
      const groups = groupByFunction(spaces);
      const breakdown = groups
        .map((g) => `${g.count} ${pluralize(g.label, g.count)}`)
        .join(", ");
      const spacesWithOcc = spaces.filter((s) => s.totalSessions > 0);
      const avgOcc =
        spacesWithOcc.length > 0
          ? (
              spacesWithOcc.reduce((sum, s) => sum + s.avgOccupancy, 0) /
              spacesWithOcc.length
            ).toFixed(1)
          : "0";
      lines.push(
        `${bucketLabels[i]}: ${spaces.length} spaces (avg occ: ${avgOcc})`
      );
      if (breakdown) lines.push(`  ${breakdown}`);
    });

    navigator.clipboard.writeText(lines.join("\n")).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [spaceSessionData.length, buckets, bucketLabels]);

  const sizeConfig = CHART_SIZES[chartSize];

  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="rounded-lg border border-l-4 border-muted p-4"
          >
            <div className="flex items-center gap-6">
              <div className="h-8 w-12 animate-pulse rounded bg-muted" />
              <div className="h-4 w-48 animate-pulse rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Toolbar (hidden during PNG export) */}
      <div data-export-hide className="flex items-center justify-end gap-2">
        <div className="flex items-center rounded-md border">
          {(Object.keys(CHART_SIZES) as ChartSize[]).map((size) => (
            <button
              key={size}
              onClick={() => setChartSize(size)}
              className={cn(
                "px-2 py-1 text-xs transition-colors",
                "first:rounded-l-md last:rounded-r-md",
                chartSize === size
                  ? "bg-primary text-primary-foreground"
                  : "hover:bg-muted text-muted-foreground"
              )}
            >
              {CHART_SIZES[size].label}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopySummary}
          className="h-7 text-xs"
        >
          {copied ? (
            <Check className="size-3" />
          ) : (
            <Copy className="size-3" />
          )}
          {copied ? "Copied" : "Copy Summary"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setExportOpen(true)}
          className="h-7 text-xs"
        >
          <Image className="size-3" />
          Export PNG
        </Button>
      </div>

      {/* Exportable area */}
      <div ref={exportRef} className="space-y-2 bg-background rounded-lg p-2">
        {/* Combo chart: stacked bars (space count by type) + line (avg occupancy) */}
        <div className="rounded-lg border bg-card p-4">
          <div className="mb-2">
            <span className="text-sm font-medium">
              Spaces by Avg Session Duration
            </span>
          </div>
          <ResponsiveContainer width="100%" height={sizeConfig.chartHeight}>
            <ComposedChart
              data={chartData}
              margin={{ top: 10, right: 40, bottom: 0, left: 0 }}
            >
              <XAxis dataKey="name" fontSize={12} tickLine={false} />
              <YAxis
                yAxisId="left"
                allowDecimals={false}
                fontSize={12}
                label={{
                  value: "Spaces",
                  angle: -90,
                  position: "insideLeft",
                  style: { fontSize: 11, fill: "#9AA5B4" },
                }}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                fontSize={12}
                label={{
                  value: "Avg Occupancy",
                  angle: 90,
                  position: "insideRight",
                  style: { fontSize: 11, fill: "#9AA5B4" },
                }}
              />
              <Tooltip
                contentStyle={{ fontSize: 12, borderRadius: 8 }}
                formatter={(value, name) => {
                  if (name === "Avg Occupancy")
                    return [value, "Avg Occupancy"];
                  return [value, name];
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
              {allFunctionTypes.map((ft, i) => {
                const color = getFunctionColor(ft, i);
                return (
                  <Bar
                    key={ft}
                    dataKey={ft}
                    stackId="a"
                    fill={color}
                    yAxisId="left"
                    cursor="pointer"
                    onClick={(_data: unknown, index: number) =>
                      handleBarClick(index)
                    }
                    onMouseEnter={(_data: unknown, index: number) =>
                      setHoveredBucket(index)
                    }
                    onMouseLeave={() => setHoveredBucket(null)}
                    radius={
                      i === allFunctionTypes.length - 1
                        ? [4, 4, 0, 0]
                        : undefined
                    }
                  >
                    <LabelList
                      dataKey={ft}
                      content={renderBarLabel(color)}
                    />
                  </Bar>
                );
              })}
              <Line
                type="monotone"
                dataKey="Avg Occupancy"
                stroke="#061B31"
                strokeWidth={2}
                dot={{ r: 4, fill: "#061B31" }}
                yAxisId="right"
              />
            </ComposedChart>
          </ResponsiveContainer>
          <ChartInsights insights={chartInsights} />
        </div>

        {/* Bucket tiles */}
        {buckets.map((spaces, tileIndex) => {
          const groups = groupByFunction(spaces);
          const isExpanded = expanded.has(tileIndex);
          const isHovered = hoveredBucket === tileIndex;
          const accentColor =
            BUCKET_ACCENT_COLORS[tileIndex % BUCKET_ACCENT_COLORS.length];

          // Avg occupancy for this bucket
          const spacesWithOcc = spaces.filter((s) => s.totalSessions > 0);
          const avgOcc =
            spacesWithOcc.length > 0
              ? spacesWithOcc.reduce((sum, s) => sum + s.avgOccupancy, 0) /
                spacesWithOcc.length
              : 0;

          // Total sessions across spaces in this bucket
          const totalSessions = spaces.reduce(
            (sum, s) => sum + s.totalSessions,
            0
          );

          return (
            <div
              key={tileIndex}
              ref={(el) => {
                tileRefs.current[tileIndex] = el;
              }}
              className={cn(
                "rounded-lg border border-l-4 bg-card transition-shadow",
                isHovered && "ring-2 ring-primary/30"
              )}
              style={{ borderLeftColor: accentColor }}
              onMouseEnter={() => setHoveredBucket(tileIndex)}
              onMouseLeave={() => setHoveredBucket(null)}
            >
              {/* Summary row */}
              <div
                className={cn(
                  "flex items-center gap-5 px-5",
                  sizeConfig.rowPy
                )}
              >
                {/* Big number: space count */}
                <div
                  className={cn(
                    "font-bold tabular-nums leading-none min-w-[3ch] text-right",
                    sizeConfig.numText
                  )}
                  style={{ color: accentColor }}
                >
                  {spaces.length}
                </div>

                {/* Range label with editable boundaries */}
                <div className="flex items-baseline gap-1.5">
                  <span className="text-sm font-medium">
                    {spaces.length === 1 ? "space" : "spaces"}
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="text-sm text-muted-foreground">avg</span>
                    {tileIndex === 0 ? (
                      <>
                        <span className="h-6 w-10 inline-flex items-center justify-center text-xs text-muted-foreground tabular-nums">
                          0
                        </span>
                        <span className="text-xs text-muted-foreground">
                          –
                        </span>
                        <Input
                          type="number"
                          value={sessionBucketMaxes[0]}
                          onChange={(e) => updateMax(0, Number(e.target.value))}
                          className="h-6 w-12 px-1 text-xs text-center bg-background"
                          min={0}
                        />
                      </>
                    ) : tileIndex < sessionBucketMaxes.length ? (
                      <>
                        <span className="h-6 w-10 inline-flex items-center justify-center text-xs text-muted-foreground tabular-nums">
                          {sessionBucketMaxes[tileIndex - 1]}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          –
                        </span>
                        <Input
                          type="number"
                          value={sessionBucketMaxes[tileIndex]}
                          onChange={(e) =>
                            updateMax(tileIndex, Number(e.target.value))
                          }
                          className="h-6 w-12 px-1 text-xs text-center bg-background"
                          min={0}
                        />
                      </>
                    ) : (
                      <>
                        <span className="h-6 w-10 inline-flex items-center justify-center text-xs text-muted-foreground tabular-nums">
                          {sessionBucketMaxes[sessionBucketMaxes.length - 1]}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          +
                        </span>
                      </>
                    )}
                    <span className="text-sm text-muted-foreground">min</span>
                  </div>
                </div>

                {/* Separator */}
                <div className="mx-1 h-5 w-px bg-border" />

                {/* Secondary metrics */}
                <div className="flex items-center gap-3">
                  <span className="text-xs text-muted-foreground">
                    {totalSessions.toLocaleString()} session
                    {totalSessions !== 1 ? "s" : ""}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Avg Occ: {avgOcc.toFixed(1)}
                  </span>
                </div>

                {/* Separator */}
                <div className="mx-1 h-5 w-px bg-border" />

                {/* Function breakdown chips */}
                <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                  {groups.map((g) => (
                    <Badge
                      key={g.label}
                      variant="outline"
                      className="text-xs font-normal whitespace-nowrap"
                    >
                      {g.count} {pluralize(g.label, g.count)}
                    </Badge>
                  ))}
                </div>

                {/* Expand toggle */}
                {spaces.length > 0 && (
                  <button
                    onClick={() => toggleExpand(tileIndex)}
                    className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label={
                      isExpanded
                        ? "Collapse space list"
                        : "Expand space list"
                    }
                  >
                    <ChevronDown
                      className={cn(
                        "size-4 transition-transform",
                        isExpanded && "rotate-180"
                      )}
                    />
                  </button>
                )}
              </div>

              {/* Expanded space list */}
              {isExpanded && spaces.length > 0 && (
                <div className="border-t px-5 py-3">
                  <div className="columns-1 md:columns-2 xl:columns-3 gap-x-8">
                    {[...spaces]
                      .sort((a, b) =>
                        a.spaceName.localeCompare(b.spaceName)
                      )
                      .map((s) => (
                        <div
                          key={s.spaceId}
                          className="flex items-baseline gap-2 text-sm py-0.5 break-inside-avoid"
                        >
                          <span className="font-medium truncate shrink-0 max-w-[200px]">
                            {s.spaceName}
                          </span>
                          <span className="text-xs text-muted-foreground truncate">
                            {[
                              formatSpaceType(s.function),
                              s.floorName,
                              s.capacity != null && `Cap ${s.capacity}`,
                              `${s.totalSessions} sessions`,
                              `Avg ${s.avgSessionMinutes.toFixed(1)} min`,
                              `Occ ${s.avgOccupancy.toFixed(1)}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Export PNG dialog */}
      <ExportPngDialog open={exportOpen} onOpenChange={setExportOpen} containerRef={exportRef} filename="session-duration-summary" />
    </div>
  );
}
