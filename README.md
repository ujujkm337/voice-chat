# Voice Chat — голосовой чат с нейросетью

Статический сайт (HTML + CSS + JS, без бэкенда и сборки) для GitHub Pages.

Пользователь вводит свои API-ключи, общается текстом или голосом (Web Speech API, русский язык), а ответы ИИ озвучиваются через выбранный TTS-провайдера.

## Файлы

```
index.html      — разметка
styles.css      — стили
app.js          — вся логика: настройки, чат, LLM, TTS, голосовой ввод
favicon.svg     — иконка
.nojekyll       — отключает Jekyll на GitHub Pages
```

## Что умеет

- **Настройки только в `localStorage`** (`voicechat.settings.v1`), в коде нет ключей и адресов API:
  - Base URL, API-ключ, модель и System Prompt для любого OpenAI-совместимого LLM (`/chat/completions`): OpenRouter, DeepSeek, OpenAI и др.;
  - TTS: ElevenLabs, Fish Audio или кастомный OpenAI-совместимый endpoint (`/audio/speech`), API-ключ, Voice ID и опциональная модель TTS.
- **Чат:** история в памяти + `sessionStorage`, передаётся в LLM целиком для контекста; кнопка очистки чата; автоозвучка вкл/выкл; кнопка «Повторить» на каждом ответе ИИ; аудио кэшируется в памяти на время сессии.
- **Локальная озвучка:** `SpeechSynthesis` браузера, без отправки текста на сторонние TTS-серверы; кнопка «Повторить» работает и для неё.
- **Голосовой ввод:** кнопка микрофона, `SpeechRecognition` с `lang = ru-RU`, промежуточные результаты подставляются в поле ввода. Если браузер не поддерживает Web Speech API, кнопка отключается с подсказкой.
- **Ошибки:** понятные уведомления для 400/401/402/403/404/413/422/429/5xx, таймаута, сети и CORS (с подсказкой про CORS и прокси).

## Настройка перед использованием

1. Открой сайт и заполни настройки слева.
2. **LLM:** Base URL (например `https://openrouter.ai/api/v1`), API-ключ, модель (например `openai/gpt-4o-mini`). К Base URL автоматически добавляется `/chat/completions`, если его нет.
3. **TTS:** выбери провайдера, укажи ключ и Voice ID. Для кастомного OpenAI-совместимого TTS укажи Endpoint (например `https://api.openai.com/v1/audio/speech`; если указать только базу, добавится `/audio/speech`).
4. Пиши текстом или нажми микрофон. Ответ ИИ озвучится автоматически, если включена «Автоозвучка»; кнопка «Повторить» есть у каждого ответа.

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

## Важно про CORS и HTTPS

- Запросы к LLM и TTS идут напрямую из браузера. Провайдер должен разрешать CORS-запросы с твоего домена (у OpenAI-совместимых API и ElevenLabs обычно да; у некоторых других может понадобиться свой CORS-прокси).
- Если провайдер блокирует CORS, сайт покажет ошибку с подсказкой. Универсального обхода на стороне статики нет — нужен endpoint с CORS или прокси.
- Голосовой ввод (Web Speech API) в Chrome/Android обычно работает по HTTPS; на GitHub Pages HTTPS включён по умолчанию.
- Ключи хранятся только в твоём браузере (`localStorage`) и отправляются только на указанные тобой API-адреса.
