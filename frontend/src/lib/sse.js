// Minimal Server-Sent Events parser for fetch()-based streams.
//
// EventSource cannot send an Authorization header, so authenticated streams
// are read with fetch + ReadableStream and parsed here. Follows the WHATWG
// "event stream interpretation" rules that matter for our backend:
// - lines end in CRLF, LF or CR (a CR at a chunk end may be followed by LF in
//   the next chunk and must not produce an extra empty line);
// - lines starting with ":" are comments (keep-alive pings) and are ignored;
// - "data" lines are joined with "\n"; one leading space after ":" is removed;
// - a blank line dispatches the event; an event with no data is dropped;
// - the event type defaults to "message".
// Pure module: no DOM or Vite APIs, so it is unit-tested directly in Node.

/**
 * @param {(event: {event: string, data: string, id: string}) => void} onEvent
 * @returns {{ push(chunk: string): void, end(): void }}
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let pendingCr = false;
  let eventType = '';
  let dataLines = [];
  let lastId = '';

  function dispatch() {
    if (dataLines.length) {
      onEvent({ event: eventType || 'message', data: dataLines.join('\n'), id: lastId });
    }
    eventType = '';
    dataLines = [];
  }

  function processLine(line) {
    if (line === '') { dispatch(); return; }
    if (line.startsWith(':')) return; // comment / ping
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventType = value;
    else if (field === 'data') dataLines.push(value);
    else if (field === 'id' && !value.includes('\0')) lastId = value;
    // "retry" and unknown fields are ignored: reconnect timing is client-owned.
  }

  return {
    push(chunk) {
      let text = String(chunk ?? '');
      if (pendingCr && text.startsWith('\n')) text = text.slice(1);
      pendingCr = false;
      buffer += text;
      let start = 0;
      for (let index = 0; index < buffer.length; index += 1) {
        const char = buffer[index];
        if (char !== '\n' && char !== '\r') continue;
        processLine(buffer.slice(start, index));
        if (char === '\r') {
          if (index + 1 < buffer.length) {
            if (buffer[index + 1] === '\n') index += 1;
          } else {
            pendingCr = true;
          }
        }
        start = index + 1;
      }
      buffer = buffer.slice(start);
    },
    /** End of stream: an incomplete trailing event is discarded per the spec. */
    end() {
      buffer = '';
      pendingCr = false;
      eventType = '';
      dataLines = [];
    },
  };
}

/** Reconnect delay: 1 s, 2 s, 4 s … capped at 30 s. */
export function reconnectDelay(attempt, { baseMs = 1000, maxMs = 30000 } = {}) {
  const safeAttempt = Math.max(0, Math.floor(Number(attempt) || 0));
  return Math.min(maxMs, baseMs * 2 ** Math.min(safeAttempt, 16));
}
