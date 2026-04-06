/**
 * Generate the "Least Used Open Collaboration Spaces" report for 8625 Nuveen Hall - CLT
 * Mirrors the Biggs Hall PDF report structure.
 *
 * Usage: node scripts/generate-nubine-report.mjs
 */

import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  WidthType, AlignmentType, BorderStyle, HeadingLevel, PageBreak,
} from "docx";
import { writeFileSync } from "fs";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const API_KEY = process.env.DENSITY_API_KEY;
const API_BASE = process.env.DENSITY_API_BASE_URL || "https://api.density.io";
const BUILDING_NAME = "8625 Nuveen Hall - CLT";
const FUNCTION_FILTER = "open_collaboration_space";
const START_DATE = "2025-09-01";
const END_DATE = "2026-02-28";
const OP_DAYS = [1, 2, 3, 4, 5]; // Mon-Fri
const OP_START_HOUR = 8;
const OP_END_HOUR = 18;
const MIN_SESSION_SEC = 60;
const MERGE_GAP_SEC = 300;
const MAX_METRICS_DAYS = 28;
const MAX_SESSION_DAYS = 59;

// Category definitions matching the dashboard (eval order)
const CATEGORIES = [
  { id: "unused", label: "Unused", description: "Essentially empty spaces", minSess: 0, maxSess: 0, minDur: null, maxDur: null },
  { id: "heavy", label: "Heavy Use", description: "Frequently used with long sessions", minSess: 3, maxSess: null, minDur: 20, maxDur: null },
  { id: "deep", label: "Deep Use", description: "Infrequent but meaningful use", minSess: 1, maxSess: 2, minDur: 20, maxDur: null },
  { id: "short_visits", label: "Short Visits", description: "High turnover, brief use", minSess: 2, maxSess: null, minDur: null, maxDur: 15 },
  { id: "moderate", label: "Moderate Use", description: "Standard usage patterns", minSess: null, maxSess: null, minDur: 10, maxDur: 20 },
  { id: "light", label: "Light Use", description: "Underutilized or very short visits", minSess: null, maxSess: null, minDur: null, maxDur: null },
];

const DISPLAY_ORDER = ["unused", "light", "short_visits", "moderate", "deep", "heavy"];
const BUCKET_THRESHOLDS = [15, 30, 60];

// ---------------------------------------------------------------------------
// Density API helpers
// ---------------------------------------------------------------------------

