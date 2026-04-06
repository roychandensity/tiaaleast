"use client";

import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, Image, Download, AlertTriangle, RotateCcw, ArrowUp, ArrowDown } from "lucide-react";
import { cn } from "@/lib/utils";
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
import type { SpaceSessionData, UsageCategory } from "@/types/dashboard";
import { ChartInsights } from "./chart-insights";
import { ExportPngDialog } from "./export-png-dialog";
import { downloadFile } from "./export-utils";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface UsageSummaryProps {
  spaceSessionData: SpaceSessionData[];
  usageCategories: UsageCategory[];
  categoryEvalOrder: UsageCategory[];
  onUsageCategoriesChange: (categories: UsageCategory[]) => void;
  presetCategories: UsageCategory[];
  loading: boolean;
  onSpaceClick?: (spaceId: string, spaceName: string) => void;
  viewMode?: "default" | "space-type-distribution";
}

// ---------------------------------------------------------------------------
// Space-type colors (distinct, no grays)
// ---------------------------------------------------------------------------

const FUNCTION_COLORS: Record<string, string> = {
  "Cafe": "#F59E0B",
  "Conference Room": "#533AFD",
  "Enclosed Workspace": "#6366F1",
  "Event Space": "#EC4899",
  "Focus Room": "#8B5CF6",
  "Gym": "#F97316",
  "Huddle Room": "#A855F7",
  "Kitchen": "#14B8A6",
  "Library": "#7C3AED",
  "Lounge": "#D946EF",
  "Meeting Room": "#0EA5E9",
  "Open Collaboration Space": "#10B981",
  "Phone Booth": "#FF6118",
  "Training Room": "#06B6D4",
  "Utility Room": "#EF4444",
  "Board Room": "#84CC16",
  "Desk": "#22D3EE",
  "Other": "#94A3B8",
};

const FUNCTION_COLOR_FALLBACKS = [
  "#533AFD", "#0EA5E9", "#10B981", "#F59E0B", "#EC4899",
  "#6366F1", "#14B8A6", "#F97316", "#D946EF", "#FF6118",
  "#7C3AED", "#A855F7", "#84CC16", "#22D3EE", "#EF4444",
];

function getFunctionColor(type: string, index: number): string {
  return FUNCTION_COLORS[type] ?? FUNCTION_COLOR_FALLBACKS[index % FUNCTION_COLOR_FALLBACKS.length];
}

const LABEL_TEXT_COLORS: Record<string, string> = {
  "#533AFD": "#fff", "#FF6118": "#fff", "#0EA5E9": "#fff",
  "#EC4899": "#fff", "#8B5CF6": "#fff", "#06B6D4": "#fff",
  "#14B8A6": "#fff", "#F59E0B": "#fff", "#6366F1": "#fff",
  "#F97316": "#fff", "#A855F7": "#fff", "#7C3AED": "#fff",
  "#D946EF": "#fff", "#10B981": "#fff", "#EF4444": "#fff",
  "#84CC16": "#fff", "#22D3EE": "#000", "#94A3B8": "#000",
};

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

