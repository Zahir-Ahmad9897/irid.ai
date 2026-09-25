import React, { useEffect, useState } from 'react';
import { DEFAULT_PREVIEW_COUNT, latestItems } from '../lib/latestItems.js';

export default function LatestItems({ items, children, noun = 'items', className = '' }) {
  const [expanded, setExpanded] = useState(false);
  const hasMore = items.length > DEFAULT_PREVIEW_COUNT;

  useEffect(() => {
    if (!hasMore) setExpanded(false);
  }, [hasMore]);

  return <>
    {children(latestItems(items, expanded))}
    {hasMore && <div className={`flex justify-center ${className}`}>
      <button
        type="button"
        onClick={() => setExpanded((current) => !current)}
        aria-expanded={expanded}
        className="btn-secondary min-h-[44px] rounded-md px-lg"
      >
        {expanded ? 'See less' : `See all ${items.length} ${noun}`}
      </button>
    </div>}
  </>;
}
