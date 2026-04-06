"use client";

import { useState, useEffect, useCallback } from "react";
import { toPng } from "html-to-image";
import { Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ExportPngDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
  filename: string;
}

const PRESETS = [
  { w: 1280, label: "720p" },
  { w: 1920, label: "1080p" },
  { w: 3840, label: "4K" },
] as const;

/**
 * Temporarily toggle data-export-title / data-export-hide elements,
 * run a callback, then restore.
 */
async function withExportElements<T>(
  container: HTMLElement,
  fn: () => Promise<T>
): Promise<T> {
  const showEls =
    container.querySelectorAll<HTMLElement>("[data-export-title]");
  const hideEls =
    container.querySelectorAll<HTMLElement>("[data-export-hide]");

  showEls.forEach((el) => el.classList.remove("hidden"));
  hideEls.forEach((el) => el.classList.add("hidden"));

  try {
    return await fn();
  } finally {
    showEls.forEach((el) => el.classList.add("hidden"));
    hideEls.forEach((el) => el.classList.remove("hidden"));
  }
}

export function ExportPngDialog({
  open,
  onOpenChange,
  containerRef,
  filename,
}: ExportPngDialogProps) {
  const [exportWidth, setExportWidth] = useState(1920);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [outputHeight, setOutputHeight] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const generatePreview = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    setExporting(true);
    try {
      const dataUrl = await withExportElements(el, async () => {
        const sourceWidth = el.offsetWidth;
        const pixelRatio = exportWidth / sourceWidth;
        const opts = {
          backgroundColor: "#FFFFFF",
          pixelRatio,
          skipAutoScale: true,
          cacheBust: true,
        };
        // First call warms up font/SVG rendering; second call captures correctly
        await toPng(el, opts);
        return toPng(el, opts);
      });
      // Measure actual output dimensions from generated image
      const img = new window.Image();
      img.src = dataUrl;
      await new Promise<void>((resolve) => {
        img.onload = () => {
          setOutputHeight(img.naturalHeight);
          resolve();
        };
        img.onerror = () => resolve();
      });
      setPreviewUrl(dataUrl);
    } catch (err) {
      console.error("Failed to generate preview:", err);
    } finally {
      setExporting(false);
    }
  }, [exportWidth, containerRef]);

  useEffect(() => {
    if (open) {
      generatePreview();
    } else {
      setPreviewUrl(null);
      setOutputHeight(null);
    }
  }, [open, exportWidth, generatePreview]);

  const handleDownload = useCallback(() => {
    if (!previewUrl) return;
    const link = document.createElement("a");
    link.href = previewUrl;
    const timestamp = new Date().toISOString().split("T")[0];
    link.download = `${filename}-${timestamp}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, [previewUrl, filename]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Export PNG</DialogTitle>
          <DialogDescription>
            Adjust resolution and preview before downloading.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Resolution controls */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground">Width</label>
              <Input
                type="number"
                value={exportWidth}
                onChange={(e) => setExportWidth(Number(e.target.value))}
                className="h-8 w-24 text-sm"
                min={400}
                max={7680}
              />
              <span className="text-xs text-muted-foreground">px</span>
            </div>
            <div className="flex items-center gap-1 ml-auto">
              {PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  onClick={() => setExportWidth(preset.w)}
                  className={cn(
                    "px-2 py-1 text-xs rounded-md border transition-colors",
                    exportWidth === preset.w
                      ? "bg-primary text-primary-foreground border-primary"
                      : "hover:bg-muted text-muted-foreground"
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Preview */}
          <div className="rounded-lg border bg-muted/30 p-2 min-h-[200px] flex items-center justify-center">
            {exporting ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <div className="size-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                Generating preview...
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="Export preview"
                className="max-w-full max-h-[400px] rounded border shadow-sm"
              />
            ) : (
              <span className="text-sm text-muted-foreground">No preview</span>
            )}
          </div>

          <p className="text-xs text-muted-foreground text-center">
            {exportWidth} x {outputHeight ?? "..."}px
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleDownload}
            disabled={!previewUrl || exporting}
          >
            <Download className="size-3.5" />
            Download PNG
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
