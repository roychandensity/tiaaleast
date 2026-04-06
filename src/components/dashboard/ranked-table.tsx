"use client";

import { useState, useMemo, useCallback, useEffect, useRef, type ReactNode, type Dispatch, type SetStateAction } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ArrowUp,
  ArrowDown,
  Columns3,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  AlertTriangle,
  Download,
  ImageDown,
} from "lucide-react";
import { ChartInsights } from "./chart-insights";
import { ExportPngDialog } from "./export-png-dialog";
import type { DashboardMetrics, SpaceSessionData, UsageCategory } from "@/types/dashboard";
import {
  ScatterChart,
  Scatter,
  XAxis as ScatterXAxis,
  YAxis as ScatterYAxis,
  ZAxis,
  Tooltip as ScatterTooltip,
  Legend as ScatterLegend,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ColumnDef {
  key: string;
  label: string;
  frozen?: boolean;
  align?: "right";
  render: (row: DashboardMetrics, index: number) => ReactNode;
}

interface RankedTableProps {
  metrics: DashboardMetrics[];
  sortMetric: string;
  loading: boolean;
  onRowClick?: (spaceId: string, spaceName: string) => void;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  spaceSessionData?: SpaceSessionData[];
  sessionBucketMaxes?: number[];
  usageCategories?: UsageCategory[];
  categoryEvalOrder?: UsageCategory[];
}

// Helper to toggle a value in a Set state
function toggleSetItem(
  setter: Dispatch<SetStateAction<Set<string>>>,
  item: string
) {
  setter((prev) => {
    const next = new Set(prev);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    return next;
  });
}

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

  // If no category matched, find the catch-all category (matches everything)
  // A catch-all has (min=0 or null, max=null) for both sessions and duration
  const catchAll = evalOrder.find(
    (cat) =>
      (cat.minSessionsPerDay == null || cat.minSessionsPerDay <= 0) &&
      cat.maxSessionsPerDay == null &&
      (cat.minDuration == null || cat.minDuration <= 0) &&
      cat.maxDuration == null
  );
  return catchAll?.id ?? evalOrder[evalOrder.length - 1]?.id ?? "unknown";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ScatterTooltipContent({ active, payload }: any) {
  if (!active || !payload?.[0]?.payload) return null;
  const d = payload[0].payload;
  const capacityLabel = d.capacity != null ? ` (Cap ${d.capacity})` : "";
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-sm shadow-md text-popover-foreground">
      <p className="font-medium">{d.spaceName}</p>
      <p className="text-muted-foreground">{d.functionLabel}{capacityLabel}</p>
      {d.category && (
        <p className="text-muted-foreground text-xs">{d.category}</p>
      )}
      <div className="mt-1 space-y-0.5 text-xs">
        <p>Avg sessions/day: {Math.round(d.x)}</p>
        <p>Avg duration: {Math.round(d.y)} minutes</p>
        <p>Utilization: {d.utilizationAvg.toFixed(1)}%</p>
        <p>Avg occupancy (when used): {d.avgOccupancy.toFixed(1)}</p>
      </div>
    </div>
  );
}

type SortDirection = "asc" | "desc";

