'use strict';

const ExcelJS = require('exceljs');
const db = require('../db');
const { normalizePhone } = require('./validate');

/**
 * Экспорт всей базы в Excel: листы Гости, Посещения, Сотрудники, Табаки.
 * @returns {Promise<Buffer>}
 */
async function exportAllToExcel() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Hookah Lounge';
  wb.created = new Date();

  // ----- Гости -----
  const wsG = wb.addWorksheet('Гости');
  wsG.columns = [
    { header: 'ID', key: 'id', width: 6 },
    { header: 'Телефон', key: 'phone', width: 18 },
    { header: 'Ник', key: 'nickname', width: 24 },
    { header: 'Внутреннее имя', key: 'internal_name', width: 30 },
    { header: 'Дата создания', key: 'created_at', width: 22 },
  ];
  const guests = db.prepare('SELECT * FROM guests ORDER BY id').all();
  guests.forEach(g => wsG.addRow(g));
  wsG.getRow(1).font = { bold: true };

  // ----- Посещения -----
  const wsV = wb.addWorksheet('Посещения');
  wsV.columns = [
    { header: 'ID', key: 'id', width: 6 },
    { header: 'Гость', key: 'guest_nickname', width: 22 },
    { header: 'Телефон', key: 'phone', width: 18 },
    { header: 'Стол', key: 'table_number', width: 7 },
    { header: 'Кальянщик', key: 'staff_name', width: 20 },
    { header: 'Дата', key: 'visit_date', width: 20 },
    { header: 'Пришёл', key: 'scanned_at', width: 20 },
    { header: 'Кальян подан', key: 'served_at', width: 20 },
    { header: 'Ушёл', key: 'closed_at', width: 20 },
    { header: 'Длительность, мин', key: 'duration', width: 16 },
    { header: 'Кальянов', key: 'hookah_count', width: 10 },
    { header: 'Миксы', key: 'mix', width: 60 },
    { header: 'Оценка', key: 'rating', width: 8 },
    { header: 'Комментарий', key: 'comment', width: 40 },
    { header: 'Избранное', key: 'is_favorite', width: 10 },
  ];
  const visits = db.prepare(`
    SELECT v.id, v.visit_date, v.mix_json, v.rating, v.comment, v.is_favorite,
           v.table_number, v.scanned_at, v.served_at, v.closed_at,
           g.nickname AS guest_nickname, g.phone,
           s.name AS staff_name,
           (SELECT COUNT(*) FROM hookahs h WHERE h.visit_id = v.id) AS hookah_count,
           (SELECT GROUP_CONCAT(h.mix_json, '###') FROM hookahs h WHERE h.visit_id = v.id) AS all_mixes
    FROM visits v
    JOIN guests g ON g.id = v.guest_id
    LEFT JOIN staff s ON s.id = v.staff_id
    ORDER BY v.visit_date DESC
  `).all();
  visits.forEach(v => {
    // Все кальяны этого посещения, каждый как «50% Бренд Вкус + 50% ...»
    let mixText = '';
    if (v.all_mixes) {
      mixText = v.all_mixes.split('###').map(j => {
        try {
          return JSON.parse(j).map(p => `${p.percent}% ${p.brand} ${p.name}`).join(' + ');
        } catch { return ''; }
      }).filter(Boolean).join('  |  ');
    }
    if (!mixText) {
      try {
        mixText = JSON.parse(v.mix_json || '[]')
          .map(p => `${p.percent}% ${p.brand} ${p.name}`).join(' + ');
      } catch {}
    }
    let duration = '';
    const startRaw = v.served_at || v.scanned_at;
    if (v.closed_at && startRaw) {
      const ms = new Date(v.closed_at.replace(' ', 'T') + 'Z')
        - new Date(startRaw.replace(' ', 'T') + 'Z');
      if (!isNaN(ms)) duration = Math.round(ms / 60000);
    }
    wsV.addRow({
      id: v.id,
      guest_nickname: v.guest_nickname,
      phone: v.phone,
      table_number: v.table_number ?? '',
      staff_name: v.staff_name || '',
      visit_date: v.visit_date,
      scanned_at: v.scanned_at || '',
      served_at: v.served_at || '',
      closed_at: v.closed_at || '',
      duration,
      hookah_count: v.hookah_count || 0,
      mix: mixText,
      rating: v.rating,
      comment: v.comment,
      is_favorite: v.is_favorite ? 'Да' : '',
    });
  });
  wsV.getRow(1).font = { bold: true };
  wsV.views = [{ state: 'frozen', ySplit: 1 }];

  // ----- Кальяны (каждый отдельно, со своим временем) -----
  const wsH = wb.addWorksheet('Кальяны');
  wsH.columns = [
    { header: 'ID', key: 'id', width: 6 },
    { header: 'Посещение', key: 'visit_id', width: 10 },
    { header: 'Гость', key: 'guest', width: 22 },
    { header: 'Стол', key: 'table_number', width: 7 },
    { header: '№ кальяна', key: 'seq', width: 10 },
    { header: 'Подан', key: 'served_at', width: 20 },
    { header: 'Микс', key: 'mix', width: 55 },
    { header: 'Кальянщик', key: 'staff_name', width: 20 },
  ];
  const hookahRows = db.prepare(`
    SELECT h.id, h.visit_id, h.mix_json, h.served_at,
           g.nickname AS guest, v.table_number,
           s.name AS staff_name,
           (SELECT COUNT(*) FROM hookahs h2
             WHERE h2.visit_id = h.visit_id
               AND (h2.served_at < h.served_at OR (h2.served_at = h.served_at AND h2.id <= h.id))
           ) AS seq
    FROM hookahs h
    JOIN visits v ON v.id = h.visit_id
    JOIN guests g ON g.id = v.guest_id
    LEFT JOIN staff s ON s.id = h.staff_id
    ORDER BY h.served_at DESC
  `).all();
  hookahRows.forEach(h => {
    let mixText = '';
    try {
      mixText = JSON.parse(h.mix_json || '[]')
        .map(p => `${p.percent}% ${p.brand} ${p.name}`).join(' + ');
    } catch {}
    wsH.addRow({
      id: h.id, visit_id: h.visit_id, guest: h.guest,
      table_number: h.table_number ?? '', seq: h.seq,
      served_at: h.served_at, mix: mixText, staff_name: h.staff_name || '',
    });
  });
  wsH.getRow(1).font = { bold: true };
  wsH.views = [{ state: 'frozen', ySplit: 1 }];

  // ----- Сотрудники -----
  const wsS = wb.addWorksheet('Сотрудники');
  wsS.columns = [
    { header: 'ID', key: 'id', width: 6 },
    { header: 'Имя', key: 'name', width: 24 },
    { header: 'Роль', key: 'role', width: 14 },
    { header: 'Активен', key: 'active', width: 10 },
    { header: 'Дата создания', key: 'created_at', width: 22 },
  ];
  const staff = db.prepare('SELECT id, name, role, active, created_at FROM staff ORDER BY id').all();
  staff.forEach(s => wsS.addRow({ ...s, active: s.active ? 'Да' : 'Нет' }));
  wsS.getRow(1).font = { bold: true };

  // ----- Табаки -----
  const wsT = wb.addWorksheet('Табаки');
  wsT.columns = [
    { header: 'ID', key: 'id', width: 6 },
    { header: 'Бренд', key: 'brand', width: 16 },
    { header: 'Название', key: 'name', width: 36 },
  ];
  db.prepare('SELECT id, brand, name FROM tobaccos ORDER BY brand, name').all()
    .forEach(t => wsT.addRow(t));
  wsT.getRow(1).font = { bold: true };

  return await wb.xlsx.writeBuffer();
}

