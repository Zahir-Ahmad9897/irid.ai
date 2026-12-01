// FR-OPS-OBSERVE-001: request IDs, one structured log line per request and
// Prometheus metrics, without a third-party agent.
//
// Privacy (AGENTS.md): log lines carry the method, the route *pattern*
// (ids replaced), status, duration and request id only. Never bodies, query
// strings, headers, tokens, emails or error messages (database messages can
// contain submitted values); errors are logged by name and code.
//
// /metrics is answered only for a direct loopback connection (no proxy
// header) or with `Authorization: Bearer $METRICS_TOKEN`.

import { randomUUID, timingSafeEqual } from 'node:crypto';

const SERVICE = 'auth-service';
const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const LONG_ID = /\/(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}(?=\/|$)/g;
const NUMBER = /\/\d+(?=\/|$)/g;

export function normalizeRoute(request) {
  const path = String(request.originalUrl || request.url || '').split('?')[0];
  if (request.route?.path && typeof request.route.path === 'string') {
    // Express resets baseUrl when an error leaves a sub-router, so rebuild the
    // mount prefix from the URL: it is everything before the route's segments.
    const routeSegments = request.route.path.split('/').filter(Boolean).length;
    const segments = path.split('/').filter(Boolean);
    const prefix = request.baseUrl || (segments.length > routeSegments ? `/${segments.slice(0, segments.length - routeSegments).join('/')}` : '');
    return `${prefix}${request.route.path}`;
  }
  if (/^\/api\/auth\//.test(path)) return path.replace(UUID, ':id').replace(LONG_ID, '/:id').replace(NUMBER, '/:n'); // Better Auth: fixed paths
  return 'unmatched';
}

export function createMetrics() {
  const requests = new Map(); // key -> count
  const durations = new Map(); // key -> { buckets: number[], sum, count }
  const errors = new Map();
  const startedAt = Date.now();
  const labels = (object) => Object.entries(object).map(([key, value]) => `${key}="${String(value).replace(/["\\\n]/g, '_')}"`).join(',');
  return {
    observe({ method, route, status, seconds }) {
      const statusClass = `${String(status)[0]}xx`;
      const requestKey = labels({ method, route, status: statusClass });
      requests.set(requestKey, (requests.get(requestKey) || 0) + 1);
      const durationKey = labels({ method, route });
      const entry = durations.get(durationKey) || { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
      BUCKETS.forEach((bound, index) => { if (seconds <= bound) entry.buckets[index] += 1; });
      entry.sum += seconds;
      entry.count += 1;
      durations.set(durationKey, entry);
    },
    error(kind) {
      const key = labels({ kind });
      errors.set(key, (errors.get(key) || 0) + 1);
    },
    render() {
      const lines = [
        '# HELP ssms_http_requests_total HTTP requests by route pattern and status class.',
        '# TYPE ssms_http_requests_total counter',
        ...[...requests].map(([key, value]) => `ssms_http_requests_total{service="${SERVICE}",${key}} ${value}`),
        '# HELP ssms_http_request_duration_seconds HTTP request duration.',
        '# TYPE ssms_http_request_duration_seconds histogram',
      ];
      for (const [key, entry] of durations) {
        BUCKETS.forEach((bound, index) => lines.push(`ssms_http_request_duration_seconds_bucket{service="${SERVICE}",${key},le="${bound}"} ${entry.buckets[index]}`));
        lines.push(`ssms_http_request_duration_seconds_bucket{service="${SERVICE}",${key},le="+Inf"} ${entry.count}`);
        lines.push(`ssms_http_request_duration_seconds_sum{service="${SERVICE}",${key}} ${Number(entry.sum.toFixed(6))}`);
        lines.push(`ssms_http_request_duration_seconds_count{service="${SERVICE}",${key}} ${entry.count}`);
      }
      lines.push('# HELP ssms_errors_total Unhandled errors by kind.', '# TYPE ssms_errors_total counter');
      for (const [key, value] of errors) lines.push(`ssms_errors_total{service="${SERVICE}",${key}} ${value}`);
      lines.push('# HELP ssms_process_uptime_seconds Process uptime.', '# TYPE ssms_process_uptime_seconds gauge');
      lines.push(`ssms_process_uptime_seconds{service="${SERVICE}"} ${Math.round((Date.now() - startedAt) / 1000)}`);
      lines.push('# HELP ssms_process_resident_memory_bytes Resident memory.', '# TYPE ssms_process_resident_memory_bytes gauge');
      lines.push(`ssms_process_resident_memory_bytes{service="${SERVICE}"} ${process.memoryUsage().rss}`);
      return `${lines.join('\n')}\n`;
    },
  };
}

export function logEvent(fields, write = (line) => process.stdout.write(`${line}\n`)) {
  write(JSON.stringify({ time: new Date().toISOString(), service: SERVICE, ...fields }));
}

/** Express middleware: request id + one log line + metrics per request. */
export function requestObservability(metrics, { log = logEvent, now = () => process.hrtime.bigint() } = {}) {
  return (request, response, next) => {
    const incoming = request.get?.('x-request-id');
    const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    request.requestId = requestId;
    response.setHeader('X-Request-Id', requestId);
    const start = now();
    response.on('finish', () => {
      const seconds = Number(now() - start) / 1e9;
      const route = normalizeRoute(request);
      metrics.observe({ method: request.method, route, status: response.statusCode, seconds });
      if (route === '/metrics' || route.startsWith('/health')) return;
      log({ level: response.statusCode >= 500 ? 'error' : response.statusCode >= 400 ? 'warn' : 'info', event: 'http_request',
        requestId, method: request.method, route, status: response.statusCode, durationMs: Math.round(seconds * 1000) });
    });
    next();
  };
}

/** Logs an error by name and code only, with the request id, then passes it on. */
export function errorObservability(metrics, { log = logEvent } = {}) {
  return (error, request, _response, next) => {
    metrics.error(error?.code ? `db_${error.code}` : (error?.name || 'Error'));
    log({ level: 'error', event: 'request_error', requestId: request.requestId, route: normalizeRoute(request), errorName: error?.name || 'Error', errorCode: error?.code || null });
    next(error);
  };
}

function tokenMatches(header, expected) {
  if (!expected || typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7));
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export function metricsHandler(metrics, environment = process.env) {
  return (request, response) => {
    const remote = request.socket?.remoteAddress || '';
    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) && !request.get?.('x-forwarded-for');
    if (!loopback && !tokenMatches(request.get?.('authorization'), environment.METRICS_TOKEN)) {
      return response.status(404).json({ error: { message: 'Not found.' } });
    }
    response.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    return response.send(metrics.render());
  };
}

/** Process-level crash logging (name only). Exits on uncaught exceptions, as Node would. */
export function installProcessObservability(metrics, { log = logEvent, exit = (code) => process.exit(code) } = {}) {
  process.on('unhandledRejection', (reason) => {
    metrics.error('unhandledRejection');
    log({ level: 'error', event: 'unhandled_rejection', errorName: reason?.name || typeof reason, errorCode: reason?.code || null });
  });
  process.on('uncaughtException', (error) => {
    log({ level: 'fatal', event: 'uncaught_exception', errorName: error?.name || 'Error', errorCode: error?.code || null });
    exit(1);
  });
}
