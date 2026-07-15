'use strict';

const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');
const db = require('../db');
const auth = require('../auth');

const router = express.Router();
const publicRouter = express.Router();

const TABLE_COOKIE = 'hl_table';
const TABLE_TTL_SEC = 6 * 60 * 60; // 6 часов

function genToken() {
  return crypto.randomBytes(12).toString('base64url');
}

/**
 * Точка входа гостя по QR-коду. `/t/:token` → устанавливаем cookie со столом
 * и редиректим на главную. Cookie короткоживущая — она нужна только чтобы
 * следующий /api/guest/login (или /me) увидел, за каким гость столом.
 */
publicRouter.get('/t/:token', (req, res) => {
  const token = String(req.params.token || '');
  const row = db.prepare(`
    SELECT table_number FROM tables_qr WHERE token = ? AND active = 1
  `).get(token);
  if (!row) {
    return res.status(404).send('QR-код недействителен. Попросите сотрудника обновить наклейку.');
  }
  const payload = { tn: row.table_number, exp: Date.now() + TABLE_TTL_SEC * 1000 };
  const value = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  res.cookie(TABLE_COOKIE, value, {
    httpOnly: true, sameSite: 'lax', path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: TABLE_TTL_SEC * 1000,
  });
  res.redirect('/');
});

/**
 * Утилита: прочитать номер стола из cookie. Возвращает число или null.
 * Не очищает cookie — очистка отдельно (`clearTableCookie`).
 */
function readTableFromCookie(req) {
  const raw = req.cookies?.[TABLE_COOKIE];
  if (!raw) return null;
  try {
    const p = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!p || !p.tn || !p.exp || p.exp < Date.now()) return null;
    return Number(p.tn);
  } catch { return null; }
}

function clearTableCookie(res) {
  res.clearCookie(TABLE_COOKIE, { path: '/' });
}

// ============================================================================
// Схема зала (для персонала — только чтение)
// ============================================================================
const floorRouter = express.Router();
floorRouter.get('/', auth.requireMaster, (req, res) => {
  const rows = db.prepare(`
    SELECT table_number, pos_x, pos_y, is_game, label, active
    FROM tables_qr WHERE active = 1 ORDER BY table_number
  `).all();
  res.json({
    tables: rows.map(r => ({ ...r, is_game: !!r.is_game })),
    bar: readBar(),
  });
});

/** Конфигурация барной стойки (хранится в settings как JSON). */
function readBar() {
  const r = db.prepare(`SELECT value FROM settings WHERE key = 'floor_bar'`).get();
  const def = { enabled: false, side: 'top', length: 80, thickness: 9, label: 'БАР' };
  if (!r || !r.value) return def;
  try { return Object.assign(def, JSON.parse(r.value)); } catch { return def; }
}

// ============================================================================
// Админ: столы, QR, схема зала
// ============================================================================

router.get('/', auth.requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT table_number, token, active, created_at, pos_x, pos_y, is_game, label
    FROM tables_qr ORDER BY table_number
  `).all();
  res.json(rows.map(r => ({ ...r, is_game: !!r.is_game })));
});

/** Сохранить схему зала: позиции, игровой флаг, подпись. */
router.put('/layout', auth.requireAdmin, (req, res) => {
  const list = Array.isArray(req.body?.tables) ? req.body.tables : null;
  if (!list) return res.status(400).json({ error: 'Некорректные данные' });
  const upd = db.prepare(`
    UPDATE tables_qr SET pos_x = ?, pos_y = ?, is_game = ?, label = ? WHERE table_number = ?
  `);
  const tx = db.transaction((items) => {
    for (const t of items) {
      const num = Number(t.table_number);
      if (!Number.isInteger(num)) continue;
      upd.run(
        Math.max(0, Math.min(100, Number(t.pos_x) || 0)),
        Math.max(0, Math.min(100, Number(t.pos_y) || 0)),
        t.is_game ? 1 : 0,
        String(t.label || '').slice(0, 40),
        num
      );
    }
  });
  tx(list);

  // Барная стойка (необязательно)
  if (req.body?.bar && typeof req.body.bar === 'object') {
    const b = req.body.bar;
    const bar = {
      enabled: !!b.enabled,
      side: ['top', 'bottom', 'left', 'right'].includes(b.side) ? b.side : 'top',
      length: Math.max(10, Math.min(100, Number(b.length) || 80)),
      thickness: Math.max(4, Math.min(25, Number(b.thickness) || 9)),
      label: String(b.label || 'БАР').slice(0, 20),
    };
    db.prepare(`
      INSERT INTO settings (key, value) VALUES ('floor_bar', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(JSON.stringify(bar));
  }

  res.json({ ok: true, saved: list.length });
});

