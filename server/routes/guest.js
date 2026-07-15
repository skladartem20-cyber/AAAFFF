'use strict';

const express = require('express');
const db = require('../db');
const auth = require('../auth');
const { log } = require('../utils/logger');
const {
  normalizePhone, isValidPhone, isValidNickname, sanitizeString,
} = require('../utils/validate');
const { readTableFromCookie, clearTableCookie } = require('./tables');

const router = express.Router();

/**
 * Регистрирует посещение по QR-коду стола.
 * Если у гостя есть свежее посещение за тем же столом (< 3 часов) и оно
 * не закрыто — обновляем scanned_at, не создавая дубликат. Иначе — новая запись.
 */
function handleTableCheckin(req, res, guestId, guestNick) {
  const tableNum = readTableFromCookie(req);
  if (!tableNum) return null;

  // Гость не может сидеть за двумя столами одновременно.
  // Если он числится за другим столом — разбираемся с тем визитом.
  const openElsewhere = db.prepare(`
    SELECT v.id, v.table_number,
           (SELECT COUNT(*) FROM hookahs h WHERE h.visit_id = v.id) AS hookah_count
    FROM visits v
    WHERE v.guest_id = ? AND v.closed_at IS NULL AND v.scanned_at IS NOT NULL
      AND v.table_number IS NOT NULL AND v.table_number != ?
  `).all(guestId, tableNum);

  for (const old of openElsewhere) {
    if (old.hookah_count === 0) {
      // Кальяна там не было — это «фантом»: гость отсканировал и пересел.
      // Удаляем, иначе он мусорит в истории гостя как пустое посещение.
      db.prepare(`DELETE FROM visits WHERE id = ?`).run(old.id);
      log({
        actor_type: 'system', actor_name: 'system',
        action: 'Гость пересел до подачи — пустое посещение удалено',
        entity: 'visit', entity_id: old.id,
        details: { from_table: old.table_number, to_table: tableNum, guest: guestNick },
      });
    } else {
      // Кальян был — посещение реальное, просто закрываем его.
      db.prepare(`UPDATE visits SET closed_at = datetime('now') WHERE id = ?`).run(old.id);
      log({
        actor_type: 'system', actor_name: 'system',
        action: 'Гость пересел — предыдущий стол закрыт автоматически',
        entity: 'visit', entity_id: old.id,
        details: { from_table: old.table_number, to_table: tableNum, guest: guestNick },
      });
    }
  }

  // Есть ли уже открытое посещение за ЭТИМ столом?
  const recent = db.prepare(`
    SELECT id FROM visits
    WHERE guest_id = ? AND table_number = ?
      AND closed_at IS NULL
      AND visit_date >= datetime('now', '-6 hours')
    ORDER BY id DESC LIMIT 1
  `).get(guestId, tableNum);

  let visitId;
  if (recent) {
    db.prepare(`UPDATE visits SET scanned_at = datetime('now') WHERE id = ?`).run(recent.id);
    visitId = recent.id;
  } else {
    const info = db.prepare(`
      INSERT INTO visits (guest_id, table_number, scanned_at)
      VALUES (?, ?, datetime('now'))
    `).run(guestId, tableNum);
    visitId = info.lastInsertRowid;
    log({
      actor_type: 'guest', actor_id: guestId, actor_name: guestNick,
      action: 'Сканировал QR-код стола', entity: 'visit', entity_id: visitId,
      details: { table: tableNum },
    });
  }
  clearTableCookie(res);
  return visitId;
}

/**
 * Идентификация гостя по номеру телефона + имени.
 *
 * Имя работает как пароль: телефон = «логин», имя = «пароль».
 *   • Новый номер: гость задаёт имя — это его пароль на будущее.
 *   • Известный номер: имя должно совпасть с сохранённым, иначе отказ.
 * Так посторонний, знающий только чужой номер, не войдёт — нужно знать и имя.
 *
 * Сравнение имени — без учёта регистра и крайних пробелов, чтобы гость
 * не страдал из-за «Артём» vs «артём», но защита при этом работала.
 */
function normalizeName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

router.post('/identify', (req, res) => {
  const phoneRaw = req.body?.phone;
  if (!isValidPhone(phoneRaw)) return res.status(400).json({ error: 'Некорректный номер телефона' });
  const phone = normalizePhone(phoneRaw);

  const nameRaw = req.body?.name;
  const name = sanitizeString(nameRaw, 40);

  let guest = db.prepare('SELECT * FROM guests WHERE phone = ?').get(phone);

  if (!guest) {
    // Новый гость — имя обязательно, оно станет его «паролем».
    if (!isValidNickname(name)) {
      return res.status(200).json({ need_name: true });
    }
    const info = db.prepare(`INSERT INTO guests (phone, nickname) VALUES (?, ?)`).run(phone, name);
    guest = db.prepare('SELECT * FROM guests WHERE id = ?').get(info.lastInsertRowid);
    log({
      actor_type: 'guest', actor_id: guest.id, actor_name: guest.nickname,
      action: 'Регистрация гостя', entity: 'guest', entity_id: guest.id,
      details: { phone },
    });
  } else {
    // Известный номер — требуем имя и проверяем совпадение (имя = пароль).
    if (!isValidNickname(name)) {
      // Просим ввести имя, но НЕ подсказываем сохранённое.
      return res.status(200).json({ need_name: true });
    }
    if (normalizeName(name) !== normalizeName(guest.nickname)) {
      log({
        actor_type: 'guest', actor_id: guest.id, actor_name: guest.nickname,
        action: 'Неверное имя при входе (не совпало с профилем)',
        entity: 'guest', entity_id: guest.id,
        details: { phone, tried_name: name },
      });
      return res.status(401).json({ error: 'Имя не совпадает с этим номером. Проверьте и попробуйте снова.' });
    }
  }

  // Привязка к столу (если сканировал QR)
  handleTableCheckin(req, res, guest.id, guest.nickname);

  auth.setGuestCookie(res, { kind: 'guest', id: guest.id, nick: guest.nickname });
  res.json({ ok: true, guest: { id: guest.id, nickname: guest.nickname } });
});

