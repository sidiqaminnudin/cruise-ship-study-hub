/* =========================================================
   Cruise Ship Study Hub — Express + SQLite + bcryptjs
   ========================================================= */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const cvSkill = require('./skills/cruise-cv-recruiter');

// Load optional .env file (Node 20.12+ / 22+ built-in)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(envFile); } catch {}
}

const app = express();
const PORT = process.env.PORT || 3000;
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

/* ---------- Database ---------- */
const db = new Database(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT UNIQUE NOT NULL,
    name       TEXT NOT NULL,
    pass_hash  TEXT NOT NULL,
    role       TEXT NOT NULL DEFAULT 'Galley Steward',
    theme      TEXT NOT NULL DEFAULT 'light',
    font       TEXT NOT NULL DEFAULT '16px',
    extra      INTEGER NOT NULL DEFAULT 1,
    iv_dur     INTEGER NOT NULL DEFAULT 120,
    remind     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS progress (
    username   TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const getSettingStmt = db.prepare('SELECT value FROM app_settings WHERE key = ?');
const setSettingStmt = db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
                                   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
const delSettingStmt = db.prepare('DELETE FROM app_settings WHERE key = ?');
function getSetting(k) { const r = getSettingStmt.get(k); return r ? r.value : ''; }

/* ---------- Account Role Migration & Daily AI Quota ---------- */
const userCols = db.pragma('table_info(users)').map(c => c.name);
if (!userCols.includes('account_role')) {
  db.exec(`ALTER TABLE users ADD COLUMN account_role TEXT NOT NULL DEFAULT 'user'`);
}
if (!userCols.includes('iv_voice')) {
  db.exec(`ALTER TABLE users ADD COLUMN iv_voice TEXT NOT NULL DEFAULT ''`);
}
if (!userCols.includes('iv_autospeak')) {
  db.exec(`ALTER TABLE users ADD COLUMN iv_autospeak INTEGER NOT NULL DEFAULT 0`);
}
if (!userCols.includes('iv_hide_hints')) {
  db.exec(`ALTER TABLE users ADD COLUMN iv_hide_hints INTEGER NOT NULL DEFAULT 1`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS ai_usage (
    username   TEXT NOT NULL,
    day        TEXT NOT NULL,
    eval_count INTEGER NOT NULL DEFAULT 0,
    tts_count  INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (username, day)
  );
  CREATE TABLE IF NOT EXISTS user_cvs (
    username    TEXT PRIMARY KEY,
    target_role TEXT NOT NULL DEFAULT 'Galley Steward',
    file_name   TEXT NOT NULL DEFAULT '',
    cv_text     TEXT NOT NULL DEFAULT '',
    mode        TEXT NOT NULL DEFAULT 'ai-recruiter',
    review_json TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const ENV_ADMINS = new Set(
  String(process.env.ADMIN_USERNAMES || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
for (const adm of ENV_ADMINS) db.prepare(`UPDATE users SET account_role = 'admin' WHERE username = ?`).run(adm);
const adminCountRow = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE account_role = 'admin'`).get();
if (!adminCountRow || adminCountRow.c === 0) {
  const firstUser = db.prepare(`SELECT username FROM users ORDER BY CASE WHEN username IN ('he3x','admin') THEN 0 ELSE 1 END, id ASC LIMIT 1`).get();
  if (firstUser) db.prepare(`UPDATE users SET account_role = 'admin' WHERE username = ?`).run(firstUser.username);
}

const getUserStmt        = db.prepare('SELECT * FROM users WHERE username = ?');
const countUsersStmt     = db.prepare('SELECT COUNT(*) AS c FROM users');
const countAdminsStmt    = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE account_role = 'admin'`);
const insertUser         = db.prepare('INSERT INTO users (username, name, pass_hash, account_role) VALUES (?, ?, ?, ?)');
const setAccountRoleStmt = db.prepare('UPDATE users SET account_role = ? WHERE username = ?');
const listUsersStmt      = db.prepare(`SELECT id, username, name, role, account_role, created_at FROM users ORDER BY CASE WHEN account_role = 'admin' THEN 0 ELSE 1 END, id ASC`);
const getUsageStmt       = db.prepare('SELECT eval_count, tts_count FROM ai_usage WHERE username = ? AND day = ?');
const incEvalStmt        = db.prepare(`INSERT INTO ai_usage (username, day, eval_count, tts_count, updated_at) VALUES (?, ?, 1, 0, datetime('now'))
                                       ON CONFLICT(username, day) DO UPDATE SET eval_count = ai_usage.eval_count + 1, updated_at = excluded.updated_at`);
const incTtsStmt         = db.prepare(`INSERT INTO ai_usage (username, day, eval_count, tts_count, updated_at) VALUES (?, ?, 0, 1, datetime('now'))
                                       ON CONFLICT(username, day) DO UPDATE SET tts_count = ai_usage.tts_count + 1, updated_at = excluded.updated_at`);
const resetUserUsageStmt = db.prepare('DELETE FROM ai_usage WHERE username = ? AND day = ?');
const resetAllUsageStmt  = db.prepare('DELETE FROM ai_usage WHERE day = ?');
const listDayUsageStmt   = db.prepare('SELECT username, eval_count, tts_count FROM ai_usage WHERE day = ?');
const setProfileCol = {
  role:        db.prepare('UPDATE users SET role          = ? WHERE username = ?'),
  theme:       db.prepare('UPDATE users SET theme         = ? WHERE username = ?'),
  font:        db.prepare('UPDATE users SET font          = ? WHERE username = ?'),
  extra:       db.prepare('UPDATE users SET extra         = ? WHERE username = ?'),
  ivDur:       db.prepare('UPDATE users SET iv_dur        = ? WHERE username = ?'),
  remind:      db.prepare('UPDATE users SET remind        = ? WHERE username = ?'),
  ivVoice:     db.prepare('UPDATE users SET iv_voice      = ? WHERE username = ?'),
  ivAutoSpeak: db.prepare('UPDATE users SET iv_autospeak  = ? WHERE username = ?'),
  ivHideHints: db.prepare('UPDATE users SET iv_hide_hints = ? WHERE username = ?')
};
const getProgStmt = db.prepare('SELECT data FROM progress WHERE username = ?');
const upsertProg  = db.prepare(`INSERT INTO progress (username, data, updated_at) VALUES (?, ?, datetime('now'))
                                ON CONFLICT(username) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`);
const getCvStmt   = db.prepare('SELECT target_role, file_name, cv_text, mode, review_json, updated_at FROM user_cvs WHERE username = ?');
const upsertCvStmt = db.prepare(`INSERT INTO user_cvs (username, target_role, file_name, cv_text, mode, review_json, updated_at)
                                 VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
                                 ON CONFLICT(username) DO UPDATE SET
                                   target_role = excluded.target_role,
                                   file_name   = excluded.file_name,
                                   cv_text     = excluded.cv_text,
                                   mode        = excluded.mode,
                                   review_json = excluded.review_json,
                                   updated_at  = excluded.updated_at`);
const deleteCvStmt = db.prepare('DELETE FROM user_cvs WHERE username = ?');

function readSavedUserCv(username) {
  const row = getCvStmt.get(username);
  if (!row) return null;
  let review = null;
  try { review = JSON.parse(row.review_json); } catch { return null; }
  return {
    targetRole: row.target_role,
    fileName: row.file_name,
    cvText: row.cv_text,
    mode: row.mode || 'ai-recruiter',
    review,
    updatedAt: row.updated_at
  };
}

const blankProgress = () => ({ done:[], saved:[], fcKnown:[], attempts:[], best:null, streak:0, lastDay:null, ivScores:{}, ivSessions:[] });

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function clampInt(val, defVal, minVal, maxVal) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(minVal, Math.min(maxVal, Math.round(n))) : defVal;
}
function getQuotaSettings() {
  const g = (k, envK) => { const v = getSetting(k); return v !== '' ? v : process.env[envK]; };
  const rawFb = g('user_quota_fallback', 'USER_QUOTA_FALLBACK') || 'local_coach';
  const rawDefExtra = getSetting('default_show_extra');
  return {
    dailyEvalLimit: clampInt(g('user_daily_eval_limit', 'USER_DAILY_EVAL_LIMIT'), 10, 0, 500),
    dailyTtsLimit:  clampInt(g('user_daily_tts_limit', 'USER_DAILY_TTS_LIMIT'), 25, 0, 1000),
    maxAudioSec:    clampInt(g('user_max_audio_sec', 'USER_MAX_AUDIO_SEC'), 120, 30, 180),
    maxChars:       clampInt(g('user_max_chars', 'USER_MAX_CHARS'), 1200, 200, 4000),
    quotaFallback:  rawFb === 'strict_block' ? 'strict_block' : 'local_coach',
    lockStudySettings: getSetting('lock_study_settings') === '1',
    defaultShowExtra:  rawDefExtra === '' ? true : rawDefExtra !== '0'
  };
}
function getUserQuotaSummary(user) {
  const day = todayKey();
  const limits = getQuotaSettings();
  const isAdmin = Boolean(user && user.isAdmin);
  const row = user ? (getUsageStmt.get(user.username, day) || { eval_count:0, tts_count:0 }) : { eval_count:0, tts_count:0 };
  const evalUsed = Number(row.eval_count) || 0;
  const ttsUsed  = Number(row.tts_count) || 0;
  return {
    day, isAdmin, evalUsed, ttsUsed,
    evalLimit: isAdmin ? null : limits.dailyEvalLimit,
    evalRemaining: isAdmin ? null : Math.max(0, limits.dailyEvalLimit - evalUsed),
    ttsLimit: isAdmin ? null : limits.dailyTtsLimit,
    ttsRemaining: isAdmin ? null : Math.max(0, limits.dailyTtsLimit - ttsUsed),
    maxAudioSec: isAdmin ? 180 : limits.maxAudioSec,
    maxChars: isAdmin ? 4000 : limits.maxChars,
    quotaFallback: limits.quotaFallback,
    lockStudySettings: isAdmin ? false : limits.lockStudySettings,
    defaultShowExtra: limits.defaultShowExtra
  };
}
function userToSessionUser(u) {
  const isAdmin = u.account_role === 'admin';
  const limits = getQuotaSettings();
  const effIvDur = isAdmin ? u.iv_dur : Math.min(Number(u.iv_dur) || 120, limits.maxAudioSec);
  const effExtra = (!isAdmin && limits.lockStudySettings) ? limits.defaultShowExtra : !!u.extra;
  const hideHints = u.iv_hide_hints === undefined || u.iv_hide_hints === null ? true : !!u.iv_hide_hints;
  return {
    username:u.username, name:u.name, accountRole:isAdmin ? 'admin' : 'user', isAdmin,
    profile:{
      role:u.role, theme:u.theme, font:u.font, extra:effExtra, ivDur:effIvDur, remind:!!u.remind,
      ivVoice: String(u.iv_voice || ''),
      ivAutoSpeak: !!u.iv_autospeak,
      ivHideHints: hideHints
    }
  };
}

/* ---------- Middleware ---------- */
// Higher payload limit strictly for recorded interview audio evaluation & CV file/image review
app.use('/api/interview/evaluate', express.json({ limit:'12mb' }));
app.use('/api/cv/review', express.json({ limit:'12mb' }));
app.use('/api/cv/extract', express.json({ limit:'10mb' }));
app.use(express.json({ limit:'1mb' }));
app.use(cookieParser());
// Security headers (CSP disabled: single-file frontend uses inline <script>)
app.use(helmet({ contentSecurityPolicy: false }));
// Rate limits: general API + stricter auth anti-brute-force + AI interview limiter
const apiLimiter = rateLimit({ windowMs: 15*60*1000, max: 300, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15*60*1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { ok:false, error:'Too many attempts. Please try again in 15 minutes.' } });
const aiLimiter = rateLimit({ windowMs: 15*60*1000, max: 60, standardHeaders: true, legacyHeaders: false,
  message: { ok:false, error:'Too many AI interview requests. Please wait a few minutes.' } });
app.use('/api', apiLimiter);
// Signed session cookie (HMAC). Set SESSION_SECRET in production.
const SES_SECRET = process.env.SESSION_SECRET || 'cruisestudy-dev-secret-v1';

function currentUser(req) {
  const raw = req.cookies.cruisestudy_session;
  if (!raw) return null;
  const idx = String(raw).lastIndexOf('.');
  if (idx < 1) return null;
  const username = String(raw).slice(0, idx);
  const sig = String(raw).slice(idx + 1);
  const expect = crypto.createHmac('sha256', SES_SECRET).update(username).digest('base64url');
  if (sig !== expect) return null;
  const u = getUserStmt.get(username);
  return u ? userToSessionUser(u) : null;
}
function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ ok:false, error:'Not logged in.' });
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ ok:false, error:'Not logged in.' });
  if (!user.isAdmin) return res.status(403).json({ ok:false, adminOnly:true, error:'Akses ditolak. Hanya Admin yang dapat melihat atau mengubah pengaturan API & sistem.' });
  req.user = user;
  next();
}
function setSession(res, username) {
  const sig = crypto.createHmac('sha256', SES_SECRET).update(username).digest('base64url');
  res.cookie('cruisestudy_session', `${username}.${sig}`, { httpOnly:true, sameSite:'lax', maxAge:30*24*3600*1000 });
}
function clearSession(res) { res.clearCookie('cruisestudy_session'); }

