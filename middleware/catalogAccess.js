import auth from './authMiddleware.js';
import admin from './adminMiddleware.js';
import { requestContext } from '../utils/requestContext.js';

export default function catalogAccess(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  if (req.headers.authorization || req.cookies?.token) {
    return auth(req, res, () => admin(req, res, next));
  }
  return requestContext.run({ publicCatalog: true }, next);
}
