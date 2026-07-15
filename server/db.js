'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'hookah.db');

const dir = path.dirname(DB_PATH);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function tableHasColumn(table, col) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
}
function addColumnIfMissing(table, col, def) {
  if (!tableHasColumn(table, col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
}

/**
 * Инициализация схемы. Идемпотентно — безопасно вызывать многократно.
 */
function init() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS guests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL UNIQUE,
      nickname TEXT NOT NULL,
      internal_name TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_guests_phone ON guests(phone);
    CREATE INDEX IF NOT EXISTS idx_guests_nickname ON guests(nickname);

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK(role IN ('master','admin')),
      password_hash TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tobaccos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand TEXT NOT NULL,
      name TEXT NOT NULL,
      name_lc TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tobaccos_name_lc ON tobaccos(name_lc);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_tobaccos_brand_name ON tobaccos(brand, name);

    CREATE TABLE IF NOT EXISTS visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guest_id INTEGER NOT NULL,
      staff_id INTEGER,
      visit_date TEXT NOT NULL DEFAULT (datetime('now')),
      mix_json TEXT NOT NULL DEFAULT '[]',
      rating INTEGER,
      comment TEXT DEFAULT '',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (guest_id) REFERENCES guests(id) ON DELETE CASCADE,
      FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_visits_guest ON visits(guest_id);
    CREATE INDEX IF NOT EXISTS idx_visits_staff ON visits(staff_id);
    CREATE INDEX IF NOT EXISTS idx_visits_date ON visits(visit_date);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      actor_type TEXT NOT NULL,
      actor_id INTEGER,
      actor_name TEXT,
      action TEXT NOT NULL,
      entity TEXT,
      entity_id INTEGER,
      details TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_logs_date ON logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_logs_entity ON logs(entity, entity_id);

    /* Столы и QR-коды */
    CREATE TABLE IF NOT EXISTS tables_qr (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_number INTEGER NOT NULL UNIQUE,
      token TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_tables_token ON tables_qr(token);

    -- Кальяны внутри одного посещения. Гость может заказать несколько подряд,
    -- каждый со своим временем подачи. Первый кальян = начало сессии.
    CREATE TABLE IF NOT EXISTS hookahs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visit_id INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
      staff_id INTEGER REFERENCES staff(id),
      mix_json TEXT NOT NULL DEFAULT '[]',
      served_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_hookahs_visit ON hookahs(visit_id);
    CREATE INDEX IF NOT EXISTS idx_hookahs_served ON hookahs(served_at);
  `);

  // Миграции — добавляем поля, если их нет (без потери данных)
  addColumnIfMissing('visits', 'table_number', 'INTEGER');
  addColumnIfMissing('visits', 'scanned_at', 'TEXT');
  addColumnIfMissing('visits', 'served_at', 'TEXT');        // первый кальян = старт сессии
  addColumnIfMissing('visits', 'last_served_at', 'TEXT');   // последний кальян (для лимита игрового стола)
  addColumnIfMissing('visits', 'closed_at', 'TEXT');        // «столик ушёл»

  // Схема зала: позиция стола на плане + признак игрового стола
  addColumnIfMissing('tables_qr', 'pos_x', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('tables_qr', 'pos_y', 'REAL NOT NULL DEFAULT 0');
  addColumnIfMissing('tables_qr', 'is_game', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('tables_qr', 'label', "TEXT DEFAULT ''");

  // Однократный перенос: старые посещения (до появления таблицы hookahs)
  // получают по одной записи кальяна, чтобы история не потерялась.
  const needBackfill = db.prepare(`
    SELECT COUNT(*) c FROM visits v
    WHERE v.mix_json != '[]' AND v.mix_json IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM hookahs h WHERE h.visit_id = v.id)
  `).get().c;
  if (needBackfill > 0) {
    db.prepare(`
      INSERT INTO hookahs (visit_id, staff_id, mix_json, served_at)
      SELECT v.id, v.staff_id, v.mix_json,
             COALESCE(v.served_at, v.scanned_at, v.visit_date)
      FROM visits v
      WHERE v.mix_json != '[]' AND v.mix_json IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM hookahs h WHERE h.visit_id = v.id)
    `).run();
    console.log(`[db] Перенесено в таблицу кальянов: ${needBackfill} записей`);
  }
  // last_served_at для старых записей = served_at
  db.prepare(`UPDATE visits SET last_served_at = served_at
              WHERE last_served_at IS NULL AND served_at IS NOT NULL`).run();

  db.exec(`CREATE INDEX IF NOT EXISTS idx_visits_scanned ON visits(scanned_at);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_visits_table ON visits(table_number);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_visits_open ON visits(closed_at);`);
}

init();

module.exports = db;