router.post('/logout', (req, res) => {
  auth.clearGuestCookie(res);
  res.json({ ok: true });
});

/**
 * Получить свой профиль и историю.
 * Гость НЕ видит staff_name — только свои данные.
 */
router.get('/me', auth.requireGuest, (req, res) => {
  const guest = db.prepare(`
    SELECT id, phone, nickname, created_at FROM guests WHERE id = ?
  `).get(req.guest.id);
  if (!guest) {
    auth.clearGuestCookie(res);
    return res.status(401).json({ error: 'Профиль не найден' });
  }

  // Check-in по столу (если гость только что сканировал)
  handleTableCheckin(req, res, guest.id, guest.nickname);

  const visits = db.prepare(`
    SELECT v.id, v.visit_date, v.mix_json, v.rating, v.comment, v.is_favorite,
           v.table_number, v.scanned_at, v.served_at, v.last_served_at, v.closed_at
    FROM visits v
    WHERE v.guest_id = ?
    ORDER BY v.visit_date DESC, v.id DESC
  `).all(guest.id);

  // Все кальяны по этим посещениям — одним запросом
  const hookahsByVisit = new Map();
  if (visits.length) {
    const ids = visits.map(v => v.id);
    const rows = db.prepare(`
      SELECT id, visit_id, mix_json, served_at
      FROM hookahs
      WHERE visit_id IN (${ids.map(() => '?').join(',')})
      ORDER BY served_at ASC, id ASC
    `).all(...ids);
    for (const r of rows) {
      if (!hookahsByVisit.has(r.visit_id)) hookahsByVisit.set(r.visit_id, []);
      hookahsByVisit.get(r.visit_id).push({
        id: r.id, mix: safeJSON(r.mix_json), served_at: r.served_at,
      });
    }
  }

  const active = db.prepare(`
    SELECT id FROM visits
    WHERE guest_id = ? AND scanned_at IS NOT NULL AND closed_at IS NULL
      AND scanned_at >= datetime('now', '-8 hours')
    ORDER BY scanned_at DESC LIMIT 1
  `).get(guest.id);

  res.json({
    guest: { id: guest.id, nickname: guest.nickname, phone: maskPhone(guest.phone) },
    active_visit_id: active ? active.id : null,
    visits: visits.map(v => ({
      id: v.id,
      visit_date: v.visit_date,
      mix: safeJSON(v.mix_json),
      hookahs: hookahsByVisit.get(v.id) || [],
      rating: v.rating,
      comment: v.comment,
      is_favorite: !!v.is_favorite,
      table_number: v.table_number,
      scanned_at: v.scanned_at,
      served_at: v.served_at,
      closed_at: v.closed_at,
    })),
  });
});

router.post('/visits/:id/rate', auth.requireGuest, (req, res) => {
  const id = Number(req.params.id);
  const rating = Number(req.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'Оценка должна быть от 1 до 5' });
  }
  if (!ensureOwnVisit(id, req.guest.id)) return res.status(404).json({ error: 'Посещение не найдено' });
  db.prepare('UPDATE visits SET rating = ? WHERE id = ?').run(rating, id);
  log({
    actor_type: 'guest', actor_id: req.guest.id, actor_name: req.guest.nick,
    action: 'Оценил посещение', entity: 'visit', entity_id: id, details: { rating },
  });
  res.json({ ok: true });
});

router.post('/visits/:id/comment', auth.requireGuest, (req, res) => {
  const id = Number(req.params.id);
  const comment = sanitizeString(req.body?.comment, 1000);
  if (!ensureOwnVisit(id, req.guest.id)) return res.status(404).json({ error: 'Посещение не найдено' });
  db.prepare('UPDATE visits SET comment = ? WHERE id = ?').run(comment, id);
  log({
    actor_type: 'guest', actor_id: req.guest.id, actor_name: req.guest.nick,
    action: 'Изменил комментарий', entity: 'visit', entity_id: id, details: { comment },
  });
  res.json({ ok: true });
});

router.post('/visits/:id/favorite', auth.requireGuest, (req, res) => {
  const id = Number(req.params.id);
  const fav = req.body?.is_favorite ? 1 : 0;
  if (!ensureOwnVisit(id, req.guest.id)) return res.status(404).json({ error: 'Посещение не найдено' });
  db.prepare('UPDATE visits SET is_favorite = ? WHERE id = ?').run(fav, id);
  log({
    actor_type: 'guest', actor_id: req.guest.id, actor_name: req.guest.nick,
    action: fav ? 'Добавил в избранное' : 'Убрал из избранного',
    entity: 'visit', entity_id: id,
  });
  res.json({ ok: true, is_favorite: !!fav });
});

function ensureOwnVisit(id, guestId) {
  return db.prepare('SELECT id FROM visits WHERE id = ? AND guest_id = ?').get(id, guestId);
}
function safeJSON(s) { try { return JSON.parse(s || '[]'); } catch { return []; } }
function maskPhone(p) {
  if (!p) return '';
  const tail = p.slice(-4);
  return p.slice(0, -7) + '***' + tail;
}

module.exports = router;
