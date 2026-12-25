# Voice Chat — голосовой чат с нейросетью

Статический фронтенд (HTML + CSS + JS) для GitHub Pages + маленький бэкенд на Cloudflare Worker/KV для аккаунтов и облачного сохранения чатов.

Пользователь общается текстом или голосом (Web Speech API, русский язык), прикрепляет фото/файлы и делает снимки камерой, ИИ работает через серверный ключ Gemini (секрет Cloudflare) с потоковым ответом, режимом размышлений, поиском в интернете и созданием файлов, а ответы озвучиваются локально на устройстве через Web Speech API. Вводить свои API-ключи не нужно.

## Файлы

```
index.html      — разметка
styles.css      — стили
app.js          — вся логика: настройки, аккаунт, чаты, LLM, TTS, голосовой ввод
favicon.svg     — иконка
.nojekyll       — отключает Jekyll на GitHub Pages
CNAME           — кастомный домен ai.703070.xyz -> ai.703070.xyz
server/worker.js — бэкенд Cloudflare Worker: аккаунты, чат Gemini + OpenAI-совместимый шлюз (/v1)
server/landing.html — лендинг и кабинет API-шлюза (стиль Paper Swiss), отдаётся с api.703070.xyz/
server/build.mjs — сборка одного модуля dist/worker.js (лендинг инлайнится)
server/dev-server.mjs — локальный запуск Worker на Node с in-memory KV (тесты без Cloudflare)
server/mock-upstream.mjs — мок OpenAI-совместимого upstream для тестов прокси
.github/workflows/deploy.yml — деплой статики в ветку gh-pages
```

## Что умеет

- **Аккаунты:** регистрация и вход по логину/паролю через `https://api.703070.xyz` (Cloudflare Worker + KV). Пароль хранится только как PBKDF2-хеш, сессия — токен в `localStorage` браузера. В аккаунте синхронизируются чаты и настройки; вход/выход и логин находятся в настройках (раздел «Аккаунт»), а не на главном экране.
- **Несколько чатов:** вкладка «Чаты» в боковой панели — новый чат, переключение, удаление; кнопка «Новый чат» также есть в шапке. Заголовок берётся из первого сообщения.
- **ИИ без пользовательских ключей:** запросы идут на наш `POST https://api.703070.xyz/api/chat`, Worker обращается к Gemini (`gemini-3.1-flash-lite`) с серверным секретом `GEMINI_API_KEY`. В браузере ключей и полей для их ввода нет.
- **Настройки в `localStorage`** (`voicechat.settings.v1`) + синхронизация в аккаунт: только System Prompt, голос устройства и автоозвучка.
- **Режимы ИИ:** кнопки «Размышления» (показывает блок рассуждений Gemini) и «Поиск в интернете» (Worker ищет свежие результаты в Bing News RSS + Википедии, передаёт их модели и показывает источники под ответом).
- **Вложения:** «Галерея» (фото), «Файл» (документы/текст/PDF и др.) и «Камера» (снимок через системную камеру). Чтение через `arrayBuffer()`/`text()` с запасным FileReader, определение MIME по расширению (включая HEIC/JPEG/PNG). Текст файлов и изображения уходят в Gemini; лимит 5 файлов, 8 МБ на файл, 10 МБ суммарно.
- **Создание файлов ИИ:** перед file-блоком ИИ пишет короткое сообщение, что создаёт; во время генерации в чате показывается карточка файла со спиннером («Создаю презентацию…»), после завершения — готовая карточка со скачиванием.
 система понимает блоки ` ```file:<тип> `, а также подстраховывается: если ИИ в ответ на просьбу дать файл/документ/TXT/таблицу/презентацию выдал обычный блок кода с языком `txt/docx/xlsx/pptx/...`, он автоматически превращается в карточку файла.
 модель может создавать и редактировать файлы — Word (`.docx`), таблицы Excel (`.xlsx`), презентации (`.pptx`), TXT/MD/CSV/JSON/HTML и др. В ответе появляется карточка файла с кнопкой «Скачать» (PPTX/DOCX/XLSX — стандартные офисные форматы; `.pptx` внутри является OOXML-zip, открывать его нужно в PowerPoint/WPS/Google Slides, а не архиватором); при редактировании ИИ возвращает обновлённый файл целиком.
- **Уведомления:** кнопка «Включить уведомления» в настройках (и запрос разрешения при первой отправке); браузер показывает уведомление, когда ИИ ответил.
- **Markdown:** ответы ИИ рендерятся с заголовками, списками, жирным/курсивом, inline-кодом и блоками кода с подсветкой синтаксиса и кнопкой «Скопировать».
- **Фоновая генерация:** если перейти в другой чат во время ответа, генерация продолжается; при возврате текст уже на месте. Отправка блокируется, пока вложение читается/загружается.
- **Чат:** история хранится в аккаунте на сервере (или в `sessionStorage` для гостя), передаётся в LLM для контекста; кнопка очистки чата; автоозвучка выключена по умолчанию; кнопка «Повторить» на каждом ответе ИИ; аудио кэшируется в памяти на время сессии.
- **Локальная озвучка:** `SpeechSynthesis` браузера, без отправки текста на сторонние TTS-серверы; кнопка «Повторить» работает и для неё.
- **Голосовой ввод:** кнопка микрофона, `SpeechRecognition` с `lang = ru-RU`, промежуточные результаты подставляются в поле ввода. Если браузер не поддерживает Web Speech API, кнопка отключается с подсказкой.
- **Ошибки:** понятные уведомления для 400/401/402/403/404/413/422/429/5xx, таймаута, сети и CORS (с подсказкой про CORS и прокси).

## Настройка перед использованием

1. Открой сайт и заполни настройки слева.
2. **ИИ:** модель `gemini-3.1-flash-lite` уже настроена на сервере, ничего вводить не нужно. Можно поменять только System Prompt.
3. **Озвучка:** локальная (Web Speech API), выбери голос устройства при желании. Автоозвучка выключена по умолчанию — включи «Автоозвучку» в шапке, если нужно.
4. Пиши текстом или нажми микрофон. Ответ ИИ появляется в реальном времени по мере генерации (SSE-стриминг через Worker). Пока ИИ отвечает, кнопка отправки превращается в «Стоп» — ответ можно остановить. Кнопка «Повторить» есть у каждого ответа ИИ.

## Деплой на GitHub Pages

1. Создай на GitHub новый публичный репозиторий (например `voice-chat`).
2. Загрузи в корень репозитория все файлы из этой папки (`index.html`, `styles.css`, `app.js`, `favicon.svg`, `.nojekyll`, при желании `README.md`):
   - через веб-интерфейс GitHub: **Add file → Upload files**, либо
   - через git:
     ```bash
     git init
     git add .
     git commit -m "init voice chat"
     git branch -M main
     git remote add origin https://github.com/<username>/voice-chat.git
     git push -u origin main
     ```
3. В репозитории открой **Settings → Pages**:
   - Source: **Deploy from a branch**
   - Branch: `main`, папка `/ (root)` → **Save**.
4. Через 1–2 минуты сайт будет доступен по адресу `https://<username>.github.io/voice-chat/`.

