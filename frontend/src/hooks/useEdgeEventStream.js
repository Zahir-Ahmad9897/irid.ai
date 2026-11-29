import { useCallback, useEffect, useRef, useState } from 'react';
import { edgeApi, streamEdgeEvents } from '../edge-api.js';
import { MAX_LIVE_EVENTS, mergeEdgeEvents } from '../lib/edgeEvents.js';
import { reconnectDelay } from '../lib/sse.js';

const FLUSH_MS = 200; // batch bursts so the table does not re-render per frame

/**
 * Live recognition events over the authenticated SSE stream.
 *
 * Connection states: connecting → live → reconnecting (backoff 1 s → 30 s)
 * → live …; `stopped` after a permission failure (403) or a repeated 401,
 * where retrying cannot help until the operator signs in again.
 * Every (re)connect backfills the latest events over REST so a gap in the
 * stream does not silently drop decisions; the revision merge de-duplicates.
 */
export function useEdgeEventStream({ onEvent } = {}) {
  const [rows, setRows] = useState([]);
  const [connection, setConnection] = useState({ state: 'connecting', error: '', retryAt: null });
  const [restartKey, setRestartKey] = useState(0);
  const onEventRef = useRef(onEvent);
  const queueRef = useRef([]);
  const flushTimerRef = useRef(null);

  useEffect(() => { onEventRef.current = onEvent; }, [onEvent]);

  const mergeRows = useCallback((events) => {
    setRows((current) => mergeEdgeEvents(current, events, MAX_LIVE_EVENTS));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let attempt = 0;
    let authFailures = 0;
    let retryTimer = null;

    const flush = () => {
      flushTimerRef.current = null;
      const batch = queueRef.current;
      queueRef.current = [];
      if (batch.length) mergeRows(batch);
    };
    const enqueue = (event) => {
      queueRef.current.push(event);
      onEventRef.current?.(event);
      if (!flushTimerRef.current) flushTimerRef.current = setTimeout(flush, FLUSH_MS);
    };
    const wait = (ms) => new Promise((resolve) => {
      retryTimer = setTimeout(resolve, ms);
      signal.addEventListener('abort', resolve, { once: true });
    });
    const backfill = async () => {
      try {
        const data = await edgeApi.listEvents({ limit: 50 }, { signal });
        if (!signal.aborted) mergeRows(data.events || []);
      } catch {
        // The stream itself is live; history backfill is best-effort.
      }
    };

    (async () => {
      while (!signal.aborted) {
        let lastError = '';
        try {
          await streamEdgeEvents({
            signal,
            onOpen: () => {
              attempt = 0;
              authFailures = 0;
              setConnection({ state: 'live', error: '', retryAt: null });
              backfill();
            },
            onEvent: enqueue,
          });
          lastError = 'The live stream closed.';
        } catch (error) {
          if (signal.aborted || error?.name === 'AbortError') return;
          if (error?.status === 401) authFailures += 1;
          if (error?.status === 403 || authFailures >= 2) {
            setConnection({
              state: 'stopped',
              error: error.status === 403
                ? 'You do not have permission to view live edge events.'
                : 'Your session has expired. Sign in again to resume live events.',
              retryAt: null,
            });
            return;
          }
          lastError = error?.message || 'The live stream was interrupted.';
        }
        if (signal.aborted) return;
        const delay = reconnectDelay(attempt);
        attempt += 1;
        setConnection({ state: 'reconnecting', error: lastError, retryAt: Date.now() + delay });
        await wait(delay);
      }
    })();

    return () => {
      controller.abort();
      clearTimeout(retryTimer);
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
      queueRef.current = [];
    };
  }, [restartKey, mergeRows]);

  const reconnect = useCallback(() => {
    setConnection({ state: 'connecting', error: '', retryAt: null });
    setRestartKey((key) => key + 1);
  }, []);

  return { rows, connection, mergeRows, reconnect };
}