/* ---------- API ---------- */
const api = express.Router();

api.get('/session', (req, res) => {
  const user = currentUser(req);
  res.json({ ok:true, user, quota: user ? getUserQuotaSummary(user) : null });
});

api.post('/signup', authLimiter, (req, res) => {
  const name = String(req.body.name || '').trim();
  const username = String(req.body.username || '').trim().toLowerCase();
  const pass = String(req.body.pass || '');
  if (!name) return res.status(400).json({ ok:false, error:'Please enter your full name.' });
  if (!username) return res.status(400).json({ ok:false, error:'Please enter a username.' });
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ ok:false, error:'Username must be 3-20 letters, numbers or underscore.' });
  if (pass.length < 4) return res.status(400).json({ ok:false, error:'Password must be at least 4 characters.' });
  if (getUserStmt.get(username)) return res.status(409).json({ ok:false, error:'That username is already taken. Try another one.' });
  const totalBefore = (countUsersStmt.get() || { c:0 }).c;
  const assignRole = (totalBefore === 0 || ENV_ADMINS.has(username)) ? 'admin' : 'user';
  insertUser.run(username, name, bcrypt.hashSync(pass, 10), assignRole);
  setSession(res, username);
  const user = userToSessionUser(getUserStmt.get(username));
  res.json({ ok:true, user, quota:getUserQuotaSummary(user) });
});

api.post('/login', authLimiter, (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const pass = String(req.body.pass || '');
  if (!username || !pass) return res.status(400).json({ ok:false, error:'Please fill in both username and password.' });
  let u = getUserStmt.get(username);
  if (!u || !bcrypt.compareSync(pass, u.pass_hash)) return res.status(401).json({ ok:false, error:'Wrong username or password. Try again.' });
  if (ENV_ADMINS.has(username) && u.account_role !== 'admin') {
    setAccountRoleStmt.run('admin', username);
    u = getUserStmt.get(username);
  }
  setSession(res, username);
  const user = userToSessionUser(u);
  res.json({ ok:true, user, quota:getUserQuotaSummary(user) });
});

api.get('/progress', requireAuth, (req, res) => {
  const row = getProgStmt.get(req.user.username);
  let prog = null;
  if (row) { try { prog = JSON.parse(row.data); } catch { prog = null; } }
  prog = { ...blankProgress(), ...(prog || {}) };
  // Streak logic on the server: +1 on a new day, reset after a missed day
  const today = new Date().toDateString();
  if (prog.lastDay !== today) {
    const yest = new Date(Date.now() - 86400000).toDateString();
    prog.streak = (prog.lastDay === yest) ? (prog.streak || 0) + 1 : 1;
    prog.lastDay = today;
    upsertProg.run(req.user.username, JSON.stringify(prog));
  }
  res.json({ ok:true, progress:prog });
});

api.post('/progress', requireAuth, (req, res) => {
  const incoming = req.body && typeof req.body === 'object' ? req.body : {};
  const clean = { ...blankProgress(), ...incoming };
  for (const k of ['done', 'saved', 'fcKnown', 'attempts', 'ivSessions']) if (!Array.isArray(clean[k])) clean[k] = [];
  clean.attempts = clean.attempts.slice(0, 10);
  clean.ivSessions = clean.ivSessions.slice(0, 10);
  if (!clean.ivScores || typeof clean.ivScores !== 'object' || Array.isArray(clean.ivScores)) clean.ivScores = {};
  const scoreEntries = Object.entries(clean.ivScores).slice(0, 200);
  clean.ivScores = Object.fromEntries(scoreEntries.map(([k, v]) => [
    String(k).slice(0, 180),
    {
      best: Math.max(0, Math.min(100, Math.round(Number(v?.best) || 0))),
      last: Math.max(0, Math.min(100, Math.round(Number(v?.last) || 0))),
      verdict: String(v?.verdict || 'BELUM_LAYAK').slice(0, 24),
      tries: Math.max(1, Math.min(999, Math.round(Number(v?.tries) || 1))),
      role: String(v?.role || '').slice(0, 40)
    }
  ]));
  clean.streak = Number(clean.streak) || 0;
  upsertProg.run(req.user.username, JSON.stringify(clean));
  res.json({ ok:true });
});

