import { NextResponse } from "next/server";
import { getHourlyMetrics } from "@/lib/density";
import type { MetricsFilter } from "@/lib/density";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { startDate, endDate, spaceIds, operatingHours } = body;

    if (!startDate || !endDate) {
      return NextResponse.json(
        { error: "startDate and endDate are required" },
        { status: 400 }
      );
    }

    if (!spaceIds || spaceIds.length === 0) {
      return NextResponse.json(
        { error: "spaceIds are required" },
        { status: 400 }
      );
    }

    const filter: MetricsFilter = {
      startDate,
      endDate,
      spaceIds,
    };

    if (operatingHours) {
      filter.operatingHours = {
        days: operatingHours.days,
        startHour: operatingHours.start_hour ?? operatingHours.startHour,
        endHour: operatingHours.end_hour ?? operatingHours.endHour,
      };
    }

    const hourlyData = await getHourlyMetrics(filter);

    // Slim the response to only the fields needed
    const slim: Record<string, Array<{ timestamp: string; occupancy_avg: number; occupancy_max: number; time_used_raw: number }>> = {};
    for (const [spaceId, buckets] of Object.entries(hourlyData)) {
      slim[spaceId] = buckets.map((b) => ({
        timestamp: b.timestamp,
        occupancy_avg: b.occupancy_avg,
        occupancy_max: b.occupancy_max,
        time_used_raw: b.time_used_raw,
      }));
    }

    return NextResponse.json({
      hourlyMetrics: slim,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Error fetching hourly metrics:", error);
    const message =
      error instanceof Error ? error.message : "Failed to fetch hourly metrics";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
