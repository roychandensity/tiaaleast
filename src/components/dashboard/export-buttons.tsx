"use client";

import { useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Download, Image } from "lucide-react";
import { toPng } from "html-to-image";
import type { DashboardMetrics } from "@/types/dashboard";

interface ExportButtonsProps {
  metrics: DashboardMetrics[];
  dashboardRef: React.RefObject<HTMLDivElement | null>;
}

function metricsToCSV(metrics: DashboardMetrics[]): string {
  const headers = [
    "Space Name",
    "Building",
    "Floor",
    "Neighborhood",
    "Type",
    "Capacity",
    "Last Occupied",
    "Total Minutes Occupied",
    "Minutes / Day",
    "Utilization %",
    "Person-Hours",
    "Peak Occupancy",
    "Avg Occupancy",
    "Vacancy Rate %",
  ];

  const rows = metrics.map((m) =>
    [
      `"${m.spaceName}"`,
      `"${m.buildingName ?? ""}"`,
      `"${m.floorName ?? ""}"`,
      `"${m.neighborhood ?? ""}"`,
      `"${m.function ?? ""}"`,
      m.capacity ?? "",
      `"${m.lastOccupied ?? ""}"`,
      Math.round(m.minutesOccupied),
      Math.round(m.minutesPerDay),
      m.utilizationAvg.toFixed(2),
      m.personHours.toFixed(2),
      m.peakOccupancy,
      m.avgOccupancy.toFixed(2),
      m.vacancyRate.toFixed(2),
    ].join(",")
  );

  return [headers.join(","), ...rows].join("\n");
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ExportButtons({ metrics, dashboardRef }: ExportButtonsProps) {
  const handleExportCSV = useCallback(() => {
    if (metrics.length === 0) return;
    const csv = metricsToCSV(metrics);
    const timestamp = new Date().toISOString().split("T")[0];
    downloadFile(csv, `tiaa-spaces-export-${timestamp}.csv`, "text/csv");
  }, [metrics]);

  const handleExportPNG = useCallback(async () => {
    if (!dashboardRef.current) return;
    try {
      const opts = { backgroundColor: "#FFFFFF", pixelRatio: 2, skipAutoScale: true, cacheBust: true };
      await toPng(dashboardRef.current, opts); // warm-up pass for fonts/SVG text
      const dataUrl = await toPng(dashboardRef.current, opts);
      const link = document.createElement("a");
      link.href = dataUrl;
      const timestamp = new Date().toISOString().split("T")[0];
      link.download = `tiaa-spaces-dashboard-${timestamp}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("Failed to export PNG:", err);
    }
  }, [dashboardRef]);

  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={handleExportCSV}
        disabled={metrics.length === 0}
      >
        <Download className="size-3.5" />
        Export CSV
      </Button>
      <Button
        variant="outline"
        size="sm"
        onClick={handleExportPNG}
      >
        <Image className="size-3.5" />
        Export PNG
      </Button>
    </div>
  );
}