Сборка не нужна — сайт статический.

## Бэкенд аккаунтов (уже развёрнут)

- Worker: `https://voice-chat-api` (аккаунт Cloudflare), маршрут `api.703070.xyz/*`
- KV namespace binding `KV` (`voice-chat-kv`): пользователи, сессии, состояние чатов/настроек
- Эндпоинты: `POST /api/chat` (Gemini со стримингом SSE), `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`, `GET/PUT /api/state`, `GET /api/health`, а также шлюз `/api/keys`, `/api/config`, `/v1/*` (см. ниже)
- Секреты/переменные Worker: `GEMINI_API_KEY` (secret_text, ключ Gemini) и `GEMINI_MODEL` (plain_text, `gemini-3.1-flash-lite`); в `/api/chat` есть лимит 60 запросов/час на IP
- Исходник Worker — `server/worker.js`. Для передеплоя нужен Cloudflare API-токен с правами Workers Scripts Edit и Workers KV Storage Edit.

## API-шлюз: OpenAI-совместимый endpoint `https://api.703070.xyz/v1`

Тот же Worker `voice-chat-api` (тот же маршрут `api.703070.xyz/*`), но к нему добавлены публичные шлюзовые маршруты. Существующие `/api/chat`, `/api/register`, `/api/login`, `/api/logout`, `/api/me`, `/api/state`, `/api/health` и сайт `ai.703070.xyz` работают как раньше.

**Лендинг, playground и кабинет:** `https://api.703070.xyz/` — документация, интерактивный playground (стриминг прямо в браузере), регистрация/вход, создание и отзыв ключей с расходом по каждому ключу, лимиты, `openapi.json`.

### Как выдать ключ пользователю

1. Открыть `https://api.703070.xyz/`, зарегистрироваться (или войти тем же аккаунтом, что на `ai.703070.xyz`).
2. В кабинете ввести название ключа → «Создать ключ».
3. Ключ `sk-703070-…` показывается **один раз** — его нужно сохранить. В списке потом виден только префикс (`sk-703070-AbCd…WXYZ`).
4. Отзыв — кнопка «отозвать» в кабинете; после отзыва запросы с ключом сразу получают `401 api_key_revoked`.

### Пользовательские эндпоинты (сессия)

