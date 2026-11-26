import test from 'node:test';
import assert from 'node:assert/strict';
import admin from '../middleware/adminMiddleware.js';
import User from '../models/user/index.js';
import { adminLogin, logout } from '../controllers/User/authController.js';

const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
test('authorization rejects unavailable, locked and revoked accounts', async () => {
  const original = User.findOne;
  try {
    for (const account of [null, { tokenVersion: 2 }, { tokenVersion: 1, lockedUntil: new Date(Date.now() + 60000) }]) {
      User.findOne = () => ({ select: () => ({ lean: async () => account }) });
      const res = response(); let passed = false;
      await admin({ user: { id: 'fixture', tokenVersion: 1 } }, res, () => { passed = true; });
      assert.equal(res.code, 401); assert.equal(passed, false);
    }
  } finally { User.findOne = original; }
});
test('blocked login fails before password comparison or token issuance', async () => {
  const original = User.findOne;
  User.findOne = () => ({ select: async () => ({ isBlocked: true }) });
  try {
    const res = response();
    await adminLogin({ body: { email: 'fixture@example.test', password: 'fixture' } }, res, error => { throw error; });
    assert.equal(res.code, 401);
  } finally { User.findOne = original; }
});
test('logout revokes tokens and clears the same scoped cookie', async () => {
  const original = User.updateOne; let update, cookie;
  User.updateOne = async (...args) => { update = args; };
  try {
    const res = response(); res.clearCookie = (...args) => { cookie = args; };
    await logout({ user: { id: 'fixture' } }, res, error => { throw error; });
    assert.deepEqual(update, [{ _id: 'fixture' }, { $inc: { tokenVersion: 1 } }]);
    assert.equal(cookie[0], 'token'); assert.equal(cookie[1].path, '/api'); assert.equal(cookie[1].httpOnly, true);
  } finally { User.updateOne = original; }
});
