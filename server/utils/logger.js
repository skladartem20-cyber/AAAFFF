'use strict';

const db = require('../db');

const insertStmt = db.prepare(`
  INSERT INTO logs (actor_type, actor_id, actor_name, action, entity, entity_id, details)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

/**
 * Запись действия в журнал.
 * @param {Object} entry
 * @param {string} entry.actor_type - 'guest' | 'master' | 'admin' | 'system'
 * @param {number|null} entry.actor_id
 * @param {string|null} entry.actor_name
 * @param {string} entry.action - короткое описание действия (ru), например 'Создал гостя'
 * @param {string|null} entry.entity - 'guest' | 'visit' | 'staff' | 'settings' | ...
 * @param {number|null} entry.entity_id
 * @param {Object|string|null} entry.details
 */
function log(entry) {
  const details = entry.details == null
    ? null
    : typeof entry.details === 'string'
      ? entry.details
      : JSON.stringify(entry.details);

  insertStmt.run(
    entry.actor_type,
    entry.actor_id ?? null,
    entry.actor_name ?? null,
    entry.action,
    entry.entity ?? null,
    entry.entity_id ?? null,
    details
  );
}

module.exports = { log };
