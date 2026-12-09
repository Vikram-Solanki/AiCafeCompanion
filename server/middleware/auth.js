/**
 * Owner Authentication & Session Security Middleware
 * - Rate limits login attempts to 5 per 15 minutes per IP
 * - Uses HMAC-SHA256 signed tokens stored in httpOnly, sameSite strict cookies
 * - Enforces session verification on all /owner pages and /api/owner/* routes
 */

import crypto from 'node:crypto';

// Secret and password loaded strictly from environment in production
if (process.env.NODE_ENV === 'production') {
  if (!process.env.SESSION_SECRET) {
    console.error('❌ FATAL: SESSION_SECRET environment variable is required in production.');
    process.exit(1);
  }
  if (!process.env.OWNER_PASSWORD) {
    console.error('❌ FATAL: OWNER_PASSWORD environment variable is required in production.');
    process.exit(1);
  }
}

const SESSION_SECRET = process.env.SESSION_SECRET || 'vikram_autonomous_cafe_secret';
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || 'vikram';

// Login rate limiting: 5 attempts per 15 minutes per IP
const loginAttempts = new Map(); // ip -> { count, windowStart }
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;

/**
 * Checks if the IP has exceeded allowed failed login attempts
 */
export function checkLoginRateLimit(ip) {
  const now = Date.now();
  let record = loginAttempts.get(ip);

  if (!record || (now - record.windowStart) > LOGIN_WINDOW_MS) {
    record = { count: 0, windowStart: now };
    loginAttempts.set(ip, record);
    return { allowed: true, remaining: MAX_LOGIN_ATTEMPTS };
  }

  if (record.count >= MAX_LOGIN_ATTEMPTS) {
    const minutesLeft = Math.ceil((LOGIN_WINDOW_MS - (now - record.windowStart)) / 60000);
    return { allowed: false, minutesLeft, remaining: 0 };
  }

  return { allowed: true, remaining: MAX_LOGIN_ATTEMPTS - record.count };
}

/**
 * Records a failed login attempt
 */
export function recordFailedLogin(ip) {
  const record = loginAttempts.get(ip);
  if (record) {
    record.count++;
  }
}

/**
 * Clears failed attempts upon successful login
 */
export function clearFailedLogins(ip) {
  loginAttempts.delete(ip);
}

/**
 * Creates an HMAC signed session token with expiry
 */
export function createSessionToken(username = 'owner') {
  const payload = {
    user: username,
    expiresAt: Date.now() + (24 * 60 * 60 * 1000) // 24 hours
  };
  const dataStr = Buffer.from(JSON.stringify(payload)).toString('base64');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(dataStr).digest('hex');
  return `${dataStr}.${signature}`;
}

/**
 * Verifies the HMAC signed session token
 */
export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;

  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const [dataStr, signature] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(dataStr).digest('hex');

  // Constant time comparison
  if (signature.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(dataStr, 'base64').toString('utf8'));
    if (Date.now() > payload.expiresAt) {
      return false; // Expired
    }
    return payload;
  } catch (e) {
    return false;
  }
}

/**
 * Middleware: Protects /owner pages and /api/owner/* routes
 */
export function requireOwnerAuth(req, res, next) {
  const token = req.cookies?.owner_session;
  const isValid = verifySessionToken(token);

  if (isValid) {
    req.ownerSession = isValid;
    return next();
  }

  // If unauthorized API request: return 401 JSON
  if (req.path.startsWith('/api/owner') || req.xhr || req.headers.accept?.includes('application/json')) {
    return res.status(401).json({
      success: false,
      error: 'Unauthorized: Owner session required.'
    });
  }

  // If unauthorized browser navigation: redirect to login page
  return res.redirect('/owner/login');
}

/**
 * Validates the owner password
 */
export function validateOwnerPassword(inputPassword) {
  return inputPassword && inputPassword.trim() === OWNER_PASSWORD.trim();
}
