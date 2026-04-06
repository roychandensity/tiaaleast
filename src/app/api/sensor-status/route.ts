import { NextResponse } from "next/server";
import { checkSpaceSensorStatus } from "@/lib/density";
import type { Space } from "@/lib/density";

// Cache for sensor status results
// Key: `${spaceIds.join(',')}_${startDate}_${endDate}`
// Value: { data: Map, timestamp: number }
const sensorStatusCache = new Map<
  string,
  {
    data: Map<string, { serialNumber: string; wasOffline: boolean; offlinePeriods: Array<{ start: string; end: string }> }>;
    timestamp: number;
  }
>();

const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { spaces, startDate, endDate } = body;

    if (!spaces || !Array.isArray(spaces) || !startDate || !endDate) {
      return NextResponse.json(
        { error: "spaces (array), startDate, and endDate are required" },
        { status: 400 }
      );
    }

    // Generate cache key
    const spaceIds = spaces.map((s: Space) => s.id).sort().join(",");
    const cacheKey = `${spaceIds}_${startDate}_${endDate}`;

    // Check cache
    const cached = sensorStatusCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      console.log(`Sensor status cache hit (${spaces.length} spaces)`);
      return NextResponse.json({
        sensorStatus: Object.fromEntries(cached.data),
        cached: true,
        generatedAt: new Date(cached.timestamp).toISOString(),
      });
    }

    // Cache miss - check sensor status
    console.log(`Sensor status cache miss - checking ${spaces.length} spaces`);
    const sensorStatusMap = await checkSpaceSensorStatus(
      spaces,
      startDate,
      endDate
    );

    // Cache the results
    sensorStatusCache.set(cacheKey, {
      data: sensorStatusMap,
      timestamp: Date.now(),
    });

    // Clean up old cache entries (older than 1 hour)
    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    for (const [key, value] of sensorStatusCache.entries()) {
      if (value.timestamp < oneHourAgo) {
        sensorStatusCache.delete(key);
      }
    }

    return NextResponse.json({
      sensorStatus: Object.fromEntries(sensorStatusMap),
      cached: false,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Error checking sensor status:", error);
    const message =
      error instanceof Error ? error.message : "Failed to check sensor status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
