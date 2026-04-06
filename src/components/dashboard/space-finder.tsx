"use client";

import { useState, useMemo, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { ArrowUp, ArrowDown, Search, Download, Image } from "lucide-react";
import { cn } from "@/lib/utils";
import { ExportPngDialog } from "./export-png-dialog";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LabelList,
  Cell,
} from "recharts";
import type { SpaceSessionData, UsageCategory } from "@/types/dashboard";
import { ChartInsights } from "./chart-insights";

const SPACE_TYPE_COLORS: Record<string, string> = {
  "Huddle": "#533AFD",
  "Huddle Room": "#A855F7",
  "Nook": "#10B981",
  "Phone Room": "#FF6118",
  "Conference Room": "#0EA5E9",
  "Focus Room": "#8B5CF6",
  "Meeting Room": "#0EA5E9",
  "Phone Booth": "#FF6118",
};

const SPACE_TYPE_COLOR_FALLBACKS = [
  "#533AFD", "#0EA5E9", "#10B981", "#F59E0B", "#EC4899",
  "#6366F1", "#14B8A6", "#F97316", "#D946EF", "#FF6118",
];

function getSpaceTypeColor(type: string, index: number): string {
  return SPACE_TYPE_COLORS[type] ?? SPACE_TYPE_COLOR_FALLBACKS[index % SPACE_TYPE_COLOR_FALLBACKS.length];
}

interface SpaceFinderProps {
  spaceSessionData: SpaceSessionData[];
  usageCategories: UsageCategory[];
  categoryEvalOrder: UsageCategory[];
  loading: boolean;
  onSpaceClick?: (spaceId: string, spaceName: string) => void;
}

type SortField = "spaceName" | "capacity" | "buildingName" | "floorName" | "function" | "category" | "totalSessions" | "matchingSessions" | "avgSessionMinutes" | "avgOccupancy" | "lastSessionDate";
type SortDirection = "asc" | "desc";

function classifySpace(
  s: SpaceSessionData,
  evalOrder: UsageCategory[]
): string {
  // Round to whole numbers for classification
  const roundedSessionsPerDay = Math.round(s.avgSessionsPerDay);
  const roundedDuration = Math.round(s.avgSessionMinutes);

  for (const cat of evalOrder) {
    const spdOk =
      (cat.minSessionsPerDay == null ||
        roundedSessionsPerDay >= cat.minSessionsPerDay) &&
      (cat.maxSessionsPerDay == null ||
        roundedSessionsPerDay <= cat.maxSessionsPerDay);
    const durOk =
      (cat.minDuration == null || roundedDuration >= cat.minDuration) &&
      (cat.maxDuration == null || roundedDuration <= cat.maxDuration);
    if (spdOk && durOk) return cat.id;
  }

  // If no category matched, find the catch-all category
  const catchAll = evalOrder.find(
    (cat) =>
      (cat.minSessionsPerDay == null || cat.minSessionsPerDay <= 0) &&
      cat.maxSessionsPerDay == null &&
      (cat.minDuration == null || cat.minDuration <= 0) &&
      cat.maxDuration == null
  );
  return catchAll?.id ?? evalOrder[evalOrder.length - 1]?.id ?? "unknown";
}

