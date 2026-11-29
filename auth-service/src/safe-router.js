import { Router } from 'express';

// Express 4 does not forward rejected async route promises automatically.
// Keep malformed identifiers or dependency failures from becoming unhandled
// process-level rejections.
export function createSafeRouter() {
  const router = Router();
  const wrap = handler => Array.isArray(handler) ? handler.map(wrap)
    : typeof handler === 'function' ? function (req, res, next) {
      return Promise.resolve(handler.call(this, req, res, next)).catch(next);
    } : handler;
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
    const register = router[method].bind(router);
    router[method] = (path, ...handlers) => register(path, ...handlers.map(wrap));
  }
  return router;
}

export function requestErrorHandler(error, _request, response, next) {
  if (response.headersSent) return next(error);
  const codes = { '22P02': 400, '23503': 400, '23505': 409, '42501': 403,
    '08006': 503, '57P01': 503, '53300': 503, ECONNREFUSED: 503, ETIMEDOUT: 503 };
  const candidate = codes[error.code] || error.status || 500;
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  if (status === 503) response.set('Retry-After', '5');
  return response.status(status).json({ error: { message: status === 413 ? 'Request is too large.'
    : status === 400 ? 'The request contains invalid data.'
      : status === 403 ? 'Operation is not permitted in your scope.'
        : 'Request could not be completed.' } });
}