async function densityFetch(path, options = {}, retries = 3) {
  const url = `${API_BASE}${path}`;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(120000),
        headers: {
          Authorization: `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
          ...options.headers,
        },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Density API ${res.status} ${path}: ${text.substring(0, 200)}`);
      }
      return res;
    } catch (err) {
      if (attempt < retries) {
        console.warn(`  Retry ${attempt}/${retries} for ${path}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      } else throw err;
    }
  }
}

function chunkDateRange(startDate, endDate, maxDays) {
  const chunks = [];
  const end = new Date(endDate + "T00:00:00Z");
  let cursor = new Date(startDate + "T00:00:00Z");
  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDays);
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

// GET /v3/spaces — returns flat array of all entities
async function getAllEntities() {
  console.log("Fetching all entities from Density API...");
  const res = await densityFetch("/v3/spaces");
  return res.json(); // Returns array
}

function buildHierarchy(entities) {
  const byId = new Map();
  for (const e of entities) byId.set(e.id, e);

  const lookup = new Map();
  const buildings = entities.filter((e) => e.space_type === "building");

  for (const building of buildings) {
    for (const floorId of building.children_ids ?? []) {
      const floor = byId.get(floorId);
      if (!floor) continue;
      if (floor.space_type === "space") {
        lookup.set(floor.id, { buildingName: building.name, floorName: null });
        continue;
      }
      for (const spaceId of floor.children_ids ?? []) {
        lookup.set(spaceId, { buildingName: building.name, floorName: floor.name });
      }
    }
  }
  return lookup;
}

function extractSpaceTypeLabel(labels) {
  if (!labels || labels.length === 0) return null;
  if (labels.length > 1 && labels[1]?.name) {
    const label = labels[1].name;
    if (!label.toLowerCase().includes("neighborhood") &&
        !label.toLowerCase().includes("workstation") &&
        !label.toLowerCase().includes("workpoint")) {
      return label;
    }
  }
  return labels[0]?.name || null;
}

function getSpaces(entities) {
  const hierarchy = buildHierarchy(entities);
  return entities
    .filter((e) => e.space_type === "space" && e.function !== "desk")
    .map((e) => {
      const h = hierarchy.get(e.id);
      return {
        id: e.id,
        name: e.name,
        capacity: e.capacity,
        function: e.function,
        label: extractSpaceTypeLabel(e.labels || []),
        floorName: h?.floorName ?? e.floor_name,
        buildingName: h?.buildingName ?? e.building_name,
      };
    });
}

// POST /v3/analytics/metrics
async function getMetrics(spaceIds) {
  console.log(`Fetching metrics for ${spaceIds.length} spaces...`);
  const dateChunks = chunkDateRange(START_DATE, END_DATE, MAX_METRICS_DAYS);
  const merged = {};

  for (let ci = 0; ci < dateChunks.length; ci++) {
    const chunk = dateChunks[ci];
    if (ci > 0) await new Promise((r) => setTimeout(r, 3000)); // rate limit
    console.log(`  Metrics chunk ${ci + 1}/${dateChunks.length}: ${chunk.start} → ${chunk.end}`);
    const body = {
      metrics: ["occupancy", "time_used", "utilization"],
      start_date: `${chunk.start}T00:00:00`,
      end_date: `${chunk.end}T23:59:59`,
      time_resolution: "total",
      space_ids: spaceIds,
      operating_hours: { days: OP_DAYS, start_hour: OP_START_HOUR, end_hour: OP_END_HOUR },
    };

    try {
      const res = await densityFetch("/v3/analytics/metrics", {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = await res.json();

      for (const [spaceId, metrics] of Object.entries(data)) {
        if (!merged[spaceId]) {
          merged[spaceId] = metrics;
        } else {
          const a = merged[spaceId];
          const b = metrics;
          const totalTime = a.time_used_raw + b.time_used_raw;
          const wA = totalTime > 0 ? a.time_used_raw / totalTime : 0.5;
          merged[spaceId] = {
            occupancy_avg: a.occupancy_avg * wA + b.occupancy_avg * (1 - wA),
            occupancy_max: Math.max(a.occupancy_max, b.occupancy_max),
            time_used_raw: totalTime,
            utilization_avg: 0,
            utilization_max: Math.max(a.utilization_max || 0, b.utilization_max || 0),
            entrances: (a.entrances || 0) + (b.entrances || 0),
            up_time: (a.up_time || 0) + (b.up_time || 0),
          };
        }
      }
    } catch (err) {
      console.warn(`  Warning: metrics chunk failed (skipping): ${err.message}`);
    }
  }
  return merged;
}

// POST /v3/analytics/sessions/raw
async function getSessions(spaceIds) {
  console.log(`Fetching sessions for ${spaceIds.length} spaces...`);
  const dateChunks = chunkDateRange(START_DATE, END_DATE, MAX_SESSION_DAYS);
  const allSessions = {};

  for (const chunk of dateChunks) {
    console.log(`  Sessions chunk ${chunk.start} → ${chunk.end}`);
    const body = {
      start_date: `${chunk.start}T00:00:00`,
      end_date: `${chunk.end}T23:59:59`,
      space_ids: spaceIds,
    };

    try {
      const res = await densityFetch("/v3/analytics/sessions/raw", {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = await res.json(); // { [spaceId]: { sessions: [...] } }

      for (const [spaceId, value] of Object.entries(data)) {
        const sessions = value.sessions ?? [];
        if (!allSessions[spaceId]) allSessions[spaceId] = [];
        allSessions[spaceId].push(...sessions);
      }
    } catch (err) {
      console.warn(`  Warning: session chunk failed: ${err.message}`);
    }
  }
  return allSessions;
}

// ---------------------------------------------------------------------------
// Session processing
// ---------------------------------------------------------------------------

function cleanSessions(raw) {
  const filtered = raw.filter((s) => {
    const dur = (new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 1000;
    return dur >= MIN_SESSION_SEC;
  });
  if (filtered.length === 0) return [];

  filtered.sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const merged = [{ ...filtered[0] }];
  for (let i = 1; i < filtered.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = filtered[i];
    const prevEnd = new Date(prev.end_time).getTime();
    const currStart = new Date(curr.start_time).getTime();
    if ((currStart - prevEnd) / 1000 < MERGE_GAP_SEC) {
      const currEnd = new Date(curr.end_time).getTime();
      if (currEnd > prevEnd) prev.end_time = curr.end_time;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function countOperatingDays(startDate, endDate, days) {
  let count = 0;
  const end = new Date(endDate + "T00:00:00Z");
  const cursor = new Date(startDate + "T00:00:00Z");
  while (cursor <= end) {
    if (days.includes(cursor.getUTCDay())) count++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

function categorizeSpace(avgSessionsPerDay, avgSessionMinutes) {
  for (const cat of CATEGORIES) {
    const sessMin = cat.minSess ?? -Infinity;
    const sessMax = cat.maxSess ?? Infinity;
    const durMin = cat.minDur ?? -Infinity;
    const durMax = cat.maxDur ?? Infinity;
    if (avgSessionsPerDay >= sessMin && avgSessionsPerDay <= sessMax &&
        avgSessionMinutes >= durMin && avgSessionMinutes <= durMax) {
      return cat;
    }
  }
  return CATEGORIES.find((c) => c.id === "light");
}

function formatSpaceType(fn) {
  if (!fn) return "Unknown";
  return fn.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const operatingDays = countOperatingDays(START_DATE, END_DATE, OP_DAYS);
  console.log(`Operating days: ${operatingDays}`);

  // 1. Get all spaces, filter to Nubine Hall open_collaboration
  const allEntities = await getAllEntities();
  console.log(`Total entities: ${allEntities.length}`);
  const allSpaces = getSpaces(allEntities);
  console.log(`Total spaces (non-desk): ${allSpaces.length}`);

  const spaces = allSpaces.filter(
    (s) => s.buildingName === BUILDING_NAME && s.function === FUNCTION_FILTER
  );

  if (spaces.length === 0) {
    console.error(`\nNo open collaboration spaces found in "${BUILDING_NAME}"`);
    const nubineSpaces = allSpaces.filter((s) => s.buildingName?.toLowerCase().includes("nubine"));
    if (nubineSpaces.length > 0) {
      console.log(`Found ${nubineSpaces.length} spaces in Nubine buildings:`);
      console.log("  Buildings:", [...new Set(nubineSpaces.map((s) => s.buildingName))].join(", "));
      console.log("  Functions:", [...new Set(nubineSpaces.map((s) => s.function))].join(", "));
    } else {
      console.log("Available buildings:", [...new Set(allSpaces.map((s) => s.buildingName))].sort().join("\n  "));
    }
    process.exit(1);
  }

  console.log(`\nFound ${spaces.length} open collaboration spaces in ${BUILDING_NAME}`);
  const spaceIds = spaces.map((s) => s.id);

  // 2. Fetch metrics and sessions
  const metricsMap = await getMetrics(spaceIds);
  const sessionsMap = await getSessions(spaceIds);

  // 3. Process each space
  const spaceData = spaces.map((space) => {
    const metrics = metricsMap[space.id];
    const rawSessions = sessionsMap[space.id] || [];
    const sessions = cleanSessions(rawSessions);

    const totalSessions = sessions.length;
    const durations = sessions.map((s) =>
      Math.max(0, (new Date(s.end_time).getTime() - new Date(s.start_time).getTime()) / 60000)
    );
    const avgSessionMinutes = totalSessions > 0 ? durations.reduce((a, b) => a + b, 0) / totalSessions : 0;
    const avgSessionsPerDay = totalSessions / operatingDays;

    const minutesOccupied = metrics ? metrics.time_used_raw / 60000 : 0;
    const minutesPerDay = minutesOccupied / operatingDays;
    const avgOcc = metrics?.occupancy_avg ?? 0;
    const peakOcc = metrics?.occupancy_max ?? 0;
    const category = categorizeSpace(avgSessionsPerDay, avgSessionMinutes);

    return {
      spaceId: space.id,
      spaceName: space.name,
      buildingName: space.buildingName,
      floorName: space.floorName,
      label: space.label,
      function: space.function,
      capacity: space.capacity,
      minutesPerDay: Math.round(minutesPerDay * 10) / 10,
      avgSessionMinutes: Math.round(avgSessionMinutes * 10) / 10,
      avgSessionsPerDay: Math.round(avgSessionsPerDay * 10) / 10,
      avgOccupancy: Math.round(avgOcc * 10) / 10,
      peakOccupancy: peakOcc,
      totalSessions,
      category,
      typeLabel: space.label || formatSpaceType(space.function),
    };
  });

  spaceData.sort((a, b) => a.minutesPerDay - b.minutesPerDay);

  // 4. Compute stats
  const totalSpaces = spaceData.length;

  const buckets = [
    { label: `≤${BUCKET_THRESHOLDS[0]} min`, count: 0 },
    { label: `${BUCKET_THRESHOLDS[0]}–${BUCKET_THRESHOLDS[1]} min`, count: 0 },
    { label: `${BUCKET_THRESHOLDS[1]}–${BUCKET_THRESHOLDS[2]} min`, count: 0 },
    { label: `>${BUCKET_THRESHOLDS[2]} min`, count: 0 },
  ];
  for (const s of spaceData) {
    if (s.minutesPerDay <= BUCKET_THRESHOLDS[0]) buckets[0].count++;
    else if (s.minutesPerDay <= BUCKET_THRESHOLDS[1]) buckets[1].count++;
    else if (s.minutesPerDay <= BUCKET_THRESHOLDS[2]) buckets[2].count++;
    else buckets[3].count++;
  }

  const under60 = spaceData.filter((s) => s.minutesPerDay < 60).length;
  const under60Pct = Math.round((under60 / totalSpaces) * 100);
  const over60 = spaceData.filter((s) => s.minutesPerDay > 60);
  const maxSpace = spaceData[spaceData.length - 1];

  const catCounts = {};
  for (const cat of CATEGORIES) catCounts[cat.id] = { ...cat, spaces: [] };
  for (const s of spaceData) catCounts[s.category.id].spaces.push(s);

  const lowUsageCount = (catCounts.unused?.spaces.length || 0) +
    (catCounts.light?.spaces.length || 0) +
    (catCounts.short_visits?.spaces.length || 0);
  const lowUsagePct = Math.round((lowUsageCount / totalSpaces) * 100);
  const bucket1Pct = Math.round((buckets[0].count / totalSpaces) * 100);

  console.log("\n===== REPORT DATA =====");
  console.log(`Building: ${BUILDING_NAME}`);
  console.log(`Total open collaboration spaces: ${totalSpaces}`);
  console.log(`Bucket distribution: ${buckets.map((b) => `${b.label}: ${b.count} (${Math.round((b.count / totalSpaces) * 100)}%)`).join(", ")}`);
  console.log(`Under 60 min/day: ${under60} (${under60Pct}%)`);
  console.log(`Category breakdown:`);
  for (const id of DISPLAY_ORDER) {
    const cat = catCounts[id];
    console.log(`  ${cat.label}: ${cat.spaces.length}`);
  }

  // 5. Generate DOCX
  console.log("\nGenerating DOCX...");
  const NAVY = "041459";

  const doc = new Document({
    sections: [{
      properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      children: [
        // Header
        new Paragraph({
          spacing: { after: 100 },
          children: [new TextRun({ text: "Density", font: "Calibri", size: 28, bold: true, color: NAVY })],
        }),
        new Paragraph({
          spacing: { after: 400 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "305AF3" } },
          children: [],
        }),

        // Title
        new Paragraph({
          spacing: { after: 80 },
          children: [new TextRun({
            text: `${BUILDING_NAME} - Least Used Open Collaboration Spaces`,
            font: "Calibri", size: 44, bold: true, color: NAVY,
          })],
        }),
        new Paragraph({
          spacing: { after: 200 },
          children: [new TextRun({ text: "March 18, 2026", font: "Calibri", size: 22, color: "666666" })],
        }),
        new Paragraph({
          spacing: { after: 300 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "305AF3" } },
          children: [],
        }),

        // Intro
        new Paragraph({
          spacing: { after: 200 },
          children: [new TextRun({
            text: `Density looked at ${totalSpaces} spaces tagged as 'open collaboration'--breakout rooms, collaborative spaces, and multi-purpose rooms--at ${BUILDING_NAME} from September 1, 2025 to February 28, 2026, Monday to Friday, 8 am to 6 pm. During this 6-month period, we've listed the spaces below that are potentially underutilized. We looked at utilization across two metrics: 1.) the average daily occupancy, in minutes, and 2.) the average daily number of sessions, where one session equals an uninterrupted amount of occupancy greater than 1 minute.`,
            font: "Calibri", size: 22,
          })],
        }),

        // Heading 1
        new Paragraph({
          spacing: { before: 300, after: 200 },
          children: [new TextRun({
            text: `${bucket1Pct}% of open collaboration spaces are occupied <${BUCKET_THRESHOLDS[0]} min/day`,
            font: "Calibri", size: 28, bold: true, color: "305AF3",
          })],
        }),

        // Analysis
        new Paragraph({
          spacing: { after: 200 },
          children: [
            new TextRun({
              text: `Furthermore, ${under60Pct}% of all open collaboration spaces were occupied for less than 60 minutes each day, on average. `,
              font: "Calibri", size: 22,
            }),
            new TextRun({
              text: over60.length > 0
                ? `Meanwhile, ${over60.length} space${over60.length !== 1 ? "s" : ""} see${over60.length === 1 ? "s" : ""} more than 60 minutes of usage each day${maxSpace.minutesPerDay > 120 ? `, while one space, ${maxSpace.spaceName}, is occupied for more than ${Math.round(maxSpace.minutesPerDay)} minutes (${(maxSpace.minutesPerDay / 60).toFixed(1)} hours) each day, on average` : ""}. `
                : "No spaces average more than 60 minutes of daily usage. ",
              font: "Calibri", size: 22,
            }),
            new TextRun({
              text: "A full list of spaces and average daily occupancy can be found as a separate attachment.",
              font: "Calibri", size: 22,
            }),
          ],
        }),

        // Space Usage Distribution
        new Paragraph({
          spacing: { before: 200, after: 100 },
          children: [new TextRun({ text: "Space Usage Distribution", font: "Calibri", size: 22, bold: true, color: NAVY })],
        }),
        ...createDistributionTable(buckets, totalSpaces),

        // Heading 2: category breakdown
        new Paragraph({
          spacing: { before: 300, after: 200 },
          children: [new TextRun({
            text: `${lowUsagePct}% of open collaboration spaces have low usage`,
            font: "Calibri", size: 28, bold: true, color: "305AF3",
          })],
        }),
        new Paragraph({
          spacing: { after: 200 },
          children: [new TextRun({
            text: `We categorized the ${totalSpaces} spaces into six usage categories: Unused, Light Use, Short Visits, Moderate Use, Deep Use, and Heavy Use (see Appendix A for details). From September 1 through February 28, ${lowUsageCount} of the ${totalSpaces} open collaboration spaces (${lowUsagePct}%) were unused, had light use, or had short visits.`,
            font: "Calibri", size: 22,
          })],
        }),

        // Category header
        new Paragraph({
          spacing: { before: 200, after: 100 },
          children: [
            new TextRun({ text: "Spaces by Usage Category", font: "Calibri", size: 22, bold: true, color: NAVY }),
            new TextRun({ text: `   ${totalSpaces} spaces   100% categorized`, font: "Calibri", size: 18, color: "00AD97" }),
          ],
        }),
        ...createCategoryTable(catCounts, totalSpaces),

        // Key Takeaways
        new Paragraph({
          spacing: { before: 300, after: 100 },
          children: [new TextRun({ text: "Usage Pattern — Minutes/Day vs Sessions/Day", font: "Calibri", size: 22, bold: true, color: NAVY })],
        }),
        ...createScatterInsights(spaceData, totalSpaces),

        // PAGE BREAK
        new Paragraph({ children: [new PageBreak()] }),

        // Appendix A
        new Paragraph({
          spacing: { after: 200 },
          children: [new TextRun({ text: "Appendix A - Usage Category Definitions", font: "Calibri", size: 26, bold: true, color: "305AF3" })],
        }),
        ...createAppendixATable(),

        // Appendix B
        new Paragraph({
          spacing: { before: 400, after: 200 },
          children: [new TextRun({
            text: `Appendix B - Breakdown of ${BUILDING_NAME.split(" - ")[0]} Open Collaborative Spaces by Usage Category`,
            font: "Calibri", size: 26, bold: true, color: "305AF3",
          })],
        }),
        ...createAppendixBTable(catCounts),

        // Full space list
        new Paragraph({ children: [new PageBreak()] }),
        new Paragraph({
          spacing: { after: 200 },
          children: [new TextRun({
            text: "Appendix C - Full Space List (sorted by Avg Min/Day ascending)",
            font: "Calibri", size: 26, bold: true, color: "305AF3",
          })],
        }),
        ...createFullSpaceTable(spaceData),
      ],
    }],
  });

  const buffer = await Packer.toBuffer(doc);
  const outputPath = `/Users/roychan/Downloads/Density Insights - Least Used Spaces ${BUILDING_NAME}.docx`;
  writeFileSync(outputPath, buffer);
  console.log(`\nReport saved to: ${outputPath}`);
}

