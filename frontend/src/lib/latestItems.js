export const DEFAULT_PREVIEW_COUNT = 3;
export const LOAD_MORE_COUNT = 10;

export function latestItems(items, visibleCount = DEFAULT_PREVIEW_COUNT) {
  return items.slice(0, visibleCount);
}
