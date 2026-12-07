/* =========================================================
   Cruise Ship Study Hub — Express + SQLite + bcryptjs
   ========================================================= */
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');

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
`);

const getUserStmt   = db.prepare('SELECT * FROM users WHERE username = ?');
const insertUser    = db.prepare('INSERT INTO users (username, name, pass_hash) VALUES (?, ?, ?)');
const setProfileCol = {
  role:   db.prepare('UPDATE users SET role   = ? WHERE username = ?'),
  theme:  db.prepare('UPDATE users SET theme  = ? WHERE username = ?'),
  font:   db.prepare('UPDATE users SET font   = ? WHERE username = ?'),
  extra:  db.prepare('UPDATE users SET extra  = ? WHERE username = ?'),
  ivDur:  db.prepare('UPDATE users SET iv_dur = ? WHERE username = ?'),
  remind: db.prepare('UPDATE users SET remind = ? WHERE username = ?')
};
const getProgStmt = db.prepare('SELECT data FROM progress WHERE username = ?');
const upsertProg  = db.prepare(`INSERT INTO progress (username, data, updated_at) VALUES (?, ?, datetime('now'))
                                ON CONFLICT(username) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`);

const blankProgress = () => ({ done:[], saved:[], fcKnown:[], attempts:[], best:null, streak:0, lastDay:null });

function userToSessionUser(u) {
  return { username:u.username, name:u.name,
    profile:{ role:u.role, theme:u.theme, font:u.font, extra:!!u.extra, ivDur:u.iv_dur, remind:!!u.remind } };
}

/* ---------- Middleware ---------- */
app.use(express.json({ limit:'1mb' }));
app.use(cookieParser());
// Security headers (CSP disabled: single-file frontend uses inline <script>)
app.use(helmet({ contentSecurityPolicy: false }));
// Rate limits: general API + stricter auth anti-brute-force
const apiLimiter = rateLimit({ windowMs: 15*60*1000, max: 300, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15*60*1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { ok:false, error:'Too many attempts. Please try again in 15 minutes.' } });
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
function setSession(res, username) {
  const sig = crypto.createHmac('sha256', SES_SECRET).update(username).digest('base64url');
  res.cookie('cruisestudy_session', `${username}.${sig}`, { httpOnly:true, sameSite:'lax', maxAge:30*24*3600*1000 });
}
function clearSession(res) { res.clearCookie('cruisestudy_session'); }

/* ---------- API ---------- */
const api = express.Router();

api.get('/session', (req, res) => {
  res.json({ ok:true, user:currentUser(req) });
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
  insertUser.run(username, name, bcrypt.hashSync(pass, 10));
  setSession(res, username);
  res.json({ ok:true, user:userToSessionUser(getUserStmt.get(username)) });
});

api.post('/login', authLimiter, (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const pass = String(req.body.pass || '');
  if (!username || !pass) return res.status(400).json({ ok:false, error:'Please fill in both username and password.' });
  const u = getUserStmt.get(username);
  if (!u || !bcrypt.compareSync(pass, u.pass_hash)) return res.status(401).json({ ok:false, error:'Wrong username or password. Try again.' });
  setSession(res, username);
  res.json({ ok:true, user:userToSessionUser(u) });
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
  for (const k of ['done', 'saved', 'fcKnown', 'attempts']) if (!Array.isArray(clean[k])) clean[k] = [];
  clean.attempts = clean.attempts.slice(0, 10);
  clean.streak = Number(clean.streak) || 0;
  upsertProg.run(req.user.username, JSON.stringify(clean));
  res.json({ ok:true });
});

api.post('/profile', requireAuth, (req, res) => {
  const p = req.body || {};
  for (const k of ['role', 'theme', 'font']) {
    if (p[k] !== undefined && typeof p[k] === 'string' && p[k].length <= 60) setProfileCol[k].run(p[k], req.user.username);
  }
  if (p.extra !== undefined) setProfileCol.extra.run(p.extra ? 1 : 0, req.user.username);
  if (p.remind !== undefined) setProfileCol.remind.run(p.remind ? 1 : 0, req.user.username);
  if (p.ivDur !== undefined) setProfileCol.ivDur.run(Number(p.ivDur) || 120, req.user.username);
  res.json({ ok:true, user:userToSessionUser(getUserStmt.get(req.user.username)) });
});

app.use('/api', api);

/* ---------- Static frontend ---------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`Cruise Ship Study Hub running at http://localhost:${PORT}`);
});


api.post('/logout', (req, res) => { clearSession(res); res.json({ ok:true }); });