api.post('/profile', requireAuth, (req, res) => {
  const p = req.body || {};
  const limits = getQuotaSettings();
  for (const k of ['role', 'theme', 'font']) {
    if (p[k] !== undefined && typeof p[k] === 'string' && p[k].length <= 60) setProfileCol[k].run(p[k], req.user.username);
  }
  if (p.extra !== undefined && (req.user.isAdmin || !limits.lockStudySettings)) {
    setProfileCol.extra.run(p.extra ? 1 : 0, req.user.username);
  }
  if (p.remind !== undefined && (req.user.isAdmin || !limits.lockStudySettings)) {
    setProfileCol.remind.run(p.remind ? 1 : 0, req.user.username);
  }
  if (p.ivDur !== undefined) {
    const rawDur = Number(p.ivDur) || 120;
    const cappedDur = req.user.isAdmin ? rawDur : Math.min(rawDur, limits.maxAudioSec);
    setProfileCol.ivDur.run(cappedDur, req.user.username);
  }
  if (p.ivVoice !== undefined && typeof p.ivVoice === 'string') {
    const v = p.ivVoice.trim();
    if (!v || ALLOWED_VOICES.includes(v)) setProfileCol.ivVoice.run(v, req.user.username);
  }
  if (p.ivAutoSpeak !== undefined) {
    setProfileCol.ivAutoSpeak.run(p.ivAutoSpeak ? 1 : 0, req.user.username);
  }
  if (p.ivHideHints !== undefined) {
    setProfileCol.ivHideHints.run(p.ivHideHints ? 1 : 0, req.user.username);
  }
  res.json({ ok:true, user:userToSessionUser(getUserStmt.get(req.user.username)) });
});

api.get('/quota', requireAuth, (req, res) => {
  res.json({ ok:true, quota:getUserQuotaSummary(req.user) });
});

api.post('/logout', (req, res) => { clearSession(res); res.json({ ok:true }); });

/* ---------- 9Router AI Gateway (TTS + Audio Evaluation) ---------- */
const ALLOWED_VOICES = [
  'gemini-tts/Aoede',
  'gemini-tts/Puck',
  'gemini-tts/Kore',
  'gemini-tts/Charon',
  'edge-tts/en-US-EmmaMultilingualNeural',
  'edge-tts/en-US-BrianMultilingualNeural',
  'edge-tts/en-US-AndrewMultilingualNeural',
  'edge-tts/en-US-AvaMultilingualNeural',
  'edge-tts/en-US-AvaNeural',
  'edge-tts/en-GB-RyanNeural',
  'edge-tts/en-GB-SoniaNeural',
  'edge-tts/en-AU-WilliamMultilingualNeural'
];

const GEMINI_VOICE_FALLBACK = {
  Aoede:  'edge-tts/en-US-EmmaMultilingualNeural',
  Kore:   'edge-tts/en-US-AvaMultilingualNeural',
  Puck:   'edge-tts/en-US-BrianMultilingualNeural',
  Charon: 'edge-tts/en-US-AndrewMultilingualNeural'
};