/** Схема зала для админа: столы + бар. */
router.get('/layout', auth.requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT table_number, pos_x, pos_y, is_game, label
    FROM tables_qr WHERE active = 1 ORDER BY table_number
  `).all();
  res.json({
    tables: rows.map(r => ({ ...r, is_game: !!r.is_game })),
    bar: readBar(),
  });
});

/**
 * Установить общее количество столов. Добавляет недостающие, помечает лишние
 * как неактивные (не удаляем — вдруг есть связанные посещения).
 */
router.post('/set-count', auth.requireAdmin, (req, res) => {
  const count = Math.max(1, Math.min(200, Number(req.body?.count) || 20));
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const tx = db.transaction(() => {
    for (let n = 1; n <= count; n++) {
      const r = Math.floor((n - 1) / cols), c = (n - 1) % cols;
      const x = cols > 1 ? 10 + (c / (cols - 1)) * 80 : 50;
      const y = rows > 1 ? 12 + (r / (rows - 1)) * 76 : 50;
      db.prepare(`
        INSERT INTO tables_qr (table_number, token, active, pos_x, pos_y) VALUES (?, ?, 1, ?, ?)
        ON CONFLICT(table_number) DO UPDATE SET active = 1
      `).run(n, genToken(), x, y);
    }
    db.prepare(`UPDATE tables_qr SET active = 0 WHERE table_number > ?`).run(count);
  });
  tx();
  res.json({ ok: true, count });
});

/**
 * Регенерировать токен одного стола (старый QR перестанет работать).
 */
router.post('/:num/regenerate', auth.requireAdmin, (req, res) => {
  const num = Number(req.params.num);
  const token = genToken();
  const r = db.prepare(`UPDATE tables_qr SET token = ? WHERE table_number = ?`).run(token, num);
  if (r.changes === 0) return res.status(404).json({ error: 'Стол не найден' });
  log({
    actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Перегенерирован QR стола', details: { table: num },
  });
  res.json({ ok: true, token });
});

/**
 * SVG-картинка QR для печати. Не требует авторизации — токен уже секрет,
 * но кому дадим номер стола, тот и так его знает. Удобно для админки.
 */
router.get('/:num/qr.svg', auth.requireAdmin, async (req, res) => {
  const num = Number(req.params.num);
  const row = db.prepare(`SELECT token FROM tables_qr WHERE table_number = ?`).get(num);
  if (!row) return res.status(404).send('Стол не найден');
  const url = buildQrUrl(req, row.token);
  const svg = await QRCode.toString(url, {
    type: 'svg', errorCorrectionLevel: 'M', margin: 1, width: 512,
    color: { dark: '#111', light: '#fff' },
  });
  res.setHeader('Content-Type', 'image/svg+xml');
  res.send(svg);
});

/**
 * PNG-картинка QR (для скачивания).
 */
router.get('/:num/qr.png', auth.requireAdmin, async (req, res) => {
  const num = Number(req.params.num);
  const row = db.prepare(`SELECT token FROM tables_qr WHERE table_number = ?`).get(num);
  if (!row) return res.status(404).send('Стол не найден');
  const url = buildQrUrl(req, row.token);
  const buf = await QRCode.toBuffer(url, {
    type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 800,
  });
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Disposition', `attachment; filename="table-${num}-qr.png"`);
  res.send(buf);
});

function buildQrUrl(req, token) {
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host');
  return `${proto}://${host}/t/${token}`;
}

module.exports = {
  adminRouter: router,
  floorRouter,
  publicRouter,
  readTableFromCookie,
  clearTableCookie,
};
