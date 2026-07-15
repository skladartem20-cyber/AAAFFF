'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const auth = require('../auth');
const { log } = require('../utils/logger');
const { sanitizeString } = require('../utils/validate');
const { exportAllToExcel, importGuestsFromExcel } = require('../utils/excel');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ============================================================================
// Сотрудники
// ============================================================================

router.get('/staff', auth.requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT id, name, role, active, created_at,
           CASE WHEN password_hash IS NULL THEN 0 ELSE 1 END AS has_password,
           (SELECT COUNT(*) FROM visits v WHERE v.staff_id = staff.id) AS visits_count
    FROM staff
    ORDER BY role DESC, name
  `).all();
  res.json(rows);
});

router.post('/staff', auth.requireAdmin, (req, res) => {
  const name = sanitizeString(req.body?.name, 60);
  const role = req.body?.role === 'admin' ? 'admin' : 'master';
  const password = String(req.body?.password || '');
  if (!name) return res.status(400).json({ error: 'Имя обязательно' });
  if (!password || password.length < 4) {
    return res.status(400).json({ error: 'Пароль обязателен (минимум 4 символа)' });
  }

  const password_hash = bcrypt.hashSync(password, 10);

  try {
    const info = db.prepare(`
      INSERT INTO staff (name, role, password_hash, active) VALUES (?, ?, ?, 1)
    `).run(name, role, password_hash);
    log({
      actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
      action: 'Создан сотрудник', entity: 'staff', entity_id: info.lastInsertRowid,
      details: { name, role },
    });
    res.json({ ok: true, id: info.lastInsertRowid });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Такое имя уже занято' });
    throw e;
  }
});

router.patch('/staff/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const fields = [];
  const values = [];
  if (typeof req.body?.name === 'string') {
    fields.push('name = ?'); values.push(sanitizeString(req.body.name, 60));
  }
  if (typeof req.body?.active !== 'undefined') {
    fields.push('active = ?'); values.push(req.body.active ? 1 : 0);
  }
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    fields.push('password_hash = ?'); values.push(bcrypt.hashSync(req.body.password, 10));
  } else if (req.body?.clear_password) {
    fields.push('password_hash = NULL');
  }
  if (fields.length === 0) return res.json({ ok: true });
  values.push(id);
  db.prepare(`UPDATE staff SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  log({
    actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Обновлён сотрудник', entity: 'staff', entity_id: id,
  });
  res.json({ ok: true });
});

router.delete('/staff/:id', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (id === req.staff.id) return res.status(400).json({ error: 'Нельзя удалить самого себя' });
  // Не удаляем последнего админа
  const target = db.prepare('SELECT role FROM staff WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Сотрудник не найден' });
  if (target.role === 'admin') {
    const adminsLeft = db.prepare(`SELECT COUNT(*) c FROM staff WHERE role = 'admin' AND active = 1 AND id != ?`).get(id).c;
    if (adminsLeft === 0) return res.status(400).json({ error: 'Нельзя удалить последнего администратора' });
  }
  db.prepare('DELETE FROM staff WHERE id = ?').run(id);
  log({
    actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Удалён сотрудник', entity: 'staff', entity_id: id,
  });
  res.json({ ok: true });
});

/**
 * Сменить пароль текущего администратора.
 */
router.post('/change-password', auth.requireAdmin, (req, res) => {
  const oldPwd = String(req.body?.old || '');
  const newPwd = String(req.body?.new || '');
  if (newPwd.length < 4) return res.status(400).json({ error: 'Новый пароль слишком короткий (мин. 4 символа)' });

  const me = db.prepare(`SELECT * FROM staff WHERE id = ?`).get(req.staff.id);
  if (!me || !bcrypt.compareSync(oldPwd, me.password_hash || '')) {
    return res.status(401).json({ error: 'Старый пароль неверный' });
  }
  db.prepare(`UPDATE staff SET password_hash = ? WHERE id = ?`).run(bcrypt.hashSync(newPwd, 10), me.id);
  log({
    actor_type: 'admin', actor_id: me.id, actor_name: me.name,
    action: 'Сменил свой пароль',
  });
  res.json({ ok: true });
});

// ============================================================================
// Статистика
// ============================================================================

