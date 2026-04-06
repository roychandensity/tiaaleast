"use client";

import dynamic from "next/dynamic";

const DashboardShell = dynamic(
  () => import("@/components/dashboard/dashboard-shell").then((mod) => ({ default: mod.DashboardShell })),
  { ssr: false }
);

export default function DashboardPage() {
  return <DashboardShell />;
}
