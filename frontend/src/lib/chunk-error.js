// A failed lazy chunk usually means a new release was deployed while the tab
// was open; the fix is a full reload, not a retry.
const CHUNK_ERROR = /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;

export function isChunkLoadError(error) {
  return CHUNK_ERROR.test(String(error?.message || error || ''));
}
