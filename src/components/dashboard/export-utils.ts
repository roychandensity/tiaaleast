import { toPng } from "html-to-image";

/**
 * Export the full container as a 2x PNG.
 *
 * Before capture:
 *  - Elements with [data-export-title] are temporarily shown (removes "hidden" class)
 *  - Elements with [data-export-hide] are temporarily hidden
 *
 * After capture everything is restored.
 */
export async function exportChartPng(
  container: HTMLDivElement | null,
  filename: string
) {
  if (!container) return;

  // Temporarily show export-only titles and hide controls
  const showEls = container.querySelectorAll<HTMLElement>("[data-export-title]");
  const hideEls = container.querySelectorAll<HTMLElement>("[data-export-hide]");

  showEls.forEach((el) => el.classList.remove("hidden"));
  hideEls.forEach((el) => el.classList.add("hidden"));

  try {
    const opts = { backgroundColor: "#FFFFFF", pixelRatio: 2, skipAutoScale: true, cacheBust: true };
    await toPng(container, opts); // warm-up pass for fonts/SVG text
    const dataUrl = await toPng(container, opts);
    const link = document.createElement("a");
    link.download = filename;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (err) {
    console.error("Failed to export PNG:", err);
  } finally {
    // Restore
    showEls.forEach((el) => el.classList.add("hidden"));
    hideEls.forEach((el) => el.classList.remove("hidden"));
  }
}

/**
 * Download a string as a file.
 */
export function downloadFile(
  content: string,
  filename: string,
  mimeType = "text/csv"
) {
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
