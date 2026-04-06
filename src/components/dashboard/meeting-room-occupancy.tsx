"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,

  LabelList,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Image, ImageDown } from "lucide-react";
import type { SpaceSessionData } from "@/types/dashboard";
import { ChartInsights } from "./chart-insights";
import { ExportPngDialog } from "./export-png-dialog";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface HourlyBucket {
  timestamp: string;
  occupancy_avg: number;
  occupancy_max: number;
  time_used_raw: number; // ms
}

interface MeetingRoomOccupancyProps {
  spaceSessionData: SpaceSessionData[];
  filters: {
    startDate: string;
    endDate: string;
    operatingHours: {
      days: number[];
      startHour: string;
      endHour: string;
    };
  };
  loading: boolean;
}

// ---------------------------------------------------------------------------
// Constants & Helpers
// ---------------------------------------------------------------------------

function formatSpaceType(type: string | null): string {
  if (!type) return "Other";
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// These labels sort to the end, in this specific order
const MEETING_SIZE_ORDER = [
  "extra small meeting",
  "small meeting",
  "medium meeting",
  "large meeting",
];

function sortSpaceTypeLabels(labels: string[]): string[] {
  const meetingLabels: string[] = [];
  const otherLabels: string[] = [];

  for (const label of labels) {
    if (MEETING_SIZE_ORDER.includes(label.toLowerCase())) {
      meetingLabels.push(label);
    } else {
      otherLabels.push(label);
    }
  }

  // Alphabetical for non-meeting types
  otherLabels.sort((a, b) => a.localeCompare(b));
  // Fixed order for meeting size types
  meetingLabels.sort(
    (a, b) =>
      MEETING_SIZE_ORDER.indexOf(a.toLowerCase()) -
      MEETING_SIZE_ORDER.indexOf(b.toLowerCase())
  );

  return [...otherLabels, ...meetingLabels];
}

// Occupancy level buckets
const OCCUPANCY_LEVELS = [
  { label: "1 person", min: 1, max: 1, color: "#00B65E" },
  { label: "2 people", min: 2, max: 2, color: "#0EA5E9" },
  { label: "3 people", min: 3, max: 3, color: "#533AFD" },
  { label: "4 people", min: 4, max: 4, color: "#F59E0B" },
  { label: "5 people", min: 5, max: 5, color: "#FF6118" },
  { label: "6–9 people", min: 6, max: 9, color: "#EC4899" },
  { label: "10+ people", min: 10, max: Infinity, color: "#EA2161" },
];

function getOccupancyLevel(count: number): string {
  for (const level of OCCUPANCY_LEVELS) {
    if (count >= level.min && count <= level.max) return level.label;
  }
  return OCCUPANCY_LEVELS[OCCUPANCY_LEVELS.length - 1].label;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function MeetingRoomOccupancy({
  spaceSessionData,
  filters,
  loading: parentLoading,
}: MeetingRoomOccupancyProps) {
  const [hourlyData, setHourlyData] = useState<Record<string, HourlyBucket[]>>({});
  const [hourlyLoading, setHourlyLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sectionExportOpen, setSectionExportOpen] = useState(false);
  const [timeUsedExportOpen, setTimeUsedExportOpen] = useState(false);
  const [occDistExportOpen, setOccDistExportOpen] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);
  const timeUsedChartRef = useRef<HTMLDivElement>(null);
  const occDistChartRef = useRef<HTMLDivElement>(null);

  // Fetch hourly metrics when filters or spaces change
  useEffect(() => {
    if (parentLoading || spaceSessionData.length === 0) return;

    const spaceIds = spaceSessionData.map((s) => s.spaceId);

    let cancelled = false;
    async function fetchHourly() {
      setHourlyLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/hourly-metrics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startDate: filters.startDate,
            endDate: filters.endDate,
            spaceIds,
            operatingHours: {
              days: filters.operatingHours.days,
              start_hour: filters.operatingHours.startHour,
              end_hour: filters.operatingHours.endHour,
            },
          }),
        });

        if (!res.ok) {
          const text = await res.text().catch(() => "Unknown error");
          throw new Error(`Failed to fetch hourly metrics: ${res.status} ${text}`);
        }

        const data = await res.json();
        if (!cancelled) {
          setHourlyData(data.hourlyMetrics ?? {});
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Error fetching hourly metrics:", err);
          setError(err instanceof Error ? err.message : "Failed to fetch hourly data");
        }
      } finally {
        if (!cancelled) setHourlyLoading(false);
      }
    }

    fetchHourly();
    return () => { cancelled = true; };
  }, [parentLoading, spaceSessionData, filters.startDate, filters.endDate, filters.operatingHours.days, filters.operatingHours.startHour, filters.operatingHours.endHour]);

  // Group spaces by label, sorted: alphabetical then meeting sizes at end
  const spaceTypeGroups = useMemo(() => {
    const map = new Map<string, SpaceSessionData[]>();
    for (const s of spaceSessionData) {
      const key = s.label || formatSpaceType(s.function);
      const arr = map.get(key);
      if (arr) arr.push(s);
      else map.set(key, [s]);
    }

    const sortedLabels = sortSpaceTypeLabels(Array.from(map.keys()));

    return sortedLabels.map((label) => ({
      label,
      spaces: map.get(label)!,
    }));
  }, [spaceSessionData]);

  // Compute avg capacity and avg occupancy per group
  const groupStats = useMemo(() => {
    const stats = new Map<string, { avgCap: number; avgOcc: number; count: number }>();
    for (const { label, spaces } of spaceTypeGroups) {
      const caps = spaces.filter((s) => s.capacity != null).map((s) => s.capacity!);
      const avgCap = caps.length > 0 ? Math.ceil(caps.reduce((a, b) => a + b, 0) / caps.length) : 0;
      const avgOcc = spaces.length > 0
        ? spaces.reduce((a, s) => a + s.avgOccupancy, 0) / spaces.length
        : 0;
      stats.set(label, {
        avgCap,
        avgOcc: Math.round(avgOcc * 10) / 10,
        count: spaces.length,
      });
    }
    return stats;
  }, [spaceTypeGroups]);

  // ---------------------------------------------------------------------------
  // Chart 1: Time Used % by space type label
  // ---------------------------------------------------------------------------
  const timeUsedData = useMemo(() => {
    if (Object.keys(hourlyData).length === 0) return [];

    return spaceTypeGroups.map(({ label, spaces: spacesInGroup }) => {
      let totalTimeMs = 0;
      let totalUsedMs = 0;

      for (const space of spacesInGroup) {
        const buckets = hourlyData[space.spaceId] ?? [];
        for (const bucket of buckets) {
          totalTimeMs += 3_600_000;
          totalUsedMs += bucket.time_used_raw;
        }
      }

      const timeUsedPct = totalTimeMs > 0 ? (totalUsedMs / totalTimeMs) * 100 : 0;

      // Compute avg hours/day per room
      // Operating window hours per day
      const startH = parseInt(filters.operatingHours.startHour.split(":")[0], 10);
      const endH = parseInt(filters.operatingHours.endHour.split(":")[0], 10);
      const windowHours = endH - startH;
      const hoursPerDay = Math.round((timeUsedPct / 100) * windowHours * 10) / 10;

      return {
        name: label,
        timeUsedPct: Math.round(timeUsedPct * 10) / 10,
        hoursPerDay,
        spaceCount: spacesInGroup.length,
      };
    }).filter((d) => d.spaceCount > 0);
  }, [hourlyData, spaceTypeGroups, groupStats, filters.operatingHours.startHour, filters.operatingHours.endHour]);

  // Key takeaways for Chart 1
  const timeUsedInsights = useMemo(() => {
    if (timeUsedData.length === 0) return [];
    const insights: string[] = [];

    const sorted = [...timeUsedData].sort((a, b) => b.timeUsedPct - a.timeUsedPct);
    const highest = sorted[0];
    const lowest = sorted[sorted.length - 1];

    insights.push(
      `${highest.name} has the highest utilization at ${highest.timeUsedPct}% (${highest.hoursPerDay} hrs/day).`
    );

    if (sorted.length > 1) {
      insights.push(
        `${lowest.name} has the lowest utilization at ${lowest.timeUsedPct}% (${lowest.hoursPerDay} hrs/day).`
      );
    }

    const avgPct =
      Math.round(
        (timeUsedData.reduce((sum, d) => sum + d.timeUsedPct, 0) / timeUsedData.length) * 10
      ) / 10;
    insights.push(`Average utilization across all types is ${avgPct}%.`);

    return insights;
  }, [timeUsedData]);

  // ---------------------------------------------------------------------------
  // Chart 2: Occupancy distribution by space type label
  // ---------------------------------------------------------------------------
  const occupancyDistData = useMemo(() => {
    if (Object.keys(hourlyData).length === 0) return [];

    return spaceTypeGroups.map(({ label, spaces: spacesInGroup }) => {
      if (spacesInGroup.length === 0) return null;

      // Accumulate occupied time by occupancy level
      const levelTimes = new Map<string, number>();
      let totalOccupiedMs = 0;

      for (const space of spacesInGroup) {
        const buckets = hourlyData[space.spaceId] ?? [];
        for (const bucket of buckets) {
          if (bucket.time_used_raw <= 0) continue;

          const avgOcc = Math.round(bucket.occupancy_avg);
          if (avgOcc < 1) continue;

          const level = getOccupancyLevel(avgOcc);
          levelTimes.set(level, (levelTimes.get(level) ?? 0) + bucket.time_used_raw);
          totalOccupiedMs += bucket.time_used_raw;
        }
      }

      if (totalOccupiedMs === 0) return null;

      const stats = groupStats.get(label);
      const point: Record<string, unknown> = {
        name: label,
        spaceCount: spacesInGroup.length,
      };

      for (const level of OCCUPANCY_LEVELS) {
        const ms = levelTimes.get(level.label) ?? 0;
        point[level.label] = Math.round((ms / totalOccupiedMs) * 1000) / 10;
      }

      return point;
    }).filter(Boolean) as Array<Record<string, unknown>>;
  }, [hourlyData, spaceTypeGroups, groupStats]);

  // Key takeaways for Chart 2
  const occDistInsights = useMemo(() => {
    if (occupancyDistData.length === 0) return [];
    const insights: string[] = [];

    // Which space type is most commonly occupied by 1 person
    let maxOnePerson = 0;
    let maxOnePersonName = "";
    for (const d of occupancyDistData) {
      const pct = (d["1 person"] as number) ?? 0;
      if (pct > maxOnePerson) {
        maxOnePerson = pct;
        maxOnePersonName = d.name as string;
      }
    }
    if (maxOnePersonName) {
      insights.push(
        `${maxOnePersonName} is most commonly occupied by just 1 person (${maxOnePerson}% of occupied time) — could indicate oversized spaces.`
      );
    }

    // Which space type has the most balanced occupancy spread
    let minVariance = Infinity;
    let balancedName = "";
    for (const d of occupancyDistData) {
      const pcts = OCCUPANCY_LEVELS.map((l) => ((d[l.label] as number) ?? 0));
      const nonZero = pcts.filter((p) => p > 0);
      if (nonZero.length < 2) continue;
      const mean = nonZero.reduce((a, b) => a + b, 0) / nonZero.length;
      const variance = nonZero.reduce((sum, p) => sum + (p - mean) ** 2, 0) / nonZero.length;
      if (variance < minVariance) {
        minVariance = variance;
        balancedName = d.name as string;
      }
    }
    if (balancedName) {
      insights.push(
        `${balancedName} has the most balanced occupancy spread across different group sizes.`
      );
    }

    return insights;
  }, [occupancyDistData]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const isLoading = parentLoading || hourlyLoading;

  if (isLoading) {
    return (
      <div className="rounded-lg border bg-card p-6">
        <div className="h-6 w-64 bg-muted rounded animate-pulse mb-4" />
        <div className="h-[300px] bg-muted rounded animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border bg-card p-6">
        <h3 className="text-lg font-semibold mb-2">Occupancy by Space Type</h3>
        <p className="text-sm text-destructive">{error}</p>
      </div>
    );
  }

  if (timeUsedData.length === 0 && occupancyDistData.length === 0) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div ref={chartRef} className="rounded-lg border bg-card p-6">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-lg font-semibold">Occupancy by Space Type</h3>
          <Button variant="outline" size="sm" onClick={() => setSectionExportOpen(true)}>
            <Image className="size-3.5" />
            Export PNG
          </Button>
        </div>
        <p className="text-sm text-muted-foreground mb-6">
          Spaces grouped by type, showing time used and occupancy distribution (hourly avg approximation).
        </p>

        <div className="space-y-8">
          {/* Chart 1: Time Used % */}
          {timeUsedData.length > 0 && (
            <div ref={timeUsedChartRef}>
              <div className="flex items-center justify-between mb-1">
                <h4 className="text-sm font-medium">Avg Space Utilization by Space Type</h4>
                <Button
                  data-export-hide
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 text-xs text-muted-foreground"
                  onClick={() => setTimeUsedExportOpen(true)}
                >
                  <ImageDown className="size-3.5" />
                  PNG
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mb-3">Average % of operating hours a single space of that type was occupied.</p>
              <ResponsiveContainer width="100%" height={timeUsedData.length * 50 + 40}>
                <BarChart
                  data={timeUsedData}
                  layout="vertical"
                  margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                >
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={220}
                    axisLine={false}
                    tickLine={false}
                    tick={({ x, y, payload }: Record<string, unknown>) => {
                      const px = Number(x ?? 0);
                      const py = Number(y ?? 0);
                      const value = (payload as { value: string })?.value ?? "";
                      const stats = groupStats.get(value);
                      return (
                        <g transform={`translate(${px},${py})`}>
                          <text x={-4} y={-6} textAnchor="end" style={{ fontSize: 12, fontWeight: 500, fill: "#111827" }}>
                            {value}
                          </text>
                          <text x={-4} y={8} textAnchor="end" style={{ fontSize: 10, fill: "#6B7280" }}>
                            ({stats?.count} spaces, avg cap: {stats?.avgCap}, avg occ: {stats?.avgOcc})
                          </text>
                        </g>
                      );
                    }}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.[0]) return null;
                      const d = payload[0].payload as { name: string; timeUsedPct: number; hoursPerDay: number; spaceCount: number };
                      const stats = groupStats.get(d.name);
                      return (
                        <div className="rounded-md border bg-background px-3 py-2 text-sm shadow-md">
                          <p className="font-medium">{d.name}</p>
                          <p className="text-muted-foreground">{d.timeUsedPct}% of operating hours ({d.hoursPerDay} hrs/day)</p>
                          <p className="text-muted-foreground">{d.spaceCount} spaces, avg capacity: {stats?.avgCap}, avg occupancy: {stats?.avgOcc}</p>
                        </div>
                      );
                    }}
                    cursor={{ fill: "rgba(0,0,0,0.05)" }}
                  />
                  <Bar dataKey="timeUsedPct" fill="#533AFD" radius={[0, 4, 4, 0]} barSize={28}>
                    <LabelList
                      position="insideRight"
                      content={(props) => {
                        const { x, y, width, height, index } = props as {
                          x: number; y: number; width: number; height: number; index: number;
                        };
                        const d = timeUsedData[index];
                        if (!d) return null;
                        const w = width ?? 0;
                        return (
                          <text
                            x={(x ?? 0) + w - 6}
                            y={(y ?? 0) + (height ?? 0) / 2}
                            dominantBaseline="central"
                            textAnchor="end"
                            style={{ fontSize: 11, fill: "#fff", fontWeight: 600 }}
                          >
                            {d.timeUsedPct}% ({d.hoursPerDay} hrs/day)
                          </text>
                        );
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <p className="text-xs text-muted-foreground mt-2">
                Average percentage of operating hours a single space was occupied, by type.
              </p>
              <ChartInsights insights={timeUsedInsights} />
            </div>
          )}

          {/* Chart 2: Occupancy Distribution */}
          {occupancyDistData.length > 0 && (
            <div ref={occDistChartRef}>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-sm font-medium">Occupancy Distribution (% of occupied time)</h4>
                <Button
                  data-export-hide
                  variant="ghost"
                  size="sm"
                  className="h-7 gap-1 text-xs text-muted-foreground"
                  onClick={() => setOccDistExportOpen(true)}
                >
                  <ImageDown className="size-3.5" />
                  PNG
                </Button>
              </div>
              <ResponsiveContainer width="100%" height={occupancyDistData.length * 50 + 40}>
                <BarChart
                  data={occupancyDistData}
                  layout="vertical"
                  margin={{ top: 0, right: 10, left: 0, bottom: 0 }}
                >
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={220}
                    axisLine={false}
                    tickLine={false}
                    tick={({ x, y, payload }: Record<string, unknown>) => {
                      const px = Number(x ?? 0);
                      const py = Number(y ?? 0);
                      const value = (payload as { value: string })?.value ?? "";
                      const stats = groupStats.get(value);
                      return (
                        <g transform={`translate(${px},${py})`}>
                          <text x={-4} y={-6} textAnchor="end" style={{ fontSize: 12, fontWeight: 500, fill: "#111827" }}>
                            {value}
                          </text>
                          <text x={-4} y={8} textAnchor="end" style={{ fontSize: 10, fill: "#6B7280" }}>
                            ({stats?.count} spaces, avg cap: {stats?.avgCap}, avg occ: {stats?.avgOcc})
                          </text>
                        </g>
                      );
                    }}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0]?.payload as Record<string, unknown>;
                      return (
                        <div className="rounded-md border bg-background px-3 py-2 text-sm shadow-md">
                          <p className="font-medium mb-1">{d.name as string} ({d.spaceCount as number} spaces)</p>
                          {OCCUPANCY_LEVELS.map((level) => {
                            const pct = d[level.label] as number;
                            if (!pct || pct === 0) return null;
                            return (
                              <div key={level.label} className="flex items-center gap-2">
                                <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: level.color }} />
                                <span className="text-muted-foreground">{level.label}: {pct}%</span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    }}
                    cursor={{ fill: "rgba(0,0,0,0.05)" }}
                  />
                  <Legend
                    content={() => (
                      <div className="flex flex-wrap gap-3 mt-2">
                        {OCCUPANCY_LEVELS.map((level) => (
                          <div key={level.label} className="flex items-center gap-1.5 text-xs">
                            <div className="w-3 h-3 rounded-sm" style={{ backgroundColor: level.color }} />
                            <span>{level.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  />
                  {OCCUPANCY_LEVELS.map((level, idx) => (
                    <Bar
                      key={level.label}
                      dataKey={level.label}
                      stackId="occ"
                      fill={level.color}
                      barSize={28}
                    >
                      {/* Show percentage labels on each segment */}
                      <LabelList
                        dataKey={level.label}
                        position="center"
                        content={(props) => {
                          const { x, y, width, height, value } = props as {
                            x: number; y: number; width: number; height: number; value: number;
                          };
                          // Only show label if segment is wide enough
                          if (!value || value < 5 || (width ?? 0) < 28) return null;
                          return (
                            <text
                              x={(x ?? 0) + (width ?? 0) / 2}
                              y={(y ?? 0) + (height ?? 0) / 2}
                              textAnchor="middle"
                              dominantBaseline="central"
                              style={{ fontSize: 10, fontWeight: 600, fill: "#fff" }}
                            >
                              {Math.round(value)}%
                            </text>
                          );
                        }}
                      />
                    </Bar>
                  ))}
                </BarChart>
              </ResponsiveContainer>
              <p className="text-xs text-muted-foreground mt-2">
                Based on hourly average occupancy. Shows what % of occupied time had each occupancy level.
              </p>
              <ChartInsights insights={occDistInsights} />
            </div>
          )}
        </div>
      </div>
      <ExportPngDialog open={sectionExportOpen} onOpenChange={setSectionExportOpen} containerRef={chartRef} filename="occupancy-by-space-type" />
      <ExportPngDialog open={timeUsedExportOpen} onOpenChange={setTimeUsedExportOpen} containerRef={timeUsedChartRef} filename="space-utilization" />
      <ExportPngDialog open={occDistExportOpen} onOpenChange={setOccDistExportOpen} containerRef={occDistChartRef} filename="occupancy-distribution" />
    </div>
  );
}
