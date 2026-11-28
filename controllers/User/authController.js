import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import User from '../../models/user/index.js';
const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const cookieOptions = () => ({ httpOnly: true, secure: isProd, sameSite: isProd ? 'none' : 'lax', path: '/api', maxAge: 60 * 60 * 1000 });
const publicUser = (user) => ({ id: user._id, name: user.name, email: user.email, role: user.role });
export const adminLogin = async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 255 || password.length > 128) {
      return res.status(400).json({ message: 'Email and password are required' });
    }
    const user = await User.findOne({ email: email.trim().toLowerCase(), role: { $in: ['admin', 'service'] }, isActive: true }).select('+password');
    if (!user || user.isBlocked || (user.lockedUntil && user.lockedUntil > new Date())) return res.status(401).json({ message: 'Invalid credentials or account unavailable' });
    if (!await bcrypt.compare(password, user.password || '')) {
      // Atomic increment avoids lost attempt counters under concurrent failures.
      const failed = await User.findByIdAndUpdate(user._id, { $inc: { failedLoginAttempts: 1 } }, { returnDocument: 'after' });
      if (failed.failedLoginAttempts >= 5) await User.updateOne({ _id: user._id }, { $set: { lockedUntil: new Date(Date.now() + 15 * 60_000) } });
      return res.status(401).json({ message: 'Invalid credentials or account unavailable' });
    }
    await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockedUntil: null } });
    const token = jwt.sign({ id: String(user._id), role: user.role, tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS256' });
    if (user.role === 'service') return res.json({ data: { admin: publicUser(user), token }, message: 'Authenticated' });
    res.cookie('token', token, cookieOptions());
    res.json({ data: { admin: publicUser(user), token }, message: 'Authenticated' });
  } catch (err) { next(err); }
};
export const currentSession = (req, res) => res.json({ data: { admin: publicUser(req.admin) } });
export const logout = async (req, res, next) => {
  try {
    await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    const { maxAge, ...options } = cookieOptions();
    res.clearCookie('token', options);
    res.json({ message: 'All sessions signed out' });
  } catch (err) { next(err); }
};
