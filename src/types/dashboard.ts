export interface Space {
  id: string;
  name: string;
  currentCount: number;
  capacity: number | null;
  function: string | null;
  label: string | null;
  neighborhood: string | null;
  floorId: string | null;
  floorName: string | null;
  buildingId: string | null;
  buildingName: string | null;
}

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

export interface Filters {
  startDate: string;
  endDate: string;
  operatingHours: {
    days: number[];
    startHour: string;
    endHour: string;
  };
  buildings: string[];
  floor: string | null;
  neighborhood: string | null;
  spaceTypes: string[];
  functions: string[];
  sortMetric: keyof DashboardMetrics;
  minMinutesPerDay: number | null;
}

export interface SpacesResponse {
  spaces: Space[];
  buildings: string[];
  floors: string[];
  neighborhoods: string[];
  spaceTypes: string[];
  functions: string[];
}

export interface MetricsResponse {
  metrics: DashboardMetrics[];
  generatedAt: string;
}

export interface DailyChartPoint {
  date: string;
  dateLabel: string;
  avgOccupancy: number;
  peakOccupancy: number;
  personHours: number;
}

export interface SpaceDetailResponse {
  spaceId: string;
  spaceName: string;
  dailyTrend: DailyChartPoint[];
  peakDay: {
    date: string;
    dateLabel: string;
    avgOccupancy: number;
    personHours: number;
  } | null;
}

// ---------------------------------------------------------------------------
// Session types
// ---------------------------------------------------------------------------

export interface RawSession {
  start_time: string;
  end_time: string;
  session_type: number;
}

export interface SpaceSessionData {
  spaceId: string;
  spaceName: string;
  buildingName: string | null;
  floorName: string | null;
  neighborhood: string | null;
  function: string | null;
  label: string | null;
  capacity: number | null;
  avgOccupancy: number;
  peakOccupancy: number;
  utilizationAvg: number;
  sessions: RawSession[];
  totalSessions: number;
  avgSessionMinutes: number;
  avgSessionsPerDay: number;
  /** Session counts per duration bucket (parallel to bucket boundaries) */
  bucketCounts: number[];
}

/** Configurable usage pattern category */
export interface UsageCategory {
  id: string;
  label: string;
  color: string;
  description: string;
  /** Min avg sessions/day (inclusive). null = no lower bound */
  minSessionsPerDay: number | null;
  /** Max avg sessions/day (inclusive). null = no upper bound */
  maxSessionsPerDay: number | null;
  /** Min avg duration in minutes (inclusive). null = no lower bound */
  minDuration: number | null;
  /** Max avg duration in minutes (inclusive). null = no upper bound */
  maxDuration: number | null;
}

export interface SessionsResponse {
  sessions: Record<string, RawSession[]>;
  generatedAt: string;
}

export type QuartileBucket = "q1" | "q2" | "q3" | "q4";

export const QUARTILE_COLORS: Record<QuartileBucket, string> = {
  q1: "#00AD97", // TIAA Teal
  q2: "#305AF3", // TIAA Blue
  q3: "#7B9EFF", // Light blue
  q4: "#041459", // TIAA Navy
};

export const METRIC_LABELS: Record<string, string> = {
  minutesOccupied: "Total Minutes Occupied",
  minutesPerDay: "Minutes / Day",
  timeUsedPercentage: "Time Used %",
  avgOccupancy: "Avg Occupancy",
  peakOccupancy: "Peak Occupancy",
  utilizationAvg: "Avg Utilization %",
  utilizationMax: "Peak Utilization %",
  personHours: "Person-Hours",
  vacancyRate: "Vacancy Rate %",
  entrances: "Entrances",
};