/**
 * Импорт гостей из Excel-файла.
 * Ожидается лист "Гости" со столбцами: Телефон, Ник, Внутреннее имя (необязательно).
 * Возвращает статистику.
 */
async function importGuestsFromExcel(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const ws = wb.getWorksheet('Гости') || wb.worksheets[0];
  if (!ws) throw new Error('В файле не найден лист с гостями');

  // Определяем колонки по заголовкам
  const headerRow = ws.getRow(1);
  const idx = {};
  headerRow.eachCell((cell, colNumber) => {
    const v = String(cell.value || '').trim().toLowerCase();
    if (v.includes('телеф')) idx.phone = colNumber;
    else if (v === 'ник' || v.includes('никнейм') || v.includes('nick')) idx.nickname = colNumber;
    else if (v.includes('внутрен')) idx.internal_name = colNumber;
  });

  if (!idx.phone || !idx.nickname) {
    throw new Error('В шапке должны быть столбцы "Телефон" и "Ник"');
  }

  const upsert = db.prepare(`
    INSERT INTO guests (phone, nickname, internal_name) VALUES (?, ?, ?)
    ON CONFLICT(phone) DO UPDATE SET
      nickname = excluded.nickname,
      internal_name = COALESCE(NULLIF(excluded.internal_name, ''), guests.internal_name)
  `);

  let imported = 0, skipped = 0;
  const tx = db.transaction(() => {
    for (let i = 2; i <= ws.rowCount; i++) {
      const row = ws.getRow(i);
      const phoneRaw = String(row.getCell(idx.phone).value ?? '').trim();
      const nick = String(row.getCell(idx.nickname).value ?? '').trim();
      const internal = idx.internal_name
        ? String(row.getCell(idx.internal_name).value ?? '').trim()
        : '';
      if (!phoneRaw || !nick) { skipped++; continue; }
      const phone = normalizePhone(phoneRaw);
      if (!phone) { skipped++; continue; }
      upsert.run(phone, nick, internal);
      imported++;
    }
  });
  tx();

  return { imported, skipped };
}

module.exports = { exportAllToExcel, importGuestsFromExcel };
