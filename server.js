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

const blankProgress = () => ({ done:[], saved:[], fcKnown:[], attempts:[], best:null, streak:0, lastDay:null, ivScores:{}, ivSessions:[] });

function userToSessionUser(u) {
  return { username:u.username, name:u.name,
    profile:{ role:u.role, theme:u.theme, font:u.font, extra:!!u.extra, ivDur:u.iv_dur, remind:!!u.remind } };
}

/* ---------- Middleware ---------- */
// Higher payload limit strictly for recorded interview audio evaluation
app.use('/api/interview/evaluate', express.json({ limit:'12mb' }));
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
  for (const k of ['done', 'saved', 'fcKnown', 'attempts', 'ivSessions']) if (!Array.isArray(clean[k])) clean[k] = [];
  clean.attempts = clean.attempts.slice(0, 10);
  clean.ivSessions = clean.ivSessions.slice(0, 10);
  if (!clean.ivScores || typeof clean.ivScores !== 'object' || Array.isArray(clean.ivScores)) clean.ivScores = {};
  const scoreEntries = Object.entries(clean.ivScores).slice(0, 80);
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
  for (const k of ['role', 'theme', 'font']) {
    if (p[k] !== undefined && typeof p[k] === 'string' && p[k].length <= 60) setProfileCol[k].run(p[k], req.user.username);
  }
  if (p.extra !== undefined) setProfileCol.extra.run(p.extra ? 1 : 0, req.user.username);
  if (p.remind !== undefined) setProfileCol.remind.run(p.remind ? 1 : 0, req.user.username);
  if (p.ivDur !== undefined) setProfileCol.ivDur.run(Number(p.ivDur) || 120, req.user.username);
  res.json({ ok:true, user:userToSessionUser(getUserStmt.get(req.user.username)) });
});

api.post('/logout', (req, res) => { clearSession(res); res.json({ ok:true }); });

/* ---------- 9Router AI Gateway (TTS + Audio Evaluation) ---------- */
const ALLOWED_VOICES = [
  'edge-tts/en-US-AndrewMultilingualNeural',
  'edge-tts/en-US-AvaNeural',
  'edge-tts/en-GB-RyanNeural',
  'edge-tts/en-GB-SoniaNeural',
  'edge-tts/en-AU-WilliamMultilingualNeural'
];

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

api.get('/ai/config', requireAuth, (req, res) => {
  const c = getAiConfig();
  res.json({ ok:true, baseUrl:c.baseUrl, hasKey:c.hasKey, maskedKey:c.maskedKey, keySource:c.keySource, model:c.model, sttModel:c.sttModel, ttsVoice:c.ttsVoice, voices:ALLOWED_VOICES });
});

api.post('/ai/config', requireAuth, async (req, res) => {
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
  res.json({ ok:true, baseUrl:cfg.baseUrl, hasKey:cfg.hasKey, model:cfg.model, sttModel:cfg.sttModel, ttsVoice:cfg.ttsVoice, status:await probe9Router(cfg) });
});

