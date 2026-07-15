'use strict';

require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

// ============================================================================
// Настройки по умолчанию
// ============================================================================
const defaultSettings = {
  lounge_name: 'Aroma Friends',
  theme: 'dark',
  guest_welcome_title: 'Добро пожаловать в Aroma Friends',
  guest_welcome_subtitle: 'Введите номер телефона, чтобы посмотреть свою историю',
  guest_history_title: 'Ваши кальяны',
  guest_empty_history: 'У вас пока нет посещений. Ждём вас!',
  guest_cabinet_label: 'Личный кабинет',
  gradient_preset: 'orange-sunset',
  gradient_start: '#f59e0b',
  gradient_middle: '#f97316',
  gradient_end: '#ea580c',
  timezone: 'Asia/Vladivostok',
  rating_prompt_minutes: '20',
  game_table_minutes: '90',
  backup_hour: '3',
  tables_count: '20',
  floor_bar: JSON.stringify({ enabled: false, side: 'top', length: 80, thickness: 9, label: 'БАР' }),
};

const settingsUpsert = db.prepare(`
  INSERT INTO settings (key, value) VALUES (?, ?)
  ON CONFLICT(key) DO NOTHING
`);
for (const [k, v] of Object.entries(defaultSettings)) {
  settingsUpsert.run(k, v);
}

// ============================================================================
// Админ по умолчанию
// ============================================================================
const adminExists = db.prepare(`SELECT id FROM staff WHERE role = 'admin' LIMIT 1`).get();
if (!adminExists) {
  const adminPwd = process.env.ADMIN_DEFAULT_PASSWORD || '010203';
  const hash = bcrypt.hashSync(adminPwd, 10);
  db.prepare(`
    INSERT INTO staff (name, role, password_hash, active) VALUES (?, 'admin', ?, 1)
  `).run('Администратор', hash);
  console.log('[seed] Создан администратор. Пароль:', adminPwd);
}

