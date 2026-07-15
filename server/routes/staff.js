'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const auth = require('../auth');
const { log } = require('../utils/logger');
const { sanitizeString } = require('../utils/validate');

const router = express.Router();

/**
 * Список активных кальянных мастеров — для выбора смены на входе.
 * Доступен публично (без пароля) — это просто список имён.
 */
router.get('/masters', (req, res) => {
  const rows = db.prepare(`
    SELECT id, name FROM staff WHERE role = 'master' AND active = 1 ORDER BY name
  `).all();
  res.json(rows);
});

/**
 * Вход мастера: выбирает себя из списка. По умолчанию у мастеров нет пароля.
 * Если у мастера задан пароль (через админку) — нужно передать его.
 */
router.post('/login-master', (req, res) => {
  const id = Number(req.body?.id);
  const password = String(req.body?.password || '');
  const staff = db.prepare(`SELECT * FROM staff WHERE id = ? AND active = 1`).get(id);
  if (!staff || staff.role !== 'master') return res.status(404).json({ error: 'Мастер не найден' });
  if (staff.password_hash) {
    if (!bcrypt.compareSync(password, staff.password_hash)) {
      return res.status(401).json({ error: 'Неверный пароль' });
    }
  }
  auth.setStaffCookie(res, { kind: 'staff', id: staff.id, name: staff.name, role: 'master' });
  log({
    actor_type: 'master', actor_id: staff.id, actor_name: staff.name,
    action: 'Вход в смену',
  });
  res.json({ ok: true, staff: { id: staff.id, name: staff.name, role: 'master' } });
});

/**
 * Вход админа: имя + пароль.
 */
router.post('/login-admin', (req, res) => {
  const name = sanitizeString(req.body?.name, 60);
  const password = String(req.body?.password || '');
  // Если имя не указано — пробуем первого активного админа (упрощённый вход)
  const admin = name
    ? db.prepare(`SELECT * FROM staff WHERE name = ? AND role = 'admin' AND active = 1`).get(name)
    : db.prepare(`SELECT * FROM staff WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1`).get();
  if (!admin) return res.status(404).json({ error: 'Администратор не найден' });
  if (!admin.password_hash || !bcrypt.compareSync(password, admin.password_hash)) {
    return res.status(401).json({ error: 'Неверный пароль' });
  }
  auth.setStaffCookie(res, { kind: 'staff', id: admin.id, name: admin.name, role: 'admin' });
  log({
    actor_type: 'admin', actor_id: admin.id, actor_name: admin.name,
    action: 'Вход в админ-панель',
  });
  res.json({ ok: true, staff: { id: admin.id, name: admin.name, role: 'admin' } });
});

router.post('/logout', (req, res) => {
  auth.clearStaffCookie(res);
  res.json({ ok: true });
});

router.get('/me', auth.requireMaster, (req, res) => {
  res.json({ staff: req.staff });
});

// ============================================================================
// Доступ к данным гостей и посещений (для мастера и админа)
// ============================================================================

/**
 * Список гостей с поиском по нику или телефону, последнее посещение и счётчик.
 */
router.get('/guests', auth.requireMaster, (req, res) => {
  const q = String(req.query.q || '').trim();
  const params = [];
  let where = '';
  if (q) {
    const like = `%${q.toLowerCase()}%`;
    where = `WHERE LOWER(g.nickname) LIKE ? OR g.phone LIKE ? OR LOWER(g.internal_name) LIKE ?`;
    params.push(like, `%${q}%`, like);
  }
  const rows = db.prepare(`
    SELECT g.id, g.phone, g.nickname, g.internal_name, g.created_at,
           (SELECT COUNT(*) FROM visits v WHERE v.guest_id = g.id) AS visits_count,
           (SELECT MAX(v.visit_date) FROM visits v WHERE v.guest_id = g.id) AS last_visit
    FROM guests g
    ${where}
    ORDER BY (last_visit IS NULL), last_visit DESC, g.id DESC
    LIMIT 500
  `).all(...params);
  res.json(rows);
});

