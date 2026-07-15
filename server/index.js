'use strict';

require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

// Инициализируем БД до подключения роутов
require('./db');

const publicRoutes = require('./routes/public');
const guestRoutes = require('./routes/guest');
const staffRoutes = require('./routes/staff');
const tobaccoRoutes = require('./routes/tobacco');
const adminRoutes = require('./routes/admin');
const tables = require('./routes/tables');

const app = express();

// ── Убираем идентификацию сервера ──────────────────────────────────────────
// Express по умолчанию шлёт "X-Powered-By: Express" — снимаем отпечаток.
app.disable('x-powered-by');

// За реверс-прокси (Timeweb/Docker) доверяем ОДНОМУ прокси — нужно для того,
// чтобы rate-limit видел реальный IP клиента, а не адрес прокси.
app.set('trust proxy', 1);

// ── HTTP Security Headers (OWASP Secure Headers) ───────────────────────────
// Ставим вручную, без сторонних пакетов, чтобы поведение было прозрачным
// и не зависело от установки helmet в окружении заказчика.
app.use((req, res, next) => {
  // Запрет встраивания в чужие фреймы (кликджекинг)
  res.setHeader('X-Frame-Options', 'DENY');
  // Не угадывать MIME-тип (защита от MIME-sniffing атак)
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Реферер не утекает на сторонние домены
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Отключаем ненужные браузерные API для этого сайта
  res.setHeader('Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  // Явно снимаем возможный отпечаток сервера
  res.removeHeader('X-Powered-By');
  res.removeHeader('Server');

  // Content Security Policy.
  // Фронтенд — статические файлы без внешних CDN, поэтому self достаточно.
  // 'unsafe-inline' для style/script нужен, т.к. в разметке есть inline-стили
  // и обработчики; это осознанный компромисс для не меняющегося дизайна.
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '));

  // HSTS — только когда соединение действительно по HTTPS
  // (за прокси смотрим X-Forwarded-Proto, чтобы не ломать локальный HTTP).
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  if (proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb' }));
app.use(cookieParser());

// ── Rate Limiting ──────────────────────────────────────────────────────────
// Важно: в заведении мастер и гости часто сидят за одним Wi-Fi и выходят
// в интернет под ОДНИМ IP. Поэтому «глухие» 20 запросов/минуту на весь трафик
// заблокировали бы всех сразу. Делаем многослойно:
//
//   • loginLimiter   — очень строгий, против подбора пароля/перебора входа.
//   • writeLimiter   — 20 запросов/минуту на изменяющие операции (POST/PATCH/PUT/DELETE).
//                      Ровно то ограничение «20 в минуту на IP», о котором просили,
//                      навешенное туда, где перебор реально опасен.
//   • apiLimiter     — щадящий потолок на чтение (доска мастера обновляется
//                      каждые 12 сек, справочники, статистика), чтобы не мешать работе.
//
// Все три — per-IP (по умолчанию express-rate-limit ключует по IP).

const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток входа. Подождите немного.' },
});

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  // Считаем только изменяющие запросы; безопасные чтения не тратят лимит.
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
  message: { error: 'Слишком много действий. Подождите минуту.' },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240, // ~4 запроса/сек на IP — с запасом для доски+часов+справочников
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов. Подождите минуту.' },
});

// Health check — ДО лимитеров, чтобы платформа всегда получала ответ
app.get('/health', (req, res) => res.json({ ok: true, ts: Date.now() }));
app.get('/healthz', (req, res) => res.json({ ok: true }));

// Строгий лимит на вход (навешиваем первым)
app.use('/api/guest/identify', loginLimiter);
app.use('/api/staff/login-master', loginLimiter);
app.use('/api/staff/login-admin', loginLimiter);

// 20 изменяющих операций в минуту на IP — на всё API
app.use('/api/', writeLimiter);
// Щадящий общий потолок на чтения
app.use('/api/', apiLimiter);

// API роуты
app.use('/api/public', publicRoutes);
app.use('/api/guest', guestRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/tobacco', tobaccoRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/tables', tables.adminRouter);
app.use('/api/staff/floor', tables.floorRouter);

// Публичный вход по QR-коду стола: /t/<token>
app.use('/', tables.publicRouter);

// Статика фронтенда
const publicDir = path.join(__dirname, '..', 'public');
app.use(express.static(publicDir, { extensions: ['html'] }));

// SPA-фолбэк (любой нераспознанный путь — отдаём index.html)
app.get(/^\/(?!api\/).*/, (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Глобальный обработчик ошибок
app.use((err, req, res, next) => {
  console.error('[error]', err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const server = app.listen(PORT, HOST, () => {
  console.log(`[server] Hookah Lounge запущен на http://${HOST}:${PORT}`);
  console.log(`[server] Node ${process.version}, PID ${process.pid}`);
  require('./utils/backup-scheduler').start();
});

// Корректная обработка сигналов (для остановки контейнера)
function shutdown(sig) {
  console.log(`[server] Получен ${sig}, завершаем работу…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
