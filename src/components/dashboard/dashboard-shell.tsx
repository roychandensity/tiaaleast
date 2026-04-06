"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { FilterBar } from "@/components/dashboard/filter-bar";
import { ExportButtons } from "@/components/dashboard/export-buttons";
import dynamic from "next/dynamic";
import { Suspense } from "react";

// Helper function to format space types
function formatSpaceType(type: string): string {
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Loading skeleton component (must be defined before dynamic imports)
function LoadingSkeleton() {
  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      <div className="rounded-lg border bg-card p-6">
        <div className="h-6 w-48 bg-muted rounded animate-pulse mb-4" />
        <div className="h-[300px] bg-muted rounded animate-pulse" />
      </div>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="rounded-lg border border-l-4 bg-card p-4" style={{ borderLeftColor: "#e5e7eb" }}>
          <div className="flex items-center gap-4">
            <div className="h-10 w-16 bg-muted rounded animate-pulse" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-32 bg-muted rounded animate-pulse" />
              <div className="h-3 w-48 bg-muted rounded animate-pulse" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// Lazy load heavy chart components
const SpaceDetailDialog = dynamic(
  () => import("@/components/dashboard/space-detail-dialog").then((mod) => mod.SpaceDetailDialog),
  { ssr: false }
);

const UsageSummary = dynamic(
  () => import("@/components/dashboard/usage-summary").then((mod) => ({ default: mod.UsageSummary })),
  { loading: LoadingSkeleton, ssr: false }
);

const SummaryTiles = dynamic(
  () => import("@/components/dashboard/summary-tiles").then((mod) => ({ default: mod.SummaryTiles })),
  { loading: LoadingSkeleton, ssr: false }
);

const RankedTable = dynamic(
  () => import("@/components/dashboard/ranked-table").then((mod) => ({ default: mod.RankedTable })),
  { loading: LoadingSkeleton, ssr: false }
);

const MeetingRoomOccupancy = dynamic(
  () => import("@/components/dashboard/meeting-room-occupancy").then((mod) => ({ default: mod.MeetingRoomOccupancy })),
  { loading: LoadingSkeleton, ssr: false }
);

const SpaceFinder = dynamic(
  () => import("@/components/dashboard/space-finder").then((mod) => ({ default: mod.SpaceFinder })),
  { loading: LoadingSkeleton, ssr: false }
);

const LeastOccupied = dynamic(
  () => import("@/components/dashboard/least-occupied").then((mod) => ({ default: mod.LeastOccupied })),
  { loading: LoadingSkeleton, ssr: false }
);

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Search } from "lucide-react";
import type {
  Space,
  DashboardMetrics,
  Filters,
  SpacesResponse,
  MetricsResponse,
  RawSession,
  SpaceSessionData,
  SessionsResponse,
  UsageCategory,
} from "@/types/dashboard";

// ---------------------------------------------------------------------------
// Usage categories
// ---------------------------------------------------------------------------

const CATEGORY_EVAL_ORDER: UsageCategory[] = [
  { id: "unused", label: "Unused", color: "#EA2161", description: "Essentially empty spaces", minSessionsPerDay: 0, maxSessionsPerDay: 0, minDuration: null, maxDuration: null },
  { id: "heavy", label: "Heavy Use", color: "#041459", description: "Frequently used with long sessions", minSessionsPerDay: 3, maxSessionsPerDay: null, minDuration: 20, maxDuration: null },
  { id: "deep", label: "Deep Use", color: "#305AF3", description: "Infrequent but meaningful use", minSessionsPerDay: 1, maxSessionsPerDay: 2, minDuration: 20, maxDuration: null },
  { id: "short_visits", label: "Short Visits", color: "#7B9EFF", description: "High turnover, brief use", minSessionsPerDay: 2, maxSessionsPerDay: null, minDuration: null, maxDuration: 15 },
  { id: "moderate", label: "Moderate Use", color: "#00AD97", description: "Standard usage patterns", minSessionsPerDay: null, maxSessionsPerDay: null, minDuration: 10, maxDuration: 20 },
  { id: "light", label: "Light Use", color: "#00D4B8", description: "Underutilized or very short visits", minSessionsPerDay: null, maxSessionsPerDay: null, minDuration: null, maxDuration: null },
];

const DEFAULT_USAGE_CATEGORIES: UsageCategory[] = [
  CATEGORY_EVAL_ORDER.find((c) => c.id === "unused")!,
  CATEGORY_EVAL_ORDER.find((c) => c.id === "light")!,
  CATEGORY_EVAL_ORDER.find((c) => c.id === "short_visits")!,
  CATEGORY_EVAL_ORDER.find((c) => c.id === "moderate")!,
  CATEGORY_EVAL_ORDER.find((c) => c.id === "deep")!,
  CATEGORY_EVAL_ORDER.find((c) => c.id === "heavy")!,
];

// ---------------------------------------------------------------------------
// Session cleaning
// ---------------------------------------------------------------------------

function cleanSessions(
  raw: RawSession[],
  minDurationSec: number,
  mergeGapSec: number
): RawSession[] {
  const filtered = raw.filter((s) => {
    const dur = (new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 1000;
    return dur >= minDurationSec;
  });
  if (filtered.length === 0) return [];

  filtered.sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const merged: RawSession[] = [{ ...filtered[0] }];
  for (let i = 1; i < filtered.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = filtered[i];
    const prevEnd = new Date(prev.end_time).getTime();
    const currStart = new Date(curr.start_time).getTime();

    if ((currStart - prevEnd) / 1000 < mergeGapSec) {
      const currEnd = new Date(curr.end_time).getTime();
      if (currEnd > prevEnd) prev.end_time = curr.end_time;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Default filters
// ---------------------------------------------------------------------------

function getDefaultFilters(): Filters {
  const now = new Date();
  const endDate = now.toISOString().split("T")[0];
  const startDate = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];

  return {
    startDate,
    endDate,
    operatingHours: { days: [1, 2, 3, 4, 5], startHour: "08:00", endHour: "18:00" },
    buildings: [],
    floor: null,
    neighborhood: null,
    spaceTypes: [],
    functions: [],
    sortMetric: "minutesOccupied",
    minMinutesPerDay: null,
  };
}

// ---------------------------------------------------------------------------
// Tabs that require session data
// ---------------------------------------------------------------------------
const TABS_NEEDING_SESSIONS = new Set(["summary", "space-types", "finder", "least-occupied"]);

// ===========================================================================
// Component
// ===========================================================================

export function DashboardShell() {
  const dashboardRef = useRef<HTMLDivElement>(null);

  // --- Data state ---
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [metrics, setMetrics] = useState<DashboardMetrics[]>([]);
  const [buildings, setBuildings] = useState<string[]>([]);
  const [floors, setFloors] = useState<string[]>([]);
  const [neighborhoods, setNeighborhoods] = useState<string[]>([]);
  const [spaceTypes, setSpaceTypes] = useState<string[]>([]);
  const [spaceFunctions, setSpaceFunctions] = useState<string[]>([]);

  // --- Session data (loaded on demand) ---
  const [sessionMap, setSessionMap] = useState<Record<string, RawSession[]>>({});
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);

  // --- Session cleaning thresholds ---
  const [minSessionSeconds, setMinSessionSeconds] = useState(60);
  const [mergeGapSeconds, setMergeGapSeconds] = useState(300);
  const [sessionBucketMaxes] = useState<number[]>([5, 10, 15, 30, 60]);

  // --- Usage categories ---
  const [usageCategories, setUsageCategories] = useState<UsageCategory[]>(DEFAULT_USAGE_CATEGORIES);
  const categoryEvalOrder = useMemo(() => {
    const priority: Record<string, number> = { unused: 0, heavy: 1, deep: 2, moderate: 3, short_visits: 4, light: 5 };
    return [...usageCategories].sort((a, b) => (priority[a.id] ?? 99) - (priority[b.id] ?? 99));
  }, [usageCategories]);

  // --- Loading state ---
  const [spacesLoading, setSpacesLoading] = useState(true);
  const [metricsLoading, setMetricsLoading] = useState(false);

  // --- Filters ---
  const [filters, setFilters] = useState<Filters>(getDefaultFilters);

  // --- Active tab (default to table — it needs no sessions) ---
  const [activeTab, setActiveTab] = useState("table");

  // --- Table search ---
  const [tableSearchQuery, setTableSearchQuery] = useState("");

  // --- Space detail dialog ---
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [selectedSpaceName, setSelectedSpaceName] = useState<string | null>(null);

  // --- Refs ---
  const hasInitialized = useRef(false);
  const metricsAbortRef = useRef<AbortController | null>(null);
  const sessionsAbortRef = useRef<AbortController | null>(null);
  // Track which filter snapshot sessions were loaded for
  const sessionsFilterKeyRef = useRef<string>("");

  // =========================================================================
  // Derived: filter key (stable string for dependency tracking)
  // =========================================================================
  const filterKey = useMemo(() => {
    return [
      filters.startDate,
      filters.endDate,
      filters.floor ?? "",
      filters.neighborhood ?? "",
      filters.spaceTypes.join(","),
      filters.functions.join(","),
      filters.operatingHours.days.join(","),
      filters.operatingHours.startHour,
      filters.operatingHours.endHour,
    ].join("|");
  }, [filters.startDate, filters.endDate, filters.floor, filters.neighborhood,
      filters.spaceTypes, filters.functions,
      filters.operatingHours.days, filters.operatingHours.startHour, filters.operatingHours.endHour]);

  // =========================================================================
  // Helper: get filtered spaces
  // =========================================================================
  const filteredSpaces = useMemo(() => {
    let result = spaces;
    if (filters.floor) {
      result = result.filter((s) => s.floorName === filters.floor);
    }
    if (filters.neighborhood) {
      result = result.filter((s) => s.neighborhood === filters.neighborhood);
    }
    if (filters.spaceTypes.length > 0 && filters.spaceTypes.length < spaceTypes.length) {
      result = result.filter((s) => {
        const st = s.label || (s.function ? formatSpaceType(s.function) : null);
        return st !== null && filters.spaceTypes.includes(st);
      });
    }
    if (filters.functions.length > 0) {
      // Filter out any invalid/stale function values, then apply
      const validFns = filters.functions.filter((f) => spaceFunctions.includes(f));
      if (validFns.length > 0 && validFns.length < spaceFunctions.length) {
        result = result.filter((s) => s.function !== null && validFns.includes(s.function));
      }
    }
    return result;
  }, [spaces, filters.floor, filters.neighborhood, filters.spaceTypes, filters.functions, spaceTypes.length, spaceFunctions.length]);

  // =========================================================================
  // 1) Fetch spaces (on mount + building change)
  // =========================================================================
  useEffect(() => {
    let cancelled = false;

    async function fetchSpaces() {
      setSpacesLoading(true);
      try {
        const params = new URLSearchParams();
        if (filters.buildings.length > 0) {
          params.set("buildings", filters.buildings.join(","));
        }
        const url = `/api/spaces${params.toString() ? `?${params}` : ""}`;
        const res = await fetch(url);
        if (!res.ok || cancelled) return;
        const data: SpacesResponse = await res.json();
        if (cancelled) return;

        // Auto-select first building on first load
        if (!hasInitialized.current && filters.buildings.length === 0 && data.buildings.length > 0) {
          hasInitialized.current = true;
          setBuildings(data.buildings);
          setFilters((prev) => ({ ...prev, buildings: [data.buildings[0]] }));
          return; // Re-triggers this effect
        }

        hasInitialized.current = true;
        setSpaces(data.spaces);
        setBuildings(data.buildings);
        setFloors(data.floors);
        setNeighborhoods(data.neighborhoods);
        setSpaceTypes(data.spaceTypes);
        setSpaceFunctions(data.functions);
      } catch (err) {
        if (!cancelled) console.error("Error fetching spaces:", err);
      } finally {
        if (!cancelled) setSpacesLoading(false);
      }
    }

    fetchSpaces();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.buildings.join(",")]);

  // =========================================================================
  // 2) Fetch metrics (debounced, with abort)
  // =========================================================================
  useEffect(() => {
    if (spacesLoading || spaces.length === 0) return;
    if (!filters.startDate || !filters.endDate) return;
    if (filters.startDate > filters.endDate) return;

    metricsAbortRef.current?.abort();
    const ac = new AbortController();
    metricsAbortRef.current = ac;

    // Invalidate sessions when filters change
    setSessionsLoaded(false);
    sessionsFilterKeyRef.current = "";

    const timer = setTimeout(async () => {
      if (ac.signal.aborted) return;

      setMetricsLoading(true);
      try {
        const res = await fetch("/api/metrics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startDate: filters.startDate,
            endDate: filters.endDate,
            spaces: filteredSpaces,
            operatingHours: {
              days: filters.operatingHours.days,
              start_hour: filters.operatingHours.startHour,
              end_hour: filters.operatingHours.endHour,
            },
          }),
          signal: ac.signal,
        });
        if (ac.signal.aborted) return;
        if (!res.ok) throw new Error(`Metrics failed: ${res.status}`);
        const data: MetricsResponse = await res.json();
        if (ac.signal.aborted) return;
        setMetrics(data.metrics);
      } catch (err) {
        if (ac.signal.aborted) return;
        console.error("Error fetching metrics:", err);
        setMetrics([]);
      } finally {
        if (!ac.signal.aborted) setMetricsLoading(false);
      }
    }, 300);

    return () => { clearTimeout(timer); ac.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spacesLoading, filteredSpaces, filters.startDate, filters.endDate, filterKey]);

  // =========================================================================
  // 3) Fetch sessions — ON DEMAND only
  // =========================================================================
  const fetchSessions = useCallback(async () => {
    if (filteredSpaces.length === 0) return;
    if (sessionsLoaded && sessionsFilterKeyRef.current === filterKey) return; // already loaded for current filters
    if (sessionsLoading) return; // already in progress

    sessionsAbortRef.current?.abort();
    const ac = new AbortController();
    sessionsAbortRef.current = ac;

    setSessionsLoading(true);
    try {
      const spaceIds = filteredSpaces.map((s) => s.id);
      const res = await fetch("/api/sessions", {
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
        signal: ac.signal,
      });
      if (ac.signal.aborted) return;
      if (!res.ok) throw new Error(`Sessions failed: ${res.status}`);
      const data: SessionsResponse = await res.json();
      if (ac.signal.aborted) return;
      setSessionMap(data.sessions);
      setSessionsLoaded(true);
      sessionsFilterKeyRef.current = filterKey;
    } catch (err) {
      if (ac.signal.aborted) return;
      console.error("Error fetching sessions:", err);
    } finally {
      if (!ac.signal.aborted) setSessionsLoading(false);
    }
  }, [filteredSpaces, filters.startDate, filters.endDate, filters.operatingHours, filterKey, sessionsLoaded, sessionsLoading]);

  const dateRangeDays = useMemo(() => {
    if (!filters.startDate || !filters.endDate) return 0;
    return Math.ceil((new Date(filters.endDate).getTime() - new Date(filters.startDate).getTime()) / 86400000);
  }, [filters.startDate, filters.endDate]);

  // Auto-trigger session fetch once metrics are loaded — for ALL tabs
  useEffect(() => {
    if (!sessionsLoaded && !sessionsLoading && !metricsLoading && metrics.length > 0) {
      fetchSessions();
    }
  }, [activeTab, sessionsLoaded, sessionsLoading, metricsLoading, metrics.length, fetchSessions, dateRangeDays]);

  // =========================================================================
  // Derived data
  // =========================================================================

  const filteredMetrics = useMemo(
    () => metrics.filter((m) => filters.minMinutesPerDay == null || m.minutesPerDay >= filters.minMinutesPerDay),
    [metrics, filters.minMinutesPerDay]
  );

  const tableFilteredMetrics = useMemo(
    () => filteredMetrics.filter((m) =>
      tableSearchQuery === "" || m.spaceName.toLowerCase().includes(tableSearchQuery.toLowerCase())
    ),
    [filteredMetrics, tableSearchQuery]
  );

  const operatingDayCount = useMemo(() => {
    const days = filters.operatingHours.days;
    const start = new Date(filters.startDate);
    const end = new Date(filters.endDate);
    let count = 0;
    const current = new Date(start);
    while (current <= end) {
      if (days.includes(current.getDay())) count++;
      current.setDate(current.getDate() + 1);
    }
    return Math.max(1, count);
  }, [filters.startDate, filters.endDate, filters.operatingHours.days]);

  // Compute spaceSessionData — works with or without sessions
  const spaceSessionData: SpaceSessionData[] = useMemo(() => {
    const boundaries = [0, ...sessionBucketMaxes, Infinity];

    return filteredMetrics.map((m) => {
      const rawSessions = sessionMap[m.spaceId] ?? [];
      const hasRealSessions = rawSessions.length > 0;

      // Clean sessions if we have them
      const sessions = hasRealSessions
        ? cleanSessions(rawSessions, minSessionSeconds, mergeGapSeconds)
        : [];

      let totalSessions: number;
      let avgSessionMinutes: number;
      let avgSessionsPerDay: number;
      let bucketCounts: number[];

      if (hasRealSessions) {
        // Real session data available
        const durations = sessions.map((s) => {
          const start = new Date(s.start_time).getTime();
          const end = new Date(s.end_time).getTime();
          return Math.max(0, (end - start) / 60_000);
        });
        totalSessions = durations.length;
        avgSessionMinutes = totalSessions > 0 ? durations.reduce((sum, d) => sum + d, 0) / totalSessions : 0;
        avgSessionsPerDay = totalSessions / operatingDayCount;

        bucketCounts = new Array(boundaries.length - 1).fill(0);
        for (const d of durations) {
          for (let i = 0; i < boundaries.length - 1; i++) {
            if (d >= boundaries[i] && d < boundaries[i + 1]) { bucketCounts[i]++; break; }
          }
        }
      } else {
        // Estimate from metrics (entrances ≈ session count)
        totalSessions = m.entrances || 0;
        avgSessionsPerDay = totalSessions / operatingDayCount;
        avgSessionMinutes = totalSessions > 0 ? m.minutesOccupied / totalSessions : 0;
        bucketCounts = new Array(boundaries.length - 1).fill(0);
      }

      const avgOccWhenOccupied = m.utilizationAvg > 0
        ? (m.avgOccupancy * 100) / m.utilizationAvg
        : 0;

      return {
        spaceId: m.spaceId,
        spaceName: m.spaceName,
        buildingName: m.buildingName,
        floorName: m.floorName,
        neighborhood: m.neighborhood,
        function: m.function,
        label: m.label,
        capacity: m.capacity,
        avgOccupancy: Math.round(avgOccWhenOccupied * 10) / 10,
        peakOccupancy: m.peakOccupancy,
        utilizationAvg: m.utilizationAvg,
        sessions,
        totalSessions,
        avgSessionMinutes,
        avgSessionsPerDay,
        bucketCounts,
      };
    });
  }, [filteredMetrics, sessionMap, sessionBucketMaxes, operatingDayCount, minSessionSeconds, mergeGapSeconds]);

  // =========================================================================
  // Handlers
  // =========================================================================

  const handleFilterChange = useCallback((partial: Partial<Filters>) => {
    setFilters((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleRowClick = useCallback((spaceId: string, spaceName: string) => {
    setSelectedSpaceId(spaceId);
    setSelectedSpaceName(spaceName);
    setDetailDialogOpen(true);
  }, []);

  // =========================================================================
  // Render
  // =========================================================================

  const needsSessions = TABS_NEEDING_SESSIONS.has(activeTab);
  const sessionsBanner = needsSessions && !sessionsLoaded && !sessionsLoading && metrics.length > 0;

  return (
    <div ref={dashboardRef} className="flex flex-col gap-4 p-6">
      {/* Loading bar */}
      {metricsLoading && (
        <div className="fixed top-0 left-0 right-0 z-50">
          <div className="h-1 bg-primary/20">
            <div className="h-full bg-primary animate-pulse" style={{ width: "60%" }} />
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-lg border bg-card p-4 shadow-sm">
        <FilterBar
          filters={filters}
          onFilterChange={handleFilterChange}
          buildings={buildings}
          floors={floors}
          neighborhoods={neighborhoods}
          spaceTypes={spaceTypes}
          functions={spaceFunctions}
          activeTab={activeTab}
        />
      </div>

      {/* Sessions loading banner */}
      {sessionsLoading && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-800">
          Loading session data in background... Dashboard is usable — session-dependent insights will appear when ready.
        </div>
      )}

      {/* Sessions not loaded banner — only show if tab needs sessions and they haven't started loading */}
      {sessionsBanner && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 flex items-center gap-3">
          <span>
            Data shown uses metric-based estimates.
            {dateRangeDays > 60
              ? ` Session data for ${dateRangeDays} days (~${Math.ceil(dateRangeDays / 58)} chunks) may take 30-60s.`
              : " Click to load detailed session data."}
          </span>
          <Button size="sm" variant="outline" className="h-6 text-xs shrink-0" onClick={fetchSessions}>
            Load Session Data
          </Button>
        </div>
      )}

      {/* Session cleaning controls */}
      {sessionsLoaded && (
        <div className="flex items-center gap-4 text-sm">
          <span className="text-muted-foreground whitespace-nowrap">Session cleaning:</span>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Drop under</span>
            <Input
              type="number"
              value={minSessionSeconds}
              onChange={(e) => setMinSessionSeconds(Math.max(0, Number(e.target.value)))}
              className="h-7 w-16 px-2 text-xs text-center"
              min={0}
              step={10}
            />
            <span className="text-xs text-muted-foreground">seconds</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Merge within</span>
            <Input
              type="number"
              value={mergeGapSeconds}
              onChange={(e) => setMergeGapSeconds(Math.max(0, Number(e.target.value)))}
              className="h-7 w-16 px-2 text-xs text-center"
              min={0}
              step={30}
            />
            <span className="text-xs text-muted-foreground">seconds</span>
          </div>
        </div>
      )}

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="table">Table</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="space-types">Space Types</TabsTrigger>
          <TabsTrigger value="finder">Space Finder</TabsTrigger>
          <TabsTrigger value="least-occupied">Least Occupied</TabsTrigger>
        </TabsList>

        {/* TABLE — metrics only, no sessions needed */}
        <TabsContent value="table">
          <div className="mb-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search spaces by name..."
                value={tableSearchQuery}
                onChange={(e) => setTableSearchQuery(e.target.value)}
                className="pl-9 h-9"
              />
            </div>
          </div>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              {!spacesLoading && !metricsLoading && (
                <span className="text-sm text-muted-foreground">
                  {tableFilteredMetrics.length} space{tableFilteredMetrics.length !== 1 ? "s" : ""}
                  {tableSearchQuery && ` (filtered from ${filteredMetrics.length})`}
                </span>
              )}
            </div>
            <ExportButtons metrics={tableFilteredMetrics} dashboardRef={dashboardRef} />
          </div>
          <Suspense fallback={<LoadingSkeleton />}>
            <RankedTable
              metrics={tableFilteredMetrics}
              sortMetric={filters.sortMetric}
              loading={spacesLoading || metricsLoading}
              onRowClick={handleRowClick}
              spaceSessionData={spaceSessionData}
              sessionBucketMaxes={sessionBucketMaxes}
              usageCategories={usageCategories}
              categoryEvalOrder={categoryEvalOrder}
            />
          </Suspense>
        </TabsContent>

        {/* SUMMARY — works with estimates, enriched when sessions load */}
        <TabsContent value="summary">
          <Suspense fallback={<LoadingSkeleton />}>
            <UsageSummary
              spaceSessionData={spaceSessionData}
              usageCategories={usageCategories}
              categoryEvalOrder={categoryEvalOrder}
              onUsageCategoriesChange={setUsageCategories}
              presetCategories={CATEGORY_EVAL_ORDER}
              loading={spacesLoading || metricsLoading}
              onSpaceClick={handleRowClick}
            />
          </Suspense>
          <Suspense fallback={<LoadingSkeleton />}>
            <MeetingRoomOccupancy
              spaceSessionData={spaceSessionData}
              filters={{
                startDate: filters.startDate,
                endDate: filters.endDate,
                operatingHours: filters.operatingHours,
              }}
              loading={spacesLoading || metricsLoading}
            />
          </Suspense>
        </TabsContent>

        {/* SPACE TYPES */}
        <TabsContent value="space-types">
          <Suspense fallback={<LoadingSkeleton />}>
            <UsageSummary
              spaceSessionData={spaceSessionData}
              usageCategories={usageCategories}
              categoryEvalOrder={categoryEvalOrder}
              onUsageCategoriesChange={setUsageCategories}
              presetCategories={CATEGORY_EVAL_ORDER}
              loading={spacesLoading || metricsLoading}
              onSpaceClick={handleRowClick}
              viewMode="space-type-distribution"
            />
          </Suspense>
        </TabsContent>

        {/* FINDER */}
        <TabsContent value="finder">
          <Suspense fallback={<LoadingSkeleton />}>
            <SpaceFinder
              spaceSessionData={spaceSessionData}
              usageCategories={usageCategories}
              categoryEvalOrder={categoryEvalOrder}
              loading={spacesLoading || metricsLoading}
              onSpaceClick={handleRowClick}
            />
          </Suspense>
        </TabsContent>

        {/* LEAST OCCUPIED */}
        <TabsContent value="least-occupied">
          <Suspense fallback={<LoadingSkeleton />}>
            <LeastOccupied
              spaceSessionData={spaceSessionData}
              filteredMetrics={filteredMetrics}
              operatingDayCount={operatingDayCount}
              loading={spacesLoading || metricsLoading}
              onSpaceClick={handleRowClick}
            />
          </Suspense>
        </TabsContent>
      </Tabs>

      {/* Space detail dialog */}
      <SpaceDetailDialog
        open={detailDialogOpen}
        onOpenChange={setDetailDialogOpen}
        spaceId={selectedSpaceId}
        spaceName={selectedSpaceName}
        startDate={filters.startDate}
        endDate={filters.endDate}
        operatingHours={filters.operatingHours}
        spaceSessionData={spaceSessionData}
        sessionBucketMaxes={sessionBucketMaxes}
      />
    </div>
  );
}