/**
 * Полная карточка гостя (для мастера/админа).
 */
router.get('/guests/:id', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const guest = db.prepare(`SELECT * FROM guests WHERE id = ?`).get(id);
  if (!guest) return res.status(404).json({ error: 'Гость не найден' });

  const visits = db.prepare(`
    SELECT v.id, v.visit_date, v.mix_json, v.rating, v.comment, v.is_favorite,
           v.table_number, v.scanned_at, v.served_at, v.closed_at,
           s.name AS staff_name, s.id AS staff_id
    FROM visits v
    LEFT JOIN staff s ON s.id = v.staff_id
    WHERE v.guest_id = ?
    ORDER BY v.visit_date DESC
  `).all(id);

  res.json({
    guest,
    visits: visits.map(v => ({
      ...v,
      mix: safeJSON(v.mix_json),
      is_favorite: !!v.is_favorite,
    })),
  });
});

/**
 * Мастер обновляет внутреннее имя гостя.
 */
router.patch('/guests/:id/internal-name', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const internal = sanitizeString(req.body?.internal_name, 100);
  const result = db.prepare(`UPDATE guests SET internal_name = ? WHERE id = ?`).run(internal, id);
  if (result.changes === 0) return res.status(404).json({ error: 'Гость не найден' });
  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Изменено внутреннее имя гостя', entity: 'guest', entity_id: id,
    details: { internal_name: internal },
  });
  res.json({ ok: true });
});

/**
 * Создать «посещение» — обычно создаётся автоматически при логине гостя.
 * Эндпоинт нужен, если мастер хочет вручную добавить запись.
 */
router.post('/guests/:id/visits', auth.requireMaster, (req, res) => {
  const guestId = Number(req.params.id);
  const guest = db.prepare(`SELECT id FROM guests WHERE id = ?`).get(guestId);
  if (!guest) return res.status(404).json({ error: 'Гость не найден' });
  const info = db.prepare(`
    INSERT INTO visits (guest_id, staff_id) VALUES (?, ?)
  `).run(guestId, req.staff.id);
  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Добавлено посещение', entity: 'visit', entity_id: info.lastInsertRowid,
    details: { guest_id: guestId },
  });
  res.json({ ok: true, id: info.lastInsertRowid });
});

/**
 * Мастер записывает / обновляет состав микса для посещения.
 * Тело: { mix: [{ brand, name, percent }, ...] }
 * Мастер выбирает бренд из списка и сам пишет название вкуса и процент.
 * Проценты должны суммироваться в 100.
 */
/**
 * Валидация состава микса. Возвращает { ok, mix } или { ok:false, error }.
 */
function validateMix(mix) {
  if (!Array.isArray(mix) || mix.length === 0) return { ok: false, error: 'Микс пуст' };
  const knownBrands = new Set(db.prepare(`SELECT DISTINCT brand FROM tobaccos`).all().map(r => r.brand));
  const cleaned = [];
  let total = 0;
  for (const p of mix) {
    const brand = sanitizeString(p.brand, 40);
    const name = sanitizeString(p.name, 80);
    const percent = Math.round(Number(p.percent));
    if (!brand) return { ok: false, error: 'Не выбран бренд для одной из позиций' };
    if (knownBrands.size > 0 && !knownBrands.has(brand)) {
      return { ok: false, error: 'Неизвестный бренд: ' + brand };
    }
    if (!name) return { ok: false, error: 'Не указано название вкуса' };
    if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
      return { ok: false, error: 'Некорректный процент' };
    }
    cleaned.push({ brand, name, percent });
    total += percent;
  }
  if (total !== 100) {
    return { ok: false, error: 'Сумма процентов должна быть равна 100. Сейчас: ' + total };
  }
  return { ok: true, mix: cleaned };
}