interface SortConfig {
  key: string;
  direction: SortDirection;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatLastOccupied(ts: string | null): string {
  if (!ts) return "-";
  const date = new Date(ts);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatSpaceType(type: string | null): string {
  if (!type) return "-";
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Column definitions
// ---------------------------------------------------------------------------

const ALL_COLUMNS: ColumnDef[] = [
  {
    key: "rank",
    label: "#",
    frozen: true,
    render: (_row, index) => index + 1,
  },
  {
    key: "spaceName",
    label: "Space Name",
    frozen: true,
    render: (row) => (
      <div className="flex items-center gap-1.5">
        <span className="font-medium">{row.spaceName}</span>
        {row.sensorOffline && (
          <span
            title={`Sensor offline during selected period${
              row.sensorOfflinePeriods && row.sensorOfflinePeriods.length > 0
                ? `\nOffline periods: ${row.sensorOfflinePeriods.length}`
                : ""
            }`}
          >
            <AlertTriangle className="size-3.5 text-amber-500 shrink-0" />
          </span>
        )}
      </div>
    ),
  },
  {
    key: "buildingName",
    label: "Building",
    render: (row) => row.buildingName ?? "-",
  },
  {
    key: "floorName",
    label: "Floor",
    render: (row) => row.floorName ?? "-",
  },
  {
    key: "neighborhood",
    label: "Neighborhood",
    render: (row) => row.neighborhood ?? "-",
  },
  {
    key: "function",
    label: "Type",
    render: (row) => formatSpaceType(row.function),
  },
  {
    key: "capacity",
    label: "Capacity",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">{row.capacity ?? "-"}</span>
    ),
  },
  {
    key: "lastOccupied",
    label: "Last Occupied",
    render: (row) => (
      <span className="tabular-nums">
        {formatLastOccupied(row.lastOccupied)}
      </span>
    ),
  },
  {
    key: "minutesOccupied",
    label: "Total Minutes",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">
        {Math.round(row.minutesOccupied).toLocaleString()}
      </span>
    ),
  },
  {
    key: "minutesPerDay",
    label: "Min/Day",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">
        {Math.round(row.minutesPerDay).toLocaleString()}
      </span>
    ),
  },
  {
    key: "utilizationAvg",
    label: "Utilization %",
    align: "right",
    render: (row) => (
      <div className="flex items-center justify-end gap-2">
        <div className="h-2 w-16 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all"
            style={{
              width: `${Math.min(100, Math.max(0, row.utilizationAvg))}%`,
            }}
          />
        </div>
        <span className="tabular-nums w-12 text-right">
          {row.utilizationAvg.toFixed(1)}%
        </span>
      </div>
    ),
  },
  {
    key: "personHours",
    label: "Person-Hours",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">{row.personHours.toFixed(1)}</span>
    ),
  },
  {
    key: "peakOccupancy",
    label: "Peak Occ.",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">{row.peakOccupancy}</span>
    ),
  },
  {
    key: "avgOccupancy",
    label: "Avg Occ.",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">{row.avgOccupancy.toFixed(1)}</span>
    ),
  },
  {
    key: "vacancyRate",
    label: "Vacancy %",
    align: "right",
    render: (row) => (
      <span className="tabular-nums">{row.vacancyRate.toFixed(1)}%</span>
    ),
  },
];

const DEFAULT_ORDER = ALL_COLUMNS.filter((c) => !c.frozen).map((c) => c.key);
// Frozen column widths (px) — used for left offsets
const CHECKBOX_COL_W = 40;
const RANK_COL_W = 48;
const SPACE_NAME_COL_W = 180;

// ---------------------------------------------------------------------------
// Skeleton rows
// ---------------------------------------------------------------------------

