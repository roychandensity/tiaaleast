// =============================================================================
// Density.io API Client Service Layer
// =============================================================================

const DENSITY_API_KEY = process.env.DENSITY_API_KEY;
const DENSITY_API_BASE_URL =
  process.env.DENSITY_API_BASE_URL || "https://api.density.io";

// =============================================================================
// Types
// =============================================================================

/** Space as returned by the Density API (GET /v3/spaces) */
export interface DensitySpace {
  id: string;
  name: string;
  current_count: number;
  capacity: number | null;
  space_type: string; // building, floor, space, etc.
  function: string | null; // desk, conference_room, phone_booth, etc.
  labels: Array<{ id: string; name: string }>; // Array of label objects
  parent_id: string | null;
  floor_id: string | null;
  building_id: string | null;
  floor_name: string | null;
  building_name: string | null;
  children_ids: string[];
}

/** Processed space for the dashboard */
export interface Space {
  id: string;
  name: string;
  currentCount: number;
  capacity: number | null;
  function: string | null;
  label: string | null; // Primary space type label (e.g., "Huddle", "Nook", "Focus")
  neighborhood: string | null; // extracted from labels
  floorId: string | null;
  floorName: string | null;
  buildingId: string | null;
  buildingName: string | null;
}

/** Metrics response from Density (per-space values in analytics response) */
export interface SpaceMetrics {
  occupancy_avg: number;
  occupancy_max: number;
  occupancy_min: number;
  time_used_percentage: number;
  time_used_raw: number; // milliseconds
  utilization_avg: number;
  utilization_max: number;
  entrances: number;
  exits: number;
  up_time: number;
}

/** Computed dashboard metrics for a single space */
export interface DashboardMetrics {
  spaceId: string;
  spaceName: string;
  buildingName: string | null;
  floorName: string | null;
  neighborhood: string | null;
  function: string | null;
  label: string | null;
  capacity: number | null;
  minutesOccupied: number;
  minutesPerDay: number;
  timeUsedPercentage: number;
  avgOccupancy: number;
  peakOccupancy: number;
  utilizationAvg: number;
  utilizationMax: number;
  personHours: number;
  vacancyRate: number;
  entrances: number;
  lastOccupied: string | null;
  sensorOffline?: boolean;
  sensorOfflinePeriods?: Array<{ start: string; end: string }>;
}

/** Filter parameters for metrics queries */
export interface MetricsFilter {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  spaceIds?: string[];
  operatingHours?: {
    days: number[]; // 0=Sunday, 1=Monday, etc.
    startHour: string; // "08:00"
    endHour: string; // "18:00"
  };
  timeResolution?: string; // "total" | "day" | "week" | "month" etc.
}

// =============================================================================
// Base Fetch Wrapper
// =============================================================================

/**
 * Sleep utility for retry backoff
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Retry wrapper with exponential backoff.
 * Retries on 500+ errors, timeout errors, and rate limits (429).
 * Increased retries and longer delays for better reliability with concurrent requests.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 2,
  initialDelayMs = 1000
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if we should retry
      const is429 = lastError.message.includes("429");
      const is5xx = lastError.message.includes("500") || lastError.message.includes("502") || lastError.message.includes("503");
      const isTimeout = lastError.message.includes("timeout") || lastError.message.includes("acquire conn timeout");

      // Don't retry timeouts — the API can't handle the request, retrying
      // just wastes another 30s.  Only retry 429s and server errors.
      const shouldRetry = (is429 || is5xx) && !isTimeout;

      if (!shouldRetry || attempt === maxRetries) {
        throw lastError;
      }

      // Short backoff — the queue already limits concurrency so we don't
      // need aggressive delays.  429 gets a slightly longer pause.
      const baseDelay = is429 ? 3000 : initialDelayMs;
      const delayMs = baseDelay * Math.pow(1.5, attempt);

      console.log(
        `Density API request failed (attempt ${attempt + 1}/${maxRetries + 1})${is429 ? " - rate limited" : ""}, retrying in ${delayMs}ms...`
      );
      await sleep(delayMs);
    }
  }

  throw lastError;
}

/**
 * Request queue to prevent overwhelming the Density API.
 * Ensures only a limited number of concurrent requests are in flight.
 */
class RequestQueue {
  private queue: Array<{ task: () => Promise<void>; signal?: AbortSignal }> = [];
  private activeCount = 0;
  private readonly maxConcurrent: number;

  constructor(maxConcurrent = 2) {
    this.maxConcurrent = maxConcurrent;
  }

  /** Add a task to the queue. If signal is provided, the task is skipped if aborted. */
  async add<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      this.queue.push({
        task: async () => {
          // Skip if aborted while waiting in queue
          if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          try {
            const result = await fn();
            resolve(result);
          } catch (error) {
            reject(error);
          }
        },
        signal,
      });
      this.processQueue();
    });
  }

  /** Drop all queued (not yet started) tasks */
  clear(): void {
    this.queue.length = 0;
  }

  private async processQueue(): Promise<void> {
    if (this.activeCount >= this.maxConcurrent || this.queue.length === 0) {
      return;
    }

    this.activeCount++;
    const entry = this.queue.shift();

    if (entry) {
      // Skip aborted tasks without executing them
      if (entry.signal?.aborted) {
        this.activeCount--;
        this.processQueue();
        return;
      }
      try {
        await entry.task();
      } finally {
        this.activeCount--;
        this.processQueue();
      }
    }
  }
}