/**
 * Первый кальян за столом (или правка его состава).
 * Создаёт запись в hookahs и запускает таймер сессии.
 */
router.patch('/visits/:id/mix', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const v = validateMix(req.body?.mix);
  if (!v.ok) return res.status(400).json({ error: v.error });
  const cleaned = v.mix;

  const visit = db.prepare(`SELECT * FROM visits WHERE id = ?`).get(id);
  if (!visit) return res.status(404).json({ error: 'Посещение не найдено' });
  if (visit.closed_at) return res.status(400).json({ error: 'Столик уже закрыт' });

  const existing = db.prepare(
    `SELECT id FROM hookahs WHERE visit_id = ? ORDER BY served_at ASC, id ASC LIMIT 1`
  ).get(id);

  const tx = db.transaction(() => {
    if (existing) {
      // Правка состава первого кальяна — время не трогаем
      db.prepare(`UPDATE hookahs SET mix_json = ?, staff_id = ? WHERE id = ?`)
        .run(JSON.stringify(cleaned), req.staff.id, existing.id);
      db.prepare(`UPDATE visits SET mix_json = ?, staff_id = ? WHERE id = ?`)
        .run(JSON.stringify(cleaned), req.staff.id, id);
    } else {
      // Первый кальян — стартуем сессию
      db.prepare(`
        INSERT INTO hookahs (visit_id, staff_id, mix_json, served_at)
        VALUES (?, ?, ?, datetime('now'))
      `).run(id, req.staff.id, JSON.stringify(cleaned));
      db.prepare(`
        UPDATE visits SET mix_json = ?, staff_id = ?,
               served_at = COALESCE(served_at, datetime('now')),
               last_served_at = datetime('now')
        WHERE id = ?
      `).run(JSON.stringify(cleaned), req.staff.id, id);
    }
  });
  tx();

  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: existing ? 'Изменён микс' : 'Записан микс', entity: 'visit', entity_id: id,
    details: { mix: cleaned },
  });
  res.json({ ok: true });
});

/**
 * Мастер закрывает столик — гость ушёл. Записывается длительность сессии.
 */
router.post('/visits/:id/close', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const visit = db.prepare(`SELECT * FROM visits WHERE id = ?`).get(id);
  if (!visit) return res.status(404).json({ error: 'Посещение не найдено' });
  if (visit.closed_at) return res.status(400).json({ error: 'Столик уже закрыт' });

  db.prepare(`UPDATE visits SET closed_at = datetime('now') WHERE id = ?`).run(id);

  // Считаем длительность для лога
  const durationRow = db.prepare(`
    SELECT (julianday(closed_at) - julianday(COALESCE(served_at, scanned_at, visit_date))) * 86400 AS sec
    FROM visits WHERE id = ?
  `).get(id);
  const minutes = durationRow?.sec ? Math.round(durationRow.sec / 60) : null;

  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Закрыл столик', entity: 'visit', entity_id: id,
    details: { table: visit.table_number, duration_minutes: minutes },
  });
  res.json({ ok: true, duration_minutes: minutes });
});

/**
 * Пометить посещение как «Ошибка» (гость числится за столом, но физически
 * его нет в заведении — балуется удалённо со своего профиля).
 * Закрывает посещение и пишет в журнал ПОЛНЫЕ данные гостя, чтобы админ
 * мог разобраться, кто именно и с какого стола «зашёл».
 */
