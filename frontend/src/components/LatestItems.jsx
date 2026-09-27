import React, { useEffect, useState } from 'react';
import { DEFAULT_PREVIEW_COUNT, LOAD_MORE_COUNT, latestItems } from '../lib/latestItems.js';

export default function LatestItems({ items, children, noun = 'items', className = '', initialCount = DEFAULT_PREVIEW_COUNT, revealAll = false, total = items.length, onMore, resetKey }) {
  const [visibleCount, setVisibleCount] = useState(initialCount);
  const hasMore = total > visibleCount;

  useEffect(() => {
    setVisibleCount(initialCount);
  }, [initialCount, noun, resetKey]);

  return <>
    {children(latestItems(items, visibleCount))}
    {hasMore && <div className={`flex justify-center ${className}`}>
      <button
        type="button"
        onClick={() => { const next = revealAll ? total : visibleCount + LOAD_MORE_COUNT; setVisibleCount(next); onMore?.(next); }}
        className="btn-secondary min-h-[44px] rounded-md px-lg"
      >
        {revealAll ? `See all ${noun} (${total})` : `See more ${noun} (${Math.min(LOAD_MORE_COUNT, total - visibleCount)} of ${total - visibleCount} remaining)`}
      </button>
    </div>}
  </>;
}