// ---------------------------------------------------------------------------
// Doc helpers
// ---------------------------------------------------------------------------

function createDistributionTable(buckets, total) {
  return [new Table({
    width: { size: 5000, type: WidthType.DXA },
    rows: [
      new TableRow({
        children: [headerCell("Bucket", 2000), headerCell("Count", 1500), headerCell("% of Total", 1500)],
      }),
      ...buckets.map((b) => new TableRow({
        children: [
          cell(b.label, { width: 2000 }),
          cell(`${b.count}`, { width: 1500, alignment: AlignmentType.CENTER }),
          cell(`${Math.round((b.count / total) * 100)}%`, { width: 1500, alignment: AlignmentType.CENTER }),
        ],
      })),
    ],
  })];
}

function createCategoryTable(catCounts, totalSpaces) {
  return [new Table({
    width: { size: 9000, type: WidthType.DXA },
    rows: [
      new TableRow({
        children: [
          headerCell("Category", 1800), headerCell("Description", 3200),
          headerCell("Count", 800), headerCell("% Total", 800),
          headerCell("Type Breakdown", 2400),
        ],
      }),
      ...DISPLAY_ORDER.map((id) => {
        const cat = catCounts[id];
        const count = cat.spaces.length;
        const pct = Math.round((count / totalSpaces) * 100);
        const typeCounts = {};
        for (const s of cat.spaces) {
          const t = s.typeLabel;
          typeCounts[t] = (typeCounts[t] || 0) + 1;
        }
        const typeStr = Object.entries(typeCounts).map(([t, c]) => `${c} ${t}`).join(", ") || "—";
        return new TableRow({
          children: [
            cell(cat.label, { width: 1800, bold: true }),
            cell(cat.description, { width: 3200, fontSize: 18 }),
            cell(`${count}`, { width: 800, alignment: AlignmentType.CENTER }),
            cell(`${pct}%`, { width: 800, alignment: AlignmentType.CENTER }),
            cell(typeStr, { width: 2400, fontSize: 18 }),
          ],
        });
      }),
    ],
  })];
}

