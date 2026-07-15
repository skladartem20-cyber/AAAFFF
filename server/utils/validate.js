'use strict';

/**
 * Нормализация номера телефона: оставляем только цифры,
 * приводим к формату с ведущим '+', если число длинное (10+ цифр).
 */
function normalizePhone(raw) {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D+/g, '');
  if (digits.length === 0) return '';
  // 7XXXXXXXXXX / 8XXXXXXXXXX → +7XXXXXXXXXX
  if (digits.length === 11 && (digits[0] === '7' || digits[0] === '8')) {
    return '+7' + digits.slice(1);
  }
  if (digits.length === 10) {
    return '+7' + digits;
  }
  return '+' + digits;
}

function isValidPhone(raw) {
  const d = (raw || '').replace(/\D+/g, '');
  return d.length >= 10 && d.length <= 15;
}

function sanitizeString(s, maxLen = 200) {
  if (typeof s !== 'string') return '';
  return s.trim().slice(0, maxLen);
}

function isValidNickname(nick) {
  if (typeof nick !== 'string') return false;
  const t = nick.trim();
  return t.length >= 2 && t.length <= 40;
}

module.exports = {
  normalizePhone,
  isValidPhone,
  sanitizeString,
  isValidNickname,
};
