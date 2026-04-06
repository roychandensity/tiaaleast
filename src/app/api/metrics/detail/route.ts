import { NextResponse } from "next/server";
import { getSpaceDetailData } from "@/lib/density";
import type { MetricsFilter } from "@/lib/density";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const { startDate, endDate, spaceId, spaceName, operatingHours } = body;

    if (!startDate || !endDate || !spaceId || !spaceName) {
      return NextResponse.json(
        { error: "startDate, endDate, spaceId, and spaceName are required" },
        { status: 400 }
      );
    }

    const filter: MetricsFilter = {
      startDate,
      endDate,
    };

    if (operatingHours) {
      filter.operatingHours = {
        days: operatingHours.days,
        startHour: operatingHours.start_hour ?? operatingHours.startHour,
        endHour: operatingHours.end_hour ?? operatingHours.endHour,
      };
    }

    const detail = await getSpaceDetailData(filter, spaceId, spaceName);

    return NextResponse.json(detail);
  } catch (error) {
    console.error("Error fetching space detail:", error);
    const message =
      error instanceof Error ? error.message : "Failed to fetch space detail";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
