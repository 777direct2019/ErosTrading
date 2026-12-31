import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { readJsonState, writeJsonStateAtomic } from './stateStore';

const AUTH_STATE_FILE = 'auth-state.json';
const SESSION_COOKIE_NAME = 'eros_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days so owner isn't kicked after short breaks
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;

interface StoredCredential {
  usernameNormalized: string;
  usernameDisplay: string;
  saltHex: string;
  hashHex: string;
}

interface PersistedAuthState {
  claimedCredential: StoredCredential | null;
  sessions: Array<{ hash: string; expiresAt: number }>;
}

interface FailedAttemptInfo {
  count: number;
  resetAt: number;
}

const sessions = new Map<string, number>(); // sha256(token) -> expiresAt
const failedAttempts = new Map<string, FailedAttemptInfo>();
let claimedCredential: StoredCredential | null = null;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function loadAuthState() {
  const saved = readJsonState<PersistedAuthState>(AUTH_STATE_FILE);
  if (!saved) return;
  if (
    saved.claimedCredential &&
    typeof saved.claimedCredential.usernameNormalized === 'string' &&
    typeof saved.claimedCredential.saltHex === 'string' &&
    typeof saved.claimedCredential.hashHex === 'string'
  ) {
    claimedCredential = saved.claimedCredential;
  }
  const now = Date.now();
  if (Array.isArray(saved.sessions)) {
    for (const s of saved.sessions) {
      if (s && typeof s.hash === 'string' && typeof s.expiresAt === 'number' && s.expiresAt > now) {
        sessions.set(s.hash, s.expiresAt);
      }
    }
  }
}

function saveAuthState() {
  pruneExpiredSessions();
  const list: Array<{ hash: string; expiresAt: number }> = [];
  for (const [hash, expiresAt] of sessions.entries()) {
    list.push({ hash, expiresAt });
  }
  writeJsonStateAtomic(AUTH_STATE_FILE, {
    claimedCredential,
    sessions: list,
  } satisfies PersistedAuthState);
}

loadAuthState();

function readEnvClean(name: string): string {
  const raw = process.env[name];
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function hashPassword(password: string, saltHex?: string): { saltHex: string; hashHex: string } {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return { saltHex: salt.toString('hex'), hashHex: hash.toString('hex') };
}

function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyScrypt(password: string, cred: StoredCredential): boolean {
  const computed = crypto.scryptSync(password, Buffer.from(cred.saltHex, 'hex'), 64);
  const stored = Buffer.from(cred.hashHex, 'hex');
  if (computed.length !== stored.length) return false;
  return crypto.timingSafeEqual(computed, stored);
}

function getEnvCredential(): { usernameNormalized: string; usernameDisplay: string; password: string } | null {
  const password = readEnvClean('OWNER_PASSWORD');
  if (!password) return null;
  const usernameDisplay = readEnvClean('OWNER_USERNAME') || 'admin';
  return {
    usernameNormalized: usernameDisplay.toLowerCase(),
    usernameDisplay,
    password,
  };
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function parseCookieToken(req: Request): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== SESSION_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) return null;
    try {
      const val = decodeURIComponent(rawVal);
      return val.length > 0 ? val : null;
    } catch {
      return rawVal;
    }
  }
  return null;
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || entry.resetAt <= now) return { allowed: true };
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function recordFailure(ip: string) {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    failedAttempts.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailures(ip: string) {
  failedAttempts.delete(ip);
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [tokenHash, expiresAt] of sessions.entries()) {
    if (expiresAt <= now) sessions.delete(tokenHash);
  }
}

function createSession(): { token: string; expiresAt: number } {
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(hashToken(token), expiresAt);
  // Keep at most 20 recent sessions
  if (sessions.size > 20) {
    const oldest = Array.from(sessions.entries()).sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < oldest.length - 20; i++) {
      sessions.delete(oldest[i][0]);
    }
  }
  saveAuthState();
  return { token, expiresAt };
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length > 0) return token;
  }
  return parseCookieToken(req);
}

