import User from '../models/user/index.js';

const domainsForDraftCreation = ['country', 'state', 'city', 'hotel', 'activity', 'attraction'];

export function servicePermission(req) {
  const path = req.originalUrl.split('?')[0];
  const domain = path.split('/')[2];
  if (!['package', 'media', 'country', 'state', 'city', 'hotel', 'activity', 'attraction', 'vehicle'].includes(domain)) return null;
  if (req.method === 'DELETE' || /delete|restore|download-zip/.test(path)) return null;
  if (req.method === 'GET') return 'catalog:read';
  if (domain === 'media' && /\/(upload(?:\/signature)?|bulk-save)$/.test(path)) return 'media:write';
  if (domainsForDraftCreation.includes(domain) && req.method === 'POST' && path === `/api/${domain}/create`) return 'catalog:create';
  if (domain === 'package') return req.body?.status === 'published' ? 'package:publish' : 'package:write';
  return null;
}
export default async function adminMiddleware(req, res, next) {
  try {
    const user = req.user?.id && await User.findOne({ _id: req.user.id, isActive: true, isBlocked: { $ne: true } })
      .select('_id name email role isActive lockedUntil tokenVersion serviceScopes').lean();
    if (!user || (user.lockedUntil && new Date(user.lockedUntil) > new Date()) || (user.tokenVersion || 0) !== (req.user.tokenVersion || 0)) {
      return res.status(401).json({ message: 'Session expired or account unavailable' });
    }
    if (user.role !== 'admin') {
      const permission = servicePermission(req);
      if (user.role !== 'service' || !permission || !user.serviceScopes?.includes(permission)) {
        return res.status(403).json({ message: 'Insufficient permissions' });
      }
    }
    if (user.role === 'service' && req.method === 'POST' && /\/package\/create$/.test(req.originalUrl.split('?')[0]) && !req.get('Idempotency-Key')) {
      return res.status(400).json({ message: 'Service package creation requires Idempotency-Key' });
    }
    if (user.role === 'service' && servicePermission(req) === 'catalog:create') {
      if (req.body?.status && req.body.status !== 'draft') return res.status(403).json({ message: 'Service catalog creation is draft-only' });
      req.body = { ...req.body, status: 'draft' };
    }
    req.admin = user;
    next();
  } catch (err) { next(err); }
}