function createScatterInsights(spaceData, totalSpaces) {
  const paragraphs = [];
  const sorted = [...spaceData].sort((a, b) => b.minutesPerDay - a.minutesPerDay);

  paragraphs.push(new Paragraph({
    spacing: { after: 80 },
    children: [new TextRun({ text: "Key Takeaways:", font: "Calibri", size: 20, bold: true, color: "041459" })],
  }));

  if (sorted.length >= 2 && sorted[0].minutesPerDay > sorted[1].minutesPerDay * 1.5) {
    paragraphs.push(insight(`${sorted[0].spaceName} is an outlier at ${sorted[0].minutesPerDay} avg min/day — significantly higher than the next space (${sorted[1].spaceName} at ${sorted[1].minutesPerDay} min/day).`));
  }

  const under15 = spaceData.filter((s) => s.minutesPerDay < 15).length;
  paragraphs.push(insight(`${under15} of ${totalSpaces} spaces (${Math.round((under15 / totalSpaces) * 100)}%) average less than 15 minutes of use per day.`));

  const lowSess = spaceData.filter((s) => s.avgSessionsPerDay < 3).length;
  paragraphs.push(insight(`${lowSess} of ${totalSpaces} spaces (${Math.round((lowSess / totalSpaces) * 100)}%) had fewer than 3 sessions per day on average.`));

  return paragraphs;
}