export function isValidToken(token: string | null): boolean {
  if (!token) return false;
  const h = hashToken(token);
  const expiresAt = sessions.get(h);
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    sessions.delete(h);
    saveAuthState();
    return false;
  }
  return true;
}

export function getAuthStatus(req: Request) {
  const envCred = getEnvCredential();
  const configuredSource: 'env' | 'claimed' | 'none' = envCred
    ? 'env'
    : claimedCredential
    ? 'claimed'
    : 'none';
  const token = extractBearerToken(req);
  const authenticated = isValidToken(token);
  return {
    setupRequired: configuredSource === 'none',
    configuredSource,
    authenticated,
    usernameHint: authenticated
      ? envCred?.usernameDisplay ?? claimedCredential?.usernameDisplay ?? null
      : null,
  };
}

export function handleSetupOwner(
  req: Request,
  res: Response
): void {
  if (getEnvCredential() || claimedCredential) {
    res.status(403).json({
      ok: false,
      error: 'Аккаунт владельца уже настроен. Используйте форму входа.',
    });
    return;
  }

  const usernameRaw = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(usernameRaw)) {
    res.status(400).json({
      ok: false,
      error: 'Ник должен быть от 3 до 32 символов (латиница, цифры, _ . -).',
    });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({
      ok: false,
      error: 'Пароль должен содержать минимум 8 символов.',
    });
    return;
  }

  const { saltHex, hashHex } = hashPassword(password);
  claimedCredential = {
    usernameNormalized: usernameRaw.toLowerCase(),
    usernameDisplay: usernameRaw,
    saltHex,
    hashHex,
  };

  const session = createSession();
  setSessionCookie(req, res, session.token);
  res.json({
    ok: true,
    token: session.token,
    expiresAt: session.expiresAt,
    username: usernameRaw,
    configuredSource: 'claimed',
  });
}

export function handleLogin(req: Request, res: Response): void {
  const ip = getClientIp(req);
  const rate = checkRateLimit(ip);
  if (!rate.allowed) {
    res.status(429).json({
      ok: false,
      error: `Слишком много попыток входа. Повторите через ${rate.retryAfterSec} сек.`,
    });
    return;
  }

  const envCred = getEnvCredential();
  if (!envCred && !claimedCredential) {
    res.status(400).json({
      ok: false,
      error: 'Сначала создайте ник и пароль владельца.',
    });
    return;
  }

  const usernameRaw = String(req.body?.username ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!usernameRaw || !password) {
    res.status(400).json({ ok: false, error: 'Введите ник и пароль.' });
    return;
  }

  let valid = false;
  let usernameDisplay = usernameRaw;
  let configuredSource: 'env' | 'claimed' = 'claimed';

  if (envCred) {
    configuredSource = 'env';
    usernameDisplay = envCred.usernameDisplay;
    const userOk = safeEqualStrings(usernameRaw, envCred.usernameNormalized);
    const passOk = safeEqualStrings(password, envCred.password);
    valid = userOk && passOk;
  } else if (claimedCredential) {
    usernameDisplay = claimedCredential.usernameDisplay;
    const userOk = safeEqualStrings(usernameRaw, claimedCredential.usernameNormalized);
    const passOk = verifyScrypt(password, claimedCredential);
    valid = userOk && passOk;
  }

  if (!valid) {
    recordFailure(ip);
    res.status(401).json({ ok: false, error: 'Неверный ник или пароль.' });
    return;
  }

  clearFailures(ip);
  const session = createSession();
  setSessionCookie(req, res, session.token);
  res.json({
    ok: true,
    token: session.token,
    expiresAt: session.expiresAt,
    username: usernameDisplay,
    configuredSource,
  });
}

export function handleLogout(req: Request, res: Response): void {
  const token = extractBearerToken(req);
  if (token) {
    sessions.delete(hashToken(token));
    saveAuthState();
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!isValidToken(token)) {
    res.status(401).json({ ok: false, error: 'Требуется вход владельца.' });
    return;
  }
  next();
}