router.post('/visits/:id/flag-fraud', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const visit = db.prepare(`
    SELECT v.*, g.id AS guest_id, g.nickname, g.phone, g.internal_name,
           (SELECT COUNT(*) FROM visits vv WHERE vv.guest_id = g.id) AS visits_count
    FROM visits v JOIN guests g ON g.id = v.guest_id
    WHERE v.id = ?
  `).get(id);
  if (!visit) return res.status(404).json({ error: 'Посещение не найдено' });

  // Необязательная заметка мастера (напр. «сидит дома, обновляет профиль»)
  const note = sanitizeString(req.body?.note, 300);
  const hookahCount = db.prepare(`SELECT COUNT(*) c FROM hookahs WHERE visit_id = ?`).get(id).c;

  // Закрываем, если ещё открыт
  if (!visit.closed_at) {
    db.prepare(`UPDATE visits SET closed_at = datetime('now') WHERE id = ?`).run(id);
  }

  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: '⚠️ Отмечено как ОШИБКА (гостя нет в заведении)',
    entity: 'visit', entity_id: id,
    details: {
      table: visit.table_number,
      guest_id: visit.guest_id,
      guest_nickname: visit.nickname,
      guest_phone: visit.phone,           // полный телефон — админу для разбирательства
      guest_internal_name: visit.internal_name || null,
      guest_total_visits: visit.visits_count,
      scanned_at: visit.scanned_at,
      had_hookahs: hookahCount,
      note: note || null,
      reported_by: req.staff.name,
    },
  });

  res.json({ ok: true, message: 'Отмечено как ошибка и записано в журнал' });
});

/**
 * Доска «сейчас в зале» — все открытые (не закрытые) посещения сегодня.
 * Сверху — те, где мастер ещё не забил микс (у клиента отобразятся красным).
 * Затем те, где идёт таймер (микс есть, столик активен).
 */
router.get('/today-board', auth.requireMaster, (req, res) => {
  const tz = getSetting('timezone') || 'Asia/Vladivostok';
  const [startUtc, endUtc] = dayRangeUtc(tz);
  const rows = db.prepare(`
    SELECT v.id AS visit_id, v.table_number, v.scanned_at, v.visit_date,
           v.served_at, v.last_served_at, v.closed_at,
           v.mix_json, v.rating, v.comment,
           g.id AS guest_id, g.nickname, g.phone, g.internal_name,
           s.name AS staff_name, s.id AS staff_id,
           t.is_game, t.label AS table_label,
           (SELECT COUNT(*) FROM visits vv WHERE vv.guest_id = g.id) AS visits_count,
           (SELECT COUNT(*) FROM hookahs h WHERE h.visit_id = v.id) AS hookah_count
    FROM visits v
    JOIN guests g ON g.id = v.guest_id
    LEFT JOIN staff s ON s.id = v.staff_id
    LEFT JOIN tables_qr t ON t.table_number = v.table_number
    WHERE v.scanned_at IS NOT NULL
      AND v.closed_at IS NULL
      AND v.scanned_at >= ? AND v.scanned_at < ?
    ORDER BY
      CASE WHEN v.mix_json = '[]' OR v.mix_json IS NULL THEN 0 ELSE 1 END,
      v.scanned_at DESC, v.id DESC
    LIMIT 200
  `).all(startUtc, endUtc);

  res.json({
    now_iso: new Date().toISOString(),
    timezone: tz,
    game_limit_minutes: Number(getSetting('game_table_minutes') || 90),
    board: rows.map(r => {
      const mix = safeJSON(r.mix_json);
      return {
        visit_id: r.visit_id,
        table_number: r.table_number,
        table_label: r.table_label,
        is_game: !!r.is_game,
        scanned_at: r.scanned_at,
        served_at: r.served_at,
        last_served_at: r.last_served_at || r.served_at,
        hookah_count: r.hookah_count,
        visit_date: r.visit_date,
        has_mix: mix.length > 0,
        mix,
        rating: r.rating,
        comment: r.comment,
        staff_name: r.staff_name,
        staff_id: r.staff_id,
        guest: {
          id: r.guest_id,
          nickname: r.nickname,
          phone: r.phone,
          internal_name: r.internal_name,
          visits_count: r.visits_count,
        },
      };
    }),
  });
});

