"use client";

import { useState } from "react";
import { Lightbulb } from "lucide-react";
import { cn } from "@/lib/utils";

const TIAA_NAVY = "#041459";

interface ChartInsightsProps {
  insights: string[];
  className?: string;
}

export function ChartInsights({ insights, className }: ChartInsightsProps) {
  const [visible, setVisible] = useState(true);

  if (insights.length === 0) return null;

  if (!visible) {
    return (
      <button
        onClick={() => setVisible(true)}
        className={cn("mt-2 flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors", className)}
        title="Show key takeaways"
      >
        <Lightbulb className="size-3" />
      </button>
    );
  }

  return (
    <div className={cn("mt-4 rounded-md bg-muted/50 px-4 py-3", className)} data-insights>
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold" style={{ color: TIAA_NAVY }}>
          Key Takeaways
        </p>
        <button
          onClick={() => setVisible(false)}
          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
          title="Hide takeaways"
        >
          Hide
        </button>
      </div>
      <div className="space-y-1.5 mt-1.5">
        {insights.map((insight, i) => (
          <p key={i} className="text-xs text-muted-foreground">
            {i + 1}. {insight}
          </p>
        ))}
      </div>
    </div>
  );
}
