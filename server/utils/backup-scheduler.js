'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../db');

/**
 * Автоматический бэкап БД раз в сутки в 03:00 по таймзоне заведения.
 * Проверка раз в минуту: если наступил целевой час и сегодня ещё не делали — делаем.
 * Ротация: храним последние 14 автобэкапов.
 */

const KEEP_AUTO_BACKUPS = 14;

function getSetting(key, fallback) {
  try {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return r ? r.value : fallback;
  } catch { return fallback; }
}

function paths() {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', '..', 'data', 'hookah.db');
  const backupsDir = path.join(path.dirname(dbPath), '..', 'backups');
  return { dbPath, backupsDir };
}

function nowInTz(tz) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date()).reduce((a, x) => (a[x.type] = x.value, a), {});
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hour: p.hour === '24' ? 0 : Number(p.hour),
  };
}

async function makeAutoBackup(dateStr) {
  const { backupsDir } = paths();
  if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
  const name = `auto-${dateStr}.db`;
  const full = path.join(backupsDir, name);
  if (fs.existsSync(full)) return null;

  await db.backup(full);
  console.log(`[backup] Автобэкап создан: ${name}`);
  rotate();
  return name;
}

function rotate() {
  const { backupsDir } = paths();
  try {
    const autos = fs.readdirSync(backupsDir)
      .filter(f => f.startsWith('auto-') && f.endsWith('.db'))
      .map(f => ({ f, m: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    for (const old of autos.slice(KEEP_AUTO_BACKUPS)) {
      fs.unlinkSync(path.join(backupsDir, old.f));
      console.log(`[backup] Удалён старый автобэкап: ${old.f}`);
    }
  } catch (e) {
    console.error('[backup] Ошибка ротации:', e.message);
  }
}

let lastRunDate = null;

function tick() {
  try {
    const tz = getSetting('timezone', 'Asia/Vladivostok');
    const targetHour = Math.max(0, Math.min(23, parseInt(getSetting('backup_hour', '3'), 10) || 3));
    const t = nowInTz(tz);
    if (t.hour === targetHour && t.date !== lastRunDate) {
      lastRunDate = t.date;
      makeAutoBackup(t.date).catch(e => console.error('[backup] Ошибка:', e.message));
    }
  } catch (e) {
    console.error('[backup] tick error:', e.message);
  }
}

function start() {
  setTimeout(tick, 10000);
  const h = setInterval(tick, 60 * 1000);
  h.unref?.();
  console.log('[backup] Планировщик автобэкапов запущен (ежедневно в 03:00)');
}

module.exports = { start, makeAutoBackup, rotate };
