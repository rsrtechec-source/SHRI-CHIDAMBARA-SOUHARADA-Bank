import './env.js';
import { NextFunction, Request, Response, Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { rateLimit } from 'express-rate-limit';
import { audit, pool, wrap } from './db.js';
import { HttpError } from './errors.js';

export type AuthUser = {
  id: string;
  role: string;
  branch_id: string;
  name: string;
  branch_name?: string;
};

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET || '';
  if (secret.length < 32) {
    throw new HttpError('Server configuration error', 500);
  }
  return secret;
}

export const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT || 25),
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  },
});

export const auth =
  (...roles: string[]) =>
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      if (!token) return res.status(401).json({ error: 'Please sign in' });
      const secret = getJwtSecret();
      const u = jwt.verify(token, secret) as AuthUser;
      if (roles.length && !roles.includes(u.role)) {
        return res.status(403).json({ error: 'Not permitted for your role' });
      }
      (req as any).u = u;
      next();
    } catch (err) {
      if (err instanceof HttpError) {
        return res.status(err.status).json({ error: err.message });
      }
      if (err instanceof jwt.TokenExpiredError) {
        return res.status(401).json({ error: 'Session expired. Please sign in again.' });
      }
      res.status(401).json({ error: 'Please sign in' });
    }
  };

export const me = (req: Request) => (req as any).u as AuthUser;

export const authRouter = Router();

authRouter.get('/me', auth(), (req, res) => {
  res.json({ user: me(req) });
});

authRouter.post('/logout', auth(), async (req, res) => {
  const u = me(req);
  try {
    await audit(pool, u.id, 'logout', 'user', u.id);
  } catch {
    // Allow client session sign-out even if audit logging fails temporarily.
  }
  res.json({ ok: true });
});

authRouter.post(
  '/login',
  loginRateLimit,
  wrap(async (req, res) => {
    const { username, password } = req.body || {};
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      !username.trim() ||
      !password ||
      username.length > 128 ||
      password.length > 1024
    ) {
      return res.status(400).json({ error: 'Username and password are required' });
    }
    const cleanUsername = username.trim();
    const secret = getJwtSecret();

    const r = await pool.query(
      'SELECT u.*, b.name AS branch_name FROM users u LEFT JOIN branches b ON b.id=u.branch_id WHERE u.username=$1',
      [cleanUsername]
    );
    const u = r.rows[0];
    const hasValidHash =
      typeof u?.password_hash === 'string' && u.password_hash.startsWith('$2');
    const passwordMatches = hasValidHash
      ? await bcrypt.compare(password, u.password_hash)
      : false;
    const isActive = !u?.status || u.status === 'active';

    if (!u || !passwordMatches || !isActive) {
      await audit(pool, null, 'login_failed', 'user', cleanUsername, {
        reason: !u ? 'unknown_user' : !isActive ? 'inactive_account' : 'invalid_password',
      });
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    await audit(pool, u.id, 'login', 'user', u.id);
    const p: AuthUser = {
      id: u.id,
      role: u.role,
      branch_id: u.branch_id,
      name: u.name,
      branch_name: u.branch_name,
    };
    res.json({ token: jwt.sign(p, secret, { expiresIn: '2h' }), user: p });
  })
);
