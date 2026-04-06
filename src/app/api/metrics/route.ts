import { NextResponse } from "next/server";
import { getSpaces, getDashboardData, clearDensityQueue } from "@/lib/density";
import type { MetricsFilter } from "@/lib/density";
import { cacheGet, cacheSet } from "@/lib/cache";

export async function POST(request: Request) {
  const signal = request.signal;

  try {
    const body = await request.json();

    const {
      startDate,
      endDate,
      spaceIds,
      spaces: clientSpaces,
      operatingHours,
      timeResolution = "total",
    } = body;

    if (!startDate || !endDate) {
      return NextResponse.json(
        { error: "startDate and endDate are required" },
        { status: 400 }
      );
    }

    // Build cache key from request params
    const idList = clientSpaces?.length > 0
      ? clientSpaces.map((s: { id: string }) => s.id).sort().join(",")
      : (spaceIds ?? []).sort().join(",");
    const cacheKey = `metrics:${startDate}:${endDate}:${idList}:${JSON.stringify(operatingHours ?? {})}:${timeResolution}`;
    const cached = cacheGet<object>(cacheKey);
    if (cached) {
      console.log("Cache hit: metrics");
      return NextResponse.json(cached);
    }

    // Use client-provided spaces if available, otherwise fetch from API
    let spaces;
    if (clientSpaces && clientSpaces.length > 0) {
      spaces = clientSpaces;
    } else {
      const allSpaces = await getSpaces();
      spaces =
        spaceIds && spaceIds.length > 0
          ? allSpaces.filter((s: { id: string }) => spaceIds.includes(s.id))
          : allSpaces;
    }

    if (signal.aborted) {
      clearDensityQueue();
      return NextResponse.json({ metrics: [], generatedAt: new Date().toISOString() });
    }

    const filter: MetricsFilter = {
      startDate,
      endDate,
      timeResolution,
    };

    if (operatingHours) {
      filter.operatingHours = {
        days: operatingHours.days,
        startHour: operatingHours.start_hour ?? operatingHours.startHour,
        endHour: operatingHours.end_hour ?? operatingHours.endHour,
      };
    }

    // getDashboardData fetches metrics internally and computes dashboard values
    // Pass signal so in-flight Density API calls are cancelled on client disconnect
    const metrics = await getDashboardData(filter, spaces, signal);

    if (signal.aborted) {
      clearDensityQueue();
      return NextResponse.json({ metrics: [], generatedAt: new Date().toISOString() });
    }

    const result = {
      metrics,
      generatedAt: new Date().toISOString(),
    };
    // Cache longer for large date ranges (30 min vs 5 min)
    const daySpan = (new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400000;
    const cacheTtl = daySpan > 60 ? 30 * 60 * 1000 : 5 * 60 * 1000;
    cacheSet(cacheKey, result, cacheTtl);

    return NextResponse.json(result);
  } catch (error) {
    if (signal.aborted) {
      clearDensityQueue();
      return NextResponse.json({ metrics: [], generatedAt: new Date().toISOString() });
    }
    console.error("Error fetching metrics:", error);
    const message =
      error instanceof Error ? error.message : "Failed to fetch metrics";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