function humanizeSpeechText(raw) {
  return String(raw || '')
    .replace(/[“”"]/g, '')
    .replace(/(-?\d+(?:\.\d+)?)\s*°\s*C\b/gi, '$1 degrees Celsius')
    .replace(/(-?\d+(?:\.\d+)?)\s*°\s*F\b/gi, '$1 degrees Fahrenheit')
    .replace(/(\d+)\s*[–—-]\s*(\d+)/g, '$1 to $2')
    .replace(/\bPPM\b/g, 'P P M')
    .replace(/\bUSPH\b/g, 'U S P H')
    .replace(/\bMSDS\b/g, 'M S D S')
    .replace(/\bSDS\b/g, 'S D S')
    .replace(/\bSWL\b/g, 'S W L')
    .replace(/\bPPE\b/g, 'P P E')
    .replace(/\bLOTO\b/g, 'lockout tagout')
    .replace(/([A-Za-z]{2,})\/([A-Za-z]{2,})/g, '$1 or $2')
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s*\(([^)]{3,75})\)/g, ', $1,')
    .replace(/,\s*,+/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildGeminiExpressiveInput(cleanText, kind, category) {
  const cat = String(category || '');
  if (kind === 'followup') {
    return `Say naturally, curiously, and conversationally like a friendly cruise ship recruiter asking a spontaneous follow-up question face-to-face, with human warmth and genuine inflection: ${cleanText}`;
  }
  if (kind === 'sample' || kind === 'phrase') {
    return `Say warmly, confidently, and sincerely like a polite, hire-ready cruise ship hospitality candidate speaking naturally with genuine enthusiasm and a smile in their voice: ${cleanText}`;
  }
  if (/^CV\b/i.test(cat)) {
    return `Say naturally, warmly, and curiously like an experienced cruise ship recruiter glancing at the candidate's CV on the desk and asking them face-to-face about their real background: ${cleanText}`;
  }
  if (/Emergency|Fire|Alarm|Spill|Overboard|Broken|Breakdown|Leak|Complaint|Scenario|Recovery|Injury|Lost/i.test(cat + ' ' + cleanText)) {
    return `Say with engaged, realistic attentiveness and natural human cadence like an experienced cruise ship officer presenting a real shipboard scenario in a face-to-face interview: ${cleanText}`;
  }
  if (/Intro|Motivation|HR|Crew Living|Attitude|Career|Family|Behavioral|Teamwork/i.test(cat)) {
    return `Say warmly, welcomingly, and expressively like a friendly cruise line HR interviewer having an authentic face-to-face conversation, with natural breath pauses and lively human intonation: ${cleanText}`;
  }
  return `Say naturally, warmly, and expressively like a personable cruise ship department head interviewing a crew candidate face-to-face, with engaging human rhythm and zero monotone stiffness: ${cleanText}`;
}

const ttsMemCache = new Map();
const TTS_CACHE_MAX = 45;
function getTtsCached(key) {
  const hit = ttsMemCache.get(key);
  if (!hit) return null;
  ttsMemCache.delete(key);
  ttsMemCache.set(key, hit);
  return hit;
}
function setTtsCached(key, val) {
  if (ttsMemCache.has(key)) ttsMemCache.delete(key);
  ttsMemCache.set(key, val);
  while (ttsMemCache.size > TTS_CACHE_MAX) {
    const oldest = ttsMemCache.keys().next().value;
    ttsMemCache.delete(oldest);
  }
}

function normalizeBaseUrl(raw) {
  const s = String(raw || '').trim() || 'http://127.0.0.1:20128';
  let u;
  try { u = new URL(s); } catch { return 'http://127.0.0.1:20128'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'http://127.0.0.1:20128';
  return u.toString().replace(/\/+$/, '').replace(/\/v1$/i, '');
}

function getAiConfig() {
  const dbUrl   = getSetting('ninerouter_base_url');
  const dbKey   = getSetting('ninerouter_api_key');
  const dbModel = getSetting('ninerouter_model');
  const dbVoice = getSetting('ninerouter_tts_voice');
  const dbStt   = getSetting('ninerouter_stt_model');
  const envKey  = (process.env.NINEROUTER_API_KEY || '').trim();
  const apiKey  = (dbKey || envKey || '').trim();
  return {
    baseUrl:   normalizeBaseUrl(dbUrl || process.env.NINEROUTER_BASE_URL || 'http://127.0.0.1:20128'),
    apiKey,
    hasKey:    Boolean(apiKey),
    maskedKey: apiKey ? (apiKey.length > 8 ? `${apiKey.slice(0, 4)}••••${apiKey.slice(-4)}` : '••••••••') : '',
    keySource: dbKey ? 'saved' : (envKey ? 'env' : 'none'),
    model:     (dbModel || process.env.NINEROUTER_MODEL || '9router').trim() || '9router',
    sttModel:  (dbStt || process.env.NINEROUTER_STT_MODEL || 'ag/gemini-4-hydrogen-low').trim() || 'ag/gemini-4-hydrogen-low',
    ttsVoice:  (dbVoice || process.env.NINEROUTER_TTS_VOICE || ALLOWED_VOICES[0]).trim() || ALLOWED_VOICES[0]
  };
}

function aiHeaders(cfg, extra = {}) {
  const h = { ...extra };
  if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`;
  return h;
}

async function probe9Router(cfg) {
  const out = { reachable:false, authOk:false, modelsCount:0, audioModels:[], comboModels:[], error:'' };
  try {
    const mRes = await fetch(`${cfg.baseUrl}/v1/models`, { headers: aiHeaders(cfg), signal: AbortSignal.timeout(5000) });
    if (!mRes.ok) { out.error = `9Router /v1/models returned HTTP ${mRes.status}`; return out; }
    const mJson = await mRes.json().catch(() => ({}));
    const list = Array.isArray(mJson.data) ? mJson.data : [];
    out.reachable = true;
    out.modelsCount = list.length;
    out.comboModels = list.filter(m => m.owned_by === 'combo').map(m => m.id).slice(0, 12);
    out.audioModels = list.filter(m => m.capabilities && m.capabilities.audioInput).map(m => m.id).slice(0, 16);
    const aRes = await fetch(`${cfg.baseUrl}/v1/audio/speech`, {
      method:'POST', headers:aiHeaders(cfg, { 'Content-Type':'application/json' }), body:'{}', signal:AbortSignal.timeout(4000)
    });
    out.authOk = aRes.status !== 401 && aRes.status !== 403;
    if (!out.authOk) out.error = 'API key required or invalid in 9Router. Generate one in 9Router Dashboard → API Keys.';
  } catch (err) {
    out.error = `Cannot connect to 9Router at ${cfg.baseUrl} (${err.message || 'offline'}).`;
  }
  return out;
}

api.get('/admin/settings', requireAdmin, (req, res) => {
  res.json({ ok:true, limits:getQuotaSettings() });
});

api.post('/admin/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (b.dailyEvalLimit !== undefined) setSettingStmt.run('user_daily_eval_limit', String(clampInt(b.dailyEvalLimit, 10, 0, 500)));
  if (b.dailyTtsLimit  !== undefined) setSettingStmt.run('user_daily_tts_limit',  String(clampInt(b.dailyTtsLimit, 25, 0, 1000)));
  if (b.maxAudioSec    !== undefined) setSettingStmt.run('user_max_audio_sec',    String(clampInt(b.maxAudioSec, 120, 30, 180)));
  if (b.maxChars       !== undefined) setSettingStmt.run('user_max_chars',        String(clampInt(b.maxChars, 1200, 200, 4000)));
  if (b.quotaFallback  !== undefined) setSettingStmt.run('user_quota_fallback',   b.quotaFallback === 'strict_block' ? 'strict_block' : 'local_coach');
  if (b.lockStudySettings !== undefined) setSettingStmt.run('lock_study_settings', b.lockStudySettings ? '1' : '0');
  if (b.defaultShowExtra  !== undefined) setSettingStmt.run('default_show_extra',  b.defaultShowExtra ? '1' : '0');
  res.json({ ok:true, limits:getQuotaSettings() });
});

api.get('/admin/users', requireAdmin, (req, res) => {
  const day = todayKey();
  const usageMap = new Map(listDayUsageStmt.all(day).map(r => [r.username, r]));
  const users = listUsersStmt.all().map(u => {
    const us = usageMap.get(u.username) || { eval_count:0, tts_count:0 };
    return {
      username: u.username,
      name: u.name,
      role: u.role,
      accountRole: u.account_role === 'admin' ? 'admin' : 'user',
      isAdmin: u.account_role === 'admin',
      evalUsed: Number(us.eval_count) || 0,
      ttsUsed: Number(us.tts_count) || 0,
      createdAt: u.created_at
    };
  });
  res.json({ ok:true, day, limits:getQuotaSettings(), users });
});

api.post('/admin/users/role', requireAdmin, (req, res) => {
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const accountRole = (req.body && req.body.accountRole) === 'admin' ? 'admin' : 'user';
  const target = getUserStmt.get(username);
  if (!target) return res.status(404).json({ ok:false, error:'User tidak ditemukan.' });
  if (username === req.user.username && accountRole !== 'admin') {
    return res.status(400).json({ ok:false, error:'Anda tidak dapat menurunkan role Admin akun Anda sendiri.' });
  }
  if (accountRole !== 'admin' && target.account_role === 'admin') {
    const admCount = (countAdminsStmt.get() || { c:0 }).c;
    if (admCount <= 1) return res.status(400).json({ ok:false, error:'Minimal harus ada 1 akun Admin aktif.' });
  }
  setAccountRoleStmt.run(accountRole, username);
  res.json({ ok:true, username, accountRole });
});

api.post('/admin/users/reset-quota', requireAdmin, (req, res) => {
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const day = todayKey();
  if (username === '*') resetAllUsageStmt.run(day);
  else if (username) resetUserUsageStmt.run(username, day);
  else return res.status(400).json({ ok:false, error:'Missing username.' });
  res.json({ ok:true, day, username });
});

api.get('/ai/config', requireAdmin, (req, res) => {
  const c = getAiConfig();
  res.json({ ok:true, baseUrl:c.baseUrl, hasKey:c.hasKey, maskedKey:c.maskedKey, keySource:c.keySource, model:c.model, sttModel:c.sttModel, ttsVoice:c.ttsVoice, voices:ALLOWED_VOICES });
});

api.post('/ai/config', requireAdmin, async (req, res) => {
  const b = req.body || {};
  if (b.baseUrl !== undefined) {
    const raw = String(b.baseUrl || '').trim();
    if (raw) {
      let parsed;
      try { parsed = new URL(raw); } catch { return res.status(400).json({ ok:false, error:'Invalid 9Router URL format.' }); }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return res.status(400).json({ ok:false, error:'9Router URL must start with http:// or https://.' });
      setSettingStmt.run('ninerouter_base_url', normalizeBaseUrl(raw));
    } else delSettingStmt.run('ninerouter_base_url');
  }
  if (b.clearKey) delSettingStmt.run('ninerouter_api_key');
  else if (typeof b.apiKey === 'string' && b.apiKey.trim()) setSettingStmt.run('ninerouter_api_key', b.apiKey.trim().slice(0, 240));
  if (typeof b.model === 'string') {
    const m = b.model.trim().slice(0, 120);
    if (m) setSettingStmt.run('ninerouter_model', m); else delSettingStmt.run('ninerouter_model');
  }
  if (typeof b.sttModel === 'string') {
    const sm = b.sttModel.trim().slice(0, 120);
    if (sm) setSettingStmt.run('ninerouter_stt_model', sm); else delSettingStmt.run('ninerouter_stt_model');
  }
  if (typeof b.ttsVoice === 'string' && b.ttsVoice.trim()) setSettingStmt.run('ninerouter_tts_voice', b.ttsVoice.trim().slice(0, 120));
  const cfg = getAiConfig();
  const status = await probe9Router(cfg);
  res.json({ ok:true, baseUrl:cfg.baseUrl, hasKey:cfg.hasKey, maskedKey:cfg.maskedKey, keySource:cfg.keySource, model:cfg.model, sttModel:cfg.sttModel, ttsVoice:cfg.ttsVoice, status });
});

api.get('/ai/status', requireAuth, async (req, res) => {
  const cfg = getAiConfig();
  const quota = getUserQuotaSummary(req.user);
  if (!req.user.isAdmin) {
    return res.json({ ok:true, isAdmin:false, ttsVoice:cfg.ttsVoice, ready:cfg.hasKey, quota });
  }
  res.json({ ok:true, isAdmin:true, baseUrl:cfg.baseUrl, hasKey:cfg.hasKey, model:cfg.model, sttModel:cfg.sttModel, ttsVoice:cfg.ttsVoice, status:await probe9Router(cfg), quota });
});

api.post('/interview/tts', requireAuth, aiLimiter, async (req, res) => {
  const rawText = String((req.body && req.body.text) || '').trim();
  const reqVoice = String((req.body && req.body.voice) || '').trim();
  const kind = String((req.body && req.body.kind) || 'question').trim().slice(0, 24);
  const category = String((req.body && req.body.category) || '').trim().slice(0, 80);
  if (!rawText) return res.status(400).json({ ok:false, error:'Missing text to speak.' });
  const maxTtsLen = req.user.isAdmin ? 1200 : 650;
  if (rawText.length > maxTtsLen) return res.status(400).json({ ok:false, error:'Text too long for TTS.' });

  const cfg = getAiConfig();
  const voice = ALLOWED_VOICES.includes(reqVoice) ? reqVoice : (ALLOWED_VOICES.includes(cfg.ttsVoice) ? cfg.ttsVoice : ALLOWED_VOICES[0]);
  const cleanText = humanizeSpeechText(rawText);
  const cacheKey = `${voice}|${kind}|${cleanText}`;
  const cached = getTtsCached(cacheKey);
  if (cached) {
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('X-TTS-Engine', `${cached.engine}-cached`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(cached.buf);
  }

  if (!req.user.isAdmin) {
    const quota = getUserQuotaSummary(req.user);
    if (quota.ttsUsed >= quota.ttsLimit) {
      return res.status(429).json({ ok:false, quotaExceeded:true, fallback:'browser', quota, error:'Daily Neural TTS quota reached — switched to Browser Voice.' });
    }
  }

  async function requestSpeech(payload, timeoutMs) {
    const up = await fetch(`${cfg.baseUrl}/v1/audio/speech`, {
      method:'POST',
      headers:aiHeaders(cfg, { 'Content-Type':'application/json' }),
      body:JSON.stringify(payload),
      signal:AbortSignal.timeout(timeoutMs)
    });
    const ct = (up.headers.get('content-type') || '').toLowerCase();
    if (!up.ok || (!ct.startsWith('audio/') && !ct.includes('octet-stream'))) {
      const errText = await up.text().catch(() => '');
      let msg = `9Router TTS error (HTTP ${up.status})`;
      try { const j = JSON.parse(errText); if (j?.error?.message) msg = j.error.message; } catch {}
      const err = new Error(msg);
      err.status = up.status;
      throw err;
    }
    const buf = Buffer.from(await up.arrayBuffer());
    if (!buf.length) throw new Error('Empty audio from TTS.');
    const contentType = ct.includes('wav') ? 'audio/wav' : 'audio/mpeg';
    return { buf, contentType };
  }

  try {
    let result = null;
    let engine = 'neural';
    if (voice.startsWith('gemini-tts/')) {
      const gemVoice = voice.split('/')[1] || 'Aoede';
      const styledInput = buildGeminiExpressiveInput(cleanText, kind, category);
      try {
        result = await requestSpeech({
          model: 'gemini/gemini-2.5-flash-preview-tts',
          voice: gemVoice,
          input: styledInput
        }, 24000);
        engine = 'expressive-ai';
      } catch (gemErr) {
        if (gemErr.status === 401) throw gemErr;
        const fallbackEdge = GEMINI_VOICE_FALLBACK[gemVoice] || 'edge-tts/en-US-EmmaMultilingualNeural';
        result = await requestSpeech({
          model: fallbackEdge,
          input: cleanText,
          response_format: 'mp3',
          speed: 1.03
        }, 16000);
        engine = 'neural-fallback';
      }
    } else {
      const edgeModel = voice === 'edge-tts/en-US-AvaNeural' ? 'edge-tts/en-US-AvaMultilingualNeural' : voice;
      result = await requestSpeech({
        model: edgeModel,
        input: cleanText,
        response_format: 'mp3',
        speed: 1.03
      }, 18000);
      engine = 'neural';
    }

    setTtsCached(cacheKey, { buf: result.buf, contentType: result.contentType, engine });
    if (!req.user.isAdmin) incTtsStmt.run(req.user.username, todayKey());
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('X-TTS-Engine', engine);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(result.buf);
  } catch (err) {
    return res.status(err.status === 401 ? 401 : 503).json({
      ok:false, fallback:'browser',
      error:req.user.isAdmin ? `9Router TTS error: ${err.message}` : 'Neural TTS unavailable'
    });
  }
});

function detectAudioFormat(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('wav')) return { format:'wav', mime:'audio/wav', ext:'wav' };
  if (m.includes('ogg') || m.includes('opus') && !m.includes('webm')) return { format:'ogg', mime:'audio/ogg', ext:'ogg' };
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return { format:'mp4', mime:'audio/mp4', ext:'m4a' };
  if (m.includes('mpeg') || m.includes('mp3')) return { format:'mp3', mime:'audio/mpeg', ext:'mp3' };
  return { format:'webm', mime:'audio/webm', ext:'webm' };
}

function extractEvalJson(rawText) {
  let s = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{'), end = s.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('AI response did not contain valid evaluation JSON.');
  const obj = JSON.parse(s.slice(start, end + 1));
  const clamp = v => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const rawVerdict = String(obj.verdict || '').toUpperCase().trim();
  const overall = clamp(obj.overallScore);
  let verdict = 'PERLU_LATIHAN';
  if (rawVerdict === 'LAYAK' || (!rawVerdict && overall >= 75)) verdict = 'LAYAK';
  else if (rawVerdict === 'BELUM_LAYAK' || (!rawVerdict && overall < 55)) verdict = 'BELUM_LAYAK';
  const labels = {
    LAYAK: 'Layak · Hire Ready',
    PERLU_LATIHAN: 'Perlu Latihan · Almost Ready',
    BELUM_LAYAK: 'Belum Layak · Needs Practice'
  };
  const sc = obj.scores && typeof obj.scores === 'object' ? obj.scores : {};
  const strArr = a => Array.isArray(a) ? a.map(x => String(x || '').trim()).filter(Boolean).slice(0, 6) : [];
  const fixes = Array.isArray(obj.grammarFixes)
    ? obj.grammarFixes
        .filter(g => g && (g.said || g.better))
        .slice(0, 5)
        .map(g => ({ said:String(g.said || '').trim(), better:String(g.better || '').trim(), reason:String(g.reason || '').trim() }))
    : [];
  return {
    transcript: String(obj.transcript || '').trim(),
    verdict,
    verdictLabel: labels[verdict],
    overallScore: overall,
    scores: {
      content: sc.content !== undefined ? clamp(sc.content) : overall,
      english: sc.english !== undefined ? clamp(sc.english) : overall,
      delivery: sc.delivery !== undefined ? clamp(sc.delivery) : overall
    },
    coveredPoints: strArr(obj.coveredPoints),
    missingPoints: strArr(obj.missingPoints),
    grammarFixes: fixes,
    coachFeedbackId: String(obj.coachFeedbackId || '').trim(),
    sampleAnswerEn: String(obj.sampleAnswerEn || '').trim(),
    followUpQuestionEn: String(obj.followUpQuestionEn || '').trim(),
    followUpHintId: String(obj.followUpHintId || '').trim()
  };
}

async function call9RouterChat(cfg, model, messages) {
  const up = await fetch(`${cfg.baseUrl}/v1/chat/completions`, {
    method:'POST',
    headers:aiHeaders(cfg, { 'Content-Type':'application/json' }),
    body:JSON.stringify({ model, messages, temperature:0.2, stream:false }),
    signal:AbortSignal.timeout(65000)
  });
  const text = await up.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!up.ok) {
    const msg = json?.error?.message || json?.error || `9Router HTTP ${up.status}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = up.status;
    throw err;
  }
  let out = '';
  let usedModel = json?.model || model;
  if (!json && text.trim().startsWith('data:')) {
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('data:') || t === 'data: [DONE]') continue;
      try {
        const chunk = JSON.parse(t.slice(5).trim());
        if (chunk?.model) usedModel = chunk.model;
        out += chunk?.choices?.[0]?.delta?.content || '';
      } catch {}
    }
  } else {
    const content = json?.choices?.[0]?.message?.content;
    out = Array.isArray(content) ? content.map(p => p?.text || '').join('\n') : String(content || '');
  }
  if (!out.trim()) throw new Error('Empty response from 9Router model.');
  return { content:out, usedModel };
}