function SkeletonRows({ colCount }: { colCount: number }) {
  return (
    <>
      {Array.from({ length: 10 }).map((_, i) => (
        <TableRow key={i}>
          {/* checkbox col */}
          <TableCell
            className="sticky left-0 z-[5] bg-card"
            style={{ width: CHECKBOX_COL_W, minWidth: CHECKBOX_COL_W }}
          >
            <div className="h-4 w-4 animate-pulse rounded bg-muted" />
          </TableCell>
          {Array.from({ length: colCount }).map((_, j) => (
            <TableCell key={j}>
              <div className="h-4 w-full max-w-[120px] animate-pulse rounded bg-muted" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

// Build bucket column labels from maxes
function buildBucketLabels(maxes: number[]): string[] {
  const labels: string[] = [];
  let prev = 0;
  for (const max of maxes) {
    labels.push(`${prev}–${max}m`);
    prev = max;
  }
  labels.push(`${prev}+m`);
  return labels;
}

export function RankedTable({
  metrics,
  sortMetric,
  loading,
  onRowClick,
  onSelectionChange,
  spaceSessionData,
  sessionBucketMaxes,
  usageCategories,
  categoryEvalOrder,
}: RankedTableProps) {
  // Session data lookup
  const sessionLookup = useMemo(() => {
    if (!spaceSessionData) return new Map<string, SpaceSessionData>();
    const map = new Map<string, SpaceSessionData>();
    for (const s of spaceSessionData) {
      map.set(s.spaceId, s);
    }
    return map;
  }, [spaceSessionData]);

  // Headline session columns: Avg Sessions/Day and Avg Duration
  const sessionHeadlineColumns: ColumnDef[] = useMemo(() => {
    if (!spaceSessionData || spaceSessionData.length === 0) return [];
    return [
      {
        key: "category",
        label: "Category",
        render: (row: DashboardMetrics) => {
          const sd = sessionLookup.get(row.spaceId);
          if (!sd || !categoryEvalOrder) return <span>-</span>;
          const catId = classifySpace(sd, categoryEvalOrder);
          const cat = usageCategories?.find((c) => c.id === catId);
          if (!cat) return <span>-</span>;
          return (
            <span className="flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="inline-block size-2 rounded-full shrink-0"
                style={{ backgroundColor: cat.color }}
              />
              {cat.label}
            </span>
          );
        },
      },
      {
        key: "avgSessionsPerDay",
        label: "Sessions/Day",
        align: "right" as const,
        render: (row: DashboardMetrics) => {
          const sd = sessionLookup.get(row.spaceId);
          return (
            <span className="tabular-nums">
              {sd ? Math.round(sd.avgSessionsPerDay) : "-"}
            </span>
          );
        },
      },
      {
        key: "avgSessionDuration",
        label: "Avg Duration",
        align: "right" as const,
        render: (row: DashboardMetrics) => {
          const sd = sessionLookup.get(row.spaceId);
          return (
            <span className="tabular-nums">
              {sd && sd.totalSessions > 0
                ? `${Math.round(sd.avgSessionMinutes)} min`
                : "-"}
            </span>
          );
        },
      },
    ];
  }, [spaceSessionData, sessionLookup, categoryEvalOrder, usageCategories]);

  // Build dynamic session bucket columns
  const sessionBucketColumns: ColumnDef[] = useMemo(() => {
    if (!sessionBucketMaxes || sessionBucketMaxes.length === 0) return [];
    const labels = buildBucketLabels(sessionBucketMaxes);
    return labels.map((label, i) => ({
      key: `sessionBucket_${i}`,
      label,
      align: "right" as const,
      render: (row: DashboardMetrics) => {
        const sd = sessionLookup.get(row.spaceId);
        const count = sd?.bucketCounts?.[i] ?? 0;
        return <span className="tabular-nums">{count}</span>;
      },
    }));
  }, [sessionBucketMaxes, sessionLookup]);

  // Combined columns: static + headline session + bucket columns
  const allColumnsWithSessions = useMemo(
    () => [...ALL_COLUMNS, ...sessionHeadlineColumns, ...sessionBucketColumns],
    [sessionHeadlineColumns, sessionBucketColumns]
  );

  // Sorting
  const [sort, setSort] = useState<SortConfig>({
    key: sortMetric,
    direction: "asc",
  });
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);

  // Column visibility — initialize with all static columns; session columns added via effect
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(
    () => new Set(ALL_COLUMNS.map((c) => c.key))
  );

  // Add new session columns to visibility when they appear
  const allSessionColumns = useMemo(
    () => [...sessionHeadlineColumns, ...sessionBucketColumns],
    [sessionHeadlineColumns, sessionBucketColumns]
  );

  useEffect(() => {
    if (allSessionColumns.length === 0) return;
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const col of allSessionColumns) {
        if (!next.has(col.key)) {
          next.add(col.key);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allSessionColumns]);

  // Column ordering (only non-frozen columns)
  const [columnOrder, setColumnOrder] = useState<string[]>(DEFAULT_ORDER);

  // Add new session columns to ordering when they appear
  useEffect(() => {
    if (allSessionColumns.length === 0) return;
    setColumnOrder((prev) => {
      const newKeys = allSessionColumns
        .map((c) => c.key)
        .filter((k) => !prev.includes(k));
      return newKeys.length > 0 ? [...prev, ...newKeys] : prev;
    });
  }, [allSessionColumns]);

  // Row selection
  const [selectedRows, setSelectedRows] = useState<Set<string>>(new Set());

  // ---- Sorting ----
  const handleSort = useCallback((key: string) => {
    if (key === "rank") return;
    setSort((prev) => ({
      key,
      direction: prev.key === key && prev.direction === "asc" ? "desc" : "asc",
    }));
  }, []);

  const sortedMetrics = useMemo(() => {
    const copy = [...metrics];
    const { key, direction } = sort;

    copy.sort((a, b) => {
      const aVal = a[key as keyof DashboardMetrics];
      const bVal = b[key as keyof DashboardMetrics];

      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return 1;
      if (bVal == null) return -1;

      let cmp: number;
      if (typeof aVal === "string" && typeof bVal === "string") {
        cmp = aVal.localeCompare(bVal);
      } else {
        cmp = (aVal as number) - (bVal as number);
      }

      return direction === "asc" ? cmp : -cmp;
    });

    return copy;
  }, [metrics, sort]);

  // Category lookup for row coloring
  const getSpaceCategory = useCallback((spaceId: string) => {
    if (!categoryEvalOrder || !usageCategories) return null;
    const sd = sessionLookup.get(spaceId);
    if (!sd) return null;
    const catId = classifySpace(sd, categoryEvalOrder);
    return usageCategories.find((c) => c.id === catId);
  }, [sessionLookup, categoryEvalOrder, usageCategories]);

  // ---- Active columns (frozen first, then ordered non-frozen) ----
  const activeColumns = useMemo(() => {
    const frozen = allColumnsWithSessions.filter((c) => c.frozen);
    const orderable = columnOrder
      .filter((key) => visibleColumns.has(key))
      .map((key) => allColumnsWithSessions.find((c) => c.key === key)!)
      .filter(Boolean);
    return [...frozen, ...orderable];
  }, [columnOrder, visibleColumns, allColumnsWithSessions]);

  // ---- Column visibility ----
  const toggleColumnVisibility = useCallback((key: string) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  // ---- Column ordering ----
  const moveColumn = useCallback((key: string, direction: "left" | "right") => {
    setColumnOrder((prev) => {
      const idx = prev.indexOf(key);
      if (idx === -1) return prev;
      const swapIdx = direction === "left" ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return next;
    });
  }, []);

  // ---- Reset ----
  const resetColumns = useCallback(() => {
    const allKeys = allColumnsWithSessions.map((c) => c.key);
    setVisibleColumns(new Set(allKeys));
    const nonFrozen = allColumnsWithSessions
      .filter((c) => !c.frozen)
      .map((c) => c.key);
    setColumnOrder(nonFrozen);
  }, [allColumnsWithSessions]);

  // ---- Row selection ----
  const allVisibleIds = useMemo(
    () => sortedMetrics.map((m) => m.spaceId),
    [sortedMetrics]
  );

  const allSelected =
    allVisibleIds.length > 0 && allVisibleIds.every((id) => selectedRows.has(id));
  const someSelected =
    !allSelected && allVisibleIds.some((id) => selectedRows.has(id));

  const toggleSelectAll = useCallback(() => {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (allVisibleIds.every((id) => next.has(id))) {
        // Deselect all visible
        for (const id of allVisibleIds) next.delete(id);
      } else {
        // Select all visible
        for (const id of allVisibleIds) next.add(id);
      }
      onSelectionChange?.(next);
      return next;
    });
  }, [allVisibleIds, onSelectionChange]);

  const toggleSelectRow = useCallback(
    (id: string) => {
      setSelectedRows((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        onSelectionChange?.(next);
        return next;
      });
    },
    [onSelectionChange]
  );

  // ---- Helpers for frozen column offsets ----
  function frozenLeftOffset(col: ColumnDef): number {
    if (col.key === "rank") return CHECKBOX_COL_W;
    if (col.key === "spaceName") return CHECKBOX_COL_W + RANK_COL_W;
    return 0;
  }

  function frozenWidth(col: ColumnDef): number {
    if (col.key === "rank") return RANK_COL_W;
    if (col.key === "spaceName") return SPACE_NAME_COL_W;
    return 0;
  }

  const selectedCount = selectedRows.size;

  // --------------- Scatter plot filters (multi-select) ---------------
  const [selectedFloors, setSelectedFloors] = useState<Set<string>>(new Set());
  const [selectedSpaceTypes, setSelectedSpaceTypes] = useState<Set<string>>(new Set());
  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());

  // Available values for filter dropdowns
  const scatterFloorOptions = useMemo(() => {
    if (!spaceSessionData) return [];
    const set = new Set<string>();
    for (const s of spaceSessionData) {
      if (s.floorName) set.add(s.floorName);
    }
    return Array.from(set).sort();
  }, [spaceSessionData]);

  const scatterSpaceTypeOptions = useMemo(() => {
    if (!spaceSessionData) return [];
    const set = new Set<string>();
    for (const s of spaceSessionData) {
      set.add(formatSpaceType(s.function));
    }
    return Array.from(set).sort();
  }, [spaceSessionData]);

  // Filtered session data for scatter (multi-select: empty set = show all)
  const filteredScatterData = useMemo(() => {
    if (!spaceSessionData) return [];
    return spaceSessionData.filter((s) => {
      if (selectedFloors.size > 0 && (!s.floorName || !selectedFloors.has(s.floorName)))
        return false;
      if (selectedSpaceTypes.size > 0 && !selectedSpaceTypes.has(formatSpaceType(s.function)))
        return false;
      if (selectedCategories.size > 0 && categoryEvalOrder) {
        const catId = classifySpace(s, categoryEvalOrder);
        if (!selectedCategories.has(catId)) return false;
      }
      return true;
    });
  }, [spaceSessionData, selectedFloors, selectedSpaceTypes, selectedCategories, categoryEvalOrder]);

  // Scatter plot: group by usage category (matching summary tab)
  const scatterCategoryList = useMemo(() => {
    if (!usageCategories || !categoryEvalOrder) return [];
    const catIds = new Set<string>();
    for (const s of filteredScatterData) {
      catIds.add(classifySpace(s, categoryEvalOrder));
    }
    return usageCategories.filter((c) => catIds.has(c.id));
  }, [filteredScatterData, usageCategories, categoryEvalOrder]);

  const scatterDataByCategory = useMemo(() => {
    if (!categoryEvalOrder) return new Map<string, Array<Record<string, unknown>>>();
    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const s of filteredScatterData) {
      const catId = classifySpace(s, categoryEvalOrder);
      const cat = usageCategories?.find((c) => c.id === catId);
      const label = cat?.label ?? catId;
      if (!grouped.has(label)) grouped.set(label, []);
      grouped.get(label)!.push({
        x: s.avgSessionsPerDay,
        y: s.avgSessionMinutes,
        z: Math.max(s.utilizationAvg, 2),
        spaceName: s.spaceName,
        spaceId: s.spaceId,
        functionLabel: formatSpaceType(s.function),
        capacity: s.capacity,
        avgOccupancy: s.avgOccupancy,
        utilizationAvg: s.utilizationAvg,
        category: label,
      });
    }
    return grouped;
  }, [filteredScatterData, categoryEvalOrder, usageCategories]);

  const scatterAxisMax = useMemo(() => {
    if (filteredScatterData.length === 0) return { spd: 10, dur: 60 };
    let maxSpd = 1;
    let maxDur = 1;
    for (const s of filteredScatterData) {
      if (s.avgSessionsPerDay > maxSpd) maxSpd = s.avgSessionsPerDay;
      if (s.avgSessionMinutes > maxDur) maxDur = s.avgSessionMinutes;
    }
    return { spd: Math.ceil(maxSpd * 1.2), dur: Math.ceil(maxDur * 1.2) };
  }, [filteredScatterData]);

  const showScatter =
    spaceSessionData &&
    spaceSessionData.length > 0 &&
    usageCategories &&
    usageCategories.length > 0;

  const scatterChartRef = useRef<HTMLDivElement>(null);
  const [scatterExportOpen, setScatterExportOpen] = useState(false);

  // Scatter chart key takeaways
  const scatterInsights = useMemo(() => {
    if (!filteredScatterData || filteredScatterData.length === 0) return [];
    const insights: string[] = [];

    // Median thresholds for quadrant analysis
    const medianSessions =
      filteredScatterData.reduce((s, d) => s + d.avgSessionsPerDay, 0) /
      filteredScatterData.length;
    const medianDuration =
      filteredScatterData.reduce((s, d) => s + d.avgSessionMinutes, 0) /
      filteredScatterData.length;

    // Bottom-left quadrant: low sessions AND low duration
    const lowLow = filteredScatterData.filter(
      (s) => s.avgSessionsPerDay < medianSessions && s.avgSessionMinutes < medianDuration
    );
    if (lowLow.length > 0) {
      insights.push(
        `${lowLow.length} space${lowLow.length !== 1 ? "s" : ""} ha${lowLow.length !== 1 ? "ve" : "s"} both below-average sessions and duration (potential underutilization).`
      );
    }

    // Which usage category has the most spaces
    if (categoryEvalOrder && usageCategories) {
      const catCounts = new Map<string, number>();
      for (const s of filteredScatterData) {
        const catId = classifySpace(s, categoryEvalOrder);
        catCounts.set(catId, (catCounts.get(catId) ?? 0) + 1);
      }
      let topCatId = "";
      let topCount = 0;
      for (const [id, count] of catCounts) {
        if (count > topCount) {
          topCatId = id;
          topCount = count;
        }
      }
      const topCat = usageCategories.find((c) => c.id === topCatId);
      if (topCat) {
        insights.push(
          `"${topCat.label}" is the most common category with ${topCount} space${topCount !== 1 ? "s" : ""}.`
        );
      }
    }

    // Average sessions/day
    const avgSessions = medianSessions;
    insights.push(
      `Average sessions/day across ${filteredScatterData.length} displayed spaces: ${avgSessions.toFixed(1)}.`
    );

    return insights.slice(0, 3);
  }, [filteredScatterData, categoryEvalOrder, usageCategories]);

  // CSV export for the main table
  const handleExportCSV = useCallback(() => {
    // Build header row from active (visible) columns
    const headers = activeColumns.map((col) => col.label);
    const rows = sortedMetrics.map((row) => {
      return activeColumns.map((col) => {
        switch (col.key) {
          case "rank":
            return String(sortedMetrics.indexOf(row) + 1);
          case "spaceName":
            return row.spaceName;
          case "buildingName":
            return row.buildingName ?? "";
          case "floorName":
            return row.floorName ?? "";
          case "neighborhood":
            return row.neighborhood ?? "";
          case "function":
            return formatSpaceType(row.function);
          case "capacity":
            return row.capacity != null ? String(row.capacity) : "";
          case "lastOccupied":
            return formatLastOccupied(row.lastOccupied);
          case "minutesOccupied":
            return String(Math.round(row.minutesOccupied));
          case "minutesPerDay":
            return String(Math.round(row.minutesPerDay));
          case "utilizationAvg":
            return row.utilizationAvg.toFixed(1);
          case "personHours":
            return row.personHours.toFixed(1);
          case "peakOccupancy":
            return String(row.peakOccupancy);
          case "avgOccupancy":
            return row.avgOccupancy.toFixed(1);
          case "vacancyRate":
            return row.vacancyRate.toFixed(1);
          case "category": {
            const sd = sessionLookup.get(row.spaceId);
            if (!sd || !categoryEvalOrder) return "";
            const catId = classifySpace(sd, categoryEvalOrder);
            const cat = usageCategories?.find((c) => c.id === catId);
            return cat?.label ?? "";
          }
          case "avgSessionsPerDay": {
            const sd = sessionLookup.get(row.spaceId);
            return sd ? String(Math.round(sd.avgSessionsPerDay)) : "";
          }
          case "avgSessionDuration": {
            const sd = sessionLookup.get(row.spaceId);
            return sd && sd.totalSessions > 0
              ? String(Math.round(sd.avgSessionMinutes))
              : "";
          }
          default: {
            // Session bucket columns
            if (col.key.startsWith("sessionBucket_")) {
              const idx = parseInt(col.key.replace("sessionBucket_", ""), 10);
              const sd = sessionLookup.get(row.spaceId);
              return String(sd?.bucketCounts?.[idx] ?? 0);
            }
            return "";
          }
        }
      });
    });

    const escape = (v: string) =>
      v.includes(",") || v.includes('"') || v.includes("\n")
        ? `"${v.replace(/"/g, '""')}"`
        : v;

    const csv = [
      headers.map(escape).join(","),
      ...rows.map((r) => r.map(escape).join(",")),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "space-metrics.csv";
    link.click();
    URL.revokeObjectURL(url);
  }, [activeColumns, sortedMetrics, sessionLookup, categoryEvalOrder, usageCategories]);

  return (
    <div className="space-y-3">
      {/* Scatter plot */}
      {showScatter && !loading && (
        <div ref={scatterChartRef} className="rounded-lg border bg-card p-4">
          <div className="flex items-center gap-3 mb-3 flex-wrap">
            <span className="text-sm font-medium">Space Usage Patterns</span>
            <Button
              data-export-hide
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => setScatterExportOpen(true)}
              title="Export scatter chart as PNG"
            >
              <ImageDown className="size-3.5" />
            </Button>
            <span className="text-xs text-muted-foreground">
              {filteredScatterData.length === spaceSessionData!.length
                ? `${spaceSessionData!.length} spaces`
                : `${filteredScatterData.length} of ${spaceSessionData!.length} spaces`}
            </span>
            <div data-export-hide className="flex items-center gap-2 ml-auto">
              {/* Floor multi-select */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                    {selectedFloors.size === 0
                      ? "All floors"
                      : selectedFloors.size === 1
                        ? Array.from(selectedFloors)[0]
                        : `${selectedFloors.size} floors`}
                    <ChevronDown className="size-3 opacity-50" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-60 overflow-y-auto">
                  <DropdownMenuCheckboxItem
                    checked={selectedFloors.size === 0}
                    onCheckedChange={() => setSelectedFloors(new Set())}
                    onSelect={(e) => e.preventDefault()}
                  >
                    All floors
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  {scatterFloorOptions.map((f) => (
                    <DropdownMenuCheckboxItem
                      key={f}
                      checked={selectedFloors.has(f)}
                      onCheckedChange={() => toggleSetItem(setSelectedFloors, f)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {f}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Space type multi-select */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                    {selectedSpaceTypes.size === 0
                      ? "All types"
                      : selectedSpaceTypes.size === 1
                        ? Array.from(selectedSpaceTypes)[0]
                        : `${selectedSpaceTypes.size} types`}
                    <ChevronDown className="size-3 opacity-50" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-60 overflow-y-auto">
                  <DropdownMenuCheckboxItem
                    checked={selectedSpaceTypes.size === 0}
                    onCheckedChange={() => setSelectedSpaceTypes(new Set())}
                    onSelect={(e) => e.preventDefault()}
                  >
                    All types
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  {scatterSpaceTypeOptions.map((t) => (
                    <DropdownMenuCheckboxItem
                      key={t}
                      checked={selectedSpaceTypes.has(t)}
                      onCheckedChange={() => toggleSetItem(setSelectedSpaceTypes, t)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {t}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Category multi-select */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="h-7 text-xs gap-1">
                    {selectedCategories.size === 0
                      ? "All categories"
                      : selectedCategories.size === 1
                        ? usageCategories?.find((c) => selectedCategories.has(c.id))?.label ?? "1 category"
                        : `${selectedCategories.size} categories`}
                    <ChevronDown className="size-3 opacity-50" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-60 overflow-y-auto">
                  <DropdownMenuCheckboxItem
                    checked={selectedCategories.size === 0}
                    onCheckedChange={() => setSelectedCategories(new Set())}
                    onSelect={(e) => e.preventDefault()}
                  >
                    All categories
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  {(usageCategories ?? []).map((cat) => (
                    <DropdownMenuCheckboxItem
                      key={cat.id}
                      checked={selectedCategories.has(cat.id)}
                      onCheckedChange={() => toggleSetItem(setSelectedCategories, cat.id)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="inline-block size-2 rounded-full"
                          style={{ backgroundColor: cat.color }}
                        />
                        {cat.label}
                      </span>
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={360}>
            <ScatterChart margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
              <ScatterXAxis
                type="number"
                dataKey="x"
                name="Avg Sessions/Day"
                fontSize={12}
                domain={[0, scatterAxisMax.spd]}
                label={{
                  value: "Avg Sessions / Day",
                  position: "insideBottom",
                  offset: -5,
                  style: { fontSize: 11, fill: "#9AA5B4" },
                }}
              />
              <ScatterYAxis
                type="number"
                dataKey="y"
                name="Avg Duration (min)"
                fontSize={12}
                domain={[0, scatterAxisMax.dur]}
                label={{
                  value: "Avg Duration (minutes)",
                  angle: -90,
                  position: "insideLeft",
                  style: { fontSize: 11, fill: "#9AA5B4" },
                }}
              />
              <ZAxis type="number" dataKey="z" range={[30, 300]} />
              <ScatterTooltip content={<ScatterTooltipContent />} />
              <ScatterLegend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
              {scatterCategoryList.map((cat) => {
                const data = scatterDataByCategory.get(cat.label) ?? [];
                return (
                  <Scatter
                    key={cat.id}
                    name={cat.label}
                    data={data}
                    fill={cat.color}
                    fillOpacity={0.8}
                    cursor="pointer"
                    onClick={(point: Record<string, unknown>) => {
                      if (point.spaceId && point.spaceName) {
                        onRowClick?.(
                          point.spaceId as string,
                          point.spaceName as string
                        );
                      }
                    }}
                  />
                );
              })}
            </ScatterChart>
          </ResponsiveContainer>
          <ChartInsights insights={scatterInsights} />
        </div>
      )}

      {/* Table row color legend - Usage Categories */}
      {usageCategories && usageCategories.length > 0 && (
        <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
          <span className="font-medium text-foreground">Row color: Usage Category</span>
          {usageCategories.map((cat) => (
            <div key={cat.id} className="flex items-center gap-1.5">
              <div
                className="size-3 rounded-sm"
                style={{ backgroundColor: cat.color }}
              />
              <span>{cat.label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex items-center gap-2">
        {/* Columns dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Columns3 className="size-3.5" />
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel>Toggle columns</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {allColumnsWithSessions.map((col) => (
              <DropdownMenuCheckboxItem
                key={col.key}
                checked={visibleColumns.has(col.key)}
                disabled={col.frozen}
                onCheckedChange={() => toggleColumnVisibility(col.key)}
                onSelect={(e) => e.preventDefault()}
              >
                {col.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* CSV Export */}
        <Button variant="outline" size="sm" onClick={handleExportCSV}>
          <Download className="size-3.5" />
          Export CSV
        </Button>

        {/* Reset */}
        <Button variant="ghost" size="sm" onClick={resetColumns}>
          <RotateCcw className="size-3.5" />
          Reset
        </Button>

        {/* Selected count */}
        {selectedCount > 0 && (
          <span className="text-sm text-muted-foreground ml-2">
            {selectedCount} selected
          </span>
        )}
      </div>

      {/* Table with sticky headers and frozen columns */}
      <div className="rounded-md border max-h-[70vh] overflow-auto relative">
        <Table>
          <TableHeader className="sticky top-0 z-10 bg-card">
            <TableRow>
              {/* Checkbox header */}
              <TableHead
                className="sticky left-0 top-0 z-20 bg-card"
                style={{ width: CHECKBOX_COL_W, minWidth: CHECKBOX_COL_W }}
              >
                <Checkbox
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={toggleSelectAll}
                  aria-label="Select all"
                />
              </TableHead>

              {activeColumns.map((col) => {
                const isFrozen = col.frozen;
                const isLastFrozen = col.key === "spaceName";

                return (
                  <TableHead
                    key={col.key}
                    className={cn(
                      "select-none whitespace-nowrap",
                      col.key !== "rank" && "cursor-pointer hover:bg-muted/50",
                      col.align === "right" && "text-right",
                      isFrozen && "sticky z-20 bg-card",
                      isLastFrozen && "border-r border-border/50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.1)]"
                    )}
                    style={
                      isFrozen
                        ? {
                            left: frozenLeftOffset(col),
                            width: frozenWidth(col),
                            minWidth: frozenWidth(col),
                          }
                        : undefined
                    }
                    onClick={() => handleSort(col.key)}
                  >
                    {isFrozen ? (
                      // Frozen columns: just sort indicator
                      <div
                        className={cn(
                          "flex items-center gap-1",
                          col.align === "right" && "justify-end"
                        )}
                      >
                        {col.label}
                        {sort.key === col.key &&
                          (sort.direction === "asc" ? (
                            <ArrowUp className="size-3" />
                          ) : (
                            <ArrowDown className="size-3" />
                          ))}
                      </div>
                    ) : (
                      // Non-frozen columns: sort indicator + reorder dropdown
                      <div className="flex items-center gap-1">
                        <div
                          className={cn(
                            "flex items-center gap-1 flex-1",
                            col.align === "right" && "justify-end"
                          )}
                        >
                          {col.label}
                          {sort.key === col.key &&
                            (sort.direction === "asc" ? (
                              <ArrowUp className="size-3" />
                            ) : (
                              <ArrowDown className="size-3" />
                            ))}
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            asChild
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button className="inline-flex items-center justify-center size-5 rounded hover:bg-muted/80 text-muted-foreground opacity-0 group-hover/header:opacity-100 hover:!opacity-100 focus:opacity-100 transition-opacity">
                              <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
                                <circle cx="5" cy="2" r="1.2" />
                                <circle cx="5" cy="5" r="1.2" />
                                <circle cx="5" cy="8" r="1.2" />
                              </svg>
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start">
                            <DropdownMenuItem
                              disabled={columnOrder.indexOf(col.key) === 0}
                              onClick={() => moveColumn(col.key, "left")}
                            >
                              <ChevronLeft className="size-3.5" />
                              Move Left
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={
                                columnOrder.indexOf(col.key) ===
                                columnOrder.length - 1
                              }
                              onClick={() => moveColumn(col.key, "right")}
                            >
                              <ChevronRight className="size-3.5" />
                              Move Right
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <SkeletonRows colCount={activeColumns.length} />
            ) : sortedMetrics.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={activeColumns.length + 1}
                  className="h-24 text-center text-muted-foreground"
                >
                  No data available for the selected filters.
                </TableCell>
              </TableRow>
            ) : (
              sortedMetrics.map((row, index) => {
                const category = getSpaceCategory(row.spaceId);
                const categoryColor = category?.color ?? "#9CA3AF";
                const isSelected = selectedRows.has(row.spaceId);

                return (
                  <TableRow
                    key={row.spaceId}
                    className={cn(
                      "cursor-pointer transition-colors",
                      highlightedRowId === row.spaceId && "bg-muted",
                      isSelected && "bg-primary/5"
                    )}
                    onClick={() => {
                      setHighlightedRowId(
                        highlightedRowId === row.spaceId
                          ? null
                          : row.spaceId
                      );
                      onRowClick?.(row.spaceId, row.spaceName);
                    }}
                  >
                    {/* Checkbox cell */}
                    <TableCell
                      className="sticky left-0 z-[5] bg-card"
                      style={{
                        width: CHECKBOX_COL_W,
                        minWidth: CHECKBOX_COL_W,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleSelectRow(row.spaceId)}
                        aria-label={`Select ${row.spaceName}`}
                      />
                    </TableCell>

                    {activeColumns.map((col) => {
                      const isFrozen = col.frozen;
                      const isLastFrozen = col.key === "spaceName";
                      const isRank = col.key === "rank";

                      return (
                        <TableCell
                          key={col.key}
                          className={cn(
                            col.align === "right" && "text-right",
                            isFrozen && "sticky z-[5] bg-card",
                            isLastFrozen && "border-r border-border/50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.1)]",
                            isRank && "relative pl-4",
                            isSelected && isFrozen && "bg-primary/5"
                          )}
                          style={
                            isFrozen
                              ? {
                                  left: frozenLeftOffset(col),
                                  width: frozenWidth(col),
                                  minWidth: frozenWidth(col),
                                }
                              : undefined
                          }
                        >
                          {isRank && (
                            <div
                              className="absolute left-0 top-0 bottom-0 w-1 rounded-r"
                              style={{
                                backgroundColor: categoryColor,
                              }}
                            />
                          )}
                          {col.render(row, index)}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* Row count */}
      {!loading && sortedMetrics.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Showing {sortedMetrics.length} space
          {sortedMetrics.length !== 1 ? "s" : ""}
        </p>
      )}

      <ExportPngDialog
        open={scatterExportOpen}
        onOpenChange={setScatterExportOpen}
        containerRef={scatterChartRef}
        filename="scatter-sessions-vs-duration"
      />
    </div>
  );
}
