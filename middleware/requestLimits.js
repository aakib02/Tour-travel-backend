import crypto from 'node:crypto';

// Bounded per-process protection. Configure gateway/distributed limits for multiple replicas.
export function rateLimit({ limit, windowMs = 60_000, maxKeys = 10_000 }) {
  const entries = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [key, entry] of entries) if (entry.until <= now) entries.delete(key);
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let entry = entries.get(key);
    if (!entry) {
      if (entries.size >= maxKeys) return res.status(503).json({ message: 'Please retry later' });
      entry = { count: 0, until: now + windowMs }; entries.set(key, entry);
    }
    if (++entry.count > limit) {
      res.setHeader('Retry-After', Math.ceil((entry.until - now) / 1000));
      return res.status(429).json({ message: 'Too many requests. Please retry later.' });
    }
    next();
  };
}
export function requestId(req, res, next) {
  req.requestId = crypto.randomUUID(); res.setHeader('X-Request-ID', req.requestId); next();
}
export function validateQuery(req, res, next) {
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value !== 'string' || value.length > (key === 'search' ? 100 : 1000)) {
      return res.status(400).json({ message: `Invalid query parameter: ${key}` });
    }
  }
  next();
}
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const status = err.status || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : err.name === 'VersionError' || err.code === 11000 ? 409 : err.name === 'MulterError' ? 413 : 500);
  console.error('Request failed', { requestId: req.requestId, code: err.code, name: err.name });
  res.status(status).json({ message: status < 500 ? err.message : 'Internal server error', requestId: req.requestId });
}
