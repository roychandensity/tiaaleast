# TIAA Least-to-Most Used Spaces Dashboard

A workplace analytics dashboard that ranks spaces by utilization across TIAA office buildings. Integrates with Density sensors to surface occupancy data, sensor health, and session metrics — with Word (DOCX) and PNG export. Built with TIAA brand colors.

## Building Context

**Customer:** TIAA (Teachers Insurance and Annuity Association of America)

### Charlotte, NC

| Building | Notes |
|----------|-------|
| 8600 Comstock Hall | — |
| 8625 Nuveen Hall | — |
| 8825 Greenough Hall | Multiple floors |
| 8500 Biggs Hall | Levels L1, L2, L3 |

### New York, NY

| Building | Notes |
|----------|-------|
| 730 3rd Ave | Floors 3, 4, 6, 7 |

## Tech Stack

| Package | Version |
|---------|---------|
| Next.js | 16.1.6 |
| React | 19.2.3 |
| TypeScript | 5 |
| Recharts | 3.7.0 |
| Radix UI | Primitives (select, tabs, dialog, etc.) |
| lucide-react | Icons |
| html-to-image | PNG export |
| docx | 9.6.1 (Word export) |
| class-variance-authority | Component variants |

Styling uses Tailwind CSS with TIAA brand palette.

## Density API Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/v3/spaces` | GET | Space and building hierarchy |
| `/v3/analytics/metrics` | POST | Aggregated, daily, and hourly occupancy/utilization |
| `/v3/analytics/sessions/raw` | POST | Raw session data |
| `/v3/sensors/health` | GET | Sensor health status |

### Rate Limiting Strategy

Requests to `/v3/analytics/metrics` use **exponential backoff** with a maximum of **2 concurrent requests** to stay within Density API rate limits.

## Environment Variables

| Variable | Description |
|----------|-------------|
| `DENSITY_API_KEY` | Bearer token for the Density API |
| `DENSITY_API_BASE_URL` | Base URL for the Density API |
| `AUTH_PASSWORD` | Password for dashboard login |

Create a `.env.local` file from the example and populate it before running:

```bash
cp .env.example .env.local
```

Do not commit `.env.local` or any file containing secrets.

## Setup

```bash
npm install
```

### Running the Dev Server

The application requires a large Node.js heap due to the volume of analytics data it processes:

```bash
NODE_OPTIONS='--max-old-space-size=12288' npm run dev
```

Open [http://localhost:3000](http://localhost:3000).
