'use strict';

const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ── Секрет для подписи токенов ──────────────────────────────────────────────
// Приоритет:
//   1) переменная окружения JWT_SECRET (рекомендуется задать в проде);
//   2) если не задана — генерируем стойкий секрет и СОХРАНЯЕМ его в файл
//      рядом с БД (на persistent volume). Он постоянный между перезапусками,
//      уникальный для этой установки и не является хардкодом.
//
// Так деплой не падает, если забыли задать переменную, но безопасность
// сохраняется: секрет всё равно случайный и приватный.
function loadOrCreateSecret() {
  const envSecret = process.env.JWT_SECRET;
  if (envSecret && envSecret.length >= 16) return envSecret;

  if (envSecret && envSecret.length < 16) {
    console.warn('[auth] JWT_SECRET слишком короткий (нужно >=16 символов) — генерирую собственный.');
  }

  // Куда положить файл секрета: рядом с БД (том переживает перезапуски).
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hookah.db');
  const dir = path.dirname(dbPath);
  const secretFile = path.join(dir, '.jwt_secret');

  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (saved.length >= 16) {
        console.log('[auth] Секрет загружен из файла (постоянный между перезапусками).');
        return saved;
      }
    }
    // Создаём новый и сохраняем
    const generated = crypto.randomBytes(32).toString('hex');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    console.log('[auth] Сгенерирован новый секрет и сохранён в ' + secretFile);
    console.log('[auth] Рекомендация: задайте переменную окружения JWT_SECRET для полного контроля.');
    return generated;
  } catch (e) {
    // Если файловая система только для чтения — не падаем, держим секрет в памяти.
    // Минус: при перезапуске сессии слетят (гостям/персоналу нужно войти заново).
    console.warn('[auth] Не удалось сохранить секрет в файл (' + e.message
      + '). Использую временный секрет в памяти. Сессии сбросятся при перезапуске.');
    console.warn('[auth] Настоятельно рекомендуется задать переменную окружения JWT_SECRET.');
    return crypto.randomBytes(32).toString('hex');
  }
}

const SECRET = loadOrCreateSecret();

const COOKIE_NAME_GUEST = 'hl_guest';
const COOKIE_NAME_STAFF = 'hl_staff';
const TOKEN_TTL = '30d';

function sign(payload) {
  return jwt.sign(payload, SECRET, { expiresIn: TOKEN_TTL });
}

function verify(token) {
  try { return jwt.verify(token, SECRET); }
  catch { return null; }
}

// secure=true в проде: cookie не уйдёт по незашифрованному HTTP.
// Timeweb App Platform терминирует HTTPS на своём прокси, поэтому в проде
// это безопасно и правильно.
const isProd = process.env.NODE_ENV === 'production';

const COOKIE_OPTS = {
  httpOnly: true,       // недоступно из JS → защита от кражи через XSS
  sameSite: 'lax',      // защита от CSRF при переходах с чужих сайтов
  secure: isProd,       // только HTTPS в проде
  maxAge: 30 * 24 * 60 * 60 * 1000,
  path: '/',
};

// Для clearCookie флаги должны совпадать с установочными, иначе куки не удалится.
const CLEAR_OPTS = { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' };

function setGuestCookie(res, payload) {
  res.cookie(COOKIE_NAME_GUEST, sign(payload), COOKIE_OPTS);
}

function clearGuestCookie(res) {
  res.clearCookie(COOKIE_NAME_GUEST, CLEAR_OPTS);
}

function setStaffCookie(res, payload) {
  res.cookie(COOKIE_NAME_STAFF, sign(payload), COOKIE_OPTS);
}

function clearStaffCookie(res) {
  res.clearCookie(COOKIE_NAME_STAFF, CLEAR_OPTS);
}

function readGuest(req) {
  const t = req.cookies?.[COOKIE_NAME_GUEST];
  if (!t) return null;
  const p = verify(t);
  if (!p || p.kind !== 'guest') return null;
  return p;
}

function readStaff(req) {
  const t = req.cookies?.[COOKIE_NAME_STAFF];
  if (!t) return null;
  const p = verify(t);
  if (!p || (p.role !== 'master' && p.role !== 'admin')) return null;
  return p;
}

// ---------- Middleware ----------

function requireGuest(req, res, next) {
  const g = readGuest(req);
  if (!g) return res.status(401).json({ error: 'Не авторизован' });
  req.guest = g;
  next();
}

function requireMaster(req, res, next) {
  const s = readStaff(req);
  if (!s) return res.status(401).json({ error: 'Не авторизован' });
  if (s.role !== 'master' && s.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ запрещён' });
  }
  req.staff = s;
  next();
}

function requireAdmin(req, res, next) {
  const s = readStaff(req);
  if (!s) return res.status(401).json({ error: 'Не авторизован' });
  if (s.role !== 'admin') return res.status(403).json({ error: 'Только для администратора' });
  req.staff = s;
  next();
}

module.exports = {
  setGuestCookie, clearGuestCookie, readGuest, requireGuest,
  setStaffCookie, clearStaffCookie, readStaff, requireMaster, requireAdmin,
};