function formatSpaceType(type: string | null): string {
  if (!type) return "Other";
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function SpaceFinder({
  spaceSessionData,
  usageCategories,
  categoryEvalOrder,
  loading,
  onSpaceClick,
}: SpaceFinderProps) {
  const [minSessions, setMinSessions] = useState<number>(5);
  const [minDuration, setMinDuration] = useState<number>(30);
  const [selectedSpaceTypes, setSelectedSpaceTypes] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [sortField, setSortField] = useState<SortField>("matchingSessions");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const spaceFinderRef = useRef<HTMLDivElement>(null);
  const [pngExportOpen, setPngExportOpen] = useState(false);

  // Get all unique space type labels from the data
  const allSpaceTypeLabels = useMemo(() => {
    const labels = new Set<string>();
    spaceSessionData.forEach((s) => {
      const label = s.label || formatSpaceType(s.function);
      if (label) labels.add(label);
    });
    return Array.from(labels).sort();
  }, [spaceSessionData]);

  const toggleSpaceType = useCallback((type: string) => {
    setSelectedSpaceTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }, []);

  // Calculate total eligible spaces (matching space type filter only)
  const totalEligibleSpaces = useMemo(() => {
    return spaceSessionData.filter((space) => {
      const spaceTypeLabel = space.label || formatSpaceType(space.function);
      // Only filter by space type, not by session criteria
      if (selectedSpaceTypes.size > 0 && !selectedSpaceTypes.has(spaceTypeLabel)) {
        return false;
      }
      return true;
    }).length;
  }, [spaceSessionData, selectedSpaceTypes]);

  const filteredSpaces = useMemo(() => {
    return spaceSessionData
      .map((space) => {
        // Count sessions that are at least X minutes long
        const qualifyingSessions = space.sessions.filter((session) => {
          const durationMinutes = (new Date(session.end_time).getTime() - new Date(session.start_time).getTime()) / (1000 * 60);
          return durationMinutes >= minDuration;
        });

        // Get category label
        const categoryId = classifySpace(space, categoryEvalOrder);
        const category = usageCategories.find((c) => c.id === categoryId);

        // Get space type label
        const spaceTypeLabel = space.label || formatSpaceType(space.function);

        return {
          ...space,
          qualifyingSessions: qualifyingSessions.length,
          categoryLabel: category?.label || "Unknown",
          categoryColor: category?.color || "#94A3B8",
          spaceTypeLabel,
        };
      })
      .filter((space) => {
        // Filter by space type if any are selected
        if (selectedSpaceTypes.size > 0 && !selectedSpaceTypes.has(space.spaceTypeLabel)) {
          return false;
        }

        // Must have at least X sessions of at least Y minutes
        return space.qualifyingSessions >= minSessions;
      });
  }, [spaceSessionData, minSessions, minDuration, selectedSpaceTypes, usageCategories, categoryEvalOrder]);

  const sortedSpaces = useMemo(() => {
    // Apply search filter
    const searchFiltered = searchQuery.trim()
      ? filteredSpaces.filter((space) =>
          space.spaceName.toLowerCase().includes(searchQuery.toLowerCase()) ||
          space.buildingName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          space.floorName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          space.spaceTypeLabel.toLowerCase().includes(searchQuery.toLowerCase())
        )
      : filteredSpaces;

    return [...searchFiltered].sort((a, b) => {
      let aVal: string | number = "";
      let bVal: string | number = "";

      switch (sortField) {
        case "spaceName":
          aVal = a.spaceName.toLowerCase();
          bVal = b.spaceName.toLowerCase();
          break;
        case "capacity":
          aVal = a.capacity ?? 0;
          bVal = b.capacity ?? 0;
          break;
        case "buildingName":
          aVal = a.buildingName?.toLowerCase() || "";
          bVal = b.buildingName?.toLowerCase() || "";
          break;
        case "floorName":
          aVal = a.floorName?.toLowerCase() || "";
          bVal = b.floorName?.toLowerCase() || "";
          break;
        case "function":
          aVal = formatSpaceType(a.function).toLowerCase();
          bVal = formatSpaceType(b.function).toLowerCase();
          break;
        case "category":
          aVal = a.categoryLabel.toLowerCase();
          bVal = b.categoryLabel.toLowerCase();
          break;
        case "matchingSessions":
          aVal = a.qualifyingSessions;
          bVal = b.qualifyingSessions;
          break;
        case "totalSessions":
          aVal = a.totalSessions;
          bVal = b.totalSessions;
          break;
        case "avgSessionMinutes":
          aVal = a.avgSessionMinutes;
          bVal = b.avgSessionMinutes;
          break;
        case "avgOccupancy":
          aVal = a.avgOccupancy;
          bVal = b.avgOccupancy;
          break;
        case "lastSessionDate":
          // Find the most recent session end time
          aVal = a.sessions.length > 0
            ? Math.max(...a.sessions.map(s => new Date(s.end_time).getTime()))
            : 0;
          bVal = b.sessions.length > 0
            ? Math.max(...b.sessions.map(s => new Date(s.end_time).getTime()))
            : 0;
          break;
      }

      if (aVal < bVal) return sortDirection === "asc" ? -1 : 1;
      if (aVal > bVal) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  }, [filteredSpaces, sortField, sortDirection, searchQuery]);

  // Total spaces per type (before session filtering) for percentage calculations
  const totalPerType = useMemo(() => {
    const counts = new Map<string, number>();
    for (const space of spaceSessionData) {
      const label = space.label || formatSpaceType(space.function);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return counts;
  }, [spaceSessionData]);

  // Breakdown of matching spaces by space type for bar chart
  const spaceTypeBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const space of sortedSpaces) {
      const label = space.spaceTypeLabel;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => {
        const total = totalPerType.get(name) ?? count;
        const percent = total > 0 ? Math.round((count / total) * 100) : 0;
        return { name, count, total, percent };
      })
      .sort((a, b) => b.count - a.count);
  }, [sortedSpaces, totalPerType]);

  const barChartInsights = useMemo(() => {
    if (spaceTypeBreakdown.length === 0 || totalEligibleSpaces === 0) return [];
    const insights: string[] = [];

    // Highest match rate
    const highestRate = [...spaceTypeBreakdown].sort((a, b) => b.percent - a.percent)[0];
    if (highestRate) {
      insights.push(
        `${highestRate.name} has the highest match rate at ${highestRate.percent}% (${highestRate.count} of ${highestRate.total}).`
      );
    }

    // Total percentage of eligible spaces that match
    const totalMatchPercent = Math.round((sortedSpaces.length / totalEligibleSpaces) * 100);
    insights.push(
      `${totalMatchPercent}% of all eligible spaces (${sortedSpaces.length} of ${totalEligibleSpaces}) match the selected criteria.`
    );

    // Most matching spaces (if different from highest rate)
    const mostCount = spaceTypeBreakdown[0]; // already sorted by count desc
    if (mostCount && highestRate && mostCount.name !== highestRate.name) {
      insights.push(
        `${mostCount.name} has the most matching spaces with ${mostCount.count} (${mostCount.percent}% of its total).`
      );
    }

    return insights;
  }, [spaceTypeBreakdown, sortedSpaces, totalEligibleSpaces]);

  const handleSort = useCallback((field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  }, [sortField]);

  const handleExportCSV = useCallback(() => {
    if (sortedSpaces.length === 0) return;
    const headers = [
      "Space Name", "Capacity", "Building", "Floor", "Space Type",
      "Category", `Sessions ≥${minDuration}min`, "Avg Duration (min)", "Avg Occupancy",
    ];
    const rows = sortedSpaces.map((s) => [
      `"${s.spaceName}"`,
      s.capacity ?? "",
      `"${s.buildingName ?? ""}"`,
      `"${s.floorName ?? ""}"`,
      `"${s.spaceTypeLabel}"`,
      `"${s.categoryLabel}"`,
      s.qualifyingSessions,
      s.totalSessions > 0 ? Math.round(s.avgSessionMinutes) : "",
      s.avgOccupancy.toFixed(1),
    ].join(","));
    const csv = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `space-finder-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [sortedSpaces, minDuration]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header with Question */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="text-lg font-semibold mb-2">Space Finder</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Find spaces that had <strong>at least X sessions</strong> where each session was <strong>at least Y minutes</strong> long.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Minimum sessions */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Minimum number of sessions</Label>
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">At least</span>
              <Input
                type="number"
                value={minSessions}
                onChange={(e) => setMinSessions(Number(e.target.value))}
                className="w-20 h-9 text-sm"
                min={0}
                max={200}
              />
              <span className="text-xs text-muted-foreground">sessions</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={minSessions}
              onChange={(e) => setMinSessions(Number(e.target.value))}
              className="w-full"
            />
          </div>

          {/* Minimum duration per session */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Minimum session duration</Label>
            <div className="flex items-center gap-3">
              <span className="text-xs text-muted-foreground">At least</span>
              <Input
                type="number"
                value={minDuration}
                onChange={(e) => setMinDuration(Number(e.target.value))}
                className="w-20 h-9 text-sm"
                min={0}
                max={240}
              />
              <span className="text-xs text-muted-foreground">minutes each</span>
            </div>
            <input
              type="range"
              min={0}
              max={240}
              value={minDuration}
              onChange={(e) => setMinDuration(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </div>
      </div>

      {/* Space Type Filter */}
      <div className="rounded-lg border bg-card p-4">
        <Label className="text-sm font-medium mb-3 block">
          Space Types {selectedSpaceTypes.size > 0 && `(${selectedSpaceTypes.size} selected)`}
        </Label>
        <div className="flex flex-wrap gap-2">
          {allSpaceTypeLabels.map((type) => (
            <button
              key={type}
              onClick={() => toggleSpaceType(type)}
              className={cn(
                "px-3 py-1.5 rounded-md border transition-all text-sm",
                selectedSpaceTypes.has(type)
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background hover:bg-muted border-border"
              )}
            >
              {type}
            </button>
          ))}
          {selectedSpaceTypes.size > 0 && (
            <button
              onClick={() => setSelectedSpaceTypes(new Set())}
              className="px-3 py-1.5 rounded-md border border-border bg-background hover:bg-muted text-sm text-muted-foreground"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Search/Filter */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            type="text"
            placeholder="Search by space name, building, floor, or type..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 h-10"
          />
        </div>
        {searchQuery && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSearchQuery("")}
            className="shrink-0"
          >
            Clear
          </Button>
        )}
      </div>

      {/* Results (exportable area) */}
      <div ref={spaceFinderRef} className="space-y-4 bg-background">

      {/* Results count with answer */}
      <div className="rounded-lg border bg-primary/5 border-primary/20 p-4">
        <div className="flex items-baseline gap-3">
          <span className="text-3xl font-bold text-primary">{sortedSpaces.length}</span>
          <span className="text-2xl font-semibold text-primary/60">
            ({totalEligibleSpaces > 0 ? Math.round((sortedSpaces.length / totalEligibleSpaces) * 100) : 0}%)
          </span>
          <div className="text-sm text-muted-foreground">
            {selectedSpaceTypes.size > 0 ? (
              <span>
                of {totalEligibleSpaces} {selectedSpaceTypes.size === 1
                  ? Array.from(selectedSpaceTypes)[0]
                  : `filtered`} spaces had
              </span>
            ) : (
              <span>of {totalEligibleSpaces} spaces had</span>
            )}
            {" "}at least <strong>{minSessions} sessions</strong> of at least <strong>{minDuration} minutes</strong> each
          </div>
        </div>
      </div>

      {/* Space type breakdown bar chart */}
      {spaceTypeBreakdown.length > 0 && (
        <div className="rounded-lg border bg-card p-4">
          <h4 className="text-sm font-medium mb-3">Breakdown by Space Type</h4>
          <ResponsiveContainer width="100%" height={spaceTypeBreakdown.length * 44 + 20}>
            <BarChart
              data={spaceTypeBreakdown}
              layout="vertical"
              margin={{ top: 0, right: 130, left: 0, bottom: 0 }}
            >
              <XAxis type="number" hide />
              <YAxis
                type="category"
                dataKey="name"
                width={120}
                tick={{ fontSize: 13 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.[0]) return null;
                  const d = payload[0].payload as { name: string; count: number; total: number; percent: number };
                  return (
                    <div className="rounded-md border bg-background px-3 py-2 text-sm shadow-md">
                      <p className="font-medium">{d.name}</p>
                      <p className="text-muted-foreground">{d.count} of {d.total} ({d.percent}%)</p>
                    </div>
                  );
                }}
                cursor={{ fill: "rgba(0,0,0,0.05)" }}
              />
              <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={28}>
                {spaceTypeBreakdown.map((entry, index) => (
                  <Cell
                    key={entry.name}
                    fill={getSpaceTypeColor(entry.name, index)}
                  />
                ))}
                <LabelList
                  position="right"
                  content={(props) => {
                    const { x, y, width, height, index: idx } = props as { x: number; y: number; width: number; height: number; index: number };
                    const d = spaceTypeBreakdown[idx];
                    if (!d) return null;
                    return (
                      <text
                        x={(x ?? 0) + (width ?? 0) + 6}
                        y={(y ?? 0) + (height ?? 0) / 2}
                        dominantBaseline="central"
                        style={{ fontSize: 13, fill: "#374151" }}
                      >
                        <tspan fontWeight={600}>{d.count}</tspan>
                        <tspan dx={4} style={{ fill: "#6B7280" }}>/ {d.total} ({d.percent}%)</tspan>
                      </text>
                    );
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <ChartInsights insights={barChartInsights} />
        </div>
      )}

      {/* Export + Results table */}
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-muted-foreground">
          {sortedSpaces.length} space{sortedSpaces.length !== 1 ? "s" : ""}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPngExportOpen(true)}
          >
            <Image className="size-3.5" />
            Export PNG
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCSV}
            disabled={sortedSpaces.length === 0}
          >
            <Download className="size-3.5" />
            Export CSV
          </Button>
        </div>
      </div>
      <div className="rounded-lg border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 border-b">
              <tr>
                {[
                  { field: "spaceName" as SortField, label: "Space Name", align: "left" },
                  { field: "capacity" as SortField, label: "Capacity", align: "right" },
                  { field: "buildingName" as SortField, label: "Building", align: "left" },
                  { field: "floorName" as SortField, label: "Floor", align: "left" },
                  { field: "function" as SortField, label: "Space Type", align: "left" },
                  { field: "category" as SortField, label: "Category", align: "left" },
                  { field: "matchingSessions" as SortField, label: `Sessions ≥${minDuration}min`, align: "right" },
                  { field: "avgSessionMinutes" as SortField, label: "Avg Duration", align: "right" },
                  { field: "avgOccupancy" as SortField, label: "Avg Occupancy", align: "right" },
                ].map(({ field, label, align }) => (
                  <th
                    key={field}
                    className={cn(
                      "px-4 py-3 font-medium cursor-pointer hover:bg-muted transition-colors select-none",
                      align === "right" ? "text-right" : "text-left"
                    )}
                    onClick={() => handleSort(field)}
                  >
                    <div className={cn("flex items-center gap-1", align === "right" ? "justify-end" : "justify-start")}>
                      <span>{label}</span>
                      {sortField === field && (
                        sortDirection === "asc" ? (
                          <ArrowUp className="size-3" />
                        ) : (
                          <ArrowDown className="size-3" />
                        )
                      )}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedSpaces.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">
                    No spaces match the selected filters
                  </td>
                </tr>
              ) : (
                sortedSpaces.map((space) => (
                  <tr
                    key={space.spaceId}
                    className="border-b hover:bg-muted/50 cursor-pointer transition-colors"
                    onClick={() => onSpaceClick?.(space.spaceId, space.spaceName)}
                  >
                    <td className="px-4 py-3 font-medium">{space.spaceName}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-sm text-muted-foreground">
                      {space.capacity || "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">
                      {space.buildingName || "—"}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">
                      {space.floorName || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="text-xs">
                        {space.label || formatSpaceType(space.function)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant="outline"
                        className="text-xs border-l-2"
                        style={{ borderLeftColor: space.categoryColor }}
                      >
                        {space.categoryLabel}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-medium">
                      {space.qualifyingSessions}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {space.totalSessions > 0 ? `${Math.round(space.avgSessionMinutes)} min` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {space.avgOccupancy.toFixed(1)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      <ExportPngDialog
        open={pngExportOpen}
        onOpenChange={setPngExportOpen}
        containerRef={spaceFinderRef}
        filename="space-finder"
      />
    </div>
  );
}
