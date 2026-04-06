"use client";

import { useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ChevronDown } from "lucide-react";
import type { Filters, DashboardMetrics } from "@/types/dashboard";
import { METRIC_LABELS } from "@/types/dashboard";

const WEEKDAYS = [
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
  { label: "Sun", value: 0 },
];

function formatSpaceType(type: string): string {
  return (type ?? "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface FilterBarProps {
  filters: Filters;
  onFilterChange: (filters: Partial<Filters>) => void;
  buildings: string[];
  floors: string[];
  neighborhoods: string[];
  spaceTypes: string[];
  functions: string[];
  activeTab?: string;
}

export function FilterBar({
  filters,
  onFilterChange,
  buildings,
  floors,
  neighborhoods,
  spaceTypes,
  functions,
  activeTab,
}: FilterBarProps) {
  const handleDayToggle = useCallback(
    (day: number) => {
      const currentDays = filters.operatingHours.days;
      const newDays = currentDays.includes(day)
        ? currentDays.filter((d) => d !== day)
        : [...currentDays, day].sort();
      onFilterChange({
        operatingHours: { ...filters.operatingHours, days: newDays },
      });
    },
    [filters.operatingHours, onFilterChange]
  );

  const handleBuildingToggle = useCallback(
    (building: string) => {
      const current = filters.buildings;
      const newBuildings = current.includes(building)
        ? current.filter((b) => b !== building)
        : [...current, building];
      onFilterChange({ buildings: newBuildings, floor: null, neighborhood: null, spaceTypes: [], functions: [] });
    },
    [filters.buildings, onFilterChange]
  );

  const handleSpaceTypeToggle = useCallback(
    (type: string) => {
      const current = filters.spaceTypes;
      const newTypes = current.includes(type)
        ? current.filter((t) => t !== type)
        : [...current, type];
      onFilterChange({ spaceTypes: newTypes });
    },
    [filters.spaceTypes, onFilterChange]
  );

  const handleFunctionToggle = useCallback(
    (fn: string) => {
      const current = filters.functions;
      const newFns = current.includes(fn)
        ? current.filter((f) => f !== fn)
        : [...current, fn];
      onFilterChange({ functions: newFns });
    },
    [filters.functions, onFilterChange]
  );

  const activeFilterCount = [
    filters.buildings.length > 0 && filters.buildings.length < buildings.length ? 1 : 0,
    filters.floor !== null ? 1 : 0,
    filters.neighborhood !== null ? 1 : 0,
    filters.spaceTypes.length > 0 && filters.spaceTypes.length < spaceTypes.length ? 1 : 0,
    filters.functions.length > 0 && filters.functions.length < functions.length ? 1 : 0,
  ].reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-3">
      {/* Row 1: Date range, operating hours */}
      <div className="flex flex-wrap items-end gap-4">
        {/* Date range */}
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="startDate" className="text-xs">
              Start Date
            </Label>
            <Input
              id="startDate"
              type="date"
              value={filters.startDate}
              onChange={(e) => onFilterChange({ startDate: e.target.value })}
              className="h-8 w-36 text-xs"
            />
          </div>
          <span className="pb-1.5 text-sm text-muted-foreground">to</span>
          <div className="space-y-1">
            <Label htmlFor="endDate" className="text-xs">
              End Date
            </Label>
            <Input
              id="endDate"
              type="date"
              value={filters.endDate}
              onChange={(e) => onFilterChange({ endDate: e.target.value })}
              className="h-8 w-36 text-xs"
            />
          </div>
        </div>

        {/* Operating hours */}
        <div className="flex items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="startHour" className="text-xs">
              Hours
            </Label>
            <Input
              id="startHour"
              type="time"
              value={filters.operatingHours.startHour}
              onChange={(e) =>
                onFilterChange({
                  operatingHours: {
                    ...filters.operatingHours,
                    startHour: e.target.value,
                  },
                })
              }
              className="h-8 w-28 text-xs"
            />
          </div>
          <span className="pb-1.5 text-sm text-muted-foreground">to</span>
          <div className="space-y-1">
            <Label htmlFor="endHour" className="text-xs sr-only">
              End Hour
            </Label>
            <Input
              id="endHour"
              type="time"
              value={filters.operatingHours.endHour}
              onChange={(e) =>
                onFilterChange({
                  operatingHours: {
                    ...filters.operatingHours,
                    endHour: e.target.value,
                  },
                })
              }
              className="h-8 w-28 text-xs"
            />
          </div>
        </div>

        {/* Weekday checkboxes */}
        <div className="space-y-1">
          <Label className="text-xs">Days</Label>
          <div className="flex items-center gap-1">
            {WEEKDAYS.map((day) => (
              <label
                key={day.value}
                className="flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-accent has-[:checked]:bg-accent"
              >
                <Checkbox
                  checked={filters.operatingHours.days.includes(day.value)}
                  onCheckedChange={() => handleDayToggle(day.value)}
                  className="size-3"
                />
                {day.label}
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Row 2: Filters and sort */}
      <div className="flex flex-wrap items-end gap-3">
        {/* Building multi-select */}
        <div className="space-y-1">
          <Label className="text-xs">Building</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-52 justify-between text-xs font-normal"
              >
                {filters.buildings.length === 0 || filters.buildings.length === buildings.length
                  ? "All Buildings"
                  : `${filters.buildings.length} selected`}
                <ChevronDown className="size-3.5 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-2" align="start">
              <div className="flex items-center gap-2 mb-2 px-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onFilterChange({ buildings: [...buildings], floor: null, neighborhood: null })}
                >
                  Select All
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onFilterChange({ buildings: [], floor: null, neighborhood: null })}
                >
                  Clear All
                </Button>
              </div>
              <div className="space-y-1 max-h-60 overflow-auto">
                {buildings.map((b) => (
                  <label
                    key={b}
                    className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <Checkbox
                      checked={filters.buildings.includes(b)}
                      onCheckedChange={() => handleBuildingToggle(b)}
                    />
                    {b}
                  </label>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {/* Floor */}
        <div className="space-y-1">
          <Label className="text-xs">Floor</Label>
          <Select
            value={filters.floor ?? "__all__"}
            onValueChange={(val) =>
              onFilterChange({ floor: val === "__all__" ? null : val })
            }
          >
            <SelectTrigger size="sm" className="w-40 text-xs">
              <SelectValue placeholder="All Floors" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All Floors</SelectItem>
              {floors.map((floor) => (
                <SelectItem key={floor} value={floor}>
                  {floor}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Neighborhood */}
        <div className="space-y-1">
          <Label className="text-xs">Neighborhood</Label>
          <Select
            value={filters.neighborhood ?? "__all__"}
            onValueChange={(val) =>
              onFilterChange({ neighborhood: val === "__all__" ? null : val })
            }
          >
            <SelectTrigger size="sm" className="w-44 text-xs">
              <SelectValue placeholder="All Neighborhoods" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All Neighborhoods</SelectItem>
              {neighborhoods.map((n) => (
                <SelectItem key={n} value={n}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Space type multi-select */}
        <div className="space-y-1">
          <Label className="text-xs">Space Types</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-44 justify-between text-xs font-normal"
              >
                {filters.spaceTypes.length === 0 || filters.spaceTypes.length === spaceTypes.length
                  ? "All Types"
                  : `${filters.spaceTypes.length} selected`}
                <ChevronDown className="size-3.5 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-2" align="start">
              <div className="flex items-center gap-2 mb-2 px-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onFilterChange({ spaceTypes: [...spaceTypes] })}
                >
                  Select All
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onFilterChange({ spaceTypes: [] })}
                >
                  Clear All
                </Button>
              </div>
              <div className="space-y-1 max-h-60 overflow-auto">
                {spaceTypes.map((type) => (
                  <label
                    key={type}
                    className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <Checkbox
                      checked={filters.spaceTypes.length === 0 || filters.spaceTypes.includes(type)}
                      onCheckedChange={() => {
                        // If currently "all" (empty), switch to all-except-this
                        if (filters.spaceTypes.length === 0) {
                          onFilterChange({ spaceTypes: spaceTypes.filter((t) => t !== type) });
                        } else {
                          handleSpaceTypeToggle(type);
                        }
                      }}
                    />
                    {formatSpaceType(type)}
                  </label>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {/* Function multi-select */}
        <div className="space-y-1">
          <Label className="text-xs">Function</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-48 justify-between text-xs font-normal"
              >
                {filters.functions.length === 0 || filters.functions.length === functions.length
                  ? "All Functions"
                  : `${filters.functions.length} selected`}
                <ChevronDown className="size-3.5 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-56 p-2" align="start">
              <div className="flex items-center gap-2 mb-2 px-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs"
                  onClick={() => onFilterChange({ functions: [] })}
                >
                  All
                </Button>
              </div>
              <div className="space-y-1 max-h-60 overflow-auto">
                {functions.map((fn) => (
                  <label
                    key={fn}
                    className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
                  >
                    <Checkbox
                      checked={filters.functions.length === 0 || filters.functions.includes(fn)}
                      onCheckedChange={() => {
                        if (filters.functions.length === 0) {
                          // "All" mode → pick just this one
                          onFilterChange({ functions: [fn] });
                        } else if (filters.functions.length === 1 && filters.functions.includes(fn)) {
                          // Unchecking the last one → back to "All"
                          onFilterChange({ functions: [] });
                        } else {
                          handleFunctionToggle(fn);
                        }
                      }}
                    />
                    {formatSpaceType(fn)}
                  </label>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {/* Min minutes/day filter (hidden on summary tab) */}
        {activeTab !== "summary" && (
          <div className="space-y-1">
            <Label htmlFor="minMinutesPerDay" className="text-xs">
              Min minutes/day
            </Label>
            <Input
              id="minMinutesPerDay"
              type="number"
              min={0}
              placeholder="—"
              value={filters.minMinutesPerDay ?? ""}
              onChange={(e) =>
                onFilterChange({
                  minMinutesPerDay:
                    e.target.value === "" ? null : Number(e.target.value),
                })
              }
              className="h-8 w-28 text-xs"
            />
          </div>
        )}

        {/* Sort metric (hidden on summary tab) */}
        {activeTab !== "summary" && (
          <div className="space-y-1">
            <Label className="text-xs">Sort By</Label>
            <Select
              value={filters.sortMetric}
              onValueChange={(val) =>
                onFilterChange({ sortMetric: val as keyof DashboardMetrics })
              }
            >
              <SelectTrigger size="sm" className="w-44 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(METRIC_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Active filter badges */}
        {activeFilterCount > 0 && (
          <div className="flex items-center gap-1 pb-0.5">
            {filters.buildings.length > 0 && filters.buildings.length < buildings.length && (
              <Badge variant="secondary" className="text-xs">
                {filters.buildings.length}/{buildings.length} buildings
              </Badge>
            )}
            {filters.floor !== null && (
              <Badge variant="secondary" className="text-xs">
                Floor: {filters.floor}
              </Badge>
            )}
            {filters.neighborhood !== null && (
              <Badge variant="secondary" className="text-xs">
                {filters.neighborhood}
              </Badge>
            )}
            {filters.spaceTypes.length > 0 && filters.spaceTypes.length < spaceTypes.length && (
              <Badge variant="secondary" className="text-xs">
                {filters.spaceTypes.length}/{spaceTypes.length} types
              </Badge>
            )}
            {filters.functions.length > 0 && filters.functions.length < functions.length && (
              <Badge variant="secondary" className="text-xs">
                {filters.functions.length}/{functions.length} functions
              </Badge>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
