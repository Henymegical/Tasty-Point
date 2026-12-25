# МЗС на Cloudflare Workers

Cloudflare Worker обслуживает и статические файлы сайта, и все серверные API. Vercel для работы приложения не используется. Supabase остаётся базой данных, авторизацией и хранилищем.

## Cloudflare Worker

Используется существующий Worker с именем `mzs`. Не создавай второй Worker и не меняй имя: оно уже совпадает с `wrangler.jsonc`.

**Build settings:**
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Root directory: пусто
- Build environment: Node.js 22

## Переменные сборки Vite

Vite берёт публичные `SUPABASE_URL` и `SUPABASE_PUBLISHABLE_KEY` из `wrangler.jsonc`; `vite.config.js` использует этот файл как fallback. Поэтому отдельно добавлять эти значения в **Build variables** не обязательно. При необходимости их можно задать там для явного переопределения, но они должны совпадать с `wrangler.jsonc`.

Это публичные значения для браузерной части приложения. Никогда не добавляй в Build variables service-role/secret key или приватный VAPID-ключ.

## Переменные работающего Worker

Публичные runtime-переменные уже описаны в `wrangler.jsonc` и должны совпадать с ними:
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `VAPID_PUBLIC_KEY`
- `VAPID_SUBJECT`

Не добавляй `API_ORIGIN`: новая версия Worker обслуживает API напрямую, без прокси на Vercel. **Не удаляй существующую `API_ORIGIN`, пока старая версия Worker ещё работает:** она нужна текущему legacy Worker для проксирования. После успешного production deployment новой версии проверь, что `API_ORIGIN` больше не используется, и только тогда удали оставшуюся dashboard Variable, если Cloudflare не удалил её автоматически. Не храни `MZS_ADMIN_USER_IDS` обычной переменной — перед переходом перенеси её значение в Secret с тем же именем. Build variables и runtime Variables — разные настройки; наличие runtime-переменных не заменяет настройки Vite Build variables.

## Preview для pull request

Для Worker Preview в `wrangler.jsonc` отдельно объявлены публичные Supabase/VAPID-переменные и привязка `REVERSE_COORDINATOR`. Preview использует отдельное хранилище Durable Object. Cron Trigger в Preview не запускается.

Preview нужен для проверки сборки и интерфейса. Production-секреты туда автоматически не копируются. Не добавляй production service-role key или приватный VAPID-ключ в Preview без необходимости.

## Жёлтое предупреждение о Wrangler configuration

Cloudflare показывает баннер `Update your Wrangler configuration with these changes to keep deployments in sync`, когда runtime Variables, сохранённые через dashboard, отличаются от `wrangler.jsonc`.

Для этого проекта `wrangler.jsonc` — источник истины:
- Старый dashboard `VAPID_PUBLIC_KEY` будет заменён новым публичным ключом из файла во время следующего Wrangler deploy.
- Старый `API_ORIGIN` отсутствует в новой конфигурации и больше не нужен Worker после публикации новой версии; он будет убран при синхронизации конфигурации.
- `SUPABASE_URL` и `SUPABASE_PUBLISHABLE_KEY` будут заданы значениями из файла.
- Зашифрованные Secrets (`SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY`, `MZS_ADMIN_USER_IDS`) сохраняются при обычном Wrangler deploy. Не включай `keep_vars`: это оставило бы старые dashboard Variables поверх новой конфигурации.

Не копируй предложенный Cloudflare snippet вслепую в репозиторий: в нём сейчас есть старые значения. Достаточно держать этот файл и dashboard secrets в согласованном состоянии.

## Секреты работающего Worker

Через **Settings → Variables and Secrets → Add variable → Type: Secret** должны быть настроены:
- `SUPABASE_SERVICE_ROLE_KEY` — существующий Supabase service-role/secret key.
- `VAPID_PRIVATE_KEY` — приватная часть пары, соответствующей `VAPID_PUBLIC_KEY`.
- `MZS_ADMIN_USER_IDS` — UUID администраторов через запятую.

Если `MZS_ADMIN_USER_IDS` уже создан как обычная Variable, удали именно эту Variable и создай Secret с тем же именем и тем же значением. Секретное значение не помещается в GitHub, README, Build variables или чат.