function createAppendixATable() {
  const defs = [
    { label: "Unused", desc: "Spaces with no recorded occupancy during the analysis period. Opportunities for repurposing, consolidation, or decommissioning." },
    { label: "Heavy Use", desc: "The most actively used spaces — frequently occupied with meaningful session lengths. High-demand spaces that may benefit from duplication or expanded availability." },
    { label: "Deep Use", desc: "Spaces used infrequently but for sustained periods. Typical of focused work or longer meetings. Usage is purposeful but not high-traffic." },
    { label: "Short Visits", desc: "High-turnover spaces where people come and go quickly. May indicate pass-through usage, quick check-ins, or spaces not well-suited to their intended function." },
    { label: "Moderate Use", desc: "Standard usage patterns that don't meet the thresholds for heavier categories. Spaces being used but not at peak efficiency." },
    { label: "Light Use", desc: "Catch-all for remaining spaces. Generally underutilized with very short or infrequent visits. Candidates for further investigation." },
  ];
  return [new Table({
    width: { size: 9000, type: WidthType.DXA },
    rows: defs.map((d) => new TableRow({
      children: [cell(d.label, { width: 2000, bold: true }), cell(d.desc, { width: 7000 })],
    })),
  })];
}

function createAppendixBTable(catCounts) {
  const paragraphs = [];
  for (const id of DISPLAY_ORDER) {
    const cat = catCounts[id];
    const count = cat.spaces.length;
    if (count === 0) continue;

    const avgSess = Math.round(cat.spaces.reduce((s, sp) => s + sp.avgSessionsPerDay, 0) / count * 10) / 10;
    const avgMin = Math.round(cat.spaces.reduce((s, sp) => s + sp.minutesPerDay, 0) / count * 10) / 10;
    const avgOcc = Math.round(cat.spaces.reduce((s, sp) => s + sp.avgOccupancy, 0) / count * 10) / 10;

    paragraphs.push(new Paragraph({
      spacing: { before: 100, after: 60 },
      children: [
        new TextRun({ text: `${count} `, font: "Calibri", size: 28, bold: true, color: "305AF3" }),
        new TextRun({ text: cat.label, font: "Calibri", size: 22, bold: true }),
        new TextRun({ text: `   ${cat.description}`, font: "Calibri", size: 18, color: "666666" }),
      ],
    }));
    paragraphs.push(new Paragraph({
      spacing: { after: 100 },
      children: [new TextRun({
        text: `    avg sess/day: ${avgSess}   |   avg min/day: ${avgMin}   |   avg occ: ${avgOcc}`,
        font: "Calibri", size: 18, color: "666666",
      })],
    }));
  }
  return paragraphs;
}