/**
 * Добавить ЕЩЁ ОДИН кальян к этому же столу.
 * Создаёт отдельную запись со своим временем. Сессия при этом не сбрасывается,
 * но лимит игрового стола отсчитывается заново от последнего кальяна.
 */
router.post('/visits/:id/add-hookah', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const v = validateMix(req.body?.mix);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const visit = db.prepare(`SELECT * FROM visits WHERE id = ?`).get(id);
  if (!visit) return res.status(404).json({ error: 'Посещение не найдено' });
  if (visit.closed_at) return res.status(400).json({ error: 'Столик уже закрыт' });
  if (!visit.served_at) {
    return res.status(400).json({ error: 'Сначала запишите первый кальян' });
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO hookahs (visit_id, staff_id, mix_json, served_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(id, req.staff.id, JSON.stringify(v.mix));
    // Обновляем время последнего кальяна — от него считается лимит игрового стола
    db.prepare(`UPDATE visits SET last_served_at = datetime('now'), staff_id = ? WHERE id = ?`)
      .run(req.staff.id, id);
  });
  tx();

  const count = db.prepare(`SELECT COUNT(*) c FROM hookahs WHERE visit_id = ?`).get(id).c;

  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Добавлен кальян', entity: 'visit', entity_id: id,
    details: { table: visit.table_number, mix: v.mix, hookah_number: count },
  });
  res.json({ ok: true, hookah_number: count });
});

/** Все кальяны в рамках одного посещения (для карточки стола). */
router.get('/visits/:id/hookahs', auth.requireMaster, (req, res) => {
  const rows = db.prepare(`
    SELECT h.id, h.mix_json, h.served_at, s.name AS staff_name
    FROM hookahs h
    LEFT JOIN staff s ON s.id = h.staff_id
    WHERE h.visit_id = ?
    ORDER BY h.served_at ASC, h.id ASC
  `).all(Number(req.params.id));
  res.json(rows.map((r, i) => ({
    id: r.id,
    number: i + 1,
    mix: safeJSON(r.mix_json),
    served_at: r.served_at,
    staff_name: r.staff_name,
  })));
});

/**
 * Замена кальяна на игровом столе — записывает новый кальян и сбрасывает
 * отсчёт лимита. Если передан микс — он сохраняется, иначе повторяется последний.
 */
router.post('/visits/:id/replace-hookah', auth.requireMaster, (req, res) => {
  const id = Number(req.params.id);
  const visit = db.prepare(`SELECT * FROM visits WHERE id = ?`).get(id);
  if (!visit) return res.status(404).json({ error: 'Посещение не найдено' });
  if (visit.closed_at) return res.status(400).json({ error: 'Столик уже закрыт' });

  let mix;
  if (req.body?.mix) {
    const v = validateMix(req.body.mix);
    if (!v.ok) return res.status(400).json({ error: v.error });
    mix = v.mix;
  } else {
    // Повторяем последний микс
    const last = db.prepare(
      `SELECT mix_json FROM hookahs WHERE visit_id = ? ORDER BY served_at DESC, id DESC LIMIT 1`
    ).get(id);
    mix = safeJSON(last ? last.mix_json : visit.mix_json);
    if (!mix.length) return res.status(400).json({ error: 'Нет предыдущего микса для повтора' });
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO hookahs (visit_id, staff_id, mix_json, served_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(id, req.staff.id, JSON.stringify(mix));
    db.prepare(`UPDATE visits SET last_served_at = datetime('now'), staff_id = ? WHERE id = ?`)
      .run(req.staff.id, id);
  });
  tx();

  log({
    actor_type: req.staff.role, actor_id: req.staff.id, actor_name: req.staff.name,
    action: 'Замена кальяна (игровой стол)', entity: 'visit', entity_id: id,
    details: { table: visit.table_number, mix },
  });
  res.json({ ok: true });
});