### Новая VAPID-пара

Старый приватный VAPID-ключ из Vercel недоступен, поэтому нужно создать новую пару. Открой сайт МЗС по HTTPS, нажми `F12`, перейди во вкладку Console. Если Chrome предупредит о вставке кода, сначала введи `allow pasting`, затем вставь этот код:

```js
(async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const [publicRaw, privateJwk] = await Promise.all([
    crypto.subtle.exportKey("raw", pair.publicKey),
    crypto.subtle.exportKey("jwk", pair.privateKey)
  ]);
  const toBase64Url = value => btoa(
    String.fromCharCode(...new Uint8Array(value))
  ).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  console.log({
    publicKey: toBase64Url(publicRaw),
    privateKey: privateJwk.d
  });
})();
```

Дальше:
1. Скопировать `privateKey` и сохранить его только в Cloudflare как Secret `VAPID_PRIVATE_KEY`.
2. Передать разработчику только `publicKey` — он не секрет. Заменить им `VAPID_PUBLIC_KEY` в верхнем `vars` и `previews.vars` в `wrangler.jsonc`.
3. После деплоя приложение сравнит старую браузерную подписку с новым публичным ключом и создаст новую при несовпадении. Устройство должно хотя бы один раз открыть приложение онлайн.
4. При автоматическом обновлении подписки Worker удалит из Supabase старую запись устройства по паре «аккаунт + прежний endpoint», затем сохранит новую подписку. Остальные устройства пользователя не затрагиваются.

**Не отправляй privateKey в чат и не добавляй его в GitHub.** Публичный ключ не является секретом.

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

Для Web Push используется Web Crypto-реализация RFC 8291/8292, совместимая с Workers. Node.js-пакет `web-push` не участвует в новой серверной реализации.

Обратное геокодирование использует один SQLite-backed Durable Object. Он кэширует ответы и централизованно сериализует запросы к Nominatim, сохраняя ограничение не чаще одного запроса в секунду на всё приложение. Namespace создаётся Wrangler при первом deploy из миграции `v1`.

Ежедневный keepalive перенесён в Cloudflare Cron Trigger `37 8 * * *` (08:37 UTC). Worker трижды вызывает существующую RPC-функцию `mzs_keepalive`; таблицы и пользовательские данные не меняются.

## Первое production-переключение

1. Проверь Production runtime Variables и Secrets по спискам выше.
2. Проверь, что Build variables содержат `SUPABASE_URL` и `SUPABASE_PUBLISHABLE_KEY`.
3. Убедись, что новая VAPID-пара установлена согласованно: public key в конфигурации, private key в Secret.
4. Запусти deployment `main`. Wrangler создаст Durable Object namespace и привяжет Cron Trigger.
5. На постоянном адресе проверь вход/выход, восстановление пароля, карту, поиск адресов и ресторанов, групповые и личные чаты, подключение Push, получение реального уведомления, админку и загрузку файлов.
6. Проверь логи Worker на ошибки Supabase, Push и Nominatim.
7. Только после успешной проверки отключай Vercel: сначала удали его Cron и проектные настройки, затем можно удалить legacy-директорию `api/` и `lib/serverAdmin.js` / `lib/serverPush.js`. До завершения smoke-теста эти файлы сохраняются для отката.

База Supabase, таблицы, авторизация, Storage, пользовательские группы и посещения не мигрируют и не пересоздаются.

## Диагностика Web Push

При сохранении подписки Worker проверяет пользовательский access token через Supabase Auth: `GET /auth/v1/user`, передавая publishable key в `apikey` и сессию пользователя в `Authorization: Bearer`. Если Auth отклоняет токен, ответ содержит только безопасные диагностические поля (`reason`, HTTP-статус и код ошибки), но никогда не сам токен или ключ.

Клиент один раз обновляет Supabase-сессию и повторяет сохранение подписки после HTTP 401. При отправке сообщения браузер пишет в консоль только агрегированный результат доставки: число отправленных/неудачных уведомлений, пропуски для активных устройств и категорию ошибки. Содержимое push-подписок и приватные ключи в клиентскую консоль не выводятся.
