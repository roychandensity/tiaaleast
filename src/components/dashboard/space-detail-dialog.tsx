"use client";

import { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type {
  SpaceDetailResponse,
  SpaceSessionData,
} from "@/types/dashboard";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface SpaceDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceId: string | null;
  spaceName: string | null;
  startDate: string;
  endDate: string;
  operatingHours: {
    days: number[];
    startHour: string;
    endHour: string;
  };
  spaceSessionData?: SpaceSessionData[];
  sessionBucketMaxes?: number[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildBucketLabels(maxes: number[]): string[] {
  const labels: string[] = [];
  let prev = 0;
  for (const max of maxes) {
    labels.push(`${prev}–${max}`);
    prev = max;
  }
  labels.push(`${prev}+`);
  return labels;
}

function formatHour(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

const AXIS_LABEL_STYLE = { fontSize: 11, fill: "#9AA5B4" };

// ---------------------------------------------------------------------------
// Stat Card
// ---------------------------------------------------------------------------

function StatCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2 text-center">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function SpaceDetailDialog({
  open,
  onOpenChange,
  spaceId,
  spaceName,
  startDate,
  endDate,
  operatingHours,
  spaceSessionData,
  sessionBucketMaxes,
}: SpaceDetailDialogProps) {
  // Existing daily trend data (from metrics API)
  const [data, setData] = useState<SpaceDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Find this space's session data
  const spaceSession = useMemo(() => {
    if (!spaceSessionData || !spaceId) return null;
    return spaceSessionData.find((s) => s.spaceId === spaceId) ?? null;
  }, [spaceSessionData, spaceId]);

  // Fetch daily trend data
  useEffect(() => {
    if (!open || !spaceId || !spaceName) return;

    setLoading(true);
    setError(null);
    setData(null);

    fetch("/api/metrics/detail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        startDate,
        endDate,
        spaceId,
        spaceName,
        operatingHours: {
          days: operatingHours.days,
          start_hour: operatingHours.startHour,
          end_hour: operatingHours.endHour,
        },
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Failed to fetch detail data");
        }
        return res.json();
      })
      .then((detail: SpaceDetailResponse) => {
        setData(detail);
      })
      .catch((err) => {
        setError(err.message);
      })
      .finally(() => {
        setLoading(false);
      });
  }, [open, spaceId, spaceName, startDate, endDate, operatingHours]);

  // Session duration histogram data
  const durationHistogram = useMemo(() => {
    if (!spaceSession || !sessionBucketMaxes) return [];
    const labels = buildBucketLabels(sessionBucketMaxes);
    return labels.map((label, i) => ({
      name: label,
      sessions: spaceSession.bucketCounts[i] ?? 0,
    }));
  }, [spaceSession, sessionBucketMaxes]);

  // Daily session count data (from raw sessions)
  const dailySessionCounts = useMemo(() => {
    if (!spaceSession) return [];
    const countByDate = new Map<string, number>();
    for (const s of spaceSession.sessions) {
      const date = s.start_time.split("T")[0];
      countByDate.set(date, (countByDate.get(date) ?? 0) + 1);
    }
    return Array.from(countByDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => {
        const d = new Date(date + "T00:00:00");
        return {
          date,
          dateLabel: d.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
          }),
          sessions: count,
        };
      });
  }, [spaceSession]);

  // Count operating days in the date range
  const operatingDayCount = useMemo(() => {
    const days = operatingHours.days;
    const start = new Date(startDate + "T00:00:00");
    const end = new Date(endDate + "T00:00:00");
    let count = 0;
    const current = new Date(start);
    while (current <= end) {
      if (days.includes(current.getDay())) count++;
      current.setDate(current.getDate() + 1);
    }
    return Math.max(1, count);
  }, [startDate, endDate, operatingHours.days]);

  // Average occupied minutes per hour of day.
  // Iterate day-by-day → hour-by-hour → check session overlaps.
  // This correctly handles multi-day sessions and avoids timezone pitfalls.
  const hourlyDistribution = useMemo(() => {
    if (!spaceSession) return [];
    const startH = parseInt(operatingHours.startHour.split(":")[0], 10);
    const endH = parseInt(operatingHours.endHour.split(":")[0], 10);

    // Accumulate occupied milliseconds per hour-of-day
    const occupiedMs = new Map<number, number>();
    for (let h = startH; h < endH; h++) {
      occupiedMs.set(h, 0);
    }

    // Pre-parse session timestamps
    const sessions = spaceSession.sessions.map((s) => ({
      start: new Date(s.start_time).getTime(),
      end: new Date(s.end_time).getTime(),
    }));

    // Walk through each operating day
    const current = new Date(startDate + "T00:00:00");
    const end = new Date(endDate + "T00:00:00");

    while (current <= end) {
      if (operatingHours.days.includes(current.getDay())) {
        for (let h = startH; h < endH; h++) {
          // Build slot boundaries for this specific day + hour
          const slotStart = new Date(current);
          slotStart.setHours(h, 0, 0, 0);
          const slotStartMs = slotStart.getTime();
          const slotEndMs = slotStartMs + 3_600_000; // +1 hour

          for (const s of sessions) {
            // Quick skip: session entirely before or after this slot
            if (s.end <= slotStartMs || s.start >= slotEndMs) continue;

            const overlapStart = Math.max(s.start, slotStartMs);
            const overlapEnd = Math.min(s.end, slotEndMs);
            occupiedMs.set(h, occupiedMs.get(h)! + (overlapEnd - overlapStart));
          }
        }
      }
      current.setDate(current.getDate() + 1);
    }

    // Convert to average minutes per hour
    return Array.from(occupiedMs.entries())
      .sort(([a], [b]) => a - b)
      .map(([hour, ms]) => {
        const avgMinutes = Math.round((ms / operatingDayCount / 60_000) * 10) / 10;
        return {
          hour: formatHour(hour),
          avgMinutes: Math.min(60, avgMinutes),
        };
      });
  }, [spaceSession, operatingHours, operatingDayCount, startDate, endDate]);

  // Busiest hour
  const busiestHour = useMemo(() => {
    if (hourlyDistribution.length === 0) return "-";
    const max = hourlyDistribution.reduce((a, b) =>
      b.avgMinutes > a.avgMinutes ? b : a
    );
    return max.avgMinutes > 0 ? max.hour : "-";
  }, [hourlyDistribution]);

  const tooltipStyle = {
    fontSize: 12,
    backgroundColor: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 6,
    color: "hsl(var(--popover-foreground))",
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-5xl max-h-[90vh] overflow-y-auto">
        {/* Sticky header */}
        <div className="sticky top-0 z-10 bg-background pb-3 -mx-6 px-6 pt-1 border-b">
          <DialogHeader>
            <DialogTitle>{spaceName ?? "Space Detail"}</DialogTitle>
            <DialogDescription>
              Usage details from {startDate} to {endDate}
            </DialogDescription>
          </DialogHeader>
        </div>

        {loading && !spaceSession && (
          <div className="flex h-64 items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        )}

        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        <div className="space-y-6">
          {/* Stats row */}
          {spaceSession && (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-7 gap-2">
              <StatCard
                label="Sessions/Day"
                value={spaceSession.avgSessionsPerDay.toFixed(1)}
              />
              <StatCard
                label="Avg Duration"
                value={`${spaceSession.avgSessionMinutes.toFixed(0)} min`}
              />
              <StatCard
                label="Utilization"
                value={`${spaceSession.utilizationAvg.toFixed(1)}%`}
              />
              <StatCard
                label="Avg Occupancy"
                value={spaceSession.avgOccupancy.toFixed(1)}
              />
              <StatCard
                label="Peak Occupancy"
                value={spaceSession.peakOccupancy.toFixed(0)}
              />
              <StatCard
                label="Capacity"
                value={
                  spaceSession.capacity != null
                    ? String(spaceSession.capacity)
                    : "-"
                }
              />
              <StatCard label="Busiest Hour" value={busiestHour} />
            </div>
          )}

          {/* Charts row 1: Duration histogram + Daily session count */}
          {spaceSession && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Session duration histogram */}
              <div className="rounded-lg border bg-card p-4">
                <h3 className="mb-2 text-sm font-medium">
                  Session Duration Distribution
                </h3>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart
                    data={durationHistogram}
                    margin={{ top: 5, right: 10, bottom: 5, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      className="opacity-30"
                    />
                    <XAxis
                      dataKey="name"
                      fontSize={11}
                      tickLine={false}
                      label={{
                        value: "Duration (minutes)",
                        position: "insideBottom",
                        offset: -3,
                        style: AXIS_LABEL_STYLE,
                      }}
                    />
                    <YAxis
                      fontSize={12}
                      allowDecimals={false}
                      label={{
                        value: "Sessions",
                        angle: -90,
                        position: "insideLeft",
                        style: AXIS_LABEL_STYLE,
                      }}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Bar
                      dataKey="sessions"
                      name="Sessions"
                      fill="#533AFD"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Daily session count */}
              <div className="rounded-lg border bg-card p-4">
                <h3 className="mb-2 text-sm font-medium">
                  Sessions Per Day
                </h3>
                {dailySessionCounts.length > 0 ? (
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart
                      data={dailySessionCounts}
                      margin={{ top: 5, right: 10, bottom: 5, left: 0 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        className="opacity-30"
                      />
                      <XAxis
                        dataKey="dateLabel"
                        fontSize={11}
                        interval="preserveStartEnd"
                        tickLine={false}
                      />
                      <YAxis
                        fontSize={12}
                        allowDecimals={false}
                        label={{
                          value: "Sessions",
                          angle: -90,
                          position: "insideLeft",
                          style: AXIS_LABEL_STYLE,
                        }}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Line
                        type="monotone"
                        dataKey="sessions"
                        name="Sessions"
                        stroke="#00B65E"
                        strokeWidth={2}
                        dot={
                          dailySessionCounts.length <= 31
                            ? { r: 2 }
                            : false
                        }
                      />
                    </LineChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
                    No session data
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Average usage by time of day */}
          {spaceSession && hourlyDistribution.length > 0 && (
            <div className="rounded-lg border bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">
                Average Usage by Time of Day
              </h3>
              <ResponsiveContainer width="100%" height={220}>
                <BarChart
                  data={hourlyDistribution}
                  margin={{ top: 5, right: 10, bottom: 5, left: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    className="opacity-30"
                  />
                  <XAxis
                    dataKey="hour"
                    fontSize={11}
                    tickLine={false}
                  />
                  <YAxis
                    fontSize={12}
                    domain={[0, 60]}
                    label={{
                      value: "Avg min / hr",
                      angle: -90,
                      position: "insideLeft",
                      style: AXIS_LABEL_STYLE,
                    }}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(value) => {
                      const v = Number(value);
                      const pct = Math.round((v / 60) * 100);
                      return [`${v} min avg (${pct}% of hour)`, "Usage"];
                    }}
                  />
                  <Bar
                    dataKey="avgMinutes"
                    name="Usage"
                    fill="#FF6118"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Existing daily occupancy trend (from metrics API) */}
          {data && !loading && (
            <div className="rounded-lg border bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">
                Daily Occupancy Trend
              </h3>
              {data.dailyTrend.length > 0 ? (
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart
                    data={data.dailyTrend}
                    margin={{ top: 5, right: 20, bottom: 5, left: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      className="opacity-30"
                    />
                    <XAxis
                      dataKey="dateLabel"
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                    />
                    <YAxis
                      tick={{ fontSize: 12 }}
                      label={{
                        value: "People",
                        angle: -90,
                        position: "insideLeft",
                        style: AXIS_LABEL_STYLE,
                      }}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Line
                      type="monotone"
                      dataKey="avgOccupancy"
                      name="Avg Occupancy"
                      stroke="#533AFD"
                      strokeWidth={2}
                      dot={
                        data.dailyTrend.length <= 31
                          ? { r: 2 }
                          : false
                      }
                    />
                    <Line
                      type="monotone"
                      dataKey="peakOccupancy"
                      name="Peak Occupancy"
                      stroke="#EA2161"
                      strokeWidth={2}
                      dot={
                        data.dailyTrend.length <= 31
                          ? { r: 2 }
                          : false
                      }
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">
                  No occupancy data available
                </div>
              )}
            </div>
          )}

          {loading && (
            <div className="flex h-32 items-center justify-center">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                Loading occupancy trend...
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
