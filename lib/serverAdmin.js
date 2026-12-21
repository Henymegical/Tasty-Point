import { adminAuthRequest, adminRequest, getAuthenticatedUser, getServerConfig } from './serverPush.js';

const PAGE_SIZE = 1000;
const MAX_ROWS = 20000;

export function adminAccessConfigured() {
  return Boolean(
    String(process.env.MZS_ADMIN_USER_IDS || '').trim() ||
    String(process.env.MZS_ADMIN_EMAILS || '').trim()
  );
}

export function isAdminUser(user) {
  if (!user?.id) return false;
  const ids = String(process.env.MZS_ADMIN_USER_IDS || '')
    .split(',').map(value => value.trim()).filter(Boolean);
  const emails = String(process.env.MZS_ADMIN_EMAILS || '')
    .split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  return ids.includes(user.id) || (user.email && emails.includes(String(user.email).toLowerCase()));
}

export async function requireAdminUser(req) {
  const user = await getAuthenticatedUser(req);
  if (!user) return { error: { status: 401, message: 'Нужно войти в аккаунт.' } };
  if (!adminAccessConfigured()) {
    return { error: { status: 503, message: 'Админ-доступ ещё не настроен.' } };
  }
  if (!isAdminUser(user)) {
    return { error: { status: 403, message: 'Нет доступа к админ-панели.' } };
  }
  if (!getServerConfig().serviceKey) {
    return { error: { status: 503, message: 'На сервере не настроен приватный ключ Supabase.' } };
  }
  return { user };
}

function isMissingTableOrColumn(detail) {
  return /PGRST2\d\d|42P01|42703|does not exist|schema cache|could not find the/i.test(detail || '');
}

export async function readAdminRows(table, select, warnings, fallbackSelects = []) {
  const variants = [select, ...fallbackSelects].filter(Boolean);
  let lastDetail = '';
  for (const projection of variants) {
    const rows = [];
    let failed = false;
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
      const response = await adminRequest(
        table + '?select=' + encodeURIComponent(projection) +
        '&limit=' + PAGE_SIZE + '&offset=' + offset
      );
      if (!response.ok) {
        lastDetail = await response.text().catch(() => '');
        failed = true;
        break;
      }
      const batch = await response.json();
      if (!Array.isArray(batch)) {
        lastDetail = 'Supabase вернул неожиданный формат данных.';
        failed = true;
        break;
      }
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) return rows;
      if (offset + PAGE_SIZE >= MAX_ROWS) {
        warnings.push('Таблица ' + table + ' ограничена первыми ' + MAX_ROWS + ' записями в одном запросе.');
        return rows;
      }
    }
    if (!failed) return rows;
    if (!isMissingTableOrColumn(lastDetail)) {
      throw new Error('Не удалось прочитать таблицу ' + table + ': ' + lastDetail.slice(0, 220));
    }
  }
  warnings.push('Таблица ' + table + ' недоступна или требует более свежую миграцию.');
  return [];
}

export async function readAuthUsers() {
  const users = [];
  for (let page = 1; page <= 100; page += 1) {
    const response = await adminAuthRequest(
      '/auth/v1/admin/users?page=' + page + '&per_page=100'
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error('Не удалось получить список аккаунтов Supabase: ' + detail.slice(0, 220));
    }
    const payload = await response.json();
    const batch = Array.isArray(payload.users) ? payload.users : [];
    users.push(...batch);
    if (batch.length < 100) break;
  }
  return users;
}

export function maskEmail(value) {
  const email = String(value || '');
  const separator = email.lastIndexOf('@');
  if (separator <= 0) return '';
  const name = email.slice(0, separator);
  return name.slice(0, 1) + (name.length > 1 ? '•••' : '••') + email.slice(separator);
}