router.get('/stats', auth.requireAdmin, (req, res) => {
  const totalGuests = db.prepare('SELECT COUNT(*) c FROM guests').get().c;
  const totalVisits = db.prepare('SELECT COUNT(*) c FROM visits').get().c;
  const visitsToday = db.prepare(`SELECT COUNT(*) c FROM visits WHERE date(visit_date) = date('now','localtime')`).get().c;
  const visitsWeek = db.prepare(`SELECT COUNT(*) c FROM visits WHERE visit_date >= datetime('now','-7 days')`).get().c;
  const avgRating = db.prepare(`SELECT ROUND(AVG(rating), 2) a FROM visits WHERE rating IS NOT NULL`).get().a;
  const tobaccos = db.prepare(`SELECT COUNT(*) c FROM tobaccos`).get().c;

  const masters = db.prepare(`
    SELECT s.id, s.name,
           COUNT(v.id) AS visits_count,
           ROUND(AVG(v.rating), 2) AS avg_rating
    FROM staff s
    LEFT JOIN visits v ON v.staff_id = s.id
    WHERE s.role = 'master'
    GROUP BY s.id
    ORDER BY visits_count DESC
  `).all();

  res.json({
    totals: { guests: totalGuests, visits: totalVisits, today: visitsToday, week: visitsWeek, avg_rating: avgRating, tobaccos },
    masters,
  });
});

/**
 * Статистика конкретного мастера: его смены, гости, миксы.
 */
router.get('/staff/:id/stats', auth.requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const staff = db.prepare('SELECT id, name, role FROM staff WHERE id = ?').get(id);
  if (!staff) return res.status(404).json({ error: 'Сотрудник не найден' });

  const visits = db.prepare(`
    SELECT v.id, v.visit_date, v.mix_json, v.rating, v.comment, v.is_favorite,
           g.id AS guest_id, g.nickname, g.phone, g.internal_name
    FROM visits v
    JOIN guests g ON g.id = v.guest_id
    WHERE v.staff_id = ?
    ORDER BY v.visit_date DESC
    LIMIT 500
  `).all(id);

  res.json({
    staff,
    visits: visits.map(v => ({ ...v, mix: safeJSON(v.mix_json), is_favorite: !!v.is_favorite })),
  });
});

// ============================================================================
// Настройки
// ============================================================================

router.get('/settings', auth.requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  res.json(obj);
});

/**
 * Отчёты «Ошибка» — гости, которых мастер отметил как отсутствующих в зале.
 * Показываем только эти события безопасности (а не весь технический журнал).
 * ?limit=N (по умолчанию 100, максимум 500).
 */
router.get('/fraud-reports', auth.requireAdmin, (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
  const rows = db.prepare(`
    SELECT id, created_at, actor_name, entity_id, details
    FROM logs
    WHERE action LIKE '%ОШИБКА%'
    ORDER BY id DESC
    LIMIT ?
  `).all(limit);

  const items = rows.map(r => {
    let d = {};
    try { d = JSON.parse(r.details || '{}'); } catch {}
    return {
      id: r.id,
      created_at: r.created_at,
      reported_by: r.actor_name,
      visit_id: r.entity_id,
      table: d.table ?? null,
      guest_id: d.guest_id ?? null,
      guest_nickname: d.guest_nickname ?? null,
      guest_phone: d.guest_phone ?? null,
      guest_internal_name: d.guest_internal_name ?? null,
      guest_total_visits: d.guest_total_visits ?? null,
      scanned_at: d.scanned_at ?? null,
      had_hookahs: d.had_hookahs ?? 0,
      note: d.note ?? null,
    };
  });
  res.json({ items });
});

router.put('/settings', auth.requireAdmin, (req, res) => {
  const body = req.body || {};
  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  const tx = db.transaction((entries) => {
    for (const [k, v] of entries) upsert.run(k, String(v ?? ''));
  });
  tx(Object.entries(body));
  log({
    actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Обновлены настройки', entity: 'settings',
    details: Object.keys(body),
  });
  res.json({ ok: true });
});

// ============================================================================
// Excel экспорт/импорт + бэкап SQLite
// ============================================================================

