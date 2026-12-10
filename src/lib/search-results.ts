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

  return sorted;
}