/** Hands text to the download flow, which asks where to save it. */
export function downloadTextFile(fileName: string, text: string, type = "application/json"): void {
  const anchor = document.createElement("a");
  anchor.href = `data:${type};charset=utf-8,${encodeURIComponent(text)}`;
  anchor.download = fileName;
  anchor.click();
}