router.get('/export/excel', auth.requireAdmin, async (req, res) => {
  const buf = await exportAllToExcel();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="hookah-export-${stamp()}.xlsx"`);
  log({
    actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Экспорт в Excel',
  });
  res.send(Buffer.from(buf));
});

router.post('/import/excel', auth.requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
  try {
    const result = await importGuestsFromExcel(req.file.buffer);
    log({
      actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
      action: 'Импорт гостей из Excel', details: result,
    });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: 'Ошибка импорта: ' + e.message });
  }
});

/**
 * Восстановление базы данных из ранее скачанного .db файла.
 * Пошагово:
 *  1. Принимаем загруженный файл в память
 *  2. Валидируем, что это SQLite и содержит нужные таблицы
 *  3. Делаем бэкап текущей БД в /app/backups/pre-restore-*
 *  4. Записываем загруженный файл поверх текущего hookah.db
 *  5. Завершаем процесс — Docker перезапустит контейнер, БД будет загружена свежая
 */
router.post('/backup/restore', auth.requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });

  const buf = req.file.buffer;
  // Проверяем магию SQLite-файла
  if (buf.length < 100 || buf.slice(0, 16).toString('utf8') !== 'SQLite format 3\u0000') {
    return res.status(400).json({ error: 'Это не файл SQLite. Загрузите файл, скачанный из этой же системы.' });
  }

  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'hookah.db');
  const backupsDir = path.join(path.dirname(dbPath), '..', 'backups');
  if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

  // 1) Сохраняем загруженный файл во временное место
  const stagingPath = path.join(path.dirname(dbPath), 'restore-staging.db');
  fs.writeFileSync(stagingPath, buf);

  // 2) Проверяем структуру
  const Database = require('better-sqlite3');
  let testDb;
  try {
    testDb = new Database(stagingPath, { readonly: true, fileMustExist: true });
    const tables = testDb.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map(r => r.name);
    testDb.close();
    const need = ['guests', 'visits', 'staff', 'settings'];
    const missing = need.filter(t => !tables.includes(t));
    if (missing.length) {
      cleanupStaging(stagingPath);
      return res.status(400).json({ error: 'В файле отсутствуют таблицы: ' + missing.join(', ') });
    }
  } catch (e) {
    if (testDb) try { testDb.close(); } catch {}
    cleanupStaging(stagingPath);
    return res.status(400).json({ error: 'Файл повреждён или не является корректной БД: ' + e.message });
  }

  // 3) Защитный бэкап текущей БД (атомарный снимок)
  const safetyName = `pre-restore-${stamp()}.db`;
  const safetyPath = path.join(backupsDir, safetyName);
  try { await db.backup(safetyPath); }
  catch (e) {
    cleanupStaging(stagingPath);
    return res.status(500).json({ error: 'Не удалось создать защитный бэкап: ' + e.message });
  }

  // Отвечаем ДО замены — после неё процесс завершится
  res.json({
    ok: true,
    message: 'БД восстановлена. Приложение перезапускается…',
    safety_backup: safetyName,
  });

  // 4) Замена файла БД. Порядок критичен:
  //    - db.close() → WAL сбрасывается в основной файл, снимаются блокировки
  //    - Удаляем -wal/-shm: если оставить, SQLite применит СТАРЫЙ WAL к НОВОМУ
  //      файлу базы и повредит его. Это самая частая ошибка при restore.
  //    - Переносим staging на место основного файла
  setTimeout(() => {
    try {
      try { db.close(); } catch (e) { console.error('[restore] db.close:', e.message); }

      for (const suffix of ['-wal', '-shm', '-journal']) {
        const f = dbPath + suffix;
        if (fs.existsSync(f)) {
          fs.unlinkSync(f);
          console.log('[restore] Удалён ' + path.basename(f));
        }
      }

      fs.renameSync(stagingPath, dbPath);

      // Чистим -wal/-shm, созданные при проверке staging-файла,
      // иначе они остаются мусором в папке data
      for (const suffix of ['-wal', '-shm', '-journal']) {
        const f = stagingPath + suffix;
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }

      console.log('[restore] БД заменена. Защитная копия: ' + safetyName);
    } catch (e) {
      console.error('[restore] ОШИБКА замены файла:', e.message);
    }
    console.log('[restore] Перезапуск процесса');
    process.exit(0);
  }, 300);
});

/**
 * Список файлов из /app/backups для скачивания.
 */
router.get('/backup/list', auth.requireAdmin, (req, res) => {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'hookah.db');
  const backupsDir = path.join(path.dirname(dbPath), '..', 'backups');
  if (!fs.existsSync(backupsDir)) return res.json([]);
  const files = fs.readdirSync(backupsDir)
    .filter(f => f.endsWith('.db'))
    .map(f => {
      const st = fs.statSync(path.join(backupsDir, f));
      return { name: f, size: st.size, mtime: st.mtime };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 50);
  res.json(files);
});

/**
 * Скачать один файл из папки бэкапов.
 */
router.get('/backup/file/:name', auth.requireAdmin, (req, res) => {
  const name = String(req.params.name || '');
  if (!/^[A-Za-z0-9._-]+\.db$/.test(name)) return res.status(400).send('bad name');
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'hookah.db');
  const backupsDir = path.join(path.dirname(dbPath), '..', 'backups');
  const full = path.join(backupsDir, name);
  if (!fs.existsSync(full)) return res.status(404).send('not found');
  res.download(full, name);
});

// ============================================================================
// Расширенная аналитика
// ============================================================================

router.get('/analytics', auth.requireAdmin, (req, res) => {
  const tz = getSetting('timezone') || 'Asia/Vladivostok';
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : null;
  const [dayStart, dayEnd] = dateStr ? explicitDayRangeUtc(dateStr, tz) : dayRangeUtc(tz);
  const [monthStart] = dayRangeUtc(tz, -29);

  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const q1 = (sql, ...p) => db.prepare(sql).get(...p);

  const totals = {
    guests: q1(`SELECT COUNT(*) c FROM guests`).c,
    visits: q1(`SELECT COUNT(*) c FROM visits`).c,
    staff: q1(`SELECT COUNT(*) c FROM staff WHERE active = 1`).c,
    avg_rating: q1(`SELECT ROUND(AVG(rating), 2) v FROM visits WHERE rating IS NOT NULL`).v,
  };

  const day = {
    date: dateStr || todayStr(tz),
    scans: q1(`SELECT COUNT(*) c FROM visits WHERE scanned_at >= ? AND scanned_at < ?`, dayStart, dayEnd).c,
    served: q1(`SELECT COUNT(*) c FROM visits WHERE served_at >= ? AND served_at < ?`, dayStart, dayEnd).c,
    closed: q1(`SELECT COUNT(*) c FROM visits WHERE closed_at >= ? AND closed_at < ?`, dayStart, dayEnd).c,
    avg_rating: q1(`SELECT ROUND(AVG(rating), 2) v FROM visits
      WHERE rating IS NOT NULL AND visit_date >= ? AND visit_date < ?`, dayStart, dayEnd).v,
    avg_session_min: q1(`SELECT ROUND(AVG((julianday(closed_at) - julianday(COALESCE(served_at, scanned_at))) * 1440), 1) v
      FROM visits WHERE closed_at IS NOT NULL AND closed_at >= ? AND closed_at < ?`, dayStart, dayEnd).v,
  };

  const day_masters = q(`
    SELECT s.id, s.name, COUNT(v.id) AS visits,
           ROUND(AVG(v.rating), 2) AS avg_rating,
           ROUND(AVG((julianday(v.closed_at) - julianday(COALESCE(v.served_at, v.scanned_at))) * 1440), 1) AS avg_session_min
    FROM staff s
    LEFT JOIN visits v ON v.staff_id = s.id AND v.served_at >= ? AND v.served_at < ?
    WHERE s.role = 'master' AND s.active = 1
    GROUP BY s.id HAVING visits > 0 ORDER BY visits DESC
  `, dayStart, dayEnd);

  const day_flavors = countFlavors(q(`SELECT mix_json FROM visits
    WHERE mix_json != '[]' AND served_at >= ? AND served_at < ?`, dayStart, dayEnd)).slice(0, 10);

  const monthRows = q(`SELECT mix_json FROM visits WHERE mix_json != '[]' AND visit_date >= ?`, monthStart);
  const top_flavors = countFlavors(monthRows).slice(0, 15);
  const top_brands = countBrands(monthRows);

  const rating_distribution = q(`
    SELECT rating, COUNT(*) c FROM visits WHERE rating IS NOT NULL GROUP BY rating ORDER BY rating
  `);

  const week = [];
  for (let i = 6; i >= 0; i--) {
    const [s2, e2] = dayRangeUtc(tz, -i);
    const c = q1(`SELECT COUNT(*) c FROM visits
      WHERE COALESCE(served_at, scanned_at, visit_date) >= ?
        AND COALESCE(served_at, scanned_at, visit_date) < ?`, s2, e2).c;
    week.push({ date: dateFromOffset(tz, -i), count: c });
  }

  res.json({ totals, day, day_masters, day_flavors, top_flavors, top_brands, rating_distribution, week });
});

function countFlavors(rows) {
  const m = new Map();
  for (const r of rows) {
    try {
      for (const p of JSON.parse(r.mix_json)) {
        const k = `${p.brand} · ${p.name}`;
        m.set(k, (m.get(k) || 0) + 1);
      }
    } catch {}
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
}
function countBrands(rows) {
  const m = new Map();
  for (const r of rows) {
    try { for (const p of JSON.parse(r.mix_json)) m.set(p.brand, (m.get(p.brand) || 0) + 1); }
    catch {}
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
}
function todayStr(tz) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}
function dateFromOffset(tz, offsetDays) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}
function explicitDayRangeUtc(dateStr, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(probe).reduce((a, p) => (a[p.type] = p.value, a), {});
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    parts.hour === '24' ? 0 : +parts.hour, +parts.minute, +parts.second);
  const offsetMs = asUtc - probe.getTime();
  const startUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0) - offsetMs;
  return [toSqlite(new Date(startUtcMs)), toSqlite(new Date(startUtcMs + 24 * 3600 * 1000))];
}

// ============================================================================
// Прежние маршруты
// ============================================================================


// ============================================================================
// Прежние маршруты
// ============================================================================

/**
 * Скачать «сырую» SQLite-базу как бэкап (атомарная копия через db.backup()).
 */
router.get('/backup/download', auth.requireAdmin, (req, res) => {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'hookah.db');
  const backupsDir = path.join(path.dirname(dbPath), '..', 'backups');
  if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
  const backupName = `hookah-backup-${stamp()}.db`;
  const backupPath = path.join(backupsDir, backupName);
  db.backup(backupPath).then(() => {
    log({
      actor_type: 'admin', actor_id: req.staff.id, actor_name: req.staff.name,
      action: 'Создан бэкап', details: { file: backupName },
    });
    res.download(backupPath, backupName);
  }).catch(err => {
    res.status(500).json({ error: 'Не удалось создать бэкап: ' + err.message });
  });
});

// helpers
function safeJSON(s) { try { return JSON.parse(s || '[]'); } catch { return []; } }
function tryParse(s) { if (!s) return null; try { return JSON.parse(s); } catch { return s; } }
/** Удаляет staging-файл вместе с его -wal/-shm. */
function cleanupStaging(stagingPath) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { if (fs.existsSync(stagingPath + suffix)) fs.unlinkSync(stagingPath + suffix); }
    catch {}
  }
}
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function getSetting(key) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : null;
}
// Диапазон «сегодня» в UTC для заданной таймзоны. offsetDays = -6 → неделя назад.
function dayRangeUtc(tz, offsetDays = 0) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    parts.hour === '24' ? 0 : +parts.hour, +parts.minute, +parts.second);
  const offsetMs = asUtc - now.getTime();
  const startLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day + offsetDays, 0, 0, 0);
  const startUtcMs = startLocal - offsetMs;
  const endUtcMs = startUtcMs + 24 * 3600 * 1000;
  return [toSqlite(new Date(startUtcMs)), toSqlite(new Date(endUtcMs))];
}
function toSqlite(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} `
    + `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}
// Для date(visit_date, '+H hours') — модификатор целого часа
function tzShiftForDate(tz) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    parts.hour === '24' ? 0 : +parts.hour, +parts.minute, +parts.second);
  const offsetMinutes = Math.round((asUtc - now.getTime()) / 60000);
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const h = Math.floor(Math.abs(offsetMinutes) / 60);
  return `${sign}${h} hours`;
}

module.exports = router;
