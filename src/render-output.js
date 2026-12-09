// The only supported export sizes. Headerless legacy servers remain compatible.
export function renderDimensions(fullHd = false) {
  return fullHd ? { width: 1080, height: 1920, scale: 2 } : { width: 540, height: 960, scale: 1 };
}

export function readRenderDimensions(headers) {
  const width = headers.get("X-Render-Width");
  const height = headers.get("X-Render-Height");
  if (width === null && height === null) return renderDimensions();
  if (width === "540" && height === "960") return renderDimensions();
  if (width === "1080" && height === "1920") return renderDimensions(true);
  throw new Error("Renderer returned unsupported or incomplete video dimensions.");
}