function wordCount(s) {
  return String(s || '').trim().split(/\s+/).filter(w => /[a-z]/i.test(w)).length;
}

function isRealSpokenTranscript(s) {
  const t = String(s || '').trim();
  if (wordCount(t) < 1) return false;
  if (/^(?:\(|\[)?(?:no\s+(?:clear\s+)?(?:audio|speech|voice|sound|recording|spoken)|silent|silence|inaudible|empty|none|n\/a|exact verbatim english transcript)/i.test(t)) return false;
  if (/no audio (?:was |is |file )?(?:attached|provided|detected|received|found)/i.test(t)) return false;
  return true;
}

// Cached list of 9Router models that advertise audio input capability (refreshed every 5 minutes)
let audioModelCache = { at:0, key:'', list:[] };
async function getAudioModels(cfg) {
  const cacheKey = `${cfg.baseUrl}|${cfg.apiKey}`;
  if (audioModelCache.key === cacheKey && Date.now() - audioModelCache.at < 5 * 60 * 1000) return audioModelCache.list;
  let list = [];
  try {
    const r = await fetch(`${cfg.baseUrl}/v1/models`, { headers:aiHeaders(cfg), signal:AbortSignal.timeout(4000) });
    const j = r.ok ? await r.json().catch(() => ({})) : {};
    const raw = (Array.isArray(j.data) ? j.data : [])
      .filter(m => m && m.owned_by !== 'combo' && m.capabilities && m.capabilities.audioInput)
      .map(m => m.id);
    // Prioritize fast low-thinking / flash audio models over slow xhigh/high variants
    const rank = id => (/-low$/i.test(id) ? 0 : (/flash/i.test(id) ? 1 : (!/-(x?high|max)$/i.test(id) ? 2 : 3)));
    list = raw.sort((a, b) => rank(a) - rank(b));
  } catch {}
  audioModelCache = { at:Date.now(), key:cacheKey, list };
  return list;
}

async function transcribeVia9Router(cfg, audioBuf, audioMeta) {
  // Provider 'antigravity' (ag/*), 'opencode' (oc/*), and 'mmf' do not support /v1/audio/transcriptions (handled via multimodal input_audio instead)
  const rawCandidates = [cfg.sttModel, 'cx/transcribe'].filter(Boolean);
  const candidates = [...new Set(rawCandidates.filter(m => !/^(ag|oc|mmf)\//i.test(m) && m !== '9router'))];
  let lastErr = null;
  for (const sttModel of candidates) {
    const fd = new FormData();
    fd.append('model', sttModel);
    fd.append('file', new Blob([audioBuf], { type:audioMeta.mime }), `answer.${audioMeta.ext}`);
    // Codex transcription (cx/transcribe) rejects the 'language' parameter with HTTP 400
    if (!/^cx\//i.test(sttModel)) fd.append('language', 'en');
    const up = await fetch(`${cfg.baseUrl}/v1/audio/transcriptions`, {
      method:'POST',
      headers:aiHeaders(cfg),
      body:fd,
      signal:AbortSignal.timeout(35000)
    });
    const text = await up.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!up.ok) {
      const msg = json?.error?.message || `STT HTTP ${up.status}`;
      const err = new Error(msg);
      err.status = up.status;
      if (up.status === 401 || up.status === 403) throw err;
      lastErr = err;
      continue;
    }
    const rawOut = json && typeof json.text === 'string' ? json.text : (!text.trim().startsWith('<') ? text : '');
    const cleaned = String(rawOut || '').trim();
    if (isRealSpokenTranscript(cleaned)) return cleaned;
  }
  if (lastErr) throw lastErr;
  return '';
}

function buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly, isFollowUp, parentQuestion, cvContext }) {
  const stepsTxt = (expectedSteps || []).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const phrasesTxt = (usefulPhrases || []).join(' | ');
  const sys = `You are a Senior Cruise Line Recruitment Officer & English Coach evaluating a candidate applying for "${role}" (${category || 'General'}) on an international cruise ship (USPH / VSP / STCW standards).
Evaluate fairly for operational shipboard English (B1+ hospitality/technical level: clear, polite, safety-first, accurate SOP; minor accent is fine if understandable).
If Candidate CV Background is provided below, verify consistency with their CV and tailor feedback/follow-up probes realistically to their background.
Return ONLY a single valid JSON object (no markdown fences, no extra prose) matching this exact schema:
{
  "transcript": "Exact verbatim English transcript of what the candidate said (if silent/empty, put empty string)",
  "verdict": "LAYAK" | "PERLU_LATIHAN" | "BELUM_LAYAK",
  "overallScore": 0-100,
  "scores": { "content": 0-100, "english": 0-100, "delivery": 0-100 },
  "coveredPoints": ["Poin SOP yang sudah dijawab dengan benar (Bahasa Indonesia)"],
  "missingPoints": ["Poin SOP penting yang belum disebut atau kurang tepat (Bahasa Indonesia)"],
  "grammarFixes": [
    { "said": "Exact phrase with error", "better": "Natural cruise-interview English correction", "reason": "Penjelasan singkat Bahasa Indonesia" }
  ],
  "coachFeedbackId": "2-3 kalimat evaluasi jujur & membangun dalam Bahasa Indonesia mengapa jawaban ini Layak / Perlu Latihan / Belum Layak di interview kapal pesiar.",
  "sampleAnswerEn": "A confident, natural 3-5 sentence spoken English model answer tailored to this exact question.",
  "followUpQuestionEn": "One realistic, concise spoken English probing follow-up question the cruise recruiter would ask next based on a missed detail or real onboard edge-case.",
  "followUpHintId": "1 kalimat petunjuk singkat Bahasa Indonesia tentang poin SOP apa yang sedang diuji pada pertanyaan follow-up tersebut."
}
Scoring guide:
- LAYAK (75-100): Covers core SOP/safety points accurately, understandable English, polite professional tone.
- PERLU_LATIHAN (55-74): Understands topic partially but misses critical SOP details or has frequent grammar errors reducing clarity.
- BELUM_LAYAK (0-54): Empty/silent, off-topic, dangerous SOP violation, or not in English / unintelligible.`;

  const contextLine = isFollowUp && parentQuestion
    ? `Context: This is a recruiter FOLLOW-UP probe after the initial question ("${parentQuestion}"). Grade how directly and accurately the candidate answered the follow-up probe.\n`
    : '';
  const cvBlock = cvContext ? `\nCandidate CV Background on Desk:\n${cvContext}\n` : '';
  const usr = `${contextLine}Interview Question: "${question}"
Target Role: ${role} (${category || 'Interview'})
Recording Duration: ${durationSec ? `${durationSec}s` : 'N/A'}${cvBlock}
Expected Key Answer Steps:
${stepsTxt || '(Standard cruise ship SOP)'}
Reference Phrases: ${phrasesTxt || 'N/A'}
${transcriptOnly ? `\nCandidate Answer Transcript:\n"""\n${transcriptOnly}\n"""\n(Set "transcript" to this text and evaluate it.)` : '\nListen carefully to the attached candidate audio recording, transcribe what they spoke verbatim into "transcript", and evaluate their answer.'}`;
  return { sys, usr };
}

function evaluateLocally({ role, category, expectedSteps, usefulPhrases, durationSec, transcript }) {
  const clean = String(transcript || '').trim();
  const lower = clean.toLowerCase();
  const words = clean.split(/\s+/).filter(Boolean);
  const stop = new Set(['with','that','this','from','into','your','have','will','what','when','where','which','their','there','about','before','after','always','never','every','under','over','they','them','then','than','also','make','sure','keep','only','must','should']);
  const coveredPoints = [], missingPoints = [];
  const steps = expectedSteps && expectedSteps.length ? expectedSteps : ['Jawab langsung inti pertanyaan dengan sopan, jelas, dan mengutamakan standar keselamatan kapal.'];

  for (const step of steps) {
    const tokens = (step.toLowerCase().match(/[a-z0-9]{2,}/g) || [])
      .filter(t => !stop.has(t) && (t.length >= 4 || /^\d+$/.test(t) || ['ppe','ppm','usph','vsp','stcw','fifo','fefo','msds','loto','gi','po'].includes(t)));
    const uniq = [...new Set(tokens)];
    const hits = uniq.filter(t => lower.includes(t)).length;
    const needed = uniq.length <= 3 ? 1 : Math.min(3, Math.ceil(uniq.length * 0.28));
    if (hits >= needed) coveredPoints.push(`Sudah mencakup: ${step}`);
    else missingPoints.push(`Belum disebut jelas: ${step}`);
  }

  const fixes = [];
  const rules = [
    [/\bi am experience\b/i, 'I am experience', 'I have experience', 'Gunakan "have experience" (kata benda) atau "am experienced" (kata sifat).'],
    [/\b(explain|discuss|mention) about\b/i, 'explain/discuss about', 'explain / discuss (tanpa "about")', 'Kata kerja "explain" dan "discuss" langsung diikuti objek tanpa "about".'],
    [/\bmore better\b/i, 'more better', 'much better', '"Better" sudah bentuk komparatif sehingga tidak memakai "more".'],
    [/\bi will (cleaning|washing|checking|reporting|calling)\b/i, 'I will + V-ing', 'I will clean / wash / check / report', 'Setelah modal "will", gunakan kata kerja dasar (V1).'],
    [/\bfollow to\b/i, 'follow to', 'follow', '"Follow" tidak diikuti preposisi "to".'],
    [/\bcan able\b/i, 'can able', 'am able to / can', 'Jangan menggabungkan "can" dan "able" bersamaan.']
  ];
  for (const [re, said, better, reason] of rules) if (re.test(clean)) fixes.push({ said, better, reason });
  if (words.length > 0 && words.length < 14) {
    fixes.push({
      said: clean.slice(0, 60),
      better: (usefulPhrases && usefulPhrases[0] ? usefulPhrases[0].replace(/[“”"]/g, '') : 'Expand your answer into 3–4 complete English sentences covering SOP and safety.'),
      reason: 'Jawaban terlalu singkat; gunakan minimal 3 kalimat utuh (tindakan, standar SOP/USPH, dan pelaporan).'
    });
  }

  const stepRatio = steps.length ? (coveredPoints.length / steps.length) : 0.5;
  const lenScore = Math.min(1, words.length / 32);
  const hasStruct = /\b(first|next|then|finally|immediately|always|ensure|safety|supervisor|master|steward|apologize|sorry|usph|ppe)\b/i.test(clean);
  const content = words.length < 4 ? 15 : Math.min(96, Math.round(stepRatio * 72 + lenScore * 22 + (hasStruct ? 6 : 0)));
  const english = words.length < 4 ? 20 : Math.max(35, Math.min(94, Math.round(52 + lenScore * 32 + (hasStruct ? 10 : 0) - fixes.length * 8)));
  let delivery = words.length < 4 ? 20 : Math.round(48 + lenScore * 38 + (hasStruct ? 10 : 0));
  if (durationSec >= 8 && words.length >= 12) {
    const wpm = (words.length / durationSec) * 60;
    if (wpm < 65 || wpm > 185) delivery = Math.max(40, delivery - 10);
  }
  delivery = Math.min(95, delivery);
  const overall = Math.round(content * 0.5 + english * 0.3 + delivery * 0.2);
  const verdict = overall >= 75 ? 'LAYAK' : (overall >= 55 ? 'PERLU_LATIHAN' : 'BELUM_LAYAK');
  const labels = { LAYAK:'Layak · Hire Ready', PERLU_LATIHAN:'Perlu Latihan · Almost Ready', BELUM_LAYAK:'Belum Layak · Needs Practice' };

  const cleanPhrases = (usefulPhrases || []).map(p => p.replace(/[“”"]/g, '').trim()).filter(Boolean);
  const sampleAnswerEn = cleanPhrases.length >= 2
    ? `${cleanPhrases[0]} In my daily ${role} duties, ${steps[0].charAt(0).toLowerCase() + steps[0].slice(1)} ${cleanPhrases[1]}`
    : `${cleanPhrases[0] ? cleanPhrases[0] + ' ' : ''}${steps.slice(0, 3).join(' ')}`.trim();

  const rawMiss = missingPoints[0] ? missingPoints[0].replace(/^Belum disebut jelas:\s*/i, '') : '';
  const followUpQuestionEn = rawMiss
    ? `Good. Let me follow up on one detail — how exactly do you handle this on board: "${rawMiss.replace(/\.$/, '')}"?`
    : `If you are in the middle of peak rush hour as a ${role} and a new crewmate skips one of those safety steps, how would you handle it?`;
  const followUpHintId = rawMiss
    ? `Pewawancara menguji detail SOP yang belum terjelaskan: ${rawMiss}`
    : 'Pewawancara menguji konsistensi budaya keselamatan (safety culture) saat jam sibuk.';
  const coachFeedbackId = verdict === 'LAYAK'
    ? `Jawaban sudah terstruktur dan mencakup poin SOP utama posisi ${role}. Pertahankan ketepatan istilah USPH/keselamatan dan kelancaran kalimat saat simulasi suara.`
    : verdict === 'PERLU_LATIHAN'
      ? `Sebagian konsep sudah masuk, namun masih ada detail SOP ${category || role} yang terlewat. Lengkapi angka standar/langkah kunci pada SOP checklist di bawah.`
      : `Jawaban masih terlalu singkat atau belum menyentuh prosedur inti ${role}. Pelajari Answer Steps, dengarkan audio Useful Phrases, lalu rekam ulang dalam 3–4 kalimat utuh.`;

  return {
    transcript: clean, verdict, verdictLabel: labels[verdict], overallScore: overall,
    scores: { content, english, delivery }, coveredPoints, missingPoints,
    grammarFixes: fixes.slice(0, 5), coachFeedbackId, sampleAnswerEn, followUpQuestionEn, followUpHintId
  };
}

api.post('/interview/evaluate', requireAuth, aiLimiter, async (req, res) => {
  const b = req.body || {};
  const isAdmin = Boolean(req.user && req.user.isAdmin);
  const limits = getQuotaSettings();
  const question = String(b.question || '').trim().slice(0, 600);
  const role = String(b.role || 'General').trim().slice(0, 60);
  const category = String(b.category || '').trim().slice(0, 100);
  const expectedSteps = Array.isArray(b.expectedSteps) ? b.expectedSteps.map(s => String(s || '').trim()).filter(Boolean).slice(0, 10) : [];
  const usefulPhrases = Array.isArray(b.usefulPhrases) ? b.usefulPhrases.map(s => String(s || '').trim()).filter(Boolean).slice(0, 8) : [];
  const durationSec = Math.max(0, Math.min(600, Math.round(Number(b.durationSec) || 0)));
  const rawTranscriptIn = String(b.clientTranscript || '').trim();
  const isFollowUp = Boolean(b.isFollowUp);
  const parentQuestion = String(b.parentQuestion || '').trim().slice(0, 600);
  const whyAskedId = String(b.whyAskedId || '').trim().slice(0, 260);
  const rawAudio = typeof b.audioBase64 === 'string' ? b.audioBase64.replace(/^data:[^;]+;base64,/, '').trim() : '';
  const savedUserCv = readSavedUserCv(req.user.username);
  const cvContext = savedUserCv && savedUserCv.review
    ? cvSkill.buildCvInterviewContext(savedUserCv.review, whyAskedId)
    : '';

  if (!question) return res.status(400).json({ ok:false, error:'Missing interview question.' });
  if (!rawAudio && !rawTranscriptIn) {
    return res.status(400).json({ ok:false, error:'No audio recording or answer text received. Please record or type your answer first.' });
  }
  if (!isAdmin) {
    if (!rawAudio && rawTranscriptIn.length > limits.maxChars) {
      return res.status(400).json({ ok:false, error:`Jawaban teks terlalu panjang (${rawTranscriptIn.length} karakter). Maksimal ${limits.maxChars} karakter untuk menghemat kuota token AI.` });
    }
    const maxAudioBytes = (limits.maxAudioSec + 8) * 34000;
    const approxBytes = Math.floor(rawAudio.length * 0.75);
    if (rawAudio && (durationSec > limits.maxAudioSec + 3 || approxBytes > maxAudioBytes)) {
      return res.status(413).json({ ok:false, error:`Durasi rekaman melebihi batas pengguna (${limits.maxAudioSec} detik). Jawab lebih ringkas dan jelas seperti interview asli.` });
    }
  } else if (rawAudio.length > 11 * 1024 * 1024) {
    return res.status(413).json({ ok:false, error:'Audio recording is too large. Keep answers under 3 minutes.' });
  }

  const clientTranscript = rawTranscriptIn.slice(0, isAdmin ? 4000 : limits.maxChars);

  // Enforce daily AI evaluation quota for regular users (zero 9Router tokens spent once exhausted)
  if (!isAdmin) {
    const quotaNow = getUserQuotaSummary(req.user);
    if (quotaNow.evalUsed >= limits.dailyEvalLimit) {
      if (limits.quotaFallback === 'strict_block') {
        return res.status(429).json({
          ok:false,
          quotaExceeded:true,
          quota:quotaNow,
          error:`Kuota evaluasi AI harian Anda (${limits.dailyEvalLimit}x/hari) sudah habis untuk hari ini. Kuota akan aktif kembali besok pukul 00:00.`
        });
      }
      if (isRealSpokenTranscript(clientTranscript)) {
        const localEval = evaluateLocally({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcript:clientTranscript });
        return res.json({ ok:true, mode:'local-coach', quotaExhausted:true, model:'Offline SOP Coach', quota:quotaNow, evaluation:localEval });
      }
      return res.status(422).json({
        ok:false,
        noSpeech:true,
        needClientStt:true,
        quotaExhausted:true,
        quota:quotaNow,
        error:'Kuota AI harian sudah terpakai penuh. Mengubah suara ke teks di browser agar tetap dapat dinilai oleh Offline SOP Coach (0 token AI)...'
      });
    }
  }

  const cfg = getAiConfig();
  const audioMeta = detectAudioFormat(b.mimeType);
  let bestTranscript = clientTranscript;
  const keyError = () => res.status(isAdmin ? 401 : 503).json({
    ok:false,
    needKey:isAdmin,
    error: isAdmin
      ? '9Router menolak akses (401). Masukkan API Key 9Router di menu Settings → AI Interview (9Router).'
      : 'Layanan AI sedang belum dikonfigurasi atau sedang dalam pemeliharaan oleh Admin. Ketik/edit transkrip untuk menilai dengan Offline SOP Coach.'
  });
  const finishAiSuccess = (mode, usedModel, evaluation) => {
    if (!isAdmin) incEvalStmt.run(req.user.username, todayKey());
    return res.json({
      ok:true,
      mode,
      model: isAdmin ? usedModel : 'AI Recruiter',
      quota: getUserQuotaSummary(req.user),
      evaluation
    });
  };

  try {
    if (rawAudio) {
      let lastAudioErr = null;

      const preferMultimodalStt = /^(ag\/|gemini)/i.test(cfg.sttModel);

      // Step 1: Try dedicated /v1/audio/transcriptions STT first when a non-multimodal STT model (e.g. cx/transcribe) is selected
      if (!preferMultimodalStt) {
        let sttText = '';
        try {
          sttText = await transcribeVia9Router(cfg, Buffer.from(rawAudio, 'base64'), audioMeta);
        } catch (sttErr) {
          if ((sttErr.status === 401 || sttErr.status === 403) && !clientTranscript) return keyError();
          lastAudioErr = new Error(`STT: ${sttErr.message}`);
        }
        bestTranscript = wordCount(sttText) >= wordCount(clientTranscript) ? sttText : clientTranscript;
      }

      // Step 2: Multimodal direct audio (/v1/chat/completions with input_audio) — single-pass transcription + evaluation
      if (!isRealSpokenTranscript(bestTranscript)) {
        const { sys, usr } = buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly:'', isFollowUp, parentQuestion, cvContext });
        const mmMessages = [
          { role:'system', content:sys },
          { role:'user', content:[
            { type:'text', text:usr },
            { type:'input_audio', input_audio:{ data:rawAudio, format:audioMeta.format } }
          ] }
        ];
        const audioModels = await getAudioModels(cfg).catch(() => []);
        const preferredAudio = preferMultimodalStt ? [cfg.sttModel] : [];
        const modelsToTry = [...new Set([...preferredAudio, ...audioModels.slice(0, 3), cfg.model])].slice(0, 4);
        for (const m of modelsToTry) {
          try {
            const out = await call9RouterChat(cfg, m, mmMessages);
            const result = extractEvalJson(out.content);
            // Reject false-empty transcripts from text-only 9Router models that silently drop input_audio
            if (isRealSpokenTranscript(result.transcript)) {
              return finishAiSuccess('multimodal-audio', out.usedModel, result);
            }
            lastAudioErr = new Error(`model "${out.usedModel}" hanya menerima teks (input_audio diabaikan)`);
          } catch (err) {
            if ((err.status === 401 || err.status === 403) && !clientTranscript) return keyError();
            lastAudioErr = err;
          }
        }

        // If multimodal models were temporarily unavailable, try /v1/audio/transcriptions as secondary backup
        if (preferMultimodalStt && !isRealSpokenTranscript(bestTranscript)) {
          try {
            const sttBackup = await transcribeVia9Router(cfg, Buffer.from(rawAudio, 'base64'), audioMeta);
            if (wordCount(sttBackup) > wordCount(bestTranscript)) bestTranscript = sttBackup;
          } catch {}
        }
      }

      if (!isRealSpokenTranscript(bestTranscript)) {
        return res.status(422).json({
          ok:false,
          noSpeech:true,
          needClientStt:true,
          error: isAdmin
            ? `Rekaman suara diterima, tetapi belum bisa diubah menjadi teks (${lastAudioErr ? lastAudioErr.message : 'Speech-to-Text belum aktif'}). Ketik/tempel apa yang Anda ucapkan di kolom "Speech transcript" lalu klik Evaluate lagi, atau isi "Speech-to-Text / Audio Model" yang aktif di Settings → AI Interview (9Router).`
            : 'Rekaman suara belum dapat diubah ke teks secara otomatis. Silakan cek/ketik apa yang Anda ucapkan pada kotak "Speech transcript" lalu klik Evaluate lagi.'
        });
      }
    }

    // Step 3: Transcript-based evaluation (with automatic model failover if primary combo returns 503/404)
    const { sys, usr } = buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly:bestTranscript, isFollowUp, parentQuestion, cvContext });
    const fallbackTextModels = await getAudioModels(cfg).catch(() => []);
    const textCandidates = [...new Set([cfg.model, 'ag/gemini-4-hydrogen-low', 'ag/gemini-4-carbon-low', ...fallbackTextModels.slice(0, 2)].filter(Boolean))].slice(0, 3);
    let out = null, lastChatErr = null;
    for (const tm of textCandidates) {
      try {
        out = await call9RouterChat(cfg, tm, [{ role:'system', content:sys }, { role:'user', content:usr }]);
        break;
      } catch (err) {
        if (err.status === 401 || err.status === 403) throw err;
        lastChatErr = err;
      }
    }
    if (!out) throw (lastChatErr || new Error('All 9Router evaluation models failed.'));
    const result = extractEvalJson(out.content);
    if (!isRealSpokenTranscript(result.transcript)) result.transcript = bestTranscript;
    return finishAiSuccess(rawAudio ? 'stt+llm' : 'text', out.usedModel, result);
  } catch (err) {
    if (bestTranscript) {
      const localEval = evaluateLocally({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcript:bestTranscript });
      return res.json({ ok:true, mode:'local-coach', model:'Offline SOP Coach', quota:getUserQuotaSummary(req.user), evaluation:localEval });
    }
    if (err.status === 401 || err.status === 403) return keyError();
    return res.status(502).json({
      ok:false,
      error: isAdmin
        ? `Gagal menilai jawaban lewat 9Router: ${err.message || 'Unknown error'}`
        : 'Layanan AI sedang sibuk. Silakan coba beberapa saat lagi atau ketik transkrip jawaban Anda.'
    });
  }
});
/* ---------- Cruise Ship AI CV Review & CV-to-Interview API ---------- */
api.get('/cv', requireAuth, (req, res) => {
  res.json({ ok:true, cv:readSavedUserCv(req.user.username) });
});

api.delete('/cv', requireAuth, (req, res) => {
  deleteCvStmt.run(req.user.username);
  res.json({ ok:true });
});

api.post('/cv/extract', requireAuth, (req, res) => {
  const b = req.body || {};
  const fileName = String(b.fileName || '').trim().slice(0, 140);
  const mimeType = String(b.mimeType || '').trim().slice(0, 100);
  const rawB64 = typeof b.fileBase64 === 'string' ? b.fileBase64.replace(/^data:[^;]+;base64,/, '').trim() : '';
  if (!rawB64) return res.status(400).json({ ok:false, error:'Missing file data.' });
  const buf = Buffer.from(rawB64, 'base64');
  if (buf.length > 8 * 1024 * 1024) return res.status(413).json({ ok:false, error:'File CV terlalu besar (maksimal 8 MB).' });
  const text = cvSkill.extractTextFromFileBuffer(buf, fileName, mimeType).slice(0, 18000);
  const wc = wordCount(text);
  res.json({ ok:true, text, wordCount:wc, needsVision:wc < 25 });
});

api.post('/cv/review', requireAuth, aiLimiter, async (req, res) => {
  const b = req.body || {};
  const isAdmin = Boolean(req.user && req.user.isAdmin);
  const limits = getQuotaSettings();
  const allowedRoles = ['Galley Steward', 'Storekeeper', 'Laundry'];
  const reqRole = String(b.targetRole || req.user.profile?.role || 'Galley Steward').trim();
  const targetRole = allowedRoles.includes(reqRole) ? reqRole : 'Galley Steward';
  const fileName = String(b.fileName || '').trim().slice(0, 140);
  let cvText = String(b.cvText || '').trim().slice(0, 18000);

  if (!cvText && typeof b.fileBase64 === 'string' && b.fileBase64.trim()) {
    const rawB64 = b.fileBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length <= 8 * 1024 * 1024) {
      cvText = cvSkill.extractTextFromFileBuffer(buf, fileName, String(b.mimeType || '')).slice(0, 18000);
    }
  }

  const imageDataUrls = Array.isArray(b.imageDataUrls)
    ? b.imageDataUrls.filter(u => typeof u === 'string' && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(u) && u.length < 4 * 1024 * 1024).slice(0, 2)
    : [];

  if (wordCount(cvText) < 12 && !imageDataUrls.length) {
    return res.status(400).json({
      ok:false,
      error:'Isi CV terlalu pendek atau teks tidak terbaca dari file. Tempel (paste) teks CV minimal beberapa baris pengalaman/keahlian, atau unggah foto/gambar CV yang jelas.'
    });
  }

  const preAudit = cvSkill.analyzeCvSignals(cvText, targetRole);
  const saveAndRespond = (mode, usedModel, review, quotaExhausted = false) => {
    const finalText = (cvText || review.extractedCvText || '').slice(0, 18000);
    upsertCvStmt.run(req.user.username, targetRole, fileName, finalText, mode, JSON.stringify(review));
    return res.json({
      ok:true, mode, quotaExhausted,
      model: mode === 'local-skill' ? 'Cruise Recruiter CV Skill (Offline)' : (isAdmin ? usedModel : 'AI Cruise Recruiter'),
      quota: getUserQuotaSummary(req.user),
      cv: readSavedUserCv(req.user.username)
    });
  };

  if (!isAdmin) {
    const quotaNow = getUserQuotaSummary(req.user);
    if (quotaNow.evalUsed >= limits.dailyEvalLimit) {
      if (limits.quotaFallback === 'strict_block') {
        return res.status(429).json({
          ok:false, quotaExceeded:true, quota:quotaNow,
          error:`Kuota evaluasi AI harian Anda (${limits.dailyEvalLimit}x/hari) sudah terpakai hari ini. Kuota akan di-reset pukul 00:00.`
        });
      }
      if (wordCount(cvText) >= 12) {
        const localRev = cvSkill.reviewCvLocally({ cvText, targetRole, candidateName:req.user.name, preAudit });
        return saveAndRespond('local-skill', 'Offline Cruise CV Skill', localRev, true);
      }
      return res.status(429).json({
        ok:false, quotaExceeded:true, quota:quotaNow,
        error:'Kuota AI harian sudah penuh untuk membaca gambar CV. Tempel teks CV Anda agar tetap dapat di-review oleh Cruise Recruiter CV Skill (0 token AI).'
      });
    }
  }

  const cfg = getAiConfig();
  const { sys, usr } = cvSkill.buildCvReviewPrompts({
    cvText, targetRole, candidateName:req.user.name, preAudit, hasImages:imageDataUrls.length > 0
  });
  const userContent = imageDataUrls.length
    ? [{ type:'text', text:usr }, ...imageDataUrls.map(url => ({ type:'image_url', image_url:{ url } }))]
    : usr;

  const mmModels = await getAudioModels(cfg).catch(() => []);
  const modelList = imageDataUrls.length
    ? [...new Set(['ag/gemini-4-hydrogen-low', 'ag/gemini-4-carbon-low', cfg.sttModel, cfg.model, ...mmModels.slice(0, 2)].filter(m => m && !/^cx\//i.test(m)))].slice(0, 4)
    : [...new Set([cfg.model, 'ag/gemini-4-hydrogen-low', 'ag/gemini-4-carbon-low', ...mmModels.slice(0, 2)].filter(Boolean))].slice(0, 3);

  let lastErr = null;
  for (const m of modelList) {
    try {
      const out = await call9RouterChat(cfg, m, [{ role:'system', content:sys }, { role:'user', content:userContent }]);
      const review = cvSkill.normalizeCvReviewJson(out.content, { cvText, targetRole, candidateName:req.user.name, preAudit });
      if (!isAdmin) incEvalStmt.run(req.user.username, todayKey());
      return saveAndRespond('ai-recruiter', out.usedModel, review, false);
    } catch (err) {
      lastErr = err;
      if ((err.status === 401 || err.status === 403) && !cvText) break;
    }
  }

  if (wordCount(cvText) >= 12) {
    const localRev = cvSkill.reviewCvLocally({ cvText, targetRole, candidateName:req.user.name, preAudit });
    return saveAndRespond('local-skill', 'Offline Cruise CV Skill', localRev, false);
  }
  return res.status(lastErr && (lastErr.status === 401 || lastErr.status === 403) ? 401 : 502).json({
    ok:false,
    error: isAdmin
      ? `Gagal membaca gambar CV lewat 9Router (${lastErr ? lastErr.message : 'Vision unavailable'}). Pastikan 9Router aktif atau tempel teks CV.`
      : 'Layanan pembaca gambar AI sedang sibuk. Silakan tempel (paste) teks CV Anda pada kotak teks di bawah untuk langsung di-review.'
  });
});

app.use('/api', api);

/* ---------- Static frontend ---------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`Cruise Ship Study Hub running at http://localhost:${PORT}`);
});

