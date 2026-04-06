"use client";

import { useState, useMemo, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Download, Image } from "lucide-react";
import { ChartInsights } from "./chart-insights";
import { ExportPngDialog } from "./export-png-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  ZAxis,
  ReferenceLine,
  Cell,
  LabelList,
} from "recharts";
import type { DashboardMetrics, SpaceSessionData } from "@/types/dashboard";

// TIAA brand colors
const TIAA_TEAL = "#00AD97";
const TIAA_BLUE = "#305AF3";
const TIAA_NAVY = "#041459";

interface LeastOccupiedProps {
  spaceSessionData: SpaceSessionData[];
  filteredMetrics: DashboardMetrics[];
  operatingDayCount: number;
  loading: boolean;
  onSpaceClick: (spaceId: string, spaceName: string) => void;
}

function formatSpaceType(type: string): string {
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function LeastOccupied({
  spaceSessionData,
  filteredMetrics,
  operatingDayCount,
  loading,
  onSpaceClick,
}: LeastOccupiedProps) {
  const [threshold, setThreshold] = useState(60);
  const [maxBars, setMaxBars] = useState(30);
  const [barExportOpen, setBarExportOpen] = useState(false);
  const [scatterExportOpen, setScatterExportOpen] = useState(false);
  const [bucketExportOpen, setBucketExportOpen] = useState(false);

  // Stacked bar chart bucket thresholds
  const [bucket1, setBucket1] = useState(15);
  const [bucket2, setBucket2] = useState(30);
  const [bucket3, setBucket3] = useState(60);
  const [bucketLabelMode, setBucketLabelMode] = useState<"count" | "percent">("count");
  const [bucketBarHeight, setBucketBarHeight] = useState(120);
  const bucketChartRef = useRef<HTMLDivElement>(null);
  const barChartRef = useRef<HTMLDivElement>(null);
  const scatterChartRef = useRef<HTMLDivElement>(null);

  // Join metrics with session data, sorted by minutesPerDay ascending
  const rankedData = useMemo(() => {
    return filteredMetrics
      .filter((m) => m.minutesPerDay <= threshold)
      .sort((a, b) => a.minutesPerDay - b.minutesPerDay)
      .map((m, idx) => {
        const sessionData = spaceSessionData.find((s) => s.spaceId === m.spaceId);
        return {
          rank: idx + 1,
          spaceId: m.spaceId,
          spaceName: m.spaceName,
          buildingName: m.buildingName,
          floorName: m.floorName,
          function: m.function,
          label: m.label,
          minutesPerDay: Math.round(m.minutesPerDay * 10) / 10,
          avgSessionsPerDay: sessionData
            ? Math.round(sessionData.avgSessionsPerDay * 10) / 10
            : 0,
          avgSessionMinutes: sessionData
            ? Math.round(sessionData.avgSessionMinutes * 10) / 10
            : 0,
          peakOccupancy: m.peakOccupancy,
          utilizationAvg: Math.round(m.utilizationAvg * 10) / 10,
        };
      });
  }, [filteredMetrics, spaceSessionData, threshold]);

  // Data for bar chart (top N least used)
  const barData = useMemo(() => {
    return rankedData.slice(0, maxBars).map((d) => ({
      ...d,
      // Truncate long names for the chart
      displayName:
        d.spaceName.length > 25
          ? d.spaceName.substring(0, 22) + "..."
          : d.spaceName,
    }));
  }, [rankedData, maxBars]);

  // Data for scatter plot (all filtered)
  const scatterData = useMemo(() => {
    return rankedData.map((d) => ({
      x: d.minutesPerDay,
      y: d.avgSessionsPerDay,
      spaceName: d.spaceName,
      spaceId: d.spaceId,
    }));
  }, [rankedData]);

  // Auto-generated insights from the scatter data
  const scatterInsights = useMemo(() => {
    if (rankedData.length === 0) return [];
    const insights: string[] = [];
    const total = rankedData.length;

    // 1. Find the outlier (highest min/day)
    const sorted = [...rankedData].sort((a, b) => b.minutesPerDay - a.minutesPerDay);
    const top = sorted[0];
    if (top && sorted.length > 1 && top.minutesPerDay > sorted[1].minutesPerDay * 1.5) {
      insights.push(
        `${top.spaceName} is an outlier at ${top.minutesPerDay} avg min/day — significantly higher than the next space (${sorted[1].spaceName} at ${sorted[1].minutesPerDay} min/day).`
      );
    }

    // 2. How many spaces are under 15 min/day
    const under15 = rankedData.filter((d) => d.minutesPerDay < 15).length;
    if (under15 > 0) {
      const pct = Math.round((under15 / total) * 100);
      insights.push(
        `${under15} of ${total} spaces (${pct}%) average less than 15 minutes of use per day.`
      );
    }

    // 3. How many spaces have fewer than 3 sessions/day
    const lowSessions = rankedData.filter((d) => d.avgSessionsPerDay < 3).length;
    if (lowSessions > 0) {
      const pct = Math.round((lowSessions / total) * 100);
      insights.push(
        `${lowSessions} of ${total} spaces (${pct}%) had fewer than 3 sessions per day on average.`
      );
    }

    // 4. Truly unused (0 sessions or near-zero minutes)
    const unused = rankedData.filter((d) => d.avgSessionsPerDay === 0 || d.minutesPerDay < 1).length;
    if (unused > 0) {
      insights.push(
        `${unused} space${unused !== 1 ? "s" : ""} had essentially zero occupancy during this period.`
      );
    }

    return insights.slice(0, 3);
  }, [rankedData]);

  // Auto-generated insights for the horizontal bar chart
  const barInsights = useMemo(() => {
    if (barData.length === 0) return [];
    const insights: string[] = [];

    // 1. The least used space and its usage
    const least = barData[0];
    if (least) {
      insights.push(
        `${least.spaceName} is the least used space at ${least.minutesPerDay} avg min/day.`
      );
    }

    // 2. How many of the shown spaces are under 5 min/day
    const under5 = barData.filter((d) => d.minutesPerDay < 5).length;
    if (under5 > 0) {
      insights.push(
        `${under5} of the ${barData.length} shown spaces average less than 5 minutes of use per day.`
      );
    }

    // 3. Median usage across shown spaces
    const sorted = [...barData].sort((a, b) => a.minutesPerDay - b.minutesPerDay);
    const mid = Math.floor(sorted.length / 2);
    const median =
      sorted.length % 2 === 0
        ? Math.round(((sorted[mid - 1].minutesPerDay + sorted[mid].minutesPerDay) / 2) * 10) / 10
        : sorted[mid].minutesPerDay;
    insights.push(
      `Median usage across the ${barData.length} shown spaces is ${median} min/day.`
    );

    return insights.slice(0, 3);
  }, [barData]);

  // Stacked bar chart data — bucket spaces by daily usage
  const bucketData = useMemo(() => {
    const total = filteredMetrics.length;
    if (total === 0) return [];

    // Sort thresholds ascending
    const sorted = [bucket1, bucket2, bucket3].sort((a, b) => a - b);
    const [t1, t2, t3] = sorted;

    const count1 = filteredMetrics.filter((m) => m.minutesPerDay <= t1).length;
    const count2 = filteredMetrics.filter((m) => m.minutesPerDay > t1 && m.minutesPerDay <= t2).length;
    const count3 = filteredMetrics.filter((m) => m.minutesPerDay > t2 && m.minutesPerDay <= t3).length;
    const count4 = filteredMetrics.filter((m) => m.minutesPerDay > t3).length;

    return [
      {
        name: "Spaces",
        [`≤${t1} min`]: count1,
        [`${t1}–${t2} min`]: count2,
        [`${t2}–${t3} min`]: count3,
        [`>${t3} min`]: count4,
        total,
        labels: [
          { key: `≤${t1} min`, count: count1 },
          { key: `${t1}–${t2} min`, count: count2 },
          { key: `${t2}–${t3} min`, count: count3 },
          { key: `>${t3} min`, count: count4 },
        ],
      },
    ];
  }, [filteredMetrics, bucket1, bucket2, bucket3]);

  const bucketKeys = useMemo(() => {
    if (bucketData.length === 0) return [];
    const sorted = [bucket1, bucket2, bucket3].sort((a, b) => a - b);
    const [t1, t2, t3] = sorted;
    return [`≤${t1} min`, `${t1}–${t2} min`, `${t2}–${t3} min`, `>${t3} min`];
  }, [bucketData, bucket1, bucket2, bucket3]);

  const BUCKET_COLORS = [TIAA_TEAL, TIAA_BLUE, TIAA_NAVY, "#8B5CF6"];

  // Auto-generated insights for the usage distribution chart
  const bucketInsights = useMemo(() => {
    if (bucketData.length === 0) return [];
    const insights: string[] = [];
    const labels = bucketData[0].labels;
    const total = bucketData[0].total;
    if (total === 0) return [];

    // 1. Which bucket has the most spaces
    const maxBucket = [...labels].sort((a, b) => b.count - a.count)[0];
    if (maxBucket && maxBucket.count > 0) {
      const pct = Math.round((maxBucket.count / total) * 100);
      insights.push(
        `The "${maxBucket.key}" bucket has the most spaces: ${maxBucket.count} of ${total} (${pct}%).`
      );
    }

    // 2. What percentage of spaces are in the lowest bucket
    const lowestBucket = labels[0];
    if (lowestBucket && lowestBucket.count > 0) {
      const pct = Math.round((lowestBucket.count / total) * 100);
      insights.push(
        `${pct}% of spaces (${lowestBucket.count}) fall in the lowest usage bucket (${lowestBucket.key}).`
      );
    }

    return insights.slice(0, 3);
  }, [bucketData]);

  const totalFiltered = filteredMetrics.length;
  const underThreshold = rankedData.length;

  const handleExportCSV = useCallback(() => {
    if (rankedData.length === 0) return;
    const headers = [
      "Rank",
      "Space Name",
      "Building",
      "Floor",
      "Type",
      "Avg Min/Day",
      "Sessions/Day",
      "Avg Session (min)",
      "Peak Occupancy",
      "Utilization %",
    ];
    const rows = rankedData.map((r) =>
      [
        r.rank,
        `"${r.spaceName}"`,
        `"${r.buildingName ?? ""}"`,
        `"${r.floorName ?? ""}"`,
        `"${r.label || (r.function ? formatSpaceType(r.function) : "")}"`,
        r.minutesPerDay,
        r.avgSessionsPerDay,
        r.avgSessionMinutes,
        r.peakOccupancy,
        r.utilizationAvg,
      ].join(",")
    );
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tiaa-least-occupied-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [rankedData]);

  if (loading) {
    return (
      <div className="space-y-4 animate-in fade-in duration-300">
        <div className="rounded-lg border bg-card p-6">
          <div className="h-6 w-48 bg-muted rounded animate-pulse mb-4" />
          <div className="h-[400px] bg-muted rounded animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Threshold filter */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-end gap-6">
          <div className="space-y-1">
            <Label htmlFor="threshold" className="text-xs">
              Show spaces under (min/day)
            </Label>
            <Input
              id="threshold"
              type="number"
              min={0}
              value={threshold}
              onChange={(e) => setThreshold(Math.max(0, Number(e.target.value)))}
              className="h-8 w-28 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="maxBars" className="text-xs">
              Bar chart: top N spaces
            </Label>
            <Input
              id="maxBars"
              type="number"
              min={5}
              max={100}
              value={maxBars}
              onChange={(e) => setMaxBars(Math.max(5, Math.min(100, Number(e.target.value))))}
              className="h-8 w-28 text-xs"
            />
          </div>
          <div className="pb-1 text-sm text-muted-foreground">
            {underThreshold} of {totalFiltered} spaces under {threshold} min/day
          </div>
        </div>
      </div>

      {/* Horizontal Bar Chart */}
      <div ref={barChartRef} className="rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold" style={{ color: TIAA_NAVY }}>
            Least Occupied Spaces — Avg Minutes/Day
          </h3>
          <Button
            data-export-hide
            variant="outline"
            size="sm"
            className="h-7 text-xs px-2"
            onClick={() => setBarExportOpen(true)}
            disabled={barData.length === 0}
          >
            <Image className="size-3.5" />
            PNG
          </Button>
        </div>
        {barData.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            No spaces under {threshold} min/day
          </p>
        ) : (
          <>
          <ResponsiveContainer width="100%" height={Math.max(300, barData.length * 28)}>
            <BarChart
              data={barData}
              layout="vertical"
              margin={{ top: 5, right: 70, left: 10, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 11 }}
                label={{
                  value: "Avg Minutes/Day",
                  position: "insideBottom",
                  offset: -3,
                  style: { fontSize: 11, fill: "#5A6785" },
                }}
              />
              <YAxis
                type="category"
                dataKey="displayName"
                width={180}
                tick={{ fontSize: 11 }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.[0]) return null;
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-md border bg-popover p-3 text-xs shadow-md">
                      <p className="font-semibold">{d.spaceName}</p>
                      <p className="text-muted-foreground">{d.buildingName} — {d.floorName}</p>
                      <p className="mt-1">Avg min/day: <strong>{d.minutesPerDay}</strong></p>
                      <p>Avg sessions/day: <strong>{d.avgSessionsPerDay}</strong></p>
                      <p>Avg session length: <strong>{d.avgSessionMinutes} min</strong></p>
                    </div>
                  );
                }}
              />
              <Bar dataKey="minutesPerDay" radius={[0, 4, 4, 0]}>
                {barData.map((entry) => (
                  <Cell
                    key={entry.spaceId}
                    fill={entry.minutesPerDay < threshold / 2 ? TIAA_TEAL : TIAA_BLUE}
                    className="cursor-pointer"
                  />
                ))}
                <LabelList
                  dataKey="minutesPerDay"
                  position="right"
                  style={{ fontSize: 10, fill: "#5A6785" }}
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  formatter={((value: any) => `${value} min`) as any}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <ChartInsights insights={barInsights} />
          </>
        )}
      </div>

      {/* Scatter Plot */}
      <div ref={scatterChartRef} className="rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold" style={{ color: TIAA_NAVY }}>
            Usage Pattern — Minutes/Day vs Sessions/Day
          </h3>
          <Button
            data-export-hide
            variant="outline"
            size="sm"
            className="h-7 text-xs px-2"
            onClick={() => setScatterExportOpen(true)}
            disabled={scatterData.length === 0}
          >
            <Image className="size-3.5" />
            PNG
          </Button>
        </div>
        {scatterData.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            No spaces under {threshold} min/day
          </p>
        ) : (
          <ResponsiveContainer width="100%" height={400}>
            <ScatterChart margin={{ top: 20, right: 30, left: 10, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis
                type="number"
                dataKey="x"
                name="Avg Min/Day"
                tick={{ fontSize: 11 }}
                label={{
                  value: "Avg Minutes/Day",
                  position: "insideBottom",
                  offset: -5,
                  style: { fontSize: 11, fill: "#5A6785" },
                }}
              />
              <YAxis
                type="number"
                dataKey="y"
                name="Avg Sessions/Day"
                tick={{ fontSize: 11 }}
                label={{
                  value: "Avg Sessions/Day",
                  angle: -90,
                  position: "insideLeft",
                  style: { fontSize: 11, fill: "#5A6785" },
                }}
              />
              <ZAxis range={[40, 40]} />
              <ReferenceLine
                x={threshold}
                stroke={TIAA_NAVY}
                strokeDasharray="3 3"
                label={{
                  value: `${threshold} min`,
                  position: "top",
                  style: { fontSize: 10, fill: TIAA_NAVY },
                }}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.[0]) return null;
                  const d = payload[0].payload;
                  return (
                    <div className="rounded-md border bg-popover p-3 text-xs shadow-md">
                      <p className="font-semibold">{d.spaceName}</p>
                      <p>Avg min/day: <strong>{d.x}</strong></p>
                      <p>Avg sessions/day: <strong>{d.y}</strong></p>
                    </div>
                  );
                }}
              />
              <Scatter data={scatterData}>
                {scatterData.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={entry.x < threshold / 2 ? TIAA_TEAL : TIAA_BLUE}
                    className="cursor-pointer"
                    onClick={() => onSpaceClick(entry.spaceId, entry.spaceName)}
                  />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        )}
        <ChartInsights insights={scatterInsights} />
        <p className="text-xs text-muted-foreground mt-2">
          Bottom-left = truly unused (low time, low sessions). Top-left = revolving door (low time, many sessions).
        </p>
      </div>

      {/* Usage Distribution Stacked Bar */}
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <h3 className="text-sm font-semibold" style={{ color: TIAA_NAVY }}>
            Space Usage Distribution
          </h3>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs px-2"
              onClick={() => setBucketExportOpen(true)}
              disabled={bucketData.length === 0}
            >
              <Image className="size-3.5" />
              PNG
            </Button>
            <div className="flex items-center gap-1">
            <Button
              variant={bucketLabelMode === "count" ? "default" : "outline"}
              size="sm"
              className="h-7 text-xs px-3"
              onClick={() => setBucketLabelMode("count")}
            >
              Count
            </Button>
            <Button
              variant={bucketLabelMode === "percent" ? "default" : "outline"}
              size="sm"
              className="h-7 text-xs px-3"
              onClick={() => setBucketLabelMode("percent")}
            >
              Percent
            </Button>
            </div>
          </div>
        </div>
        {bucketData.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            No data available
          </p>
        ) : (
          <div ref={bucketChartRef} className="bg-background p-2">
            <p className="text-sm font-semibold mb-2 hidden" data-export-title style={{ color: TIAA_NAVY }}>
              Space Usage Distribution
            </p>
            <ResponsiveContainer width="100%" height={bucketBarHeight}>
              <BarChart
                data={bucketData}
                layout="vertical"
                margin={{ top: 5, right: 30, left: 10, bottom: 5 }}
                stackOffset="expand"
              >
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="name" hide />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const total = payload[0]?.payload?.total ?? 0;
                    return (
                      <div className="rounded-md border bg-popover p-3 text-xs shadow-md space-y-1">
                        {payload.map((p, i) => {
                          const count = Number(p.value) ?? 0;
                          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
                          return (
                            <p key={i}>
                              <span
                                className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5"
                                style={{ backgroundColor: p.color }}
                              />
                              {p.name}: <strong>{count}</strong> ({pct}%)
                            </p>
                          );
                        })}
                        <p className="text-muted-foreground pt-1">Total: {total}</p>
                      </div>
                    );
                  }}
                />
                {bucketKeys.map((key, i) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    stackId="usage"
                    fill={BUCKET_COLORS[i]}
                    radius={
                      i === 0
                        ? [4, 0, 0, 4]
                        : i === bucketKeys.length - 1
                          ? [0, 4, 4, 0]
                          : [0, 0, 0, 0]
                    }
                  >
                    <LabelList
                      dataKey={key}
                      position="center"
                      style={{ fontSize: 14, fill: "#fff", fontWeight: 700 }}
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      formatter={((value: any) => {
                        const v = Number(value);
                        if (!v) return "";
                        const total = filteredMetrics.length;
                        if (bucketLabelMode === "percent") {
                          return total > 0 ? `${Math.round((v / total) * 100)}%` : "";
                        }
                        return total > 0 ? `${v} (${Math.round((v / total) * 100)}%)` : String(v);
                      }) as any}
                    />
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
            {/* Legend */}
            <div className="flex flex-wrap gap-4 mt-3 justify-center">
              {bucketKeys.map((key, i) => {
                const item = bucketData[0]?.labels[i];
                const count = item?.count ?? 0;
                const pct = totalFiltered > 0 ? Math.round((count / totalFiltered) * 100) : 0;
                return (
                  <div key={key} className="flex items-center gap-1.5 text-xs">
                    <span
                      className="inline-block w-3 h-3 rounded-sm"
                      style={{ backgroundColor: BUCKET_COLORS[i] }}
                    />
                    <span>{key}: {count} ({pct}%)</span>
                  </div>
                );
              })}
            </div>
            <ChartInsights insights={bucketInsights} />
          </div>
        )}
        {/* Adjustable controls — below chart + takeaways for clean screenshots */}
        <div className="flex flex-wrap items-end gap-4 mt-4 pt-4 border-t" data-export-hide>
          <div className="space-y-1">
            <Label className="text-xs">Bucket 1 (≤ min/day)</Label>
            <Input
              type="number"
              min={1}
              value={bucket1}
              onChange={(e) => setBucket1(Math.max(1, Number(e.target.value)))}
              className="h-8 w-20 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Bucket 2 (≤ min/day)</Label>
            <Input
              type="number"
              min={1}
              value={bucket2}
              onChange={(e) => setBucket2(Math.max(1, Number(e.target.value)))}
              className="h-8 w-20 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Bucket 3 (≤ min/day)</Label>
            <Input
              type="number"
              min={1}
              value={bucket3}
              onChange={(e) => setBucket3(Math.max(1, Number(e.target.value)))}
              className="h-8 w-20 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Bar Height (px)</Label>
            <Input
              type="number"
              min={40}
              max={400}
              value={bucketBarHeight}
              onChange={(e) => setBucketBarHeight(Math.max(40, Math.min(400, Number(e.target.value))))}
              className="h-8 w-20 text-xs"
            />
          </div>
          <p className="text-xs text-muted-foreground pb-1">
            4th bucket: everything above bucket 3
          </p>
        </div>
      </div>

      {/* Ranked Table */}
      <div className="rounded-lg border bg-card shadow-sm">
        <div className="p-4 border-b flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold" style={{ color: TIAA_NAVY }}>
              Ranked by Fewest Avg Minutes/Day
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              {rankedData.length} space{rankedData.length !== 1 ? "s" : ""} under {threshold} min/day
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            disabled={rankedData.length === 0}
          >
            <Download className="size-3.5" />
            Export CSV
          </Button>
        </div>
        <div className="overflow-auto max-h-[600px]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12 text-xs">#</TableHead>
                <TableHead className="text-xs">Space Name</TableHead>
                <TableHead className="text-xs">Building</TableHead>
                <TableHead className="text-xs">Floor</TableHead>
                <TableHead className="text-xs">Type</TableHead>
                <TableHead className="text-xs text-right">Avg Min/Day</TableHead>
                <TableHead className="text-xs text-right">Sessions/Day</TableHead>
                <TableHead className="text-xs text-right">Avg Session (min)</TableHead>
                <TableHead className="text-xs text-right">Peak Occ.</TableHead>
                <TableHead className="text-xs text-right">Utilization %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rankedData.map((row) => (
                <TableRow
                  key={row.spaceId}
                  className="cursor-pointer hover:bg-accent/50"
                  onClick={() => onSpaceClick(row.spaceId, row.spaceName)}
                  style={
                    row.minutesPerDay < threshold / 2
                      ? { backgroundColor: "rgba(0, 173, 151, 0.05)" }
                      : undefined
                  }
                >
                  <TableCell className="text-xs font-mono text-muted-foreground">
                    {row.rank}
                  </TableCell>
                  <TableCell className="text-xs font-medium">{row.spaceName}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {row.buildingName ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {row.floorName ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {row.label || (row.function ? formatSpaceType(row.function) : "—")}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {row.minutesPerDay}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {row.avgSessionsPerDay}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {row.avgSessionMinutes}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {row.peakOccupancy}
                  </TableCell>
                  <TableCell className="text-xs text-right font-mono">
                    {row.utilizationAvg}%
                  </TableCell>
                </TableRow>
              ))}
              {rankedData.length === 0 && (
                <TableRow>
                  <TableCell colSpan={10} className="text-center text-sm text-muted-foreground py-8">
                    No spaces found under {threshold} min/day
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <ExportPngDialog open={barExportOpen} onOpenChange={setBarExportOpen} containerRef={barChartRef} filename="tiaa-least-occupied-bar" />
      <ExportPngDialog open={scatterExportOpen} onOpenChange={setScatterExportOpen} containerRef={scatterChartRef} filename="tiaa-scatter-usage" />
      <ExportPngDialog open={bucketExportOpen} onOpenChange={setBucketExportOpen} containerRef={bucketChartRef} filename="tiaa-usage-distribution" />
    </div>
  );
}