// Two separate queues so metrics never wait behind sessions
const sessionsQueue = new RequestQueue(4);   // sessions: bulk, can be slower
const metricsQueue  = new RequestQueue(3);   // metrics: fast lane, still rate-limited

/** Internal: execute a single Density API call with retry */
async function executeDensityCall(
  endpoint: string,
  options: RequestInit,
): Promise<Response> {
  if (!DENSITY_API_KEY) {
    throw new Error("DENSITY_API_KEY is not set.");
  }

  const url = `${DENSITY_API_BASE_URL}${endpoint}`;
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${DENSITY_API_KEY}`);
  headers.set("Content-Type", "application/json");

  return withRetry(async () => {
    console.log(`Executing Density API request: ${endpoint}`);
    const startTime = Date.now();

    const response = await fetch(url, {
      ...options,
      headers,
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
    });

    const duration = Date.now() - startTime;
    console.log(`Density API request completed: ${endpoint} (${duration}ms)`);

    if (!response.ok) {
      const body = await response.text().catch(() => "Unable to read body");
      throw new Error(
        `Density API error: ${response.status} ${response.statusText} - ${body}`
      );
    }

    return response;
  });
}

/**
 * Fetch wrapper for session calls — uses the sessions queue.
 */
export async function densityFetch(
  endpoint: string,
  options: RequestInit = {}
): Promise<Response> {
  return sessionsQueue.add(
    () => executeDensityCall(endpoint, options),
    options.signal ?? undefined,
  );
}

/**
 * Fetch wrapper for metrics/spaces calls — uses a separate, smaller queue.
 * Metrics never wait behind session calls, but are still rate-limited.
 */
export async function densityFetchDirect(
  endpoint: string,
  options: RequestInit = {}
): Promise<Response> {
  return metricsQueue.add(
    () => executeDensityCall(endpoint, options),
    options.signal ?? undefined,
  );
}

/** Clear all queued (not yet started) Density API requests */
export function clearDensityQueue(): void {
  sessionsQueue.clear();
  metricsQueue.clear();
}

// =============================================================================
// Internal Helpers
// =============================================================================

/**
 * Formats a Date for the Density API: "YYYY-MM-DDTHH:mm:ss" (no "Z", no ms).
 */
function formatDateForApi(d: Date): string {
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Builds the operating_hours object for the Density API from a MetricsFilter.
 * Handles both camelCase (startHour) and snake_case (start_hour) input keys,
 * and converts hour strings like "08:00" to integers like 8 as the API expects.
 * Returns undefined if no operating hours are configured.
 */
function buildApiOperatingHours(
  filter: MetricsFilter
): { days: number[]; start_hour: number; end_hour: number } | undefined {
  if (!filter.operatingHours) return undefined;

  const oh = filter.operatingHours as Record<string, unknown>;
  const rawStart = oh.startHour ?? oh.start_hour;
  const rawEnd = oh.endHour ?? oh.end_hour;

  const parseHour = (val: unknown): number => {
    if (typeof val === "number") return val;
    if (typeof val === "string") return parseInt(val.split(":")[0], 10);
    return 0;
  };

  return {
    days: filter.operatingHours.days,
    start_hour: parseHour(rawStart),
    end_hour: parseHour(rawEnd),
  };
}

/**
 * Extracts the neighborhood value from a DensitySpace labels array.
 * Looks for a label whose name includes "Neighborhood"
 */
function extractNeighborhood(labels: Array<{ id: string; name: string }>): string | null {
  if (!labels || !Array.isArray(labels)) return null;
  const neighborhoodLabel = labels.find((label) =>
    label.name.toLowerCase().includes("neighborhood")
  );
  return neighborhoodLabel?.name || null;
}

/**
 * Extracts the primary space type label from a DensitySpace labels array.
 * Labels are typically ordered: [general category, specific type, work style, ...]
 * Position 1 usually contains the specific type like "Huddle", "Nook", "Focus"
 * Position 0 is typically a broader category like "Alternate Workpoint", "Meeting workpoint"
 */
function extractSpaceTypeLabel(labels: Array<{ id: string; name: string }>): string | null {
  if (!labels || !Array.isArray(labels) || labels.length === 0) return null;

  // Try position 1 first (specific type like "Huddle", "Nook")
  if (labels.length > 1 && labels[1]?.name) {
    const label = labels[1].name;
    // Check if it's a specific space type (not a neighborhood or workstation type)
    if (!label.toLowerCase().includes("neighborhood") &&
        !label.toLowerCase().includes("workstation") &&
        !label.toLowerCase().includes("workpoint")) {
      return label;
    }
  }

  // Fallback to position 0
  if (labels[0]?.name) {
    return labels[0].name;
  }

  return null;
}

/**
 * Normalizes the daily metrics response from the Density API into an array
 * of SpaceMetrics with timestamps. Handles both possible shapes:
 *   - Array of { timestamp, ...metrics } (expected)
 *   - Object keyed by date string, e.g. { "2026-02-01": { ...metrics } }
 */
function normalizeDailyBuckets(
  raw: unknown
): (SpaceMetrics & { timestamp: string })[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "object") {
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length === 0) return [];
    // If keys look like dates/timestamps, treat as date-keyed map
    const [firstKey, firstVal] = entries[0];
    if (/^\d{4}-\d{2}/.test(firstKey) && typeof firstVal === "object") {
      return entries.map(([key, value]) => ({
        ...(value as SpaceMetrics),
        timestamp: key,
      }));
    }
  }
  return [];
}

/** Hierarchy info resolved from building→floor→space walk */
interface HierarchyInfo {
  buildingName: string | null;
  floorName: string | null;
}

/**
 * Fetches the raw flat array of all entities from the Density API.
 */
async function fetchAllEntities(): Promise<DensitySpace[]> {
  // Spaces bypass the queue — high priority, should not wait behind sessions
  const response = await densityFetchDirect("/v3/spaces");
  return response.json();
}

/**
 * Walks building→floor→space via children_ids to build a
 * spaceId→{buildingName, floorName} lookup map.
 */
function buildHierarchyLookup(
  entities: DensitySpace[]
): Map<string, HierarchyInfo> {
  const byId = new Map<string, DensitySpace>();
  for (const e of entities) {
    byId.set(e.id, e);
  }

  const lookup = new Map<string, HierarchyInfo>();

  const buildings = entities.filter((e) => e.space_type === "building");

  for (const building of buildings) {
    for (const floorId of building.children_ids ?? []) {
      const floor = byId.get(floorId);
      if (!floor) continue;

      if (floor.space_type === "space") {
        // Building has direct space children (no floor level)
        lookup.set(floor.id, {
          buildingName: building.name,
          floorName: null,
        });
        continue;
      }

      // Floor level — walk its children
      for (const spaceId of floor.children_ids ?? []) {
        const space = byId.get(spaceId);
        if (!space) continue;
        lookup.set(space.id, {
          buildingName: building.name,
          floorName: floor.name,
        });
      }
    }
  }

  return lookup;
}

/**
 * Converts a raw DensitySpace into a processed Space for the dashboard,
 * using hierarchy info to resolve building/floor names.
 */
function toDashboardSpace(
  raw: DensitySpace,
  hierarchy?: HierarchyInfo
): Space {
  return {
    id: raw.id,
    name: raw.name,
    currentCount: raw.current_count ?? 0,
    capacity: raw.capacity ?? null,
    function: raw.function ?? null,
    label: extractSpaceTypeLabel(raw.labels),
    neighborhood: extractNeighborhood(raw.labels),
    floorId: raw.floor_id,
    floorName: hierarchy?.floorName ?? raw.floor_name,
    buildingId: raw.building_id,
    buildingName: hierarchy?.buildingName ?? raw.building_name,
  };
}

// =============================================================================
// Space Functions
// =============================================================================

/**
 * Fetches all entities from the Density API, builds hierarchy, and returns:
 * - spaces: only space_type==="space" entities (no desks), enriched with building/floor names
 * - buildings: sorted list of unique building names
 */
export async function getSpacesAndBuildings(): Promise<{
  spaces: Space[];
  buildings: string[];
}> {
  const entities = await fetchAllEntities();
  const hierarchy = buildHierarchyLookup(entities);

  const spaces = entities
    .filter((e) => e.space_type === "space" && e.function !== "desk")
    .map((e) => toDashboardSpace(e, hierarchy.get(e.id)));

  const buildingNames = new Set<string>();
  for (const e of entities) {
    if (e.space_type === "building") {
      buildingNames.add(e.name);
    }
  }

  return {
    spaces,
    buildings: Array.from(buildingNames).sort(),
  };
}

/**
 * Fetches all spaces from the Density API (GET /v3/spaces).
 * Filters to space_type==="space" only, excludes desks.
 * Resolves building/floor names via hierarchy walk.
 */
export async function getSpaces(): Promise<Space[]> {
  const { spaces } = await getSpacesAndBuildings();
  return spaces;
}

// =============================================================================
// Metrics Functions
// =============================================================================

/**
 * Maximum days per single metrics API call.  The Density API struggles
 * (or times out) with ranges much larger than ~60 days, so we chunk.
 */
const MAX_METRICS_DAYS = 28;

/**
 * Fetches a single chunk of metrics from the Density API.
 */
async function getMetricsChunk(
  filter: MetricsFilter,
  signal?: AbortSignal
): Promise<Record<string, SpaceMetrics>> {
  const body: Record<string, unknown> = {
    metrics: ["occupancy", "time_used", "utilization"],
    start_date: filter.startDate.includes("T") ? filter.startDate : `${filter.startDate}T00:00:00`,
    end_date: filter.endDate.includes("T") ? filter.endDate : `${filter.endDate}T23:59:59`,
    time_resolution: filter.timeResolution || "total",
  };

  if (filter.spaceIds && filter.spaceIds.length > 0) {
    body.space_ids = filter.spaceIds;
  }

  const apiOH = buildApiOperatingHours(filter);
  if (apiOH) body.operating_hours = apiOH;

  const response = await densityFetchDirect("/v3/analytics/metrics", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });

  const data = await response.json();
  return data as Record<string, SpaceMetrics>;
}

/**
 * Merges two SpaceMetrics records by combining time-weighted values.
 * For "total" resolution the API returns aggregate values per space;
 * we need to combine them correctly across date chunks:
 *   - time_used_raw, entrances, exits: sum
 *   - occupancy_avg: weighted average by time_used_raw
 *   - occupancy_max, utilization_max: max
 *   - up_time: sum
 */
function mergeSpaceMetrics(a: SpaceMetrics, b: SpaceMetrics): SpaceMetrics {
  const totalTimeUsed = a.time_used_raw + b.time_used_raw;
  const weightA = totalTimeUsed > 0 ? a.time_used_raw / totalTimeUsed : 0.5;
  const weightB = 1 - weightA;

  return {
    occupancy_avg: a.occupancy_avg * weightA + b.occupancy_avg * weightB,
    occupancy_max: Math.max(a.occupancy_max, b.occupancy_max),
    occupancy_min: Math.min(a.occupancy_min, b.occupancy_min),
    time_used_percentage: 0, // recomputed by caller
    time_used_raw: totalTimeUsed,
    utilization_avg: 0, // recomputed by caller
    utilization_max: Math.max(a.utilization_max, b.utilization_max),
    entrances: a.entrances + b.entrances,
    exits: a.exits + b.exits,
    up_time: a.up_time + b.up_time,
  };
}

/**
 * Fetches analytics metrics from the Density API (POST /v3/analytics/metrics).
 * Automatically chunks date ranges > 58 days so the API doesn't time out.
 * Returns a record keyed by space ID with the corresponding SpaceMetrics.
 */
export async function getMetrics(
  filter: MetricsFilter,
  signal?: AbortSignal
): Promise<Record<string, SpaceMetrics>> {
  const startMs = new Date(filter.startDate).getTime();
  const endMs = new Date(filter.endDate).getTime();
  const daySpan = (endMs - startMs) / 86400000;

  // Short range — single call
  if (daySpan <= MAX_METRICS_DAYS) {
    return getMetricsChunk(filter, signal);
  }

  // Build date chunks (use UTC to avoid timezone boundary issues)
  const chunks: { start: string; end: string }[] = [];
  const end = new Date(filter.endDate + "T00:00:00Z");
  let cursor = new Date(filter.startDate + "T00:00:00Z");
  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + MAX_METRICS_DAYS);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    chunks.push({
      start: cursor.toISOString().split("T")[0],
      end: chunkEnd.toISOString().split("T")[0],
    });
    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  console.log(`Metrics: chunking ${Math.round(daySpan)} days into ${chunks.length} date windows`);

  // Fetch all chunks — use allSettled so partial data still shows if one chunk fails
  const settled = await Promise.allSettled(
    chunks.map((chunk) => {
      if (signal?.aborted) return Promise.resolve({} as Record<string, SpaceMetrics>);
      return getMetricsChunk(
        { ...filter, startDate: chunk.start, endDate: chunk.end },
        signal
      );
    })
  );

  // Merge across successful chunks (failed chunks are skipped)
  const merged: Record<string, SpaceMetrics> = {};
  let failedChunks = 0;
  for (const result of settled) {
    if (result.status === "rejected") {
      failedChunks++;
      console.warn("Metrics chunk failed:", result.reason?.message ?? result.reason);
      continue;
    }
    for (const [spaceId, metrics] of Object.entries(result.value)) {
      if (merged[spaceId]) {
        merged[spaceId] = mergeSpaceMetrics(merged[spaceId], metrics);
      } else {
        merged[spaceId] = metrics;
      }
    }
  }
  if (failedChunks > 0) {
    console.warn(`Metrics: ${failedChunks}/${chunks.length} chunks failed — showing partial data`);
  }

  return merged;
}

/**
 * Fetches daily-resolution metrics from the Density API for all spaces.
 * Returns a record keyed by space ID, where each value is an array of
 * SpaceMetrics objects with timestamps (one per daily bucket).
 */
export async function getDailyMetrics(
  filter: MetricsFilter
): Promise<Record<string, (SpaceMetrics & { timestamp: string })[]>> {
  const body: Record<string, unknown> = {
    metrics: ["occupancy", "time_used", "utilization"],
    start_date: filter.startDate.includes("T")
      ? filter.startDate
      : `${filter.startDate}T00:00:00`,
    end_date: filter.endDate.includes("T")
      ? filter.endDate
      : `${filter.endDate}T23:59:59`,
    time_resolution: "day",
  };

  if (filter.spaceIds && filter.spaceIds.length > 0) {
    body.space_ids = filter.spaceIds;
  }

  const apiOH = buildApiOperatingHours(filter);
  if (apiOH) body.operating_hours = apiOH;

  const response = await densityFetch("/v3/analytics/metrics", {
    method: "POST",
    body: JSON.stringify(body),
  });

  const data = await response.json();

  return data as Record<string, (SpaceMetrics & { timestamp: string })[]>;
}

// =============================================================================
// Dashboard Functions
// =============================================================================

/**
 * Counts the number of operating days between startDate and endDate
 * (inclusive) whose weekday is in the provided days array.
 */
function countOperatingDays(
  startDate: string,
  endDate: string,
  days: number[]
): number {
  const start = new Date(startDate);
  const end = new Date(endDate);
  let count = 0;
  const current = new Date(start);
  while (current <= end) {
    if (days.includes(current.getDay())) {
      count++;
    }
    current.setDate(current.getDate() + 1);
  }
  return count;
}

/**
 * Computes total available minutes from the filter's date range and
 * operating hours. This is the denominator for utilization %.
 */
function computeTotalAvailableMinutes(filter: MetricsFilter): number {
  const days = filter.operatingHours?.days ?? [0, 1, 2, 3, 4, 5, 6];
  const startHour = filter.operatingHours?.startHour ?? "00:00";
  const endHour = filter.operatingHours?.endHour ?? "23:59";

  const [sh, sm] = startHour.split(":").map(Number);
  const [eh, em] = endHour.split(":").map(Number);
  const minutesPerDay = eh * 60 + em - (sh * 60 + sm);

  const operatingDays = countOperatingDays(filter.startDate, filter.endDate, days);

  return operatingDays * minutesPerDay;
}

/**
 * Computes dashboard metrics for each space by combining raw metrics with
 * space metadata.
 *
 * Calculations:
 *   - minutesOccupied  = time_used_raw / 60_000 (ms to minutes)
 *   - utilizationAvg   = minutesOccupied / totalAvailableMinutes * 100
 *   - vacancyRate      = 100 - utilizationAvg
 *   - personHours      = (occupancy_avg * time_used_raw / 60_000) / 60
 *
 * Returns the array sorted by minutesOccupied ascending (least used first).
 */
export async function getDashboardData(
  filter: MetricsFilter,
  spaces: Space[],
  signal?: AbortSignal
): Promise<DashboardMetrics[]> {
  const spaceIds = spaces.map((s) => s.id);

  // Batch metrics — use larger batches and run them in parallel via the metrics queue
  const METRICS_BATCH_SIZE = 200;
  const metricsMap: Record<string, SpaceMetrics> = {};

  const batches: string[][] = [];
  for (let i = 0; i < spaceIds.length; i += METRICS_BATCH_SIZE) {
    batches.push(spaceIds.slice(i, i + METRICS_BATCH_SIZE));
  }
  console.log(`Fetching metrics: ${batches.length} batch(es) of up to ${METRICS_BATCH_SIZE} spaces`);

  const batchResults = await Promise.all(
    batches.map((batchIds) => {
      const batchFilter: MetricsFilter = { ...filter, spaceIds: batchIds };
      return getMetrics(batchFilter, signal);
    })
  );
  for (const result of batchResults) {
    Object.assign(metricsMap, result);
  }

  // TEMPORARILY DISABLED: Check sensor status for OA sensors
  // This was causing infinite reload issues - needs optimization
  // TODO: Re-enable with batching and proper error handling
  const sensorStatusMap = new Map<string, SensorStatusCheck>();

  /* Disabled to fix reload loop:
  try {
    sensorStatusMap = await checkSpaceSensorStatus(
      spaces,
      filter.startDate,
      filter.endDate
    );
  } catch (err) {
    console.error("Sensor status check failed (non-critical):", err);
    // Continue without sensor status - no warnings will be shown
  }
  */

  const totalAvailableMinutes = computeTotalAvailableMinutes(filter);

  const dashboardMetrics: DashboardMetrics[] = [];

  for (const space of spaces) {
    const metrics = metricsMap[space.id];
    if (!metrics) continue;

    const minutesOccupied = metrics.time_used_raw / 60_000;
    const days = filter.operatingHours?.days ?? [0, 1, 2, 3, 4, 5, 6];
    const operatingDayCount = countOperatingDays(filter.startDate, filter.endDate, days);
    const minutesPerDay = operatingDayCount > 0 ? minutesOccupied / operatingDayCount : 0;
    const utilizationAvg =
      totalAvailableMinutes > 0
        ? (minutesOccupied / totalAvailableMinutes) * 100
        : 0;
    const vacancyRate = 100 - utilizationAvg;
    const timeUsedPercentage = utilizationAvg;
    const personHours =
      (metrics.occupancy_avg * metrics.time_used_raw / 60_000) / 60;

    // Get sensor status for this space
    const sensorStatus = sensorStatusMap.get(space.id);

    dashboardMetrics.push({
      spaceId: space.id,
      spaceName: space.name,
      buildingName: space.buildingName,
      floorName: space.floorName,
      neighborhood: space.neighborhood,
      function: space.function,
      label: space.label,
      capacity: space.capacity,
      minutesOccupied,
      minutesPerDay,
      timeUsedPercentage,
      avgOccupancy: metrics.occupancy_avg,
      peakOccupancy: metrics.occupancy_max,
      utilizationAvg,
      utilizationMax: metrics.utilization_max,
      personHours,
      vacancyRate,
      entrances: metrics.entrances,
      lastOccupied: null,
      sensorOffline: sensorStatus?.wasOffline,
      sensorOfflinePeriods: sensorStatus?.offlinePeriods,
    });
  }

  // Sort by minutesOccupied ascending (least used first)
  dashboardMetrics.sort((a, b) => a.minutesOccupied - b.minutesOccupied);

  return dashboardMetrics;
}

// =============================================================================
// Raw Sessions
// =============================================================================

import type { RawSession } from "@/types/dashboard";

/**
 * Fetches raw session data from the Density API (POST /v3/analytics/sessions/raw).
 * Returns a record keyed by space ID, each containing an array of sessions.
 */
export async function getRawSessions(
  filter: MetricsFilter
): Promise<Record<string, RawSession[]>> {
  const body: Record<string, unknown> = {
    start_date: filter.startDate.includes("T")
      ? filter.startDate
      : `${filter.startDate}T00:00:00`,
    end_date: filter.endDate.includes("T")
      ? filter.endDate
      : `${filter.endDate}T23:59:59`,
  };

  if (filter.spaceIds && filter.spaceIds.length > 0) {
    body.space_ids = filter.spaceIds;
  }

  const response = await densityFetch("/v3/analytics/sessions/raw", {
    method: "POST",
    body: JSON.stringify(body),
  });

  const data = await response.json();

  // Debug: log what the API actually returned
  const spaceKeys = Object.keys(data);
  const firstKey = spaceKeys[0];
  const firstEntry = firstKey ? data[firstKey] : null;
  const firstSessionCount = firstEntry?.sessions?.length ?? 0;
  console.log(`Sessions API response: ${spaceKeys.length} spaces, first space has ${firstSessionCount} sessions`);
  if (spaceKeys.length === 0) {
    console.log("Sessions API returned empty object. Request body was:", JSON.stringify(body));
  }

  // Normalize: API returns { [spaceId]: { sessions: [...] } }
  const result: Record<string, RawSession[]> = {};
  for (const [spaceId, value] of Object.entries(data)) {
    const entry = value as { sessions?: RawSession[] };
    result[spaceId] = entry.sessions ?? [];
  }

  return result;
}

// =============================================================================
// Hourly Detail Functions
// =============================================================================

import type {
  DailyChartPoint,
  SpaceDetailResponse,
} from "@/types/dashboard";

/**
 * Formats an hour number (0-23) into a human-readable label like "8 AM", "12 PM".
 */
export function formatHourLabel(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

/**
 * Fetches hourly-resolution metrics from the Density API.
 * The API limits "hour" resolution to 7-day windows, so this function
 * automatically chunks the date range and merges the results.
 */
export async function getHourlyMetrics(
  filter: MetricsFilter
): Promise<Record<string, (SpaceMetrics & { timestamp: string })[]>> {
  const MAX_DAYS = 7;
  const start = new Date(
    filter.startDate.includes("T") ? filter.startDate : `${filter.startDate}T00:00:00`
  );
  const end = new Date(
    filter.endDate.includes("T") ? filter.endDate : `${filter.endDate}T23:59:59`
  );

  // Build 7-day chunks
  const chunks: { start: string; end: string }[] = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setDate(chunkEnd.getDate() + MAX_DAYS);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    chunks.push({
      start: formatDateForApi(cursor),
      end: formatDateForApi(chunkEnd),
    });
    cursor.setTime(chunkEnd.getTime());
    // Advance by 1ms to avoid overlap
    if (cursor < end) cursor.setMilliseconds(cursor.getMilliseconds() + 1);
  }

  // Fetch all chunks in parallel
  const chunkResults = await Promise.all(
    chunks.map(async (chunk) => {
      const body: Record<string, unknown> = {
        metrics: ["occupancy", "time_used", "utilization"],
        start_date: chunk.start,
        end_date: chunk.end,
        time_resolution: "hour",
      };

      if (filter.spaceIds && filter.spaceIds.length > 0) {
        body.space_ids = filter.spaceIds;
      }

      const apiOH = buildApiOperatingHours(filter);
      if (apiOH) body.operating_hours = apiOH;

      const response = await densityFetch("/v3/analytics/metrics", {
        method: "POST",
        body: JSON.stringify(body),
      });

      const chunkJson = await response.json();

      return chunkJson as Record<string, (SpaceMetrics & { timestamp: string })[]>;
    })
  );

  // Merge results across chunks
  const merged: Record<string, (SpaceMetrics & { timestamp: string })[]> = {};
  for (const chunkData of chunkResults) {
    for (const [spaceId, rawBuckets] of Object.entries(chunkData)) {
      if (!merged[spaceId]) merged[spaceId] = [];
      // Normalize: API may return an array or a date-keyed object
      const buckets = normalizeDailyBuckets(rawBuckets);
      if (buckets.length > 0) {
        merged[spaceId].push(...buckets);
      }
    }
  }

  return merged;
}

/**
 * Fetches daily metrics for a single space and processes them into a daily
 * trend line (one point per day) and identifies the peak day.
 * Uses getDailyMetrics (single API call, no chunking) instead of hourly.
 */
export async function getSpaceDetailData(
  filter: MetricsFilter,
  spaceId: string,
  spaceName: string
): Promise<SpaceDetailResponse> {
  const dailyFilter: MetricsFilter = {
    ...filter,
    spaceIds: [spaceId],
  };

  const rawData = await getDailyMetrics(dailyFilter);

  const bucketsRaw = rawData[spaceId];
  const buckets = normalizeDailyBuckets(bucketsRaw);

  // Build daily trend data points
  const dailyTrend: DailyChartPoint[] = buckets
    .map((bucket) => {
      const dateStr = bucket.timestamp.split("T")[0];
      const d = new Date(dateStr + "T00:00:00");
      const dateLabel = d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
      const ph =
        ((bucket.occupancy_avg ?? 0) * (bucket.time_used_raw ?? 0)) /
        60_000 /
        60;
      return {
        date: dateStr,
        dateLabel,
        avgOccupancy: Math.round((bucket.occupancy_avg ?? 0) * 10) / 10,
        peakOccupancy: Math.round((bucket.occupancy_max ?? 0) * 10) / 10,
        personHours: Math.round(ph * 10) / 10,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  // Find peak day (highest person-hours)
  let peakDay: SpaceDetailResponse["peakDay"] = null;
  if (dailyTrend.length > 0) {
    let maxPH = 0;
    let peakEntry: DailyChartPoint | null = null;
    for (const entry of dailyTrend) {
      if (entry.personHours > maxPH) {
        maxPH = entry.personHours;
        peakEntry = entry;
      }
    }
    if (peakEntry && maxPH > 0) {
      peakDay = {
        date: peakEntry.date,
        dateLabel: new Date(peakEntry.date + "T00:00:00").toLocaleDateString(
          "en-US",
          { weekday: "long", month: "long", day: "numeric" }
        ),
        avgOccupancy: peakEntry.avgOccupancy,
        personHours: peakEntry.personHours,
      };
    }
  }

  return {
    spaceId,
    spaceName,
    dailyTrend,
    peakDay,
  };
}

// =============================================================================
// Sensor Status & Mapping
// =============================================================================

import { readFile } from "fs/promises";
import { join } from "path";

interface SensorMapping {
  spaceName: string;
  serialNumber: string;
  sensorType: string;
  building: string;
  floor: string;
}

interface SensorHeartbeat {
  timestamp: string;
  online: boolean;
}

interface SensorStatusCheck {
  serialNumber: string;
  wasOffline: boolean;
  offlinePeriods: Array<{ start: string; end: string }>;
}

let sensorMappingCache: Map<string, SensorMapping> | null = null;

/**
 * Loads the sensor mapping CSV and creates a map of space name -> sensor info.
 * Only includes OA (ob1) sensors.
 */
async function loadSensorMapping(): Promise<Map<string, SensorMapping>> {
  if (sensorMappingCache) return sensorMappingCache;

  try {
    const csvPath = join(process.cwd(), "data", "sensor-mapping.csv");
    const csvContent = await readFile(csvPath, "utf-8");
    const lines = csvContent.split("\n").slice(1); // Skip header

    const mapping = new Map<string, SensorMapping>();

    for (const line of lines) {
      if (!line.trim()) continue;

      const [
        organization,
        building,
        floor,
        spaceName,
        iwmsId,
        functionType,
        serialNumber,
        sensorType,
        status,
        lastHeartbeat,
      ] = line.split(",");

      // Only include OA sensors (ob1 type)
      if (sensorType === "ob1" && spaceName && serialNumber) {
        mapping.set(spaceName.trim(), {
          spaceName: spaceName.trim(),
          serialNumber: serialNumber.trim(),
          sensorType: sensorType.trim(),
          building: building?.trim() || "",
          floor: floor?.trim() || "",
        });
      }
    }

    sensorMappingCache = mapping;
    console.log(`Loaded ${mapping.size} OA sensor mappings`);
    return mapping;
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    if (errorMsg.includes("ENOENT")) {
      console.warn("Sensor mapping CSV not found. Sensor status checking disabled.");
    } else {
      console.error("Failed to load sensor mapping:", error);
    }
    return new Map();
  }
}

/**
 * Fetches sensor health from Density API v3 for a given time range.
 * Uses: GET /v3/sensors/health
 * Docs: https://developers.density.io/docs/#operation/sensors_health_v3
 *
 * Returns whether the sensor was offline at any point during the range.
 */
async function checkSensorStatus(
  serialNumber: string,
  startDate: string,
  endDate: string
): Promise<SensorStatusCheck> {
  try {
    // Format timestamps for the API
    const startTime = startDate.includes("T") ? startDate : `${startDate}T00:00:00`;
    const endTime = endDate.includes("T") ? endDate : `${endDate}T23:59:59`;

    // Fetch sensor health from Density API v3
    const params = new URLSearchParams({
      serial: serialNumber,
      start_time: startTime,
      end_time: endTime,
    });

    const response = await densityFetch(
      `/v3/sensors/health?${params}`
    );

    const data = await response.json();

    // Parse the health data response
    // The exact structure may vary - adjust based on actual API response
    // Expected structure: { serial: string, health: { timestamp: string, online: boolean }[] }
    const healthData = Array.isArray(data) ? data : (data.health || []);

    // Analyze health data to find offline periods
    const offlinePeriods: Array<{ start: string; end: string }> = [];
    let currentOfflineStart: string | null = null;

    for (let i = 0; i < healthData.length; i++) {
      const record = healthData[i];
      const isOnline = record.online ?? (record.status === "online");
      const timestamp = record.timestamp || record.time;

      if (!isOnline && currentOfflineStart === null) {
        currentOfflineStart = timestamp;
      } else if (isOnline && currentOfflineStart !== null) {
        offlinePeriods.push({
          start: currentOfflineStart,
          end: timestamp,
        });
        currentOfflineStart = null;
      }
    }

    // If still offline at the end
    if (currentOfflineStart !== null) {
      offlinePeriods.push({
        start: currentOfflineStart,
        end: endTime,
      });
    }

    return {
      serialNumber,
      wasOffline: offlinePeriods.length > 0,
      offlinePeriods,
    };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);

    // Only log non-404 errors (sensor might not exist in system)
    if (!errorMsg.includes("404")) {
      console.error(`Failed to check sensor status for ${serialNumber}:`, error);
    }

    // If we can't check, assume it was online (don't flag erroneously)
    return {
      serialNumber,
      wasOffline: false,
      offlinePeriods: [],
    };
  }
}

/**
 * Checks sensor status for spaces in batches to avoid rate limits.
 * Returns a map of space ID -> sensor status info.
 */
export async function checkSpaceSensorStatus(
  spaces: Space[],
  startDate: string,
  endDate: string
): Promise<Map<string, SensorStatusCheck>> {
  const mapping = await loadSensorMapping();
  const statusMap = new Map<string, SensorStatusCheck>();

  // Match spaces to sensors by name
  const checksToRun: Array<{ spaceId: string; spaceName: string; serialNumber: string }> = [];

  for (const space of spaces) {
    const sensorInfo = mapping.get(space.name);
    if (sensorInfo) {
      checksToRun.push({
        spaceId: space.id,
        spaceName: space.name,
        serialNumber: sensorInfo.serialNumber,
      });
    }
  }

  console.log(`Checking sensor status for ${checksToRun.length} spaces in batches`);

  // Process in batches of 20 to avoid rate limits
  const BATCH_SIZE = 20;
  const BATCH_DELAY_MS = 1000; // Wait 1 second between batches

  for (let i = 0; i < checksToRun.length; i += BATCH_SIZE) {
    const batch = checksToRun.slice(i, i + BATCH_SIZE);

    // Process batch in parallel
    const batchResults = await Promise.allSettled(
      batch.map(async (check) => {
        const status = await checkSensorStatus(
          check.serialNumber,
          startDate,
          endDate
        );
        return { spaceId: check.spaceId, status };
      })
    );

    // Collect successful results
    for (const result of batchResults) {
      if (result.status === "fulfilled") {
        statusMap.set(result.value.spaceId, result.value.status);
      }
    }

    // Wait before next batch (except for the last batch)
    if (i + BATCH_SIZE < checksToRun.length) {
      await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
    }
  }

  console.log(`Sensor status check completed: ${statusMap.size}/${checksToRun.length} succeeded`);
  return statusMap;
}

// =============================================================================
// Filter Extraction Helpers
// =============================================================================

/**
 * Extracts unique floor names from an array of spaces.
 * Filters out null values and returns sorted unique names.
 */
export function getFloors(spaces: Space[]): string[] {
  const floors = new Set<string>();
  for (const space of spaces) {
    if (space.floorName !== null) {
      floors.add(space.floorName);
    }
  }
  return Array.from(floors).sort();
}

/**
 * Extracts unique neighborhoods from an array of spaces.
 * Filters out null values and returns sorted unique names.
 */
export function getNeighborhoods(spaces: Space[]): string[] {
  const neighborhoods = new Set<string>();
  for (const space of spaces) {
    if (space.neighborhood !== null) {
      neighborhoods.add(space.neighborhood);
    }
  }
  return Array.from(neighborhoods).sort();
}

/**
 * Extracts unique function (space type) values from an array of spaces.
 * Filters out null values and returns sorted unique names.
 */
export function getSpaceTypes(spaces: Space[]): string[] {
  const types = new Set<string>();
  for (const space of spaces) {
    // Use label if available, otherwise fall back to formatted function
    const type = space.label || (space.function ? formatSpaceType(space.function) : null);
    if (type !== null) {
      types.add(type);
    }
  }
  return Array.from(types).sort();
}

/**
 * Extracts unique raw function values (e.g., conference_room, phone_booth, desk)
 * from an array of spaces. Filters out null values and returns sorted unique names.
 */
export function getFunctions(spaces: Space[]): string[] {
  const fns = new Set<string>();
  for (const space of spaces) {
    if (space.function !== null) {
      fns.add(space.function);
    }
  }
  return Array.from(fns).sort();
}

function formatSpaceType(type: string): string {
  return type
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