/** Последние миксы гостя — для кнопки «Повторить» в модалке ввода. */
router.get('/guests/:id/recent-mixes', auth.requireMaster, (req, res) => {
  const rows = db.prepare(`
    SELECT id, visit_date, mix_json, rating, is_favorite, table_number
    FROM visits WHERE guest_id = ? AND mix_json != '[]'
    ORDER BY visit_date DESC, id DESC LIMIT 10
  `).all(Number(req.params.id));
  res.json(rows.map(r => ({
    id: r.id, visit_date: r.visit_date, mix: safeJSON(r.mix_json),
    rating: r.rating, is_favorite: !!r.is_favorite, table_number: r.table_number,
  })));
});

/** История посещений за выбранный день. ?date=YYYY-MM-DD */
router.get('/history', auth.requireMaster, (req, res) => {
  const tz = getSetting('timezone') || 'Asia/Vladivostok';
  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? req.query.date : null;
  const [startUtc, endUtc] = dateStr ? explicitDayRangeUtc(dateStr, tz) : dayRangeUtc(tz);

  const rows = db.prepare(`
    SELECT v.id, v.table_number, v.scanned_at, v.served_at, v.closed_at, v.visit_date,
           v.mix_json, v.rating, v.comment,
           g.nickname, g.phone, g.internal_name, g.id AS guest_id,
           s.name AS staff_name,
           (SELECT COUNT(*) FROM hookahs h WHERE h.visit_id = v.id) AS hookah_count
    FROM visits v
    JOIN guests g ON g.id = v.guest_id
    LEFT JOIN staff s ON s.id = v.staff_id
    WHERE COALESCE(v.scanned_at, v.visit_date) >= ?
      AND COALESCE(v.scanned_at, v.visit_date) < ?
    ORDER BY COALESCE(v.served_at, v.scanned_at, v.visit_date) DESC, v.id DESC
    LIMIT 300
  `).all(startUtc, endUtc);

  res.json({
    date: dateStr || todayStr(tz),
    items: rows.map(r => ({
      id: r.id,
      table_number: r.table_number,
      guest: { id: r.guest_id, nickname: r.nickname, phone: r.phone, internal_name: r.internal_name },
      scanned_at: r.scanned_at,
      served_at: r.served_at,
      closed_at: r.closed_at,
      visit_date: r.visit_date,
      mix: safeJSON(r.mix_json),
      rating: r.rating,
      comment: r.comment,
      staff_name: r.staff_name,
      duration_min: r.closed_at && (r.served_at || r.scanned_at)
        ? Math.round((new Date(r.closed_at.replace(' ', 'T') + 'Z') -
            new Date((r.served_at || r.scanned_at).replace(' ', 'T') + 'Z')) / 60000)
        : null,
    })),
  });
});

function todayStr(tz) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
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

function getSetting(key) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : null;
}
// Возвращает UTC-строки начала и конца «сегодня» в заданной таймзоне.
// Формат совместим с visit_date/scanned_at из SQLite: 'YYYY-MM-DD HH:MM:SS'.
function dayRangeUtc(tz) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now).reduce((a, p) => (a[p.type] = p.value, a), {});
  // Разница между «псевдо-UTC» из парсинга и реальным UTC = смещение зоны
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
    parts.hour === '24' ? 0 : +parts.hour, +parts.minute, +parts.second);
  const offsetMs = asUtc - now.getTime();
  // Начало дня в зоне = 00:00:00 локального времени. Соответствующий UTC:
  const startLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, 0, 0, 0);
  const startUtcMs = startLocal - offsetMs;
  const endUtcMs = startUtcMs + 24 * 3600 * 1000;
  return [toSqlite(new Date(startUtcMs)), toSqlite(new Date(endUtcMs))];
}
function toSqlite(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} `
    + `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

// helpers
function safeJSON(s) { try { return JSON.parse(s || '[]'); } catch { return []; } }

module.exports = router;