// ============================================================================
// База табаков (Darkside, Must Have, Black Burn) на русском языке.
// Названия — каноничные русскоязычные обозначения, которые встречаются
// в линейках производителей и в популярных каталогах.
// ============================================================================
const tobaccos = [
  // ----- Darkside -----
  ['Darkside', 'Спелое яблоко'],
  ['Darkside', 'Красное яблоко'],
  ['Darkside', 'Яблоко вишня'],
  ['Darkside', 'Кислое яблоко'],
  ['Darkside', 'Печёное яблоко'],
  ['Darkside', 'Базилик'],
  ['Darkside', 'Барбарис'],
  ['Darkside', 'Голубика'],
  ['Darkside', 'Гранат'],
  ['Darkside', 'Грейпфрут'],
  ['Darkside', 'Дыня'],
  ['Darkside', 'Ежевика'],
  ['Darkside', 'Жасмин'],
  ['Darkside', 'Земляника'],
  ['Darkside', 'Кокос'],
  ['Darkside', 'Корица'],
  ['Darkside', 'Крем-брюле'],
  ['Darkside', 'Клубника'],
  ['Darkside', 'Лайм'],
  ['Darkside', 'Лесные ягоды'],
  ['Darkside', 'Лимон'],
  ['Darkside', 'Малина'],
  ['Darkside', 'Маракуйя'],
  ['Darkside', 'Манго'],
  ['Darkside', 'Мята'],
  ['Darkside', 'Молочный коктейль'],
  ['Darkside', 'Молоко'],
  ['Darkside', 'Нектарин'],
  ['Darkside', 'Облепиха'],
  ['Darkside', 'Персик'],
  ['Darkside', 'Питахайя'],
  ['Darkside', 'Помело'],
  ['Darkside', 'Кола'],
  ['Darkside', 'Кола вишня'],
  ['Darkside', 'Кола лимон'],
  ['Darkside', 'Кофе'],
  ['Darkside', 'Чёрная смородина'],
  ['Darkside', 'Красная смородина'],
  ['Darkside', 'Чёрный чай'],
  ['Darkside', 'Зелёный чай'],
  ['Darkside', 'Чизкейк'],
  ['Darkside', 'Шоколад'],
  ['Darkside', 'Эвкалипт'],
  ['Darkside', 'Энергетик'],
  ['Darkside', 'Виноград'],
  ['Darkside', 'Белый виноград'],
  ['Darkside', 'Вишня'],
  ['Darkside', 'Тропические фрукты'],
  ['Darkside', 'Арбуз'],
  ['Darkside', 'Айва'],
  ['Darkside', 'Ананас'],
  ['Darkside', 'Апельсин'],
  ['Darkside', 'Банан'],
  ['Darkside', 'Бергамот'],
  ['Darkside', 'Имбирь'],
  ['Darkside', 'Кардамон'],
  ['Darkside', 'Карамель'],
  ['Darkside', 'Жвачка'],
  ['Darkside', 'Сладкая мята'],
  ['Darkside', 'Холодок'],
  ['Darkside', 'Пина колада'],
  ['Darkside', 'Мохито'],

  // ----- Must Have -----
  ['Must Have', 'Яблоко'],
  ['Must Have', 'Зелёное яблоко'],
  ['Must Have', 'Яблоко корица'],
  ['Must Have', 'Ананас'],
  ['Must Have', 'Апельсин'],
  ['Must Have', 'Арбуз'],
  ['Must Have', 'Банан'],
  ['Must Have', 'Барбарис'],
  ['Must Have', 'Брусника'],
  ['Must Have', 'Виноград'],
  ['Must Have', 'Вишня'],
  ['Must Have', 'Голубика'],
  ['Must Have', 'Гранат'],
  ['Must Have', 'Грейпфрут'],
  ['Must Have', 'Груша'],
  ['Must Have', 'Дыня'],
  ['Must Have', 'Ежевика'],
  ['Must Have', 'Жвачка'],
  ['Must Have', 'Земляника'],
  ['Must Have', 'Имбирь'],
  ['Must Have', 'Карамель'],
  ['Must Have', 'Кокос'],
  ['Must Have', 'Кола'],
  ['Must Have', 'Кофе'],
  ['Must Have', 'Клубника'],
  ['Must Have', 'Клюква'],
  ['Must Have', 'Лайм'],
  ['Must Have', 'Лимон'],
  ['Must Have', 'Малина'],
  ['Must Have', 'Манго'],
  ['Must Have', 'Маракуйя'],
  ['Must Have', 'Мята'],
  ['Must Have', 'Мороженое'],
  ['Must Have', 'Нектарин'],
  ['Must Have', 'Облепиха'],
  ['Must Have', 'Персик'],
  ['Must Have', 'Питахайя'],
  ['Must Have', 'Пина колада'],
  ['Must Have', 'Мохито'],
  ['Must Have', 'Молоко'],
  ['Must Have', 'Молочный коктейль'],
  ['Must Have', 'Сливки'],
  ['Must Have', 'Сладкая дыня'],
  ['Must Have', 'Смородина'],
  ['Must Have', 'Чёрная смородина'],
  ['Must Have', 'Чай'],
  ['Must Have', 'Зелёный чай'],
  ['Must Have', 'Чёрный чай'],
  ['Must Have', 'Чизкейк'],
  ['Must Have', 'Шоколад'],
  ['Must Have', 'Эвкалипт'],
  ['Must Have', 'Энергетик'],
  ['Must Have', 'Холодок'],
  ['Must Have', 'Тропик'],
  ['Must Have', 'Тархун'],
  ['Must Have', 'Корица'],
  ['Must Have', 'Кардамон'],
  ['Must Have', 'Базилик'],
  ['Must Have', 'Бергамот'],
  ['Must Have', 'Айва'],
  ['Must Have', 'Лесные ягоды'],
  ['Must Have', 'Печенье'],
  ['Must Have', 'Бабл гам'],

  // ----- Black Burn -----
  ['Black Burn', 'Яблоко'],
  ['Black Burn', 'Кислое яблоко'],
  ['Black Burn', 'Спелое яблоко'],
  ['Black Burn', 'Айс яблоко'],
  ['Black Burn', 'Ананас'],
  ['Black Burn', 'Апельсин'],
  ['Black Burn', 'Арбуз'],
  ['Black Burn', 'Айс арбуз'],
  ['Black Burn', 'Банан'],
  ['Black Burn', 'Барбарис'],
  ['Black Burn', 'Виноград'],
  ['Black Burn', 'Айс виноград'],
  ['Black Burn', 'Вишня'],
  ['Black Burn', 'Голубика'],
  ['Black Burn', 'Гранат'],
  ['Black Burn', 'Грейпфрут'],
  ['Black Burn', 'Груша'],
  ['Black Burn', 'Дыня'],
  ['Black Burn', 'Ежевика'],
  ['Black Burn', 'Жвачка'],
  ['Black Burn', 'Земляника'],
  ['Black Burn', 'Имбирь'],
  ['Black Burn', 'Карамель'],
  ['Black Burn', 'Кокос'],
  ['Black Burn', 'Кола'],
  ['Black Burn', 'Кола вишня'],
  ['Black Burn', 'Кофе'],
  ['Black Burn', 'Клубника'],
  ['Black Burn', 'Клюква'],
  ['Black Burn', 'Лайм'],
  ['Black Burn', 'Лимон'],
  ['Black Burn', 'Малина'],
  ['Black Burn', 'Манго'],
  ['Black Burn', 'Маракуйя'],
  ['Black Burn', 'Мята'],
  ['Black Burn', 'Айс мята'],
  ['Black Burn', 'Нектарин'],
  ['Black Burn', 'Облепиха'],
  ['Black Burn', 'Персик'],
  ['Black Burn', 'Питахайя'],
  ['Black Burn', 'Помело'],
  ['Black Burn', 'Пина колада'],
  ['Black Burn', 'Мохито'],
  ['Black Burn', 'Молоко'],
  ['Black Burn', 'Сливки'],
  ['Black Burn', 'Смородина'],
  ['Black Burn', 'Чёрная смородина'],
  ['Black Burn', 'Красная смородина'],
  ['Black Burn', 'Зелёный чай'],
  ['Black Burn', 'Чёрный чай'],
  ['Black Burn', 'Чизкейк'],
  ['Black Burn', 'Шоколад'],
  ['Black Burn', 'Эвкалипт'],
  ['Black Burn', 'Энергетик'],
  ['Black Burn', 'Холодок'],
  ['Black Burn', 'Тропик'],
  ['Black Burn', 'Тархун'],
  ['Black Burn', 'Корица'],
  ['Black Burn', 'Кардамон'],
  ['Black Burn', 'Базилик'],
  ['Black Burn', 'Бергамот'],
  ['Black Burn', 'Айва'],
  ['Black Burn', 'Лесные ягоды'],
  ['Black Burn', 'Печенье'],
  ['Black Burn', 'Бабл гам'],
  ['Black Burn', 'Финик'],
  ['Black Burn', 'Хурма'],
  ['Black Burn', 'Чёрный лёд'],
  ['Black Burn', 'Малиновый пирог'],
];

