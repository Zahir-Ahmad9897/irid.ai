export const DEFAULT_PREVIEW_COUNT = 3;

export function latestItems(items, expanded, limit = DEFAULT_PREVIEW_COUNT) {
  return expanded ? items : items.slice(0, limit);
}
