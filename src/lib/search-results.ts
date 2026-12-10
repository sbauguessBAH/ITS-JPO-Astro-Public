export interface SearchResultData {
  url: string;
  meta: { title?: string };
  excerpt: string;
}

export function sortSearchResults(results: SearchResultData[]): SearchResultData[] {
  const sorted = [...results];

  for (const field of ["excerpt", "title"] as const) {
    const groups = new Map<string, { result: SearchResultData; index: number; depth: number }[]>();
    sorted.forEach((result, index) => {
      const text = field === "title" ? result.meta.title ?? "" : result.excerpt;
      const key = text.replace(/<\/?mark>/gi, "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!key) return;
      const pathname = new URL(result.url, "https://search.invalid").pathname.replace(/\/index\.html$/i, "/");
      const entry = { result, index, depth: pathname.split("/").filter(Boolean).length };
      const group = groups.get(key);
      if (group) group.push(entry);
      else groups.set(key, [entry]);
    });

    for (const group of groups.values()) {
      const positions = group.map(entry => entry.index);
      group.sort((left, right) => left.depth - right.depth || left.index - right.index);
      group.forEach((entry, index) => {
        sorted[positions[index]] = entry.result;
      });
    }
  }

  const entries = sorted.map(result => {
    const url = new URL(result.url, "https://search.invalid");
    const pathname = url.pathname.replace(/\/index\.html$/i, "/").replace(/\/+$/, "");
    return { result, origin: url.origin, pathname };
  });
  const byUrl = new Map(entries.map(entry => [entry.origin + entry.pathname, entry]));
  const ordered: SearchResultData[] = [];
  const visited = new Set<(typeof entries)[number]>();

  const append = (entry: (typeof entries)[number]): void => {
    if (visited.has(entry)) return;
    let parentPath = entry.pathname;
    while (parentPath.includes("/")) {
      parentPath = parentPath.slice(0, parentPath.lastIndexOf("/"));
      if (!parentPath) break;
      const parent = byUrl.get(entry.origin + parentPath);
      if (parent) {
        append(parent);
        break;
      }
    }
    visited.add(entry);
    ordered.push(entry.result);
  };
  entries.forEach(append);

  return ordered;
}