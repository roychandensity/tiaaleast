import { NextResponse } from "next/server";
import { getSpaces, getRawSessions, clearDensityQueue } from "@/lib/density";
import type { MetricsFilter } from "@/lib/density";
import type { RawSession } from "@/types/dashboard";
import { cacheGet, cacheSet } from "@/lib/cache";

const BATCH_SIZE = 200;
const MAX_SESSION_DAYS = 59; // API limit is 60 days, use 59 for safety

function chunkDateRange(startDate: string, endDate: string): Array<{ start: string; end: string }> {
  const chunks: Array<{ start: string; end: string }> = [];
  // Parse as UTC midnight to avoid timezone issues
  const end = new Date(endDate + "T00:00:00Z");
  let cursor = new Date(startDate + "T00:00:00Z");

  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + MAX_SESSION_DAYS);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());

    chunks.push({
      start: cursor.toISOString().split("T")[0],
      end: chunkEnd.toISOString().split("T")[0],
    });

    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return chunks;
}

export async function POST(request: Request) {
  const signal = request.signal;

  try {
    const body = await request.json();
    const { startDate, endDate, spaceIds, operatingHours } = body;

    if (!startDate || !endDate) {
      return NextResponse.json(
        { error: "startDate and endDate are required" },
        { status: 400 }
      );
    }

    let ids: string[] = spaceIds ?? [];
    if (ids.length === 0) {
      const allSpaces = await getSpaces();
      ids = allSpaces.map((s) => s.id);
    }

    // Check cache
    const sortedIds = [...ids].sort();
    const cacheKey = `sessions:${startDate}:${endDate}:${sortedIds.join(",")}`;
    const cached = cacheGet<object>(cacheKey);
    if (cached) {
      console.log("Cache hit: sessions");
      return NextResponse.json(cached);
    }

    const ohFilter = operatingHours
      ? {
          days: operatingHours.days,
          startHour: operatingHours.start_hour ?? operatingHours.startHour,
          endHour: operatingHours.end_hour ?? operatingHours.endHour,
        }
      : undefined;

    // Sessions API has a 60-day limit per request — chunk the date range
    console.log(`CHUNK_V2: startDate=${startDate} endDate=${endDate}`);
    const dateChunks = chunkDateRange(startDate, endDate);
    console.log(`CHUNK_V2: ${dateChunks.length} chunks:`, dateChunks.map(c => `${c.start} -> ${c.end}`));

    // Build all (dateChunk, spaceBatch) pairs
    const tasks: Array<{ dateChunk: { start: string; end: string }; batchIds: string[] }> = [];
    for (const dateChunk of dateChunks) {
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        tasks.push({ dateChunk, batchIds: ids.slice(i, i + BATCH_SIZE) });
      }
    }

    console.log(`Sessions: ${tasks.length} API call(s) for ${ids.length} spaces, ${dateChunks.length} date chunk(s)`);

    // Process tasks sequentially to avoid OOM from too many concurrent large responses
    const allSessions: Record<string, RawSession[]> = {};
    let failedCount = 0;

    for (const { dateChunk, batchIds } of tasks) {
      if (signal.aborted) {
        clearDensityQueue();
        return NextResponse.json({ sessions: {}, generatedAt: new Date().toISOString() });
      }

      try {
        const filter: MetricsFilter = {
          startDate: dateChunk.start,
          endDate: dateChunk.end,
          spaceIds: batchIds,
          operatingHours: ohFilter,
        };
        const result = await getRawSessions(filter);

        for (const [spaceId, sessions] of Object.entries(result)) {
          if (allSessions[spaceId]) {
            allSessions[spaceId].push(...sessions);
          } else {
            allSessions[spaceId] = sessions;
          }
        }
      } catch (err) {
        failedCount++;
        console.warn("Sessions batch failed:", err instanceof Error ? err.message : err);
      }
    }
    if (failedCount > 0) {
      console.warn(`Sessions: ${failedCount}/${tasks.length} batches failed — showing partial data`);
    }

    const totalSessions = Object.values(allSessions).reduce((sum, arr) => sum + arr.length, 0);
    console.log(`Sessions: loaded ${totalSessions} total sessions across ${Object.keys(allSessions).length} spaces`);

    const responseData = {
      sessions: allSessions,
      generatedAt: new Date().toISOString(),
    };
    const daySpan = (new Date(endDate).getTime() - new Date(startDate).getTime()) / 86400000;
    const cacheTtl = daySpan > 60 ? 30 * 60 * 1000 : 5 * 60 * 1000;
    cacheSet(cacheKey, responseData, cacheTtl);

    return NextResponse.json(responseData);
  } catch (error) {
    if (signal.aborted) {
      clearDensityQueue();
      return NextResponse.json({ sessions: {}, generatedAt: new Date().toISOString() });
    }
    console.error("Error fetching sessions:", error);
    const message = error instanceof Error ? error.message : "Failed to fetch sessions";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