// Custom Y-axis tick component to show category name and description
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createCustomYAxisTick(chartData: any[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return function CustomYAxisTick({ x, y, payload }: any) {
    const name = payload.value;
    // Find the full data entry to get the description
    const dataEntry = chartData.find((d) => d.name === name);
    const description = dataEntry?.description || "";

    return (
      <g transform={`translate(${x},${y})`}>
        {/* Category name */}
        <text
          x={-5}
          y={-6}
          textAnchor="end"
          fill="#0f172a"
          className="dark:fill-white"
          fontSize={12}
          fontWeight={500}
        >
          {name}
        </text>
        {/* Category description */}
        <text
          x={-5}
          y={8}
          textAnchor="end"
          fill="#64748b"
          className="dark:fill-gray-400"
          fontSize={10}
        >
          {description}
        </text>
      </g>
    );
  };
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

function renderBarLabel(fillColor: string, suffix = "", spaceName?: string) {
  const textColor = LABEL_TEXT_COLORS[fillColor] ?? "#fff";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (props: any) => {
    const { x, y, width, height, value } = props;
    if (!value || value === 0 || width < 30) return null;

    // Show space type name if width is large enough (> 80px) and name provided
    const showName = spaceName && width > 80;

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
        {showName ? `${spaceName}: ` : ""}{value}{suffix}
      </text>
    );
  };
}

// ---------------------------------------------------------------------------
// Editable label
// ---------------------------------------------------------------------------

function EditableLabel({
  value,
  onChange,
  color,
}: {
  value: string;
  onChange: (v: string) => void;
  color: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  if (editing) {
    return (
      <Input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim()) onChange(draft.trim());
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (draft.trim()) onChange(draft.trim());
            setEditing(false);
          }
          if (e.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
        className="h-6 w-32 px-1 text-sm font-medium"
      />
    );
  }

  return (
    <span
      className="text-sm font-medium cursor-pointer hover:underline"
      style={{ color }}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      title="Click to rename"
    >
      {value}
    </span>
  );
}

// ---------------------------------------------------------------------------
// "Between" threshold editor
// ---------------------------------------------------------------------------

function BetweenInput({
  label,
  min,
  max,
  onMinChange,
  onMaxChange,
  unit,
  step = 1,
}: {
  label: string;
  min: number | null;
  max: number | null;
  onMinChange: (v: number | null) => void;
  onMaxChange: (v: number | null) => void;
  unit: string;
  step?: number;
}) {
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      <span className="whitespace-nowrap">{label} between</span>
      <Input
        type="number"
        value={min ?? ""}
        onChange={(e) =>
          onMinChange(e.target.value === "" ? null : Number(e.target.value))
        }
        placeholder="0"
        className="h-5 w-10 px-1 text-xs text-center bg-background"
        min={0}
        step={step}
      />
      <span>and</span>
      <Input
        type="number"
        value={max ?? ""}
        onChange={(e) =>
          onMaxChange(e.target.value === "" ? null : Number(e.target.value))
        }
        placeholder="no limit"
        className="h-5 w-16 px-1 text-xs text-center bg-background"
        min={0}
        step={step}
      />
      <span className="whitespace-nowrap">{unit}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

type SortField = "spaceName" | "function" | "floorName" | "avgSessionsPerDay" | "avgSessionMinutes" | "utilizationAvg";
type SortDirection = "asc" | "desc";
interface SortState {
  field: SortField;
  direction: SortDirection;
}

export function UsageSummary({
  spaceSessionData,
  usageCategories,
  categoryEvalOrder,
  onUsageCategoriesChange,
  presetCategories,
  loading,
  onSpaceClick,
  viewMode = "default",
}: UsageSummaryProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [hoveredCategory, setHoveredCategory] = useState<string | null>(null);
  const [selectedFunctionTypes, setSelectedFunctionTypes] = useState<Set<string>>(new Set());
  const [showPercentage, setShowPercentage] = useState<"count" | "category" | "type">("count");
  const [showThresholdEditors, setShowThresholdEditors] = useState(false);
  const [validationWarnings, setValidationWarnings] = useState<string[]>([]);
  const [sortStates, setSortStates] = useState<Map<string, SortState[]>>(new Map());
  const tileRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const exportRef = useRef<HTMLDivElement>(null);
  const spaceTypeDistRef = useRef<HTMLDivElement>(null);
  const spaceTypeTableRef = useRef<HTMLDivElement>(null);

  // Export dialog state
  const [exportOpen, setExportOpen] = useState(false);
  const [spaceTypeExportOpen, setSpaceTypeExportOpen] = useState(false);
  const [spaceTypeTableExportOpen, setSpaceTypeTableExportOpen] = useState(false);


  // Classify all spaces using eval order, tracking fallbacks
  const { classifiedSpaces, fallbackSpaces } = useMemo(() => {
    const result: Record<string, SpaceSessionData[]> = {};
    const fallbacks: SpaceSessionData[] = [];

    for (const cat of usageCategories) {
      result[cat.id] = [];
    }

    for (const s of spaceSessionData) {
      const catId = classifySpace(s, categoryEvalOrder);
      if (result[catId]) {
        result[catId].push(s);

        // A space is a "fallback" if it was assigned to a category but doesn't
        // actually match that category's criteria (happens when no category matches
        // and we assign to catch-all or last category)
        const assignedCat = categoryEvalOrder.find((c) => c.id === catId);
        if (assignedCat) {
          const roundedSessionsPerDay = Math.round(s.avgSessionsPerDay);
          const roundedDuration = Math.round(s.avgSessionMinutes);

          const spdOk =
            (assignedCat.minSessionsPerDay == null ||
              roundedSessionsPerDay >= assignedCat.minSessionsPerDay) &&
            (assignedCat.maxSessionsPerDay == null ||
              roundedSessionsPerDay <= assignedCat.maxSessionsPerDay);
          const durOk =
            (assignedCat.minDuration == null ||
              roundedDuration >= assignedCat.minDuration) &&
            (assignedCat.maxDuration == null ||
              roundedDuration <= assignedCat.maxDuration);

          // If it doesn't match, it's a fallback
          if (!spdOk || !durOk) {
            fallbacks.push(s);
          }
        }
      }
    }

    return { classifiedSpaces: result, fallbackSpaces: fallbacks };
  }, [spaceSessionData, usageCategories, categoryEvalOrder]);

  // All unique function types for chart, sorted alphabetically
  // except meeting size labels which go at the end in order
  const allFunctionTypes = useMemo(() => {
    const meetingSizeOrder = [
      "extra small meeting",
      "small meeting",
      "medium meeting",
      "large meeting",
    ];
    const types = new Set<string>();
    for (const s of spaceSessionData) {
      types.add((s.label || formatSpaceType(s.function)));
    }
    const all = Array.from(types);
    const meetings: string[] = [];
    const others: string[] = [];
    for (const t of all) {
      if (meetingSizeOrder.includes(t.toLowerCase())) meetings.push(t);
      else others.push(t);
    }
    others.sort((a, b) => a.localeCompare(b));
    meetings.sort(
      (a, b) =>
        meetingSizeOrder.indexOf(a.toLowerCase()) -
        meetingSizeOrder.indexOf(b.toLowerCase())
    );
    return [...others, ...meetings];
  }, [spaceSessionData]);

  // Chart data: one entry per category (in display order), with counts per function type
  const chartData = useMemo(() => {
    return usageCategories.map((cat) => {
      const spaces = classifiedSpaces[cat.id] ?? [];
      const entry: Record<string, string | number> = {
        name: cat.label,
        description: cat.description || "",
      };
      const funcCounts = new Map<string, number>();
      for (const s of spaces) {
        const ft = (s.label || formatSpaceType(s.function));
        funcCounts.set(ft, (funcCounts.get(ft) ?? 0) + 1);
      }
      for (const ft of allFunctionTypes) {
        entry[ft] = funcCounts.get(ft) ?? 0;
      }
      return entry;
    });
  }, [usageCategories, classifiedSpaces, allFunctionTypes]);

  // Total spaces per function type (for reference, not used in percentage calc)
  const totalsByType = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of spaceSessionData) {
      const ft = (s.label || formatSpaceType(s.function));
      counts.set(ft, (counts.get(ft) ?? 0) + 1);
    }
    return counts;
  }, [spaceSessionData]);

  // Percentage chart data: each value = (count in category / total in category) * 100
  // This makes each bar stack to 100%, showing the composition of each category
  const chartDataPercent = useMemo(() => {
    return usageCategories.map((cat) => {
      const spaces = classifiedSpaces[cat.id] ?? [];
      const entry: Record<string, string | number> = { name: cat.label };
      const funcCounts = new Map<string, number>();

      // Count spaces by function type in this category
      for (const s of spaces) {
        const ft = (s.label || formatSpaceType(s.function));
        funcCounts.set(ft, (funcCounts.get(ft) ?? 0) + 1);
      }

      // Total spaces in this category
      const totalInCategory = spaces.length || 1;

      // Calculate percentage of category for each function type
      for (const ft of allFunctionTypes) {
        const count = funcCounts.get(ft) ?? 0;
        entry[ft] = Math.round((count / totalInCategory) * 1000) / 10; // one decimal %
      }
      return entry;
    });
  }, [usageCategories, classifiedSpaces, allFunctionTypes]);

  // Percentage chart data (% of Type): each value = (count in category / total of type) * 100
  // For display only - not suitable for stacking
  const chartDataPercentOfType = useMemo(() => {
    return usageCategories.map((cat) => {
      const spaces = classifiedSpaces[cat.id] ?? [];
      const entry: Record<string, string | number> = { name: cat.label };
      const funcCounts = new Map<string, number>();
      for (const s of spaces) {
        const ft = (s.label || formatSpaceType(s.function));
        funcCounts.set(ft, (funcCounts.get(ft) ?? 0) + 1);
      }
      for (const ft of allFunctionTypes) {
        const count = funcCounts.get(ft) ?? 0;
        const total = totalsByType.get(ft) ?? 1;
        entry[ft] = Math.round((count / total) * 1000) / 10; // one decimal %
      }
      return entry;
    });
  }, [usageCategories, classifiedSpaces, allFunctionTypes, totalsByType]);

  const activeChartData =
    showPercentage === "type"
      ? chartDataPercentOfType
      : showPercentage === "category"
      ? chartDataPercent
      : chartData;

  // Key takeaways for the main usage-category stacked bar chart
  const usageCategoryInsights = useMemo(() => {
    const insights: string[] = [];

    // 1. Which category has the most spaces
    let maxCat = usageCategories[0];
    let maxCount = 0;
    for (const cat of usageCategories) {
      const count = (classifiedSpaces[cat.id] ?? []).length;
      if (count > maxCount) {
        maxCount = count;
        maxCat = cat;
      }
    }
    if (maxCat) {
      insights.push(`"${maxCat.label}" has the most spaces with ${maxCount} total.`);
    }

    // 2. Percentage of spaces that are "Unused"
    const unusedCat = usageCategories.find(
      (c) => c.label.toLowerCase().includes("unused")
    );
    if (unusedCat) {
      const unusedCount = (classifiedSpaces[unusedCat.id] ?? []).length;
      const totalSpaces = spaceSessionData.length || 1;
      const pct = Math.round((unusedCount / totalSpaces) * 100);
      insights.push(`${pct}% of all spaces (${unusedCount}) are classified as "${unusedCat.label}".`);
    }

    // 3. Which space type dominates the heaviest-use category
    const heaviestCat = usageCategories[usageCategories.length - 1];
    if (heaviestCat) {
      const spaces = classifiedSpaces[heaviestCat.id] ?? [];
      const ftCounts = new Map<string, number>();
      for (const s of spaces) {
        const ft = s.label || formatSpaceType(s.function);
        ftCounts.set(ft, (ftCounts.get(ft) ?? 0) + 1);
      }
      let topFt = "";
      let topFtCount = 0;
      for (const [ft, count] of ftCounts) {
        if (count > topFtCount) {
          topFtCount = count;
          topFt = ft;
        }
      }
      if (topFt && spaces.length > 0) {
        insights.push(
          `"${topFt}" dominates the "${heaviestCat.label}" category with ${topFtCount} of ${spaces.length} spaces.`
        );
      }
    }

    return insights;
  }, [usageCategories, classifiedSpaces, spaceSessionData]);

  // Key takeaways for the space-type distribution view
  const spaceTypeDistInsights = useMemo(() => {
    const insights: string[] = [];

    // Build per-type category breakdowns
    const typeBreakdowns = allFunctionTypes.map((ft) => {
      const spacesOfType = spaceSessionData.filter(
        (s) => (s.label || formatSpaceType(s.function)) === ft
      );
      const total = spacesOfType.length;
      const catCounts: { cat: UsageCategory; count: number }[] = usageCategories.map(
        (cat) => ({
          cat,
          count: spacesOfType.filter(
            (space) => classifySpace(space, categoryEvalOrder) === cat.id
          ).length,
        })
      );
      return { ft, total, catCounts };
    });

    // 1. Which space type has highest proportion of unused/underutilized spaces
    const unusedOrUnderCats = usageCategories.filter(
      (c) =>
        c.label.toLowerCase().includes("unused") ||
        c.label.toLowerCase().includes("underutilized") ||
        c.label.toLowerCase().includes("light")
    );
    if (unusedOrUnderCats.length > 0) {
      let worstFt = "";
      let worstPct = 0;
      for (const { ft, total, catCounts } of typeBreakdowns) {
        if (total === 0) continue;
        const badCount = catCounts
          .filter((cc) => unusedOrUnderCats.some((uc) => uc.id === cc.cat.id))
          .reduce((sum, cc) => sum + cc.count, 0);
        const pct = badCount / total;
        if (pct > worstPct) {
          worstPct = pct;
          worstFt = ft;
        }
      }
      if (worstFt) {
        insights.push(
          `"${worstFt}" has the highest proportion of unused/underutilized spaces at ${Math.round(worstPct * 100)}%.`
        );
      }
    }

    // 2. Which space type is most heavily used
    const heavyCats = usageCategories.filter(
      (c) =>
        c.label.toLowerCase().includes("heavy") ||
        c.label.toLowerCase().includes("high")
    );
    // Fallback: use the last category as heaviest
    const targetCats = heavyCats.length > 0 ? heavyCats : [usageCategories[usageCategories.length - 1]];
    if (targetCats.length > 0) {
      let bestFt = "";
      let bestPct = 0;
      for (const { ft, total, catCounts } of typeBreakdowns) {
        if (total === 0) continue;
        const heavyCount = catCounts
          .filter((cc) => targetCats.some((tc) => tc.id === cc.cat.id))
          .reduce((sum, cc) => sum + cc.count, 0);
        const pct = heavyCount / total;
        if (pct > bestPct) {
          bestPct = pct;
          bestFt = ft;
        }
      }
      if (bestFt) {
        insights.push(
          `"${bestFt}" is the most heavily used space type with ${Math.round(bestPct * 100)}% in high-usage categories.`
        );
      }
    }

    return insights;
  }, [allFunctionTypes, spaceSessionData, usageCategories, categoryEvalOrder]);

  // Which function types to show (empty = all)
  const visibleFunctionTypes = useMemo(
    () =>
      selectedFunctionTypes.size === 0
        ? allFunctionTypes
        : allFunctionTypes.filter((ft) => selectedFunctionTypes.has(ft)),
    [allFunctionTypes, selectedFunctionTypes]
  );

  const toggleFunctionType = useCallback((ft: string) => {
    setSelectedFunctionTypes((prev) => {
      const next = new Set(prev);
      if (next.has(ft)) next.delete(ft);
      else next.add(ft);
      return next;
    });
  }, []);

  const updateCategory = useCallback(
    (id: string, updates: Partial<UsageCategory>) => {
      onUsageCategoriesChange(
        usageCategories.map((c) =>
          c.id === id ? { ...c, ...updates } : c
        )
      );
    },
    [usageCategories, onUsageCategoriesChange]
  );

  const resetCategory = useCallback(
    (id: string) => {
      const preset = presetCategories.find((c) => c.id === id);
      if (!preset) return;
      onUsageCategoriesChange(
        usageCategories.map((c) =>
          c.id === id
            ? {
                ...c,
                minSessionsPerDay: preset.minSessionsPerDay,
                maxSessionsPerDay: preset.maxSessionsPerDay,
                minDuration: preset.minDuration,
                maxDuration: preset.maxDuration,
              }
            : c
        )
      );
    },
    [usageCategories, onUsageCategoriesChange, presetCategories]
  );

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSort = useCallback((categoryId: string, field: SortField, shiftKey: boolean) => {
    setSortStates((prev) => {
      const newMap = new Map(prev);
      const currentSorts = newMap.get(categoryId) || [];

      if (shiftKey) {
        // Multi-column sort: add or toggle this field
        const existingIndex = currentSorts.findIndex((s) => s.field === field);
        if (existingIndex >= 0) {
          // Toggle direction or remove if already desc
          const existing = currentSorts[existingIndex];
          if (existing.direction === "asc") {
            currentSorts[existingIndex] = { field, direction: "desc" };
          } else {
            currentSorts.splice(existingIndex, 1);
          }
        } else {
          // Add new sort
          currentSorts.push({ field, direction: "asc" });
        }
      } else {
        // Single column sort: replace all sorts
        const existing = currentSorts.find((s) => s.field === field);
        if (existing && existing.direction === "asc") {
          newMap.set(categoryId, [{ field, direction: "desc" }]);
        } else {
          newMap.set(categoryId, [{ field, direction: "asc" }]);
        }
      }

      newMap.set(categoryId, currentSorts);
      return newMap;
    });
  }, []);

  const getSortedSpaces = useCallback((categoryId: string, spaces: SpaceSessionData[]) => {
    const sorts = sortStates.get(categoryId) || [{ field: "spaceName" as SortField, direction: "asc" as SortDirection }];

    return [...spaces].sort((a, b) => {
      for (const sort of sorts) {
        let aVal: string | number = "";
        let bVal: string | number = "";

        switch (sort.field) {
          case "spaceName":
            aVal = a.spaceName.toLowerCase();
            bVal = b.spaceName.toLowerCase();
            break;
          case "function":
            aVal = formatSpaceType(a.function).toLowerCase();
            bVal = formatSpaceType(b.function).toLowerCase();
            break;
          case "floorName":
            aVal = a.floorName?.toLowerCase() || "";
            bVal = b.floorName?.toLowerCase() || "";
            break;
          case "avgSessionsPerDay":
            aVal = a.avgSessionsPerDay;
            bVal = b.avgSessionsPerDay;
            break;
          case "avgSessionMinutes":
            aVal = a.avgSessionMinutes;
            bVal = b.avgSessionMinutes;
            break;
          case "utilizationAvg":
            aVal = a.utilizationAvg;
            bVal = b.utilizationAvg;
            break;
        }

        if (aVal < bVal) return sort.direction === "asc" ? -1 : 1;
        if (aVal > bVal) return sort.direction === "asc" ? 1 : -1;
      }
      return 0;
    });
  }, [sortStates]);

  const handleBarClick = useCallback(
    (_data: unknown, index: number) => {
      const cat = usageCategories[index];
      if (!cat) return;
      setExpanded((prev) => {
        const next = new Set(prev);
        next.add(cat.id);
        return next;
      });
      setTimeout(() => {
        tileRefs.current[cat.id]?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 50);
    },
    [usageCategories]
  );

  // Calculate coverage percentage
  const coveragePercent = useMemo(() => {
    if (spaceSessionData.length === 0) return 100;
    const categorized = spaceSessionData.length - fallbackSpaces.length;
    return Math.round((categorized / spaceSessionData.length) * 1000) / 10;
  }, [spaceSessionData.length, fallbackSpaces.length]);

  // Validate categories for gaps and overlaps
  useEffect(() => {
    if (!showThresholdEditors) {
      setValidationWarnings([]);
      return;
    }

    const warnings: string[] = [];

    // Check for overlaps: two categories that could match the same criteria
    for (let i = 0; i < categoryEvalOrder.length - 1; i++) {
      for (let j = i + 1; j < categoryEvalOrder.length - 1; j++) {
        const cat1 = categoryEvalOrder[i];
        const cat2 = categoryEvalOrder[j];

        // Check if ranges overlap
        const spdOverlap =
          (cat1.minSessionsPerDay === null || cat2.maxSessionsPerDay === null || cat1.minSessionsPerDay <= cat2.maxSessionsPerDay) &&
          (cat2.minSessionsPerDay === null || cat1.maxSessionsPerDay === null || cat2.minSessionsPerDay <= cat1.maxSessionsPerDay);

        const durOverlap =
          (cat1.minDuration === null || cat2.maxDuration === null || cat1.minDuration <= cat2.maxDuration) &&
          (cat2.minDuration === null || cat1.maxDuration === null || cat2.minDuration <= cat1.maxDuration);

        if (spdOverlap && durOverlap) {
          warnings.push(`"${cat1.label}" and "${cat2.label}" have overlapping criteria. First match wins.`);
        }
      }
    }

    // Check for potential gaps (sample some edge cases with whole numbers)
    const testCases = [
      { spd: 0, dur: 5 },
      { spd: 1, dur: 8 },
      { spd: 2, dur: 12 },
      { spd: 3, dur: 18 },
      { spd: 5, dur: 25 },
    ];

    for (const test of testCases) {
      let matched = false;
      for (const cat of categoryEvalOrder.slice(0, -1)) { // Exclude catch-all
        const spdOk =
          (cat.minSessionsPerDay === null || test.spd >= cat.minSessionsPerDay) &&
          (cat.maxSessionsPerDay === null || test.spd <= cat.maxSessionsPerDay);
        const durOk =
          (cat.minDuration === null || test.dur >= cat.minDuration) &&
          (cat.maxDuration === null || test.dur <= cat.maxDuration);
        if (spdOk && durOk) {
          matched = true;
          break;
        }
      }
      if (!matched) {
        warnings.push(`Spaces with ${test.spd} sessions/day and ${test.dur} min duration will fall to catch-all.`);
      }
    }

    // Remove duplicate warnings
    setValidationWarnings(Array.from(new Set(warnings)).slice(0, 3)); // Show max 3 warnings
  }, [showThresholdEditors, categoryEvalOrder, usageCategories]);

  if (loading) {
    return (
      <div className="space-y-2">
        <div className="rounded-lg border bg-card p-4">
          <div className="h-[300px] flex items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        </div>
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

  // Space Type Distribution View
  if (viewMode === "space-type-distribution") {
    return (
      <div className="space-y-6">
        {/* Small Multiples Grid */}
        <div className="rounded-lg border bg-card p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold">Space Type Distribution Across Categories</h3>
            <Button variant="outline" size="sm" onClick={() => setSpaceTypeExportOpen(true)}>
              <Image className="size-3.5" />
              Export PNG
            </Button>
          </div>
          <div ref={spaceTypeDistRef} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {allFunctionTypes.map((ft) => {
              const spacesOfType = spaceSessionData.filter(
                (s) => (s.label || formatSpaceType(s.function)) === ft
              );
              const totalSpaces = spacesOfType.length;

              // Count spaces in each category
              const categoryCounts = new Map<string, number>();
              for (const cat of usageCategories) {
                categoryCounts.set(cat.id, 0);
              }
              for (const space of spacesOfType) {
                const catId = classifySpace(space, categoryEvalOrder);
                categoryCounts.set(catId, (categoryCounts.get(catId) ?? 0) + 1);
              }

              // Keep categories in the same order as summary tab
              const sortedCategories = usageCategories
                .map((cat) => ({
                  cat,
                  count: categoryCounts.get(cat.id) ?? 0,
                }));

              const maxCount = Math.max(...Array.from(categoryCounts.values()));

              return (
                <div
                  key={ft}
                  className="rounded-lg border p-4 bg-card hover:shadow-md transition-shadow"
                >
                  <div className="flex items-baseline justify-between mb-3">
                    <h4 className="font-medium text-sm">{ft}</h4>
                    <span className="text-xs text-muted-foreground">
                      {totalSpaces} space{totalSpaces !== 1 ? "s" : ""}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {sortedCategories.map(({ cat, count }) => {
                      const pct = totalSpaces > 0 ? (count / totalSpaces) * 100 : 0;
                      const widthPct = maxCount > 0 ? (count / maxCount) * 100 : 0;
                      return (
                        <div key={cat.id} className="flex items-center gap-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 mb-0.5">
                              <span className="text-xs font-medium truncate">
                                {cat.label}
                              </span>
                              <span className="text-xs text-muted-foreground shrink-0">
                                {Math.round(pct)}%
                              </span>
                            </div>
                            <div className="h-5 bg-muted rounded-sm overflow-hidden">
                              <div
                                className="h-full flex items-center justify-end px-1.5 text-xs font-semibold text-white"
                                style={{
                                  width: `${widthPct}%`,
                                  backgroundColor: cat.color,
                                  minWidth: count > 0 ? "24px" : "0",
                                }}
                              >
                                {count}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          <ChartInsights insights={spaceTypeDistInsights} />
        </div>

        {/* Table with Sparklines */}
        <div ref={spaceTypeTableRef} className="rounded-lg border bg-card p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold">Space Type Summary Table</h3>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => {
                const header = ["Space Type", "Total", ...usageCategories.map((c) => c.label)];
                const rows = allFunctionTypes.map((ft) => {
                  const spacesOfType = spaceSessionData.filter(
                    (s) => (s.label || formatSpaceType(s.function)) === ft
                  );
                  const total = spacesOfType.length;
                  const catCounts = usageCategories.map((cat) =>
                    spacesOfType.filter(
                      (space) => classifySpace(space, categoryEvalOrder) === cat.id
                    ).length
                  );
                  return [ft, total, ...catCounts];
                });
                const csvContent = [
                  header.join(","),
                  ...rows.map((r) =>
                    r.map((v) => (typeof v === "string" && v.includes(",") ? `"${v}"` : v)).join(",")
                  ),
                ].join("\n");
                downloadFile(csvContent, `space-type-summary-${new Date().toISOString().split("T")[0]}.csv`);
              }}>
                <Download className="size-3.5" />
                Export CSV
              </Button>
              <Button variant="outline" size="sm" onClick={() => setSpaceTypeTableExportOpen(true)}>
                <Image className="size-3.5" />
                Export PNG
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full" style={{ tableLayout: "fixed" }}>
              <thead>
                <tr className="border-b">
                  <th className="text-left py-3 px-4 font-medium text-sm whitespace-nowrap" style={{ width: 180 }}>Space Type</th>
                  <th className="text-right py-3 px-4 font-medium text-sm" style={{ width: 60 }}>Total</th>
                  <th className="text-left py-3 px-4 font-medium text-sm">Category Distribution</th>
                </tr>
              </thead>
              <tbody>
                {allFunctionTypes
                  .map((ft) => {
                    const spacesOfType = spaceSessionData.filter(
                      (s) => (s.label || formatSpaceType(s.function)) === ft
                    );
                    const totalSpaces = spacesOfType.length;

                    // Count spaces in each category
                    const categoryCounts = usageCategories.map((cat) => {
                      const count = spacesOfType.filter(
                        (space) => classifySpace(space, categoryEvalOrder) === cat.id
                      ).length;
                      return { cat, count };
                    });

                    const dominantCat = [...categoryCounts].sort((a, b) => b.count - a.count)[0];

                    return { ft, totalSpaces, categoryCounts, dominantCat };
                  })
                  .map(({ ft, totalSpaces, categoryCounts, dominantCat }) => (
                    <tr key={ft} className="border-b hover:bg-muted/50">
                      <td className="py-3 px-4 font-medium text-sm whitespace-nowrap">{ft}</td>
                      <td className="py-3 px-4 text-right text-sm tabular-nums">{totalSpaces}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          {/* Stacked bar */}
                          <div className="flex-1 flex items-center h-8 bg-muted rounded-sm overflow-hidden">
                            {categoryCounts.map(({ cat, count }) => {
                              const widthPct = totalSpaces > 0 ? (count / totalSpaces) * 100 : 0;
                              if (widthPct <= 0) return null;
                              const showLabel = widthPct >= 12;
                              return (
                                <div
                                  key={cat.id}
                                  className="h-full flex items-center justify-center overflow-hidden"
                                  style={{
                                    width: `${widthPct}%`,
                                    backgroundColor: cat.color,
                                  }}
                                  title={`${cat.label}: ${count} (${Math.round(widthPct)}%)`}
                                >
                                  {showLabel && (
                                    <span className="text-[10px] font-semibold text-white truncate px-1">
                                      {Math.round(widthPct)}%
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          {/* Dominant category label */}
                          <span className="text-xs text-muted-foreground shrink-0 w-28 text-right">
                            {dominantCat && dominantCat.count > 0
                              ? `${Math.round((dominantCat.count / totalSpaces) * 100)}% ${dominantCat.cat.label}`
                              : "—"}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-4 mt-4 border-t">
            {usageCategories.map((cat) => (
              <div key={cat.id} className="flex items-center gap-1.5 text-xs">
                <div className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: cat.color }} />
                <span>{cat.label}</span>
              </div>
            ))}
          </div>
        </div>

        <ExportPngDialog
          open={spaceTypeExportOpen}
          onOpenChange={setSpaceTypeExportOpen}
          containerRef={spaceTypeDistRef}
          filename="space-type-distribution"
        />
        <ExportPngDialog
          open={spaceTypeTableExportOpen}
          onOpenChange={setSpaceTypeTableExportOpen}
          containerRef={spaceTypeTableRef}
          filename="space-type-summary"
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Coverage warning banner */}
      {fallbackSpaces.length > 0 && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/20 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="size-4 text-amber-600 dark:text-amber-500 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-amber-900 dark:text-amber-100">
                {fallbackSpaces.length} space{fallbackSpaces.length !== 1 ? "s" : ""} fell into the catch-all category
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                These spaces don't match any specific category criteria. Consider adjusting your thresholds to categorize them properly.
              </p>
            </div>
            <button
              onClick={() => {
                const catchAllCat = categoryEvalOrder[categoryEvalOrder.length - 1];
                if (catchAllCat) {
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    next.add(catchAllCat.id);
                    return next;
                  });
                  setTimeout(() => {
                    tileRefs.current[catchAllCat.id]?.scrollIntoView({
                      behavior: "smooth",
                      block: "nearest",
                    });
                  }, 50);
                }
              }}
              className="text-xs text-amber-600 dark:text-amber-400 hover:underline shrink-0"
            >
              View spaces
            </button>
          </div>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setShowThresholdEditors(!showThresholdEditors)}
          className="h-7 text-xs text-muted-foreground"
        >
          {showThresholdEditors ? "Hide" : "Show"} category thresholds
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

      {/* Validation warnings */}
      {showThresholdEditors && validationWarnings.length > 0 && (
        <div className="rounded-lg border border-blue-500/50 bg-blue-50 dark:bg-blue-950/20 p-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="size-4 text-blue-600 dark:text-blue-500 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
                Threshold validation
              </p>
              <ul className="text-xs text-blue-700 dark:text-blue-300 mt-1 space-y-1">
                {validationWarnings.map((warning, i) => (
                  <li key={i}>• {warning}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Exportable area */}
      <div ref={exportRef} className="bg-background rounded-lg p-2">
        <div className="rounded-lg border bg-card p-4">
        <div className="flex items-center gap-3 mb-2">
          <span className="text-sm font-medium">
            Spaces by Usage Category
          </span>
          <span className="text-xs text-muted-foreground">
            {spaceSessionData.length} spaces
          </span>
          <span
            className={cn(
              "text-xs font-medium",
              coveragePercent === 100
                ? "text-green-600 dark:text-green-500"
                : coveragePercent >= 95
                ? "text-amber-600 dark:text-amber-500"
                : "text-red-600 dark:text-red-500"
            )}
          >
            {coveragePercent}% categorized
          </span>
          <div className="flex items-center gap-1 ml-auto">
            <Button
              variant={showPercentage === "count" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setShowPercentage("count")}
            >
              Count
            </Button>
            <Button
              variant={showPercentage === "category" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setShowPercentage("category")}
              title="Shows what % of each category is each space type (bars stack to 100%)"
            >
              % of Category
            </Button>
            <Button
              variant={showPercentage === "type" ? "secondary" : "ghost"}
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => setShowPercentage("type")}
              title="Shows what % of each space type is in each category"
            >
              % of Type
            </Button>
          </div>
        </div>
        <ResponsiveContainer width="100%" height={340}>
          <BarChart
            data={activeChartData}
            layout="vertical"
            margin={{ top: 0, right: 20, bottom: 0, left: 5 }}
          >
            <XAxis
              type="number"
              allowDecimals={showPercentage !== "count"}
              fontSize={12}
              domain={showPercentage === "category" ? [0, 100] : undefined}
              tickFormatter={showPercentage !== "count" ? (v) => `${v}%` : undefined}
              label={{
                value: showPercentage !== "count" ? "% of Spaces" : "Number of Spaces",
                position: "insideBottom",
                offset: -3,
                style: { fontSize: 11, fill: "#9AA5B4" },
              }}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={200}
              fontSize={12}
              tickLine={false}
              axisLine={false}
              tick={createCustomYAxisTick(activeChartData)}
            />
            <Tooltip
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
              formatter={(value, name) => [
                showPercentage !== "count" ? `${value}%` : value,
                name,
              ]}
            />
            {visibleFunctionTypes.map((ft, i) => {
              const color = getFunctionColor(ft, allFunctionTypes.indexOf(ft));
              return (
                <Bar
                  key={ft}
                  dataKey={ft}
                  stackId="a"
                  fill={color}
                  cursor="pointer"
                  onClick={handleBarClick}
                  radius={
                    i === visibleFunctionTypes.length - 1
                      ? [0, 4, 4, 0]
                      : undefined
                  }
                >
                  <LabelList
                    dataKey={ft}
                    content={renderBarLabel(
                      color,
                      showPercentage !== "count" ? "%" : "",
                      showPercentage === "type" ? ft : undefined
                    )}
                  />
                </Bar>
              );
            })}
          </BarChart>
        </ResponsiveContainer>
        <ChartInsights insights={usageCategoryInsights} />
        {/* Interactive legend */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-2 text-xs">
          {allFunctionTypes.map((ft, i) => {
            const color = getFunctionColor(ft, i);
            const isActive = selectedFunctionTypes.size === 0 || selectedFunctionTypes.has(ft);
            return (
              <button
                key={ft}
                type="button"
                className="flex items-center gap-1.5 cursor-pointer transition-opacity"
                style={{ opacity: isActive ? 1 : 0.3 }}
                onClick={() => toggleFunctionType(ft)}
              >
                <span
                  className="inline-block size-2.5 rounded-sm shrink-0"
                  style={{ backgroundColor: color }}
                />
                {ft}
              </button>
            );
          })}
          {selectedFunctionTypes.size > 0 && (
            <button
              type="button"
              className="text-muted-foreground underline cursor-pointer ml-1"
              onClick={() => setSelectedFunctionTypes(new Set())}
            >
              Reset
            </button>
          )}
        </div>

        {/* Category summary tiles - 3 per row */}
        <div className="grid grid-cols-3 gap-2 mt-4">
          {usageCategories.map((cat) => {
            const spaces = classifiedSpaces[cat.id] ?? [];
            const spacesWithSessions = spaces.filter((s) => s.totalSessions > 0);

            const avgOcc =
              spacesWithSessions.length > 0
                ? spacesWithSessions.reduce((sum, s) => sum + s.avgOccupancy, 0) / spacesWithSessions.length
                : 0;
            const avgSpd =
              spacesWithSessions.length > 0
                ? spacesWithSessions.reduce((sum, s) => sum + s.avgSessionsPerDay, 0) / spacesWithSessions.length
                : 0;
            const avgDur =
              spacesWithSessions.length > 0
                ? spacesWithSessions.reduce((sum, s) => sum + s.avgSessionMinutes, 0) / spacesWithSessions.length
                : 0;

            return (
              <div
                key={cat.id}
                className="flex items-center gap-2.5 rounded-md border border-l-4 px-3 py-2"
                style={{ borderLeftColor: cat.color }}
              >
                <div
                  className="text-xl font-bold tabular-nums leading-none shrink-0"
                  style={{ color: cat.color }}
                >
                  {spaces.length}
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-xs font-semibold truncate">{cat.label}</span>
                  <span className="text-[10px] text-muted-foreground truncate leading-tight">{cat.description}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[10px] text-muted-foreground">
                  <div className="text-center">
                    <div className="text-xs font-bold tabular-nums text-foreground">{Math.round(avgSpd)}</div>
                    <div>sess/day</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xs font-bold tabular-nums text-foreground">{Math.round(avgDur)}</div>
                    <div>min avg</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xs font-bold tabular-nums text-foreground">{avgOcc.toFixed(1)}</div>
                    <div>occ</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        </div>
      </div>

      {/* Category tiles (display order: unused → light → ... → heavy) */}
      {usageCategories.map((cat) => {
        const spaces = classifiedSpaces[cat.id] ?? [];
        const isExpanded = expanded.has(cat.id);
        const isHovered = hoveredCategory === cat.id;

        // Group by function type
        const funcGroups = new Map<string, SpaceSessionData[]>();
        for (const s of spaces) {
          const ft = (s.label || formatSpaceType(s.function));
          if (!funcGroups.has(ft)) funcGroups.set(ft, []);
          funcGroups.get(ft)!.push(s);
        }
        const groups = Array.from(funcGroups.entries())
          .sort((a, b) => b[1].length - a[1].length)
          .map(([label, arr]) => ({ label, count: arr.length }));

        // Avg metrics
        const spacesWithSessions = spaces.filter(
          (s) => s.totalSessions > 0
        );
        const avgOcc =
          spacesWithSessions.length > 0
            ? spacesWithSessions.reduce(
                (sum, s) => sum + s.avgOccupancy,
                0
              ) / spacesWithSessions.length
            : 0;
        const avgSpd =
          spacesWithSessions.length > 0
            ? spacesWithSessions.reduce(
                (sum, s) => sum + s.avgSessionsPerDay,
                0
              ) / spacesWithSessions.length
            : 0;
        const avgDur =
          spacesWithSessions.length > 0
            ? spacesWithSessions.reduce(
                (sum, s) => sum + s.avgSessionMinutes,
                0
              ) / spacesWithSessions.length
            : 0;

        return (
          <div
            key={cat.id}
            ref={(el) => {
              tileRefs.current[cat.id] = el;
            }}
            className={cn(
              "rounded-lg border border-l-4 bg-card transition-shadow",
              isHovered && "ring-2 ring-primary/30"
            )}
            style={{ borderLeftColor: cat.color }}
            onMouseEnter={() => setHoveredCategory(cat.id)}
            onMouseLeave={() => setHoveredCategory(null)}
          >
            {/* Summary row */}
            <div className="flex items-center gap-4 px-4 py-3">
              {/* Big number */}
              <div
                className="text-3xl font-bold tabular-nums leading-none min-w-[3ch] text-right"
                style={{ color: cat.color }}
              >
                {spaces.length}
              </div>

              {/* Category info */}
              <div className="flex flex-col min-w-[200px] gap-1">
                <div className="flex items-center gap-2">
                  <EditableLabel
                    value={cat.label}
                    color={cat.color}
                    onChange={(v) => updateCategory(cat.id, { label: v })}
                  />
                  <span className="text-[10px] text-muted-foreground">
                    {spaces.length === 1 ? "space" : "spaces"}
                  </span>
                </div>
                <span className="text-sm text-foreground/90 leading-snug font-medium">
                  {cat.description}
                </span>
              </div>

              {/* Separator */}
              <div className="h-8 w-px bg-border" />

              {/* Editable thresholds (hidden by default) */}
              {showThresholdEditors ? (
                <div className="flex items-start gap-2">
                  <div className="flex flex-col gap-0.5">
                    <BetweenInput
                      label="Sessions per day"
                      min={cat.minSessionsPerDay}
                      max={cat.maxSessionsPerDay}
                      onMinChange={(v) =>
                        updateCategory(cat.id, { minSessionsPerDay: v })
                      }
                      onMaxChange={(v) =>
                        updateCategory(cat.id, { maxSessionsPerDay: v })
                      }
                      unit="sessions"
                      step={1}
                    />
                    <BetweenInput
                      label="Duration"
                      min={cat.minDuration}
                      max={cat.maxDuration}
                      onMinChange={(v) =>
                        updateCategory(cat.id, { minDuration: v })
                      }
                      onMaxChange={(v) =>
                        updateCategory(cat.id, { maxDuration: v })
                      }
                      unit="minutes"
                      step={1}
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground shrink-0"
                    onClick={() => resetCategory(cat.id)}
                    title="Reset to default thresholds"
                  >
                    <RotateCcw className="size-3" />
                  </Button>
                </div>
              ) : (
                <div className="flex items-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs text-muted-foreground"
                    onClick={() => setShowThresholdEditors(true)}
                  >
                    Edit thresholds
                  </Button>
                </div>
              )}

              {/* Separator */}
              <div className="h-8 w-px bg-border" />

              {/* Avg metrics */}
              <div className="flex items-center gap-3 text-xs text-muted-foreground whitespace-nowrap">
                <span>{Math.round(avgSpd)} sessions/day</span>
                <span>{Math.round(avgDur)} minutes avg</span>
                <span>Occ {avgOcc.toFixed(1)}</span>
              </div>

              {/* Separator */}
              <div className="h-8 w-px bg-border" />

              {/* Function breakdown chips */}
              <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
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
                  onClick={() => toggleExpand(cat.id)}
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

            {/* Expanded space table */}
            {isExpanded && spaces.length > 0 && (
              <div className="border-t">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50">
                      <tr>
                        {[
                          { field: "spaceName" as SortField, label: "Space Name", align: "left" },
                          { field: "function" as SortField, label: "Type", align: "left" },
                          { field: "floorName" as SortField, label: "Floor", align: "left" },
                          { field: "avgSessionsPerDay" as SortField, label: "Sessions/Day", align: "right" },
                          { field: "avgSessionMinutes" as SortField, label: "Avg Duration", align: "right" },
                          { field: "utilizationAvg" as SortField, label: "Util %", align: "right" },
                        ].map(({ field, label, align }) => {
                          const sorts = sortStates.get(cat.id) || [{ field: "spaceName" as SortField, direction: "asc" as SortDirection }];
                          const sortIndex = sorts.findIndex((s) => s.field === field);
                          const sortState = sortIndex >= 0 ? sorts[sortIndex] : null;

                          return (
                            <th
                              key={field}
                              className={cn(
                                "px-3 py-2 font-medium cursor-pointer hover:bg-muted transition-colors select-none",
                                align === "right" ? "text-right" : "text-left"
                              )}
                              onClick={(e) => handleSort(cat.id, field, e.shiftKey)}
                              title={`Click to sort. Shift+click for multi-column sort.`}
                            >
                              <div className={cn("flex items-center gap-1", align === "right" ? "justify-end" : "justify-start")}>
                                <span>{label}</span>
                                {sortState && (
                                  <span className="flex items-center gap-0.5">
                                    {sortState.direction === "asc" ? (
                                      <ArrowUp className="size-3" />
                                    ) : (
                                      <ArrowDown className="size-3" />
                                    )}
                                    {sorts.length > 1 && (
                                      <span className="text-[10px] font-bold">{sortIndex + 1}</span>
                                    )}
                                  </span>
                                )}
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {getSortedSpaces(cat.id, spaces).map((s) => (
                        <tr
                          key={s.spaceId}
                          className="border-t hover:bg-muted/50 cursor-pointer transition-colors"
                          onClick={() => onSpaceClick?.(s.spaceId, s.spaceName)}
                        >
                          <td className="px-3 py-2 font-medium">{s.spaceName}</td>
                          <td className="px-3 py-2">{(s.label || formatSpaceType(s.function))}</td>
                          <td className="px-3 py-2">{s.floorName || "—"}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{Math.round(s.avgSessionsPerDay)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{Math.round(s.avgSessionMinutes)} min</td>
                          <td className="px-3 py-2 text-right tabular-nums">{s.utilizationAvg.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* Export PNG dialog */}
      <ExportPngDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        containerRef={exportRef}
        filename="usage-summary"
      />
    </div>
  );
}