const tobaccoUpsert = db.prepare(`
  INSERT INTO tobaccos (brand, name, name_lc)
  VALUES (?, ?, ?)
  ON CONFLICT(brand, name) DO NOTHING
`);

const insertMany = db.transaction((items) => {
  for (const [brand, name] of items) {
    tobaccoUpsert.run(brand, name, name.toLowerCase());
  }
});

insertMany(tobaccos);

console.log(`[seed] Готово. Табаков в базе: ${db.prepare('SELECT COUNT(*) c FROM tobaccos').get().c}`);

// ============================================================================
// Столы и QR-токены (20 столов по умолчанию, идемпотентно)
// ============================================================================
const crypto = require('crypto');
function genToken() {
  return crypto.randomBytes(12).toString('base64url'); // 16 символов, URL-safe
}
const tableUpsert = db.prepare(`
  INSERT INTO tables_qr (table_number, token, active, pos_x, pos_y) VALUES (?, ?, 1, ?, ?)
  ON CONFLICT(table_number) DO NOTHING
`);
const seedTables = db.transaction(() => {
  const count = 20, cols = 5, rows = 4;
  for (let n = 1; n <= count; n++) {
    const row = Math.floor((n - 1) / cols);
    const col = (n - 1) % cols;
    tableUpsert.run(n, genToken(), 10 + (col / (cols - 1)) * 80, 12 + (row / (rows - 1)) * 76);
  }
});
seedTables();
console.log(`[seed] Столов в базе: ${db.prepare('SELECT COUNT(*) c FROM tables_qr').get().c}`);

