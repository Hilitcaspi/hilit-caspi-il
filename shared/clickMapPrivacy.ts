/** Click maps carry personal conversation summaries; no marketing or replay scripts. */
export function isClickMapPath(value: string): boolean {
  const path = value.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  return (
    path === "/click-map" ||
    path.startsWith("/click-map/") ||
    path === "/crm/click-map" ||
    path.startsWith("/crm/click-map/")
  );
}

/** A full document reload is required to discard previously initialized trackers. */
export function clickMapNavigationRequiresReload(
  documentPath: string,
  nextPath: string
): boolean {
  return isClickMapPath(documentPath) !== isClickMapPath(nextPath);
}

export function stripClickMapAnalyticsHtml(html: string): string {
  return html
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(
      /<script\b([^>]*)>[\s\S]*?<\/script>/gi,
      (tag, attributes: string) => {
        const src = attributes.match(/\bsrc\s*=\s*["']([^"']*)["']/i)?.[1];
        if (src)
          return /^\/(?:src\/|assets\/|@vite\/|@react-refresh(?:[/?]|$))/.test(
            src
          )
            ? tag
            : "";
        // Vite's React-refresh bootstrap is a local module. All analytics inline scripts are removed.
        return /\btype\s*=\s*["']module["']/i.test(attributes) ? tag : "";
      }
    )
    .replace(
      /<\/head>/i,
      '<meta name="referrer" content="no-referrer" /></head>'
    );
}