function createFullSpaceTable(spaceData) {
  return [new Table({
    width: { size: 9600, type: WidthType.DXA },
    rows: [
      new TableRow({
        children: [
          headerCell("#", 400), headerCell("Space Name", 2500), headerCell("Floor", 800),
          headerCell("Type", 1200), headerCell("Avg Min/Day", 1000),
          headerCell("Sess/Day", 900), headerCell("Avg Sess (min)", 1100),
          headerCell("Avg Occ", 700), headerCell("Category", 1000),
        ],
      }),
      ...spaceData.map((s, i) => new TableRow({
        children: [
          cell(`${i + 1}`, { width: 400, alignment: AlignmentType.CENTER, fontSize: 18 }),
          cell(s.spaceName, { width: 2500, fontSize: 18 }),
          cell(s.floorName || "—", { width: 800, fontSize: 18 }),
          cell(s.typeLabel, { width: 1200, fontSize: 18 }),
          cell(`${s.minutesPerDay}`, { width: 1000, alignment: AlignmentType.CENTER, fontSize: 18 }),
          cell(`${s.avgSessionsPerDay}`, { width: 900, alignment: AlignmentType.CENTER, fontSize: 18 }),
          cell(`${s.avgSessionMinutes}`, { width: 1100, alignment: AlignmentType.CENTER, fontSize: 18 }),
          cell(`${s.avgOccupancy}`, { width: 700, alignment: AlignmentType.CENTER, fontSize: 18 }),
          cell(s.category.label, { width: 1000, fontSize: 18 }),
        ],
      })),
    ],
  })];
}

function cell(text, { width = 1000, bold = false, alignment = AlignmentType.LEFT, fontSize = 20 } = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    children: [new Paragraph({
      alignment,
      children: [new TextRun({ text: String(text), font: "Calibri", size: fontSize, bold })],
    })],
  });
}

function headerCell(text, width = 1000) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: { fill: "041459" },
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text, font: "Calibri", size: 18, bold: true, color: "FFFFFF" })],
    })],
  });
}

function insight(text) {
  return new Paragraph({
    spacing: { after: 60 },
    children: [new TextRun({ text: `• ${text}`, font: "Calibri", size: 20, color: "5A6785" })],
  });
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
