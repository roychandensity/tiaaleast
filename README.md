# TIAA Least Used Spaces Dashboard

Identifies and analyzes the least-to-most used spaces across TIAA office buildings. Tracks real-time occupancy via Density sensors and provides analytics, reporting, and export capabilities.

## Target Account

- **Customer:** TIAA (Teachers Insurance and Annuity Association)

### Buildings

**Charlotte, NC:**
- 8600 Comstock Hall – CLT
- 8625 Nuveen Hall – CLT
- 8825 Greenough Hall – CLT (Floors 1, 2, etc.)
- 8500 Biggs Hall – CLT (L1, L2, L3)

**New York, NY:**
- 730 3rd Ave – NYC (Floors 3, 4, 6, 7)

## Features

- Space utilization ranking (least used → heavily used)
- Multiple view modes: Summary, Space Types, Space Finder, Table
- Session duration and frequency analysis
- Sensor status monitoring with serial number tracking
- Hourly metrics and trend visualization
- Export to PNG images and Word (DOCX) documents
- Sensor mapping CSV for correlating API data with physical locations
- TIAA brand colors (Teal #00AD97, Blue #305AF3, Navy #041459)

## Space Types Tracked

Desks, enclosed workspaces, open collaboration, open workspaces, meeting rooms, break rooms, phone booths, focus rooms, huddle rooms, nooks

## Density APIs Used

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/v3/spaces` | GET | Space and building hierarchy |
| `/v3/analytics/metrics` | POST | Occupancy/utilization (aggregated, daily, hourly) |
| `/v3/analytics/sessions/raw` | POST | Raw session data |
| `/v3/sensors/health` | GET | Sensor health status |

## Configuration

| Variable | Description |
|----------|-------------|
| `DENSITY_API_KEY` | Density API bearer token |
| `AUTH_PASSWORD` | Dashboard login password |

## Tech Stack

Next.js 16, React 19, TypeScript, Tailwind CSS, Recharts, Radix UI, html-to-image, docx

## Getting Started

```bash
cp .env.example .env.local
# Edit .env.local with credentials
npm install
npm run dev
```

Open http://localhost:3000