api.post('/interview/tts', requireAuth, aiLimiter, async (req, res) => {
  const text = String((req.body && req.body.text) || '').trim();
  const reqVoice = String((req.body && req.body.voice) || '').trim();
  if (!text) return res.status(400).json({ ok:false, error:'Missing text to speak.' });
  if (text.length > 1200) return res.status(400).json({ ok:false, error:'Text too long for TTS.' });

  const cfg = getAiConfig();
  const voice = reqVoice || cfg.ttsVoice || ALLOWED_VOICES[0];
  try {
    const up = await fetch(`${cfg.baseUrl}/v1/audio/speech`, {
      method:'POST',
      headers:aiHeaders(cfg, { 'Content-Type':'application/json' }),
      body:JSON.stringify({ model:voice, input:text, response_format:'mp3' }),
      signal:AbortSignal.timeout(20000)
    });
    const ct = (up.headers.get('content-type') || '').toLowerCase();
    if (!up.ok || (!ct.startsWith('audio/') && !ct.includes('octet-stream'))) {
      const errText = await up.text().catch(() => '');
      let msg = `9Router TTS error (HTTP ${up.status})`;
      try { const j = JSON.parse(errText); if (j?.error?.message) msg = j.error.message; } catch {}
      return res.status(up.status === 401 ? 401 : 503).json({ ok:false, fallback:'browser', error:msg });
    }
    const buf = Buffer.from(await up.arrayBuffer());
    if (!buf.length) return res.status(503).json({ ok:false, fallback:'browser', error:'Empty audio from 9Router TTS.' });
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(buf);
  } catch (err) {
    return res.status(503).json({ ok:false, fallback:'browser', error:`9Router TTS unreachable: ${err.message}` });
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

function buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly, isFollowUp, parentQuestion }) {
  const stepsTxt = (expectedSteps || []).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const phrasesTxt = (usefulPhrases || []).join(' | ');
  const sys = `You are a Senior Cruise Line Recruitment Officer & English Coach evaluating a candidate applying for "${role}" (${category || 'General'}) on an international cruise ship (USPH / VSP / STCW standards).
Evaluate fairly for operational shipboard English (B1+ hospitality/technical level: clear, polite, safety-first, accurate SOP; minor accent is fine if understandable).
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
  const usr = `${contextLine}Interview Question: "${question}"
Target Role: ${role} (${category || 'Interview'})
Recording Duration: ${durationSec ? `${durationSec}s` : 'N/A'}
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
  const question = String(b.question || '').trim().slice(0, 600);
  const role = String(b.role || 'General').trim().slice(0, 60);
  const category = String(b.category || '').trim().slice(0, 100);
  const expectedSteps = Array.isArray(b.expectedSteps) ? b.expectedSteps.map(s => String(s || '').trim()).filter(Boolean).slice(0, 10) : [];
  const usefulPhrases = Array.isArray(b.usefulPhrases) ? b.usefulPhrases.map(s => String(s || '').trim()).filter(Boolean).slice(0, 8) : [];
  const durationSec = Math.max(0, Math.min(600, Math.round(Number(b.durationSec) || 0)));
  const clientTranscript = String(b.clientTranscript || '').trim().slice(0, 4000);
  const isFollowUp = Boolean(b.isFollowUp);
  const parentQuestion = String(b.parentQuestion || '').trim().slice(0, 600);
  const rawAudio = typeof b.audioBase64 === 'string' ? b.audioBase64.replace(/^data:[^;]+;base64,/, '').trim() : '';

  if (!question) return res.status(400).json({ ok:false, error:'Missing interview question.' });
  if (!rawAudio && !clientTranscript) {
    return res.status(400).json({ ok:false, error:'No audio recording or answer text received. Please record or type your answer first.' });
  }
  if (rawAudio.length > 11 * 1024 * 1024) {
    return res.status(413).json({ ok:false, error:'Audio recording is too large. Keep answers under 3 minutes.' });
  }

  const cfg = getAiConfig();
  const audioMeta = detectAudioFormat(b.mimeType);
  let bestTranscript = clientTranscript;
  const keyError = () => res.status(401).json({ ok:false, needKey:true, error:'9Router menolak akses (401). Masukkan API Key 9Router di menu Settings → AI Interview (9Router).' });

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
        const { sys, usr } = buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly:'', isFollowUp, parentQuestion });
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
              return res.json({ ok:true, mode:'multimodal-audio', model:out.usedModel, evaluation:result });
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
          error:`Rekaman suara diterima, tetapi belum bisa diubah menjadi teks (${lastAudioErr ? lastAudioErr.message : 'Speech-to-Text belum aktif'}). ` +
                'Ketik/tempel apa yang Anda ucapkan di kolom "Speech transcript" lalu klik Evaluate lagi, atau isi "Speech-to-Text / Audio Model" yang aktif di Settings → AI Interview (9Router).'
        });
      }
    }

    // Step 3: Transcript-based evaluation (with automatic model failover if primary combo returns 503/404)
    const { sys, usr } = buildEvalPrompts({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcriptOnly:bestTranscript, isFollowUp, parentQuestion });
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
    return res.json({ ok:true, mode:rawAudio ? 'stt+llm' : 'text', model:out.usedModel, evaluation:result });
  } catch (err) {
    if (bestTranscript) {
      const localEval = evaluateLocally({ role, category, question, expectedSteps, usefulPhrases, durationSec, transcript:bestTranscript });
      return res.json({ ok:true, mode:'local-coach', model:'Offline SOP Coach', evaluation:localEval });
    }
    if (err.status === 401 || err.status === 403) {
      return res.status(401).json({ ok:false, needKey:true, error:'9Router membutuhkan API Key yang valid. Buka Settings → AI Interview (9Router) lalu tempel API Key dari dashboard 9Router.' });
    }
    return res.status(502).json({ ok:false, error:`Gagal menilai jawaban lewat 9Router: ${err.message || 'Unknown error'}` });
  }
});
app.use('/api', api);

/* ---------- Static frontend ---------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(PORT, () => {
  console.log(`Cruise Ship Study Hub running at http://localhost:${PORT}`);
});