| Метод | Путь | Назначение |
| --- | --- | --- |
| `POST` | `/api/register`, `/api/login`, `/api/logout` | аккаунт (PBKDF2, сессия в KV, `Authorization: Bearer <token>`) |
| `GET` | `/api/me` | текущий пользователь |
| `GET` | `/api/keys` | список ключей: `id`, `name`, `prefix`, `createdAt`, `lastUsedAt`, `revoked`, `usage` + `limits` |
| `POST` | `/api/keys` | создать ключ `{"name":"..."}` → секрет возвращается один раз в `key` |
| `POST` | `/api/keys/:id/revoke` (или `DELETE /api/keys/:id`) | отозвать ключ, идемпотентно |
| `GET` | `/api/config` | публичный статус шлюза: режим, лимиты, список моделей |
| `GET` | `/api/health` | здоровье сервиса + блок `gateway` (версия, режим, лимиты) |
| `GET` | `/openapi.json` (и `/v1/openapi.json`) | OpenAPI 3.1 спецификация всех эндпоинтов (Postman/Insomnia/генераторы SDK) |

### Шлюзовые эндпоинты (ключ `sk-703070-…`)

Авторизация: `Authorization: Bearer sk-703070-…` или `x-api-key: sk-703070-…`. CORS открыт (`*`), preflight `OPTIONS` поддержан.

| Метод | Путь | Назначение |
| --- | --- | --- |
| `POST` | `/v1/chat/completions` | OpenAI Chat Completions, `stream: true` → SSE passthrough без буферизации |
| `GET` | `/v1/models` | список моделей (проксируется у провайдера, кэш 1 ч в KV для Gemini-режима) |
| `POST` | `/v1/responses` | passthrough к upstream Responses API (только в режиме upstream-proxy) |
| `POST` | `/v1/messages` | passthrough к upstream Messages API (Anthropic-формат, только upstream-proxy) |

Пример:

```bash
curl https://api.703070.xyz/v1/chat/completions \
  -H "Authorization: Bearer sk-703070-ВАШ_КЛЮЧ" \
  -H "Content-Type: application/json" \
  -d '{"model":"gemini-3.1-flash-lite","messages":[{"role":"user","content":"Привет!"}]}'
```

Совместимо с OpenAI SDK: достаточно поменять `baseURL` на `https://api.703070.xyz/v1`.

### Playground (проверка ключа в браузере)

На `https://api.703070.xyz/#playground`: вставляешь ключ (можно запомнить в браузере), выбираешь модель из `/v1/models`, пишешь сообщение — страница делает настоящий запрос на `/v1/chat/completions`.
Поддержаны оба режима: `stream: true` (текст печатается по мере генерации, видно время до первого токена) и `stream: false` (JSON + usage). Ключ, созданный в кабинете, автоматически подставляется в playground; ошибки 401/429/503 показываются человеческим текстом. Запросы из playground считаются в лимите ключа.

### Машинно-читаемая спецификация

`GET /openapi.json` — OpenAPI 3.1: security-схемы (`bearerAuth` для ключей, `sessionAuth` для кабинета), `ChatCompletionRequest`/`ChatCompletion`, `ApiKey`, коды ошибок. Пример:

```bash
curl -s https://api.703070.xyz/openapi.json | jq '.paths | keys'
# или импортировать в Postman: Import → Link → https://api.703070.xyz/openapi.json
```

### Секреты и переменные Worker

| Имя | Тип | Назначение |
| --- | --- | --- |
| `KV` | kv_namespace | `2f664022f01e45c2897c4774d08cbe30` (`voice-chat-kv`) — пользователи, сессии, ключи, лимиты |
| `GEMINI_API_KEY` | secret_text | серверный ключ Gemini: `/api/chat` на сайте **и** встроенный адаптер шлюза |
| `GEMINI_MODEL` | plain_text | `gemini-3.1-flash-lite` — модель по умолчанию для `/api/chat` и адаптера |
| `UPSTREAM_BASE_URL` | secret_text | **нужно добавить**, если хочешь проксировать в свой OpenAI-совместимый провайдер, например `https://api.openai.com/v1` |
| `UPSTREAM_API_KEY` | secret_text | **нужно добавить**, ключ провайдера (в коде и в git его нет, клиентам он не отдаётся) |
| `DEFAULT_RATE_LIMIT` | plain_text | запросов в час на ключ (по умолчанию `60`) |
| `DAILY_REQUEST_LIMIT` | plain_text | запросов в сутки на ключ (по умолчанию `500`) |

Как задать секреты (значения не попадают в репозиторий и в логи):

