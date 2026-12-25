# МЗС на Cloudflare Workers

Cloudflare Worker обслуживает и статические файлы сайта, и все серверные API. Vercel для работы приложения не используется. Supabase остаётся базой данных, авторизацией и хранилищем.

## Cloudflare Worker

Worker должен называться `mzs` (это имя текущего Cloudflare Workers build в GitHub), использовать production-ветку `main` и корень репозитория.

**Build settings:**
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Root directory: пусто
- Build environment: Node.js 22

## Переменные сборки Vite

В **Workers & Pages → mzs-map → Settings → Builds → Build variables** добавь:
- `SUPABASE_URL` — URL существующего проекта Supabase.
- `SUPABASE_PUBLISHABLE_KEY` — его публичный publishable key (или anon key, если проект использует старое имя).

Они используются Vite только для браузерной части. Это публичные значения.

## Переменные работающего Worker

В **Settings → Variables and Secrets → Variables** добавь:
- `SUPABASE_URL` — тот же URL проекта Supabase.
- `SUPABASE_PUBLISHABLE_KEY` — тот же публичный publishable key.
- `VAPID_SUBJECT` — адрес сайта, например `https://your-domain.example`. Если не задан, Worker использует текущий origin сайта.

Публичный `VAPID_PUBLIC_KEY` уже записан в `wrangler.jsonc`; его не нужно дублировать вручную.

## Preview для pull request

Cloudflare Worker Previews используют отдельную конфигурацию: production-переменные и секреты туда автоматически не переносятся. В `wrangler.jsonc` для Preview отдельно объявлены публичный `VAPID_PUBLIC_KEY` и привязка `REVERSE_COORDINATOR`; Cloudflare создаёт для Preview отдельное хранилище Durable Object. Cron Trigger в Preview не запускается.

Preview нужен для проверки сборки и интерфейса. Серверные API, которым нужны Supabase runtime credentials или приватный VAPID-ключ, заработают в Preview только после отдельной настройки соответствующих Preview variables/secrets. Не копируй production service-role key в Preview без необходимости: безопаснее проверять полноценные API после настройки production Worker.

## Секреты работающего Worker

Добавь через тип **Secret**, не через обычные Variables:
- `SUPABASE_SERVICE_ROLE_KEY` — существующий Supabase service-role/secret key.
- `VAPID_PRIVATE_KEY` — приватная часть той же пары, что и `VAPID_PUBLIC_KEY`.
- `MZS_ADMIN_USER_IDS` — ID администраторов через запятую.

Не вставляй эти значения в GitHub, README, Vite Build variables или чат. Публичный и приватный VAPID-ключи обязательно должны относиться к одной паре. Если старый приватный ключ из Vercel недоступен, создай новую пару: private key добавь только как Cloudflare Secret `VAPID_PRIVATE_KEY`, а public key замени в `wrangler.jsonc` в `VAPID_PUBLIC_KEY`. После деплоя приложение при следующем открытии автоматически сравнит текущую браузерную подписку с публичным ключом и пересоздаст её при несовпадении. Каждое устройство должно хотя бы один раз открыть приложение онлайн, чтобы обновить подписку.

## Что делает Worker

| Путь / задача | Назначение |
|---|---|
| `/api/push/public-key` | Публичный VAPID-ключ |
| `/api/push/subscribe` | Сохранение подписки устройства и настроек уведомлений |
| `/api/push/activity` | Обновление активности устройства |
| `/api/push/send` | Отправка push для чатов и истории |
| `/api/admin/access` | Проверка прав администратора |
| `/api/admin/overview` | Сводная статистика админки |
| `/api/places` | Поиск маков через OpenStreetMap |
| `/api/geocode` | Поиск адреса через Photon |
| `/api/reverse` | Обратное геокодирование Photon + Nominatim |

Для Web Push используется Web Crypto-реализация RFC 8291/8292, совместимая с Workers. Node.js-пакет `web-push` больше не участвует в новой серверной реализации.

Обратное геокодирование использует один SQLite-backed Durable Object. Он кэширует ответы и централизованно сериализует запросы к Nominatim, сохраняя ограничение не чаще одного запроса в секунду на всё приложение. Namespace создаётся Wrangler при первом deploy из миграции `v1`.

Ежедневный keepalive перенесён в Cloudflare Cron Trigger `37 8 * * *` (08:37 UTC). Worker трижды вызывает существующую RPC-функцию `mzs_keepalive`; таблицы и данные Supabase не меняются.

## Первое переключение

1. Сначала добавь runtime Variables и Secrets из разделов выше.
2. Убедись, что Vite Build variables заполнены.
3. Запусти deployment ветки `main`. Wrangler создаст Durable Object namespace и привяжет Cron Trigger.
4. На постоянном адресе сайта проверь вход/выход, восстановление пароля, карту, поиск адресов и ресторанов, групповые и личные чаты, подключение Push, получение реального уведомления, админку и загрузку файлов.
5. Проверь логи Worker на ошибки Supabase, Push и Nominatim.
6. Только после успешной проверки отключай Vercel: сначала удали его Cron и проектные настройки, затем можно удалить legacy-директорию `api/` и `lib/serverAdmin.js` / `lib/serverPush.js`. Сейчас эти legacy-файлы оставлены для безопасного отката до завершения проверки.

База Supabase, таблицы, авторизация, Storage, пользовательские группы и push-подписки не мигрируют и не пересоздаются.