```bash
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/voice-chat-api/secrets" \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"UPSTREAM_BASE_URL","text":"https://api.openai.com/v1","type":"secret_text"}'
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/voice-chat-api/secrets" \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"UPSTREAM_API_KEY","text":"sk-...","type":"secret_text"}'
```

### Два режима работы шлюза

- **`upstream-proxy`** — заданы `UPSTREAM_BASE_URL` + `UPSTREAM_API_KEY`: `/v1/*` проксируется в провайдера, пользовательский ключ заменяется серверным, ответ (включая SSE) идёт stream-ом, ключ провайдера вырезается из текстов ошибок. Клиентам менять код не нужно — переключение происходит на сервере.
- **`gemini-fallback`** — upstream-секреты не заданы, но есть `GEMINI_API_KEY`: `/v1/chat/completions` обслуживается встроенным адаптером (OpenAI-формат ⇄ Gemini `generateContent`/`streamGenerateContent`, поддержка system-сообщений, текста, изображений data-URL, `temperature`, `top_p`, `max_tokens`, `stop`, `stream`). `/v1/models` отдаёт реальный список моделей Google (кэш 1 ч). `/v1/responses` и `/v1/messages` отвечают `501` с объяснением.
- **`unconfigured`** — нет ни того, ни другого: `/v1/*` отвечает `503 upstream_not_configured` с понятным текстом.

Текущий режим виден в `GET /api/config`, `GET /api/health` и на лендинге (плашка в шапке и предупреждение в hero).

### Лимиты и ошибки

- Счётчики в KV: `usage:key:<id>:h:<hourStamp>` (TTL 1 ч) и `usage:key:<id>:d:<YYYY-MM-DD>` (TTL ~25 ч). При превышении — `429` с `Retry-After` и `x-ratelimit-*` заголовками.
- `lastUsedAt` ключа обновляется best-effort (не чаще раза в 5 минут) через `ctx.waitUntil`, чтобы не тормозить прокси.
- Ошибки всегда в формате OpenAI: `{"error":{"message":"…","type":"…","code":"…"}}`. Коды: `missing_api_key`, `invalid_api_key`, `api_key_revoked` (401), `rate_limit_exceeded` (429), `upstream_error` (502/5xx upstream), `upstream_not_configured`, `models_unavailable` (503), `unknown_endpoint` (404).

### Хранение ключей в KV

- `apikey:<sha256(ключ)>` → `{username, id, name, createdAt, revoked, lastUsedAt}` — сам ключ нигде не хранится, только SHA-256 хеш (32+ байта случайной энтропии в секрете).
- `keys:<username>` → `{keys:[{id, name, prefix, createdAt, lastUsedAt, revoked, hash}]}` — индекс для кабинета. Наружу `hash` не отдаётся.
- Пользователи/сессии — те же `user:*` / `session:*`, что у voice-chat (один аккаунт на сайте и в шлюзе).

### Сборка и деплой Worker

```bash
node server/build.mjs        # src (worker.js + landing.html) -> dist/worker.js, один ES-модуль
# загрузка скрипта (multipart, main_module=worker.js) + биндинги KV / GEMINI_MODEL / лимиты
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/workers/scripts/voice-chat-api" \
  -H "Authorization: Bearer $CF_API_TOKEN" \
  -F "metadata=@server/metadata.json;type=application/json" \
  -F "worker.js=@dist/worker.js;type=application/javascript+module"
# затем — секреты через /secrets (см. выше). Секреты при перезаливке скрипта сохраняются.
```

Маршрут `api.703070.xyz/* → voice-chat-api` не меняется; `ai.703070.xyz` (GitHub Pages) продолжает работать.

### Локальные тесты без Cloudflare

```bash
node server/build.mjs
node server/dev-server.mjs            # http://localhost:8787, KV в .kv-dev.json
node server/mock-upstream.mjs         # мок прокси-провайдера на :8899
UPSTREAM_BASE_URL=http://127.0.0.1:8899/v1 UPSTREAM_API_KEY=dummy-upstream-key-for-tests \
  PORT=8788 node server/dev-server.mjs   # проверка режима upstream-proxy
```


## Важно про CORS и HTTPS

- Запросы к LLM и TTS идут напрямую из браузера. Провайдер должен разрешать CORS-запросы с твоего домена (у OpenAI-совместимых API и ElevenLabs обычно да; у некоторых других может понадобиться свой CORS-прокси).
- Если провайдер блокирует CORS, сайт покажет ошибку с подсказкой. Универсального обхода на стороне статики нет — нужен endpoint с CORS или прокси.
- Голосовой ввод (Web Speech API) в Chrome/Android обычно работает по HTTPS; на GitHub Pages HTTPS включён по умолчанию.
- Ключи хранятся только в твоём браузере (`localStorage`) и отправляются только на указанные тобой API-адреса.
