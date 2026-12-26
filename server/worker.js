import { LANDING_HTML } from './landing.js';

const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const MAX_STATE_BYTES = 900 * 1024;

// ---------------------------------------------------------------------------
// API gateway (OpenAI-compatible) constants
// ---------------------------------------------------------------------------
const GW_VERSION = '1.1.0';
const GW_KEY_PREFIX = 'sk-703070-';
const GW_MAX_ACTIVE_KEYS = 10;
const GW_DEFAULT_HOURLY_LIMIT = 60;
const GW_DEFAULT_DAILY_LIMIT = 500;
const GW_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

const ALLOWED_ORIGINS = new Set([
  'https://ai.703070.xyz',
  'https://ujujkm337.github.io',
  'http://localhost:4176',
  'http://127.0.0.1:4176',
]);

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://ai.703070.xyz';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, request, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
      ...extra,
    },
  });
}

function error(message, status, request, code) {
  return json({ error: message, ...(code ? { code } : {}) }, status, request);
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bytesToBase64(arr).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hashPassword(password, saltB64) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltB64),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function validateUsername(raw) {
  const username = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
    return { ok: false, message: 'Логин: от 3 до 24 символов, только латинские буквы, цифры и _.' };
  }
  return { ok: true, username, key: username.toLowerCase() };
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 6) {
    return { ok: false, message: 'Пароль должен быть не короче 6 символов.' };
  }
  if (password.length > 128) {
    return { ok: false, message: 'Пароль слишком длинный (максимум 128 символов).' };
  }
  return { ok: true };
}

async function readJson(request) {
  try {
    const data = await request.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

async function createSession(env, username) {
  const token = randomToken(32);
  await env.KV.put(
    `session:${token}`,
    JSON.stringify({ username, createdAt: Date.now() }),
    { expirationTtl: SESSION_TTL }
  );
  return token;
}

async function getAuth(request, env) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;
  const raw = await env.KV.get(`session:${token}`);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    if (!session || !session.username) return null;
    return { username: session.username, token };
  } catch {
    return null;
  }
}

async function handleRegister(request, env) {
  const body = await readJson(request);
  if (!body) return error('Некорректный JSON в запросе.', 400, request);

  const u = validateUsername(body.username);
  if (!u.ok) return error(u.message, 400, request);
  const p = validatePassword(body.password);
  if (!p.ok) return error(p.message, 400, request);

  const existing = await env.KV.get(`user:${u.key}`);
  if (existing) return error('Пользователь с таким логином уже существует.', 409, request);

  const salt = bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await hashPassword(body.password, salt);
  const userRecord = {
    username: u.username,
    salt,
    hash,
    createdAt: Date.now(),
  };
  await env.KV.put(`user:${u.key}`, JSON.stringify(userRecord));

  const token = await createSession(env, u.key);
  return json({ ok: true, token, user: { username: u.username } }, 201, request);
}

async function handleLogin(request, env) {
  const body = await readJson(request);
  if (!body) return error('Некорректный JSON в запросе.', 400, request);

  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) return error('Введи логин и пароль.', 400, request);

  const raw = await env.KV.get(`user:${username.toLowerCase()}`);
  if (!raw) return error('Неверный логин или пароль.', 401, request);

  let userRecord;
  try {
    userRecord = JSON.parse(raw);
  } catch {
    return error('Ошибка данных пользователя.', 500, request);
  }
  const hash = await hashPassword(password, userRecord.salt);
  if (!safeEqual(hash, userRecord.hash)) {
    return error('Неверный логин или пароль.', 401, request);
  }

  const token = await createSession(env, username.toLowerCase());
  return json({ ok: true, token, user: { username: userRecord.username } }, 200, request);
}

async function handleLogout(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return json({ ok: true }, 200, request);
  await env.KV.delete(`session:${auth.token}`);
  return json({ ok: true }, 200, request);
}

async function handleMe(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);
  const raw = await env.KV.get(`user:${auth.username}`);
  let username = auth.username;
  if (raw) {
    try {
      username = JSON.parse(raw).username || auth.username;
    } catch {
      // keep key
    }
  }
  return json({ ok: true, user: { username } }, 200, request);
}


function decodeEntities(value) {
  return String(value || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

function stripHtml(value) {
  return decodeEntities(
    String(value || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function extractRssTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!m) return '';
  return decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim());
}

const SEARCH_STOP_WORDS = new Set([
  'вот','в','во','на','по','про','о','об','а','и','но','или','это','этот','эта','эти','этое','такое','такой','такая','его','ее','её','их',
  'в','инете','интернете','сети','глянь','глянь-ка','посмотри','проверь','найди','поищи','загугли','можешь','пожалуйста','мне','скажи',
  'расскажи','объясни','ответь','кратко','одним','словом','прямо','сейчас','что','кто','где','когда','как','сколько','какой','какая',
  'какие','какое','за','такое','пожалуйста','дай','покажи','подскажи','может','ли','у','тебя','есть','информация','поиск'
]);

function cleanSearchQuery(text) {
  const words = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const filtered = words.filter((w) => !SEARCH_STOP_WORDS.has(w.toLowerCase()));
  return filtered.join(' ').trim().slice(0, 180);
}

function buildSearchQuery(lastUserText, prevAssistantText) {
  const raw = String(lastUserText || '').trim();
  let q = cleanSearchQuery(raw);
  const looksDeictic =
    /(это|этот|эта|эти|такое|его|её|ее|их|вот это)/i.test(raw) || q.split(/\s+/).filter(Boolean).length <= 2;
  if ((looksDeictic || !q) && prevAssistantText) {
    const prev = String(prevAssistantText)
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
      .trim();
    const words = prev
      .split(/\s+/)
      .filter((w) => w.length > 2 && !SEARCH_STOP_WORDS.has(w.toLowerCase()))
      .slice(0, 14)
      .join(' ');
    if (words) q = `${q} ${words}`.trim();
  }
  return (q || raw).slice(0, 220);
}

function extractBingNewsRealUrl(link) {
  try {
    const url = new URL(link);
    const real = url.searchParams.get('url');
    if (real) return decodeURIComponent(real);
  } catch {
    // ignore
  }
  return link;
}

async function fetchBingNewsRss(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=RSS&setmkt=ru-RU`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; 703070-voice-chat/1.0; +https://ai.703070.xyz)',
        Accept: 'application/rss+xml, application/xml, text/xml',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.7',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const items = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = itemRe.exec(xml)) && items.length < 5) {
      const block = m[1];
      const title = stripHtml(extractRssTag(block, 'title'));
      const rawLink = extractRssTag(block, 'link');
      const link = extractBingNewsRealUrl(rawLink);
      const description = stripHtml(extractRssTag(block, 'description'));
      const pubDate = extractRssTag(block, 'pubDate');
      if (!title || !/^https?:\/\//i.test(link)) continue;
      let snippet = description || title;
      if (pubDate) snippet = `${snippet} · ${pubDate}`;
      items.push({ title, url: link, snippet: snippet.slice(0, 420) });
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWikipedia(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const lang = /[\u0400-\u04FF]/.test(query) ? 'ru' : 'en';
  try {
    const url =
      `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search` +
      `&gsrsearch=${encodeURIComponent(query)}&gsrlimit=3&prop=extracts|info&inprop=url` +
      `&exintro=1&explaintext=1&exlimit=3&format=json&utf8=1`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; 703070-voice-chat/1.0; +https://ai.703070.xyz)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
    pages.sort((a, b) => (a.index || 0) - (b.index || 0));
    const items = [];
    for (const page of pages) {
      if (!page || !page.title) continue;
      const title = page.title;
      const fullurl =
        page.fullurl ||
        `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
      let snippet = String(page.extract || '').replace(/\s+/g, ' ').trim();
      if (!snippet) snippet = `Статья в Википедии: ${title}`;
      items.push({ title, url: fullurl, snippet: snippet.slice(0, 520) });
      if (items.length >= 3) break;
    }
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSearxng(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url = `https://searxng.world/search?q=${encodeURIComponent(query)}&format=json&language=ru-RU`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; 703070-voice-chat/1.0; +https://ai.703070.xyz)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const results = Array.isArray(data && data.results) ? data.results : [];
    return results
      .map((item) => ({
        title: stripHtml(item.title || ''),
        url: typeof item.url === 'string' ? item.url : '',
        snippet: stripHtml(item.content || '').slice(0, 520),
      }))
      .filter((item) => item.title && /^https?:\/\//i.test(item.url))
      .slice(0, 6);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchWeb(query) {
  const [searxResult, newsResult, wikiResult] = await Promise.allSettled([
    fetchSearxng(query),
    fetchBingNewsRss(query),
    fetchWikipedia(query),
  ]);
  const searx = searxResult.status === 'fulfilled' ? searxResult.value : [];
  const news = newsResult.status === 'fulfilled' ? newsResult.value : [];
  const wiki = wikiResult.status === 'fulfilled' ? wikiResult.value : [];
  const merged = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || !item.url || seen.has(item.url)) return;
    seen.add(item.url);
    merged.push(item);
  };
  searx.forEach(push);
  const maxLen = Math.max(news.length, wiki.length);
  for (let i = 0; i < maxLen && merged.length < 6; i += 1) {
    if (news[i]) push(news[i]);
    if (wiki[i]) push(wiki[i]);
  }
  return merged.slice(0, 6);
}

async function handleChat(request, env) {
  const body = await readJson(request);
  if (!body) return error('Некорректный JSON в запросе.', 400, request);

  if (!Array.isArray(body.messages)) {
    return error('Поле messages должно быть массивом.', 400, request);
  }
  if (body.messages.length === 0 || body.messages.length > 40) {
    return error('Слишком много сообщений в запросе (максимум 40).', 400, request);
  }

  const messages = [];
  let totalChars = 0;
  for (const m of body.messages) {
    if (!m || typeof m !== 'object') return error('Некорректное сообщение.', 400, request);
    if (!['system', 'user', 'assistant'].includes(m.role)) {
      return error('Недопустимая роль сообщения.', 400, request);
    }
    if (typeof m.content !== 'string') return error('Текст сообщения должен быть строкой.', 400, request);
    const content = m.content.slice(0, 8000);
    totalChars += content.length;
    if (totalChars > 40000) return error('Слишком длинная история сообщений (максимум ~40 000 символов).', 400, request);
    messages.push({ role: m.role, content, attachments: Array.isArray(m.attachments) ? m.attachments.slice(0, 5) : [] });
  }
  if (!messages.some((m) => m.role === 'user')) {
    return error('Нужно хотя бы одно сообщение пользователя.', 400, request);
  }

  if (!env.GEMINI_API_KEY) {
    return error('Серверный ключ Gemini не настроен. Обратись к администратору сайта.', 500, request);
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const hour = Math.floor(Date.now() / 3600000);
  const rateKey = `rate:${ip}:${hour}`;
  let used = 0;
  try {
    const raw = await env.KV.get(rateKey);
    used = raw ? Number(raw) || 0 : 0;
  } catch {
    used = 0;
  }
  if (used >= 60) {
    return error('Слишком много запросов к ИИ. Попробуй через некоторое время.', 429, request);
  }
  try {
    await env.KV.put(rateKey, String(used + 1), { expirationTtl: 3700 });
  } catch {
    // rate limiting is best-effort
  }

  const thinking = Boolean(body.thinking);
  const webSearch = Boolean(body.webSearch);

  let lastUserText = '';
  let prevAssistantText = '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user' && messages[i].content.trim()) {
      lastUserText = messages[i].content.trim();
      for (let j = i - 1; j >= 0; j -= 1) {
        if (messages[j].role === 'assistant' && messages[j].content.trim()) {
          prevAssistantText = messages[j].content.trim();
          break;
        }
      }
      break;
    }
  }

  let sources = [];
  const searchQuery = buildSearchQuery(lastUserText, prevAssistantText);
  if (webSearch && lastUserText) {
    try {
      sources = await searchWeb(searchQuery);
    } catch {
      sources = [];
    }
  }

  const systemMessages = [];
  const contents = [];
  let totalAttachmentData = 0;

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemMessages.push(m.content.trim());
      continue;
    }
    const parts = [];
    if (m.content.trim()) parts.push({ text: m.content });

    if (m.role === 'user' && Array.isArray(m.attachments)) {
      for (const att of m.attachments) {
        if (!att || typeof att !== 'object') continue;
        if (att.kind === 'text' && typeof att.text === 'string' && att.text.trim()) {
          const text = att.text.slice(0, 20000);
          parts.push({ text: `\n\nФайл «${att.name || 'файл'}»:\n${text}` });
        } else if (typeof att.data === 'string' && att.data && typeof att.mimeType === 'string' && att.mimeType) {
          totalAttachmentData += att.data.length;
          if (totalAttachmentData > 14 * 1024 * 1024) {
            return error('Слишком большой объём вложений (максимум ~10 МБ файлов).', 413, request);
          }
          parts.push({ inlineData: { mimeType: att.mimeType, data: att.data } });
        } else if (att.name) {
          parts.push({ text: `\n\n[Прикреплён файл «${att.name}», содержимое недоступно]` });
        }
      }
    }

    if (parts.length === 0) continue;
    contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
  }

  if (contents.length === 0) return error('Пустой запрос.', 400, request);

  const modelName = env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const baseInstruction = [
    `Ты — ИИ-ассистент на сайте ai.703070.xyz (проект 703070.xyz).`,
    `Твоя модель — ${modelName} от Google Gemini. Ты работаешь через серверный прокси сайта 703070.xyz.`,
    `Если пользователь спрашивает, кто ты, какая ты модель или на каком сайте находишься — отвечай именно это: сайт ai.703070.xyz, модель ${modelName} (Google Gemini).`,
    '',
    'Ты умеешь создавать и редактировать файлы, которые пользователь может скачать с сайта: Word (docx), TXT и другие текстовые файлы, таблицы (xlsx), презентации (pptx).',
    'Когда пользователь просит создать файл или изменить ранее созданный тобой файл, СНАЧАЛА напиши короткое сообщение (одно предложение) о том, что именно сейчас сделаешь, например: «Сейчас сделаю презентацию на тему …» или «Готовлю документ Word на тему …».',
    'Затем верни полный файл в одном блоке кода с языком file:<формат> в таком формате:',
    '```file:docx',
    'filename: Название.docx',
    '---',
    '...содержимое файла...',
    '```',
    'Поддерживаемые форматы: docx, txt, md, csv, json, html, xlsx, pptx (и другие текстовые форматы).',
    'Для docx используй простой текст с Markdown-разметкой: # заголовок, ## подзаголовок, - пункт списка, обычные абзацы.',
    'Для xlsx верни CSV-таблицу (значения через запятую, первая строка — заголовки столбцов).',
    'Для pptx верни слайды, разделённые строкой ---; в каждом слайде первая строка # Заголовок слайда, далее пункты через "- ".',
    'Для txt/md/csv/json/html верни обычное содержимое файла.',
    'При редактировании файла верни ВЕСЬ обновлённый файл целиком в таком же блоке с тем же filename.',
    'Никогда не отказывайся создавать файл и не говори, что не можешь этого сделать — просто верни блок file:<формат> с содержимым.',
    'Не выводи содержимое файла обычным текстом или обычным блоком кода (```txt, ```html и т.п.) — только через блок ```file:<формат> с filename и содержимым.',
  ].join('\n');

  let systemText = baseInstruction;
  if (systemMessages.length) systemText += '\n\n' + systemMessages.join('\n\n');
  if (webSearch) {
    if (sources.length > 0) {
      const context = sources
        .map((item, i) => `[${i + 1}] ${item.title}\nURL: ${item.url}\n${item.snippet}`)
        .join('\n\n');
      systemText +=
        `\n\nУ ТЕБЯ ЕСТЬ ДОСТУП К ИНТЕРНЕТУ через встроенный поиск сайта. Никогда не говори, что не можешь выходить в интернет или не имеешь доступа к сети — это не так.\n` +
        `Результаты поиска в интернете по запросу «${searchQuery}»:\n${context}\n\n` +
        'Используй эти результаты как актуальные данные, если они относятся к вопросу. Можешь ссылаться на источники по номерам [1], [2] и т.д. Если результатов недостаточно, скажи, что именно нашлось, и дай полезный ответ.';
    } else {
      const manualUrl = `https://www.bing.com/search?q=${encodeURIComponent(searchQuery)}`;
      systemText +=
        `\n\nПоиск в интернете был выполнен по запросу «${searchQuery}», но не дал результатов. ` +
        'Никогда не говори, что у тебя нет доступа к интернету — доступ есть. Скажи, что поиск по этому запросу ничего не нашёл, и предложи открыть результаты вручную: ' +
        manualUrl;
    }
  }

  const model = modelName;
  const nativeBody = {
    contents,
    generationConfig: {
      thinkingConfig: thinking
        ? { includeThoughts: true, thinkingLevel: 'high' }
        : { thinkingLevel: 'low' },
    },
  };
  if (systemText.trim()) {
    nativeBody.systemInstruction = { parts: [{ text: systemText.trim() }] };
  }

  const endpoint = thinking
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;

  let resp;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.GEMINI_API_KEY,
      },
      body: JSON.stringify(nativeBody),
    });
  } catch (err) {
    return error('Не удалось связаться с Gemini API.', 502, request);
  }

  if (!resp.ok) {
    let data = null;
    try {
      const rawText = await resp.text();
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }
    const detail = extractErrorMessage(data);
    if (resp.status === 401 || resp.status === 403) {
      return error(`Серверный ключ Gemini отклонён (${resp.status}).${detail ? ` ${detail}` : ''}`, 502, request);
    }
    if (resp.status === 429) {
      return error(`Лимит Gemini исчерпан (429).${detail ? ` ${detail}` : ''} Попробуй позже.`, 429, request);
    }
    return error(`Gemini API вернул ошибку ${resp.status}.${detail ? ` ${detail}` : ''}`, 502, request);
  }

  const encoder = new TextEncoder();
  const enc = (obj) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);

  if (thinking) {
    let data = null;
    try {
      const rawText = await resp.text();
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }
    const cand = data && data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    let think = '';
    let content = '';
    for (const part of parts) {
      if (!part || typeof part.text !== 'string') continue;
      if (part.thought === true) think += part.text;
      else content += part.text;
    }
    content = content.trim();
    if (!content) return error('Gemini вернул пустой ответ.', 502, request);
    let out = '';
    if (sources.length > 0) out += `data: ${JSON.stringify({ type: 'sources', sources })}\n\n`;
    if (think.trim()) out += `data: ${JSON.stringify({ type: 'thinking', delta: think.trim() })}\n\n`;
    out += `data: ${JSON.stringify({ type: 'content', delta: content })}\n\n`;
    out += 'data: [DONE]\n\n';
    return new Response(out, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        ...corsHeaders(request),
      },
    });
  }

  const upstreamType = (resp.headers.get('content-type') || '').toLowerCase();

  if (!upstreamType.includes('text/event-stream') || !resp.body) {
    let data = null;
    try {
      const rawText = await resp.text();
      data = rawText ? JSON.parse(rawText) : null;
    } catch {
      data = null;
    }
    const cand = data && data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    let out = '';
    if (sources.length > 0) out += `data: ${JSON.stringify({ type: 'sources', sources })}\n\n`;
    let content = '';
    let think = '';
    for (const part of parts) {
      if (typeof part.text !== 'string') continue;
      if (part.thought === true) think += part.text;
      else content += part.text;
    }
    if (think) out += `data: ${JSON.stringify({ type: 'thinking', delta: think })}\n\n`;
    if (content) out += `data: ${JSON.stringify({ type: 'content', delta: content })}\n\n`;
    out += 'data: [DONE]\n\n';
    return new Response(out, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        ...corsHeaders(request),
      },
    });
  }

  const upstreamReader = resp.body.getReader();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        if (sources.length > 0) {
          controller.enqueue(enc({ type: 'sources', sources }));
        }
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await upstreamReader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, idx).replace(/\r$/, '');
            buffer = buffer.slice(idx + 1);
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            let json;
            try {
              json = JSON.parse(payload);
            } catch {
              continue;
            }
            const cand = json.candidates && json.candidates[0];
            const parts = (cand && cand.content && cand.content.parts) || [];
            for (const part of parts) {
              const text = part && part.text;
              if (typeof text !== 'string' || !text) continue;
              if (part.thought === true) {
                controller.enqueue(enc({ type: 'thinking', delta: text }));
              } else {
                controller.enqueue(enc({ type: 'content', delta: text }));
              }
            }
          }
        }
      } catch (err) {
        controller.enqueue(enc({ type: 'error', error: 'Соединение с Gemini прервалось.' }));
      } finally {
        try {
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch {
          // ignore
        }
      }
    },
    cancel() {
      try {
        upstreamReader.cancel();
      } catch {
        // ignore
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      ...corsHeaders(request),
    },
  });
}

function extractErrorMessage(data) {
  if (!data) return '';
  if (typeof data === 'string') return data.slice(0, 200);
  const err = data.error;
  if (typeof err === 'string') return err.slice(0, 200);
  if (err && typeof err === 'object' && typeof err.message === 'string') return err.message.slice(0, 200);
  if (typeof data.message === 'string') return data.message.slice(0, 200);
  return '';
}

async function handleGetState(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);
  const raw = await env.KV.get(`state:${auth.username}`);
  if (!raw) return json({ ok: true, state: null }, 200, request);
  try {
    const state = JSON.parse(raw);
    return json({ ok: true, state }, 200, request);
  } catch {
    return json({ ok: true, state: null }, 200, request);
  }
}

async function handlePutState(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);

  const body = await readJson(request);
  if (!body) return error('Некорректный JSON в запросе.', 400, request);

  const state = {
    settings: body.settings && typeof body.settings === 'object' ? body.settings : {},
    conversations: Array.isArray(body.conversations) ? body.conversations : [],
    activeId: typeof body.activeId === 'string' ? body.activeId : null,
    updatedAt: Date.now(),
  };

  const serialized = JSON.stringify(state);
  if (new TextEncoder().encode(serialized).length > MAX_STATE_BYTES) {
    return error('Слишком большой объём данных для сохранения (максимум ~900 КБ).', 413, request);
  }

  await env.KV.put(`state:${auth.username}`, serialized);
  return json({ ok: true, updatedAt: state.updatedAt }, 200, request);
}

// ===========================================================================
// OpenAI-compatible gateway
// ===========================================================================

function gwCors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, x-api-key, anthropic-version, anthropic-beta, openai-organization, openai-project',
    'Access-Control-Expose-Headers':
      'x-request-id, x-703070-upstream, x-ratelimit-limit-requests, x-ratelimit-remaining-requests',
    'Access-Control-Max-Age': '86400',
  };
}

function gwJson(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...gwCors(),
      ...extra,
    },
  });
}

function gwError(message, status, type = 'invalid_request_error', code = null, extra = {}) {
  const error = { message, type };
  if (code) error.code = code;
  return gwJson({ error }, status, extra);
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      ...gwCors(),
    },
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  let out = '';
  for (const byte of new Uint8Array(digest)) out += byte.toString(16).padStart(2, '0');
  return out;
}

function randomHex(bytes = 6) {
  const arr = crypto.getRandomValues(new Uint8Array(bytes));
  let out = '';
  for (const byte of arr) out += byte.toString(16).padStart(2, '0');
  return out;
}

function keyPrefixOf(secret) {
  return `${secret.slice(0, GW_KEY_PREFIX.length + 4)}…${secret.slice(-4)}`;
}

function gatewayLimits(env) {
  const hourly = Number.parseInt(env.DEFAULT_RATE_LIMIT, 10);
  const daily = Number.parseInt(env.DAILY_REQUEST_LIMIT, 10);
  return {
    hourly: Number.isFinite(hourly) && hourly > 0 ? hourly : GW_DEFAULT_HOURLY_LIMIT,
    daily: Number.isFinite(daily) && daily > 0 ? daily : GW_DEFAULT_DAILY_LIMIT,
  };
}

function upstreamConfig(env) {
  const base = typeof env.UPSTREAM_BASE_URL === 'string' ? env.UPSTREAM_BASE_URL.trim() : '';
  const key = typeof env.UPSTREAM_API_KEY === 'string' ? env.UPSTREAM_API_KEY.trim() : '';
  if (!base || !key) return { configured: false };
  let host = '';
  try {
    host = new URL(base).host;
  } catch {
    return { configured: false, invalidBase: true };
  }
  return { configured: true, base: base.replace(/\/+$/, ''), key, host };
}

function gatewayMode(env) {
  const cfg = upstreamConfig(env);
  if (cfg.configured) return 'upstream-proxy';
  if (env.GEMINI_API_KEY) return 'gemini-fallback';
  return 'unconfigured';
}

function hourStamp(now = Date.now()) {
  return Math.floor(now / 3600000);
}

function dayStamp(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function secondsToNextHour(now = Date.now()) {
  return Math.max(1, Math.ceil((3600000 - (now % 3600000)) / 1000));
}

function secondsToNextDay(now = Date.now()) {
  const ms = 86400000 - (now % 86400000);
  return Math.max(1, Math.ceil(ms / 1000));
}

async function readCounter(env, key) {
  try {
    const raw = await env.KV.get(key);
    return Number.parseInt(raw || '0', 10) || 0;
  } catch {
    return 0;
  }
}

async function usageSnapshot(env, keyId) {
  const hourly = await readCounter(env, `usage:key:${keyId}:h:${hourStamp()}`);
  const daily = await readCounter(env, `usage:key:${keyId}:d:${dayStamp()}`);
  return { hour: hourly, day: daily };
}

async function checkUsage(env, keyId) {
  const limits = gatewayLimits(env);
  const used = await usageSnapshot(env, keyId);
  if (used.hour >= limits.hourly) {
    return {
      ok: false,
      scope: 'hour',
      limit: limits.hourly,
      used: used.hour,
      retryAfter: secondsToNextHour(),
      limits,
    };
  }
  if (used.day >= limits.daily) {
    return {
      ok: false,
      scope: 'day',
      limit: limits.daily,
      used: used.day,
      retryAfter: secondsToNextDay(),
      limits,
    };
  }
  return { ok: true, limits, used };
}

async function commitUsage(env, keyId) {
  const now = Date.now();
  const jobs = [
    [`usage:key:${keyId}:h:${hourStamp(now)}`, 3700],
    [`usage:key:${keyId}:d:${dayStamp(now)}`, 90000],
  ];
  for (const [key, ttl] of jobs) {
    try {
      const used = await readCounter(env, key);
      await env.KV.put(key, String(used + 1), { expirationTtl: ttl });
    } catch {
      // usage accounting is best-effort
    }
  }
}

async function readKeyIndex(env, username) {
  try {
    const raw = await env.KV.get(`keys:${username}`);
    if (!raw) return [];
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.keys)) return data.keys;
    return [];
  } catch {
    return [];
  }
}

async function writeKeyIndex(env, username, keys) {
  await env.KV.put(`keys:${username}`, JSON.stringify({ keys }));
}

function publicKeyView(entry) {
  return {
    id: entry.id,
    name: entry.name,
    prefix: entry.prefix,
    createdAt: entry.createdAt,
    lastUsedAt: entry.lastUsedAt || null,
    revoked: Boolean(entry.revoked),
  };
}

async function handleListKeys(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);

  const index = await readKeyIndex(env, auth.username);
  const limits = gatewayLimits(env);
  const keys = [];
  for (const entry of index) {
    const usage = entry.revoked ? { hour: 0, day: 0 } : await usageSnapshot(env, entry.id);
    keys.push({ ...publicKeyView(entry), usage });
  }
  return json(
    {
      ok: true,
      keys,
      limits,
      mode: gatewayMode(env),
      baseUrl: 'https://api.703070.xyz/v1',
    },
    200,
    request
  );
}

async function handleCreateKey(request, env) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);

  const body = (await readJson(request)) || {};
  let name = typeof body.name === 'string' ? body.name.trim().slice(0, 48) : '';
  if (!name) name = `Ключ ${new Date().toISOString().slice(0, 10)}`;

  const index = await readKeyIndex(env, auth.username);
  const active = index.filter((entry) => !entry.revoked);
  if (active.length >= GW_MAX_ACTIVE_KEYS) {
    return error(
      `Достигнут лимит активных ключей (${GW_MAX_ACTIVE_KEYS}). Отзови один из существующих ключей.`,
      429,
      request
    );
  }

  const secret = GW_KEY_PREFIX + randomToken(32);
  const hash = await sha256Hex(secret);
  const id = `key_${randomHex(6)}`;
  const createdAt = Date.now();
  const entry = {
    id,
    name,
    prefix: keyPrefixOf(secret),
    hash,
    createdAt,
    lastUsedAt: null,
    revoked: false,
  };

  await env.KV.put(
    `apikey:${hash}`,
    JSON.stringify({ username: auth.username, id, name, createdAt, revoked: false })
  );
  index.push(entry);
  await writeKeyIndex(env, auth.username, index);

  return json(
    {
      ok: true,
      key: secret,
      keyInfo: publicKeyView(entry),
      notice: 'Сохрани ключ сейчас: полностью он показывается только один раз.',
    },
    201,
    request
  );
}

async function handleRevokeKey(request, env, id) {
  const auth = await getAuth(request, env);
  if (!auth) return error('Требуется вход.', 401, request);

  const index = await readKeyIndex(env, auth.username);
  const entry = index.find((item) => item.id === id);
  if (!entry) return error('Ключ не найден.', 404, request);

  if (entry.revoked) return json({ ok: true, key: publicKeyView(entry), alreadyRevoked: true }, 200, request);

  if (entry.hash) {
    try {
      const raw = await env.KV.get(`apikey:${entry.hash}`);
      if (raw) {
        const record = JSON.parse(raw);
        record.revoked = true;
        record.revokedAt = Date.now();
        await env.KV.put(`apikey:${entry.hash}`, JSON.stringify(record));
      }
    } catch {
      // keep going: the index flag still blocks auth if the record is unreadable
    }
  }

  entry.revoked = true;
  entry.revokedAt = Date.now();
  await writeKeyIndex(env, auth.username, index);
  return json({ ok: true, key: publicKeyView(entry) }, 200, request);
}

function extractPresentedKey(request) {
  const authz = request.headers.get('Authorization') || '';
  const match = authz.match(/^Bearer\s+(\S+)$/i);
  if (match) return match[1].trim();
  const fromHeader = request.headers.get('x-api-key');
  if (fromHeader && fromHeader.trim()) return fromHeader.trim();
  return '';
}

async function authenticateApiKey(request, env) {
  const presented = extractPresentedKey(request);
  if (!presented) {
    return {
      error: gwError(
        'API-ключ не передан. Добавь заголовок "Authorization: Bearer sk-703070-..." (или x-api-key). Создать ключ: https://api.703070.xyz/#account',
        401,
        'invalid_request_error',
        'missing_api_key'
      ),
    };
  }
  if (!presented.startsWith(GW_KEY_PREFIX)) {
    return {
      error: gwError(
        `Неверный формат ключа. Ожидается ключ вида ${GW_KEY_PREFIX}…, выданный на https://api.703070.xyz/`,
        401,
        'invalid_request_error',
        'invalid_api_key'
      ),
    };
  }

  const hash = await sha256Hex(presented);
  let raw = null;
  try {
    raw = await env.KV.get(`apikey:${hash}`);
  } catch {
    return {
      error: gwError('Хранилище ключей временно недоступно. Попробуй позже.', 503, 'server_error', 'kv_unavailable'),
    };
  }
  if (!raw) {
    return {
      error: gwError(
        'Ключ не найден. Возможно, он был отозван или скопирован с ошибкой.',
        401,
        'invalid_request_error',
        'invalid_api_key'
      ),
    };
  }

  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    return { error: gwError('Повреждённая запись ключа. Создай новый ключ.', 500, 'server_error') };
  }
  if (record.revoked) {
    return {
      error: gwError('Ключ отозван. Создай новый ключ в кабинете.', 401, 'invalid_request_error', 'api_key_revoked'),
    };
  }
  return { record, hash, keyId: record.id, username: record.username };
}

function touchKey(ctx, env, record, hash) {
  const now = Date.now();
  if (record.lastUsedAt && now - record.lastUsedAt < GW_LAST_USED_THROTTLE_MS) return;

  const task = (async () => {
    try {
      const raw = await env.KV.get(`apikey:${hash}`);
      if (!raw) return;
      const fresh = JSON.parse(raw);
      if (fresh.revoked) return;
      fresh.lastUsedAt = now;
      await env.KV.put(`apikey:${hash}`, JSON.stringify(fresh));

      const index = await readKeyIndex(env, fresh.username);
      const position = index.findIndex((item) => item.id === fresh.id);
      if (position >= 0) {
        index[position].lastUsedAt = now;
        await writeKeyIndex(env, fresh.username, index);
      }
    } catch {
      // lastUsedAt is best-effort
    }
  })();

  if (ctx && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(task);
    } catch {
      // ignore
    }
  }
}

function normalizeUpstreamError(raw) {
  if (typeof raw === 'string') return { message: raw.slice(0, 400), type: 'upstream_error' };
  if (raw && typeof raw === 'object') {
    const message =
      typeof raw.message === 'string'
        ? raw.message
        : raw.error && typeof raw.error.message === 'string'
          ? raw.error.message
          : 'Upstream вернул ошибку.';
    return {
      message: String(message).slice(0, 600),
      type: typeof raw.type === 'string' ? raw.type : 'upstream_error',
      ...(raw.code ? { code: raw.code } : {}),
    };
  }
  return { message: 'Upstream вернул ошибку.', type: 'upstream_error' };
}

async function proxyToUpstream(request, env, upstreamPath, extraHeaders = {}, bodyText = null) {
  const cfg = upstreamConfig(env);
  if (!cfg.configured) {
    return gwError(
      'Upstream не настроен: задай секреты UPSTREAM_BASE_URL и UPSTREAM_API_KEY в Worker-е voice-chat-api. Пока они пусты, шлюз работает в режиме встроенного Gemini-адаптера (если задан GEMINI_API_KEY).',
      503,
      'server_error',
      'upstream_not_configured'
    );
  }

  let path = upstreamPath;
  if (cfg.base.endsWith('/v1') && path.startsWith('/v1/')) path = path.slice(3);
  const requestUrl = new URL(request.url);
  const target = cfg.base + path + (requestUrl.search || '');

  const headers = new Headers();
  headers.set('Content-Type', request.headers.get('Content-Type') || 'application/json');
  headers.set('Accept', request.headers.get('Accept') || 'application/json');
  headers.set('Authorization', `Bearer ${cfg.key}`);
  headers.set('x-api-key', cfg.key);
  headers.set('User-Agent', `703070-gateway/${GW_VERSION} (+https://api.703070.xyz)`);
  const anthropicVersion = request.headers.get('anthropic-version');
  if (anthropicVersion) headers.set('anthropic-version', anthropicVersion);
  const anthropicBeta = request.headers.get('anthropic-beta');
  if (anthropicBeta) headers.set('anthropic-beta', anthropicBeta);

  let payload = bodyText;
  if (payload == null && request.method !== 'GET' && request.method !== 'HEAD') {
    try {
      payload = await request.text();
    } catch {
      payload = '';
    }
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: payload == null || payload === '' ? undefined : payload,
      redirect: 'follow',
    });
  } catch (err) {
    console.error('upstream fetch failed', err && err.message);
    return gwError(
      `Не удалось связаться с upstream (${cfg.host}). Проверь UPSTREAM_BASE_URL и доступность провайдера.`,
      502,
      'upstream_error',
      'upstream_unreachable',
      extraHeaders
    );
  }

  const contentType = (upstream.headers.get('Content-Type') || '').toLowerCase();
  const baseHeaders = { ...gwCors(), ...extraHeaders, 'x-703070-upstream': 'proxy' };

  if (contentType.includes('text/event-stream')) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...baseHeaders,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  }

  let text = '';
  try {
    text = await upstream.text();
  } catch {
    text = '';
  }
  if (cfg.key && text.includes(cfg.key)) text = text.split(cfg.key).join('[redacted]');

  if (upstream.ok) {
    return new Response(text, {
      status: upstream.status,
      headers: {
        ...baseHeaders,
        'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (parsed && parsed.error) {
    return gwJson({ error: normalizeUpstreamError(parsed.error) }, upstream.status, baseHeaders);
  }
  const detail = parsed && (parsed.message || parsed.detail) ? String(parsed.message || parsed.detail) : text;
  const message = detail
    ? `Upstream вернул ошибку ${upstream.status}: ${detail.slice(0, 400)}`
    : `Upstream вернул ошибку ${upstream.status}.`;
  return gwError(message, upstream.status >= 400 ? upstream.status : 502, 'upstream_error', 'upstream_error', baseHeaders);
}

// ---- built-in Gemini adapter (used when UPSTREAM_* secrets are not set) ----

function geminiModel(env) {
  return (env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim();
}

function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

function dataUrlToInline(url) {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(String(url || '').trim());
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

async function geminiPartsFromContent(content) {
  if (typeof content === 'string') {
    return content.trim() ? [{ text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  const parts = [];
  for (const raw of content) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.type === 'text' && typeof raw.text === 'string' && raw.text.trim()) {
      parts.push({ text: raw.text });
      continue;
    }
    const url =
      raw.type === 'image_url'
        ? (raw.image_url && (raw.image_url.url || raw.image_url)) || ''
        : raw.type === 'input_image'
          ? raw.image_url || ''
          : '';
    if (typeof url !== 'string' || !url) continue;
    const inline = dataUrlToInline(url);
    if (inline) {
      parts.push({ inlineData: inline });
      continue;
    }
    if (/^https?:\/\//i.test(url)) {
      try {
        const resp = await fetch(url);
        if (resp.ok) {
          const buffer = await resp.arrayBuffer();
          if (buffer.byteLength <= 5 * 1024 * 1024) {
            parts.push({
              inlineData: {
                mimeType: resp.headers.get('Content-Type') || 'image/jpeg',
                data: bytesToBase64(new Uint8Array(buffer)),
              },
            });
          }
        }
      } catch {
        // skip unreachable image
      }
    }
  }
  return parts;
}

async function messagesToGemini(messages) {
  const contents = [];
  const systemParts = [];
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const role = message.role;
    if (role === 'system' || role === 'developer') {
      const text = textFromContent(message.content);
      if (text.trim()) systemParts.push(text.trim());
      continue;
    }
    const parts = await geminiPartsFromContent(message.content);
    if (parts.length === 0) continue;
    const target = role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === target) {
      last.parts.push(...parts);
    } else {
      contents.push({ role: target, parts });
    }
  }
  return { contents, systemInstruction: systemParts.join('\n\n') };
}

function resolveGeminiModel(env, requested) {
  const fallback = geminiModel(env);
  if (typeof requested !== 'string' || !requested.trim()) return fallback;
  const model = requested.trim();
  if (/^gemini-/i.test(model)) return model;
  if (/^(models\/)?gemini/i.test(model)) return model.replace(/^models\//, '');
  return fallback;
}

function geminiFinishReason(candidate) {
  const reason = (candidate && candidate.finishReason) || '';
  if (reason === 'MAX_TOKENS') return 'length';
  if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST') return 'content_filter';
  return 'stop';
}

function geminiUsage(metadata) {
  const prompt = (metadata && metadata.promptTokenCount) || 0;
  const completion = (metadata && metadata.candidatesTokenCount) || 0;
  const total = (metadata && metadata.totalTokenCount) || prompt + completion;
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total };
}

async function geminiChat(request, env, body, extraHeaders) {
  if (!env.GEMINI_API_KEY) {
    return gwError(
      'Upstream не настроен: задай секреты UPSTREAM_BASE_URL и UPSTREAM_API_KEY (или GEMINI_API_KEY для встроенного адаптера) в Worker-е voice-chat-api.',
      503,
      'server_error',
      'upstream_not_configured',
      extraHeaders
    );
  }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || messages.length === 0) {
    return gwError('Поле "messages" обязательно и должно быть непустым массивом.', 400, 'invalid_request_error', 'invalid_messages', extraHeaders);
  }

  const { contents, systemInstruction } = await messagesToGemini(messages);
  if (contents.length === 0) {
    return gwError('Не удалось извлечь текст из messages.', 400, 'invalid_request_error', 'empty_messages', extraHeaders);
  }

  const model = resolveGeminiModel(env, body.model);
  const generationConfig = {};
  const temperature = body.temperature;
  if (typeof temperature === 'number' && temperature >= 0 && temperature <= 2) generationConfig.temperature = temperature;
  const topP = typeof body.top_p === 'number' ? body.top_p : null;
  if (topP !== null && topP >= 0 && topP <= 1) generationConfig.topP = topP;
  const maxTokens = body.max_completion_tokens || body.max_tokens;
  if (Number.isFinite(maxTokens) && maxTokens > 0) generationConfig.maxOutputTokens = Math.min(Math.floor(maxTokens), 8192);
  const stop = body.stop;
  if (typeof stop === 'string' && stop) generationConfig.stopSequences = [stop];
  else if (Array.isArray(stop)) generationConfig.stopSequences = stop.filter((s) => typeof s === 'string').slice(0, 4);

  const nativeBody = { contents };
  if (systemInstruction) nativeBody.systemInstruction = { parts: [{ text: systemInstruction }] };
  if (Object.keys(generationConfig).length > 0) nativeBody.generationConfig = generationConfig;

  const wantsStream = Boolean(body.stream);
  const endpoint =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:` +
    (wantsStream ? 'streamGenerateContent?alt=sse' : 'generateContent');

  let upstream;
  try {
    upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify(nativeBody),
    });
  } catch {
    return gwError('Не удалось связаться с Gemini API.', 502, 'upstream_error', 'upstream_unreachable', extraHeaders);
  }

  if (!upstream.ok) {
    let detail = '';
    try {
      const text = await upstream.text();
      const parsed = text ? JSON.parse(text) : null;
      detail = extractErrorMessage(parsed) || text.slice(0, 200);
    } catch {
      detail = '';
    }
    const status = upstream.status === 429 ? 429 : upstream.status === 401 || upstream.status === 403 ? 502 : 502;
    return gwError(
      `Gemini API вернул ошибку ${upstream.status}.${detail ? ` ${detail}` : ''}`,
      status,
      upstream.status === 429 ? 'rate_limit_error' : 'upstream_error',
      'upstream_error',
      extraHeaders
    );
  }

  const id = `chatcmpl-${randomHex(12)}`;
  const created = Math.floor(Date.now() / 1000);
  const headers = {
    ...gwCors(),
    ...extraHeaders,
    'x-703070-upstream': 'gemini-fallback',
  };

  if (!wantsStream) {
    let data = null;
    try {
      const text = await upstream.text();
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    const candidate = data && data.candidates && data.candidates[0];
    const parts = (candidate && candidate.content && candidate.content.parts) || [];
    let content = '';
    for (const part of parts) {
      if (part && typeof part.text === 'string' && part.thought !== true) content += part.text;
    }
    if (!content.trim()) {
      const reason = (candidate && candidate.finishReason) || '';
      return gwError(
        `Gemini вернул пустой ответ${reason ? ` (finishReason: ${reason})` : ''}.`,
        502,
        'upstream_error',
        'empty_completion',
        extraHeaders
      );
    }
    return gwJson(
      {
        id,
        object: 'chat.completion',
        created,
        model,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: content.trim() },
            finish_reason: geminiFinishReason(candidate),
            logprobs: null,
          },
        ],
        usage: geminiUsage(data && data.usageMetadata),
        system_fingerprint: '703070-gemini-fallback',
      },
      200,
      headers
    );
  }

  const encoder = new TextEncoder();
  const sse = (obj) => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);
  const chunk = (delta, finishReason = null) => ({
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason, logprobs: null }],
    system_fingerprint: '703070-gemini-fallback',
  });

  const reader = upstream.body.getReader();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const push = (payload) => {
        if (closed) return;
        try {
          controller.enqueue(payload);
        } catch {
          closed = true;
        }
      };
      try {
        push(sse(chunk({ role: 'assistant', content: '' })));
        const decoder = new TextDecoder();
        let buffer = '';
        let finishReason = 'stop';
        let usage = null;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIndex;
          while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
            buffer = buffer.slice(newlineIndex + 1);
            if (!line.startsWith('data:')) continue;
            const payloadText = line.slice(5).trim();
            if (!payloadText || payloadText === '[DONE]') continue;
            let parsed;
            try {
              parsed = JSON.parse(payloadText);
            } catch {
              continue;
            }
            if (parsed && parsed.usageMetadata) usage = parsed.usageMetadata;
            const candidate = parsed && parsed.candidates && parsed.candidates[0];
            const parts = (candidate && candidate.content && candidate.content.parts) || [];
            let text = '';
            for (const part of parts) {
              if (part && typeof part.text === 'string' && part.thought !== true) text += part.text;
            }
            if (text) push(sse(chunk({ content: text })));
            if (candidate && candidate.finishReason) finishReason = geminiFinishReason(candidate);
          }
        }
        const finalChunk = chunk({}, finishReason);
        if (usage) finalChunk.usage = geminiUsage(usage);
        push(sse(finalChunk));
        push(encoder.encode('data: [DONE]\n\n'));
      } catch {
        push(encoder.encode(`data: ${JSON.stringify({ error: { message: 'Поток Gemini прервался.', type: 'upstream_error' } })}\n\n`));
        push(encoder.encode('data: [DONE]\n\n'));
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
    cancel() {
      try {
        reader.cancel();
      } catch {
        // ignore
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      ...headers,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}

const GW_STATIC_MODELS = [
  { id: 'gemini-3.1-flash-lite', owned_by: 'google' },
  { id: 'gemini-2.5-flash', owned_by: 'google' },
  { id: 'gemini-2.5-pro', owned_by: 'google' },
];

async function listModels(env) {
  const cfg = upstreamConfig(env);
  const created = Math.floor(Date.now() / 1000);

  if (cfg.configured) {
    try {
      const resp = await fetch(`${cfg.base}${cfg.base.endsWith('/v1') ? '' : '/v1'}/models`, {
        headers: {
          Authorization: `Bearer ${cfg.key}`,
          'x-api-key': cfg.key,
          Accept: 'application/json',
          'User-Agent': `703070-gateway/${GW_VERSION}`,
        },
      });
      if (resp.ok) {
        const data = await resp.json();
        const items = Array.isArray(data && data.data) ? data.data : Array.isArray(data) ? data : [];
        const mapped = items
          .map((item) => ({
            id: item && (item.id || item.name || item.model),
            object: 'model',
            created: (item && item.created) || created,
            owned_by: (item && (item.owned_by || item.owned)) || 'upstream',
          }))
          .filter((item) => item.id);
        if (mapped.length > 0) return { models: mapped, source: 'upstream' };
      }
      return { models: [], source: 'upstream-error', upstreamStatus: resp.status };
    } catch {
      return { models: [], source: 'upstream-unreachable' };
    }
  }

  if (env.GEMINI_API_KEY) {
    try {
      const cached = await env.KV.get('cache:gemini:models');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length) return { models: parsed, source: 'gemini-fallback' };
      }
    } catch {
      // ignore cache errors
    }
    try {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
        headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
      });
      if (resp.ok) {
        const data = await resp.json();
        const items = (Array.isArray(data && data.models) ? data.models : [])
          .filter((model) => {
            const methods = model.supportedGenerationMethods || [];
            return methods.includes('generateContent') && /gemini/i.test(model.name || '');
          })
          .map((model) => ({
            id: String(model.name || '').replace(/^models\//, ''),
            object: 'model',
            created,
            owned_by: 'google',
          }))
          .filter((model) => model.id);
        if (items.length > 0) {
          try {
            await env.KV.put('cache:gemini:models', JSON.stringify(items), { expirationTtl: 3600 });
          } catch {
            // cache is best-effort
          }
          return { models: items, source: 'gemini-fallback' };
        }
      }
    } catch {
      // fall through to static list
    }
    return { models: GW_STATIC_MODELS.map((m) => ({ id: m.id, object: 'model', created, owned_by: m.owned_by })), source: 'gemini-fallback' };
  }

  return { models: [], source: 'unconfigured' };
}

async function handleModels(request, env) {
  const auth = await authenticateApiKey(request, env);
  if (auth.error) return auth.error;

  const result = await listModels(env);
  if (result.models.length === 0) {
    const hint =
      result.source === 'unconfigured'
        ? 'Upstream не настроен: задай секреты UPSTREAM_BASE_URL и UPSTREAM_API_KEY (или GEMINI_API_KEY).'
        : result.source === 'upstream-error'
          ? `Upstream ответил статусом ${result.upstreamStatus} на запрос списка моделей.`
          : 'Не удалось получить список моделей у провайдера.';
    return gwError(hint, 503, 'server_error', 'models_unavailable');
  }
  return gwJson({ object: 'list', data: result.models }, 200, { 'x-703070-upstream': result.source });
}

function gatewayHeaders(env, limits, used, headerUpstream) {
  return {
    'x-ratelimit-limit-requests': String(limits.hourly),
    'x-ratelimit-remaining-requests': String(Math.max(0, limits.hourly - (used.hour + 1))),
    'x-703070-upstream': headerUpstream,
    'x-703070-version': GW_VERSION,
  };
}

async function handleChatCompletions(request, env, ctx) {
  const auth = await authenticateApiKey(request, env);
  if (auth.error) return auth.error;

  const usage = await checkUsage(env, auth.keyId);
  if (!usage.ok) {
    const human = usage.scope === 'hour' ? 'часовой' : 'суточный';
    return gwError(
      `Превышен ${human} лимит запросов для этого ключа: ${usage.limit}. Попробуй снова позже.`,
      429,
      'rate_limit_error',
      'rate_limit_exceeded',
      {
        'Retry-After': String(usage.retryAfter),
        'x-ratelimit-limit-requests': String(usage.limit),
        'x-ratelimit-remaining-requests': '0',
      }
    );
  }

  let bodyText = '';
  try {
    bodyText = await request.text();
  } catch {
    bodyText = '';
  }
  if (!bodyText.trim()) {
    return gwError('Тело запроса пустое: ожидается JSON в формате OpenAI Chat Completions.', 400, 'invalid_request_error', 'empty_body');
  }
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return gwError('Некорректный JSON в теле запроса.', 400, 'invalid_request_error', 'invalid_json');
  }
  if (!body || typeof body !== 'object') {
    return gwError('Тело запроса должно быть JSON-объектом.', 400, 'invalid_request_error', 'invalid_json');
  }

  const mode = gatewayMode(env);
  if (mode === 'unconfigured') {
    return gwError(
      'Шлюз не настроен: администратору нужно задать секреты UPSTREAM_BASE_URL и UPSTREAM_API_KEY (или GEMINI_API_KEY) в Cloudflare Worker voice-chat-api.',
      503,
      'server_error',
      'upstream_not_configured'
    );
  }

  touchKey(ctx, env, auth.record, auth.hash);
  const headers = gatewayHeaders(env, usage.limits, usage.used, mode === 'upstream-proxy' ? 'proxy' : 'gemini-fallback');

  if (ctx && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(commitUsage(env, auth.keyId));
    } catch {
      // ignore
    }
  } else {
    await commitUsage(env, auth.keyId);
  }

  if (mode === 'upstream-proxy') {
    return proxyToUpstream(request, env, '/v1/chat/completions', headers, bodyText);
  }
  return geminiChat(request, env, body, headers);
}

async function handlePassthrough(request, env, ctx, path) {
  const auth = await authenticateApiKey(request, env);
  if (auth.error) return auth.error;

  const mode = gatewayMode(env);
  if (mode !== 'upstream-proxy') {
    return gwError(
      `${path} доступен только в режиме upstream-proxy. Задай секреты UPSTREAM_BASE_URL и UPSTREAM_API_KEY (провайдер, поддерживающий этот API). Сейчас активен режим: ${mode}.`,
      501,
      'server_error',
      'not_implemented'
    );
  }

  const usage = await checkUsage(env, auth.keyId);
  if (!usage.ok) {
    const human = usage.scope === 'hour' ? 'часовой' : 'суточный';
    return gwError(`Превышен ${human} лимит запросов для этого ключа: ${usage.limit}.`, 429, 'rate_limit_error', 'rate_limit_exceeded', {
      'Retry-After': String(usage.retryAfter),
    });
  }

  let bodyText = '';
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    try {
      bodyText = await request.text();
    } catch {
      bodyText = '';
    }
  }

  touchKey(ctx, env, auth.record, auth.hash);
  const headers = gatewayHeaders(env, usage.limits, usage.used, 'proxy');
  if (ctx && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(commitUsage(env, auth.keyId));
    } catch {
      // ignore
    }
  } else {
    await commitUsage(env, auth.keyId);
  }
  return proxyToUpstream(request, env, path, headers, bodyText);
}

async function handleGatewayConfig(request, env) {
  const cfg = upstreamConfig(env);
  let modelIds = [];
  try {
    const result = await listModels(env);
    modelIds = result.models.map((model) => model.id).slice(0, 24);
  } catch {
    modelIds = [];
  }
  return gwJson({
    ok: true,
    service: '703070 API Gateway',
    version: GW_VERSION,
    baseUrl: 'https://api.703070.xyz/v1',
    mode: gatewayMode(env),
    upstream: { configured: cfg.configured, host: cfg.configured ? cfg.host : null },
    limits: gatewayLimits(env),
    models: modelIds,
    requireUpstreamSecrets: !cfg.configured,
  });
}

function buildOpenApi(env) {
  const mode = gatewayMode(env);
  const limits = gatewayLimits(env);
  const errorSchema = {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['message', 'type'],
        properties: {
          message: { type: 'string' },
          type: { type: 'string', examples: ['invalid_request_error', 'rate_limit_error', 'upstream_error'] },
          code: { type: 'string', examples: ['missing_api_key', 'invalid_api_key', 'api_key_revoked', 'rate_limit_exceeded'] },
        },
      },
    },
  };
  const errorResponse = (description) => ({
    description,
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
  });

  return {
    openapi: '3.1.0',
    info: {
      title: '703070 API Gateway',
      version: GW_VERSION,
      description:
        'OpenAI-совместимый шлюз: ключи выдаются на https://api.703070.xyz/, запросы проксируются в upstream-провайдера ' +
        'серверным ключом. Текущий режим: ' +
        mode +
        '. Лимиты на ключ: ' +
        limits.hourly +
        '/час, ' +
        limits.daily +
        '/сутки.',
      contact: { url: 'https://api.703070.xyz/' },
    },
    servers: [{ url: 'https://api.703070.xyz', description: 'production' }],
    security: [{ bearerAuth: [] }],
    tags: [
      { name: 'gateway', description: 'OpenAI-совместимые эндпоинты (ключ sk-703070-…)' },
      { name: 'account', description: 'Аккаунт и управление ключами (сессионный токен)' },
      { name: 'meta', description: 'Служебное' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'sk-703070-…',
          description: 'API-ключ из кабинета. Альтернатива: заголовок x-api-key.',
        },
        sessionAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Сессионный токен из POST /api/login (для управления ключами).',
        },
      },
      schemas: {
        Error: errorSchema,
        ChatMessage: {
          type: 'object',
          required: ['role', 'content'],
          properties: {
            role: { type: 'string', enum: ['system', 'developer', 'user', 'assistant'] },
            content: {
              oneOf: [
                { type: 'string' },
                {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['text', 'image_url'] },
                      text: { type: 'string' },
                      image_url: { type: 'object', properties: { url: { type: 'string', description: 'data: URL или http(s) ссылка' } } },
                    },
                  },
                },
              ],
            },
          },
        },
        ChatCompletionRequest: {
          type: 'object',
          required: ['model', 'messages'],
          properties: {
            model: { type: 'string', examples: ['gemini-3.1-flash-lite'] },
            messages: { type: 'array', items: { $ref: '#/components/schemas/ChatMessage' } },
            stream: { type: 'boolean', default: false, description: 'true → text/event-stream с чанками chat.completion.chunk' },
            temperature: { type: 'number', minimum: 0, maximum: 2 },
            top_p: { type: 'number', minimum: 0, maximum: 1 },
            max_tokens: { type: 'integer', minimum: 1 },
            max_completion_tokens: { type: 'integer', minimum: 1 },
            stop: { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
          },
        },
        ChatCompletion: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            object: { type: 'string', examples: ['chat.completion'] },
            created: { type: 'integer' },
            model: { type: 'string' },
            choices: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer' },
                  message: { type: 'object', properties: { role: { type: 'string' }, content: { type: 'string' } } },
                  finish_reason: { type: 'string', examples: ['stop', 'length', 'content_filter'] },
                },
              },
            },
            usage: {
              type: 'object',
              properties: { prompt_tokens: { type: 'integer' }, completion_tokens: { type: 'integer' }, total_tokens: { type: 'integer' } },
            },
          },
        },
        ApiKey: {
          type: 'object',
          properties: {
            id: { type: 'string', examples: ['key_9f2c41ab77d0'] },
            name: { type: 'string' },
            prefix: { type: 'string', examples: ['sk-703070-AbCd…WXYZ'] },
            createdAt: { type: 'integer', description: 'unix ms' },
            lastUsedAt: { type: ['integer', 'null'], description: 'unix ms' },
            revoked: { type: 'boolean' },
            usage: { type: 'object', properties: { hour: { type: 'integer' }, day: { type: 'integer' } } },
          },
        },
      },
    },
    paths: {
      '/v1/chat/completions': {
        post: {
          tags: ['gateway'],
          summary: 'OpenAI Chat Completions',
          description: 'Проксирует запрос в upstream (серверный ключ подставляется вместо пользовательского). Поддерживает stream: true (SSE passthrough).',
          requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatCompletionRequest' } } } },
          responses: {
            200: {
              description: 'Ответ модели (JSON или text/event-stream при stream: true)',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatCompletion' } } },
            },
            400: errorResponse('Некорректный запрос'),
            401: errorResponse('Нет ключа / неверный / отозванный ключ'),
            429: errorResponse('Превышен лимит запросов'),
            502: errorResponse('Ошибка upstream'),
            503: errorResponse('Upstream не настроен'),
          },
        },
      },
      '/v1/models': {
        get: {
          tags: ['gateway'],
          summary: 'Список моделей',
          responses: {
            200: {
              description: 'Список моделей в формате OpenAI',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      object: { type: 'string', examples: ['list'] },
                      data: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: { id: { type: 'string' }, object: { type: 'string' }, created: { type: 'integer' }, owned_by: { type: 'string' } },
                        },
                      },
                    },
                  },
                },
              },
            },
            401: errorResponse('Нет/неверный ключ'),
            503: errorResponse('Список моделей недоступен'),
          },
        },
      },
      '/v1/responses': {
        post: {
          tags: ['gateway'],
          summary: 'Passthrough к upstream Responses API',
          description: 'Работает только в режиме upstream-proxy (заданы UPSTREAM_BASE_URL/UPSTREAM_API_KEY). Иначе 501.',
          responses: { 200: { description: 'Ответ upstream' }, 501: errorResponse('Режим не поддерживает этот API') },
        },
      },
      '/v1/messages': {
        post: {
          tags: ['gateway'],
          summary: 'Passthrough к upstream Messages API (Anthropic-формат)',
          description: 'Работает только в режиме upstream-proxy. Иначе 501.',
          responses: { 200: { description: 'Ответ upstream' }, 501: errorResponse('Режим не поддерживает этот API') },
        },
      },
      '/api/register': {
        post: {
          tags: ['account'],
          security: [],
          summary: 'Регистрация',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['username', 'password'], properties: { username: { type: 'string' }, password: { type: 'string' } } },
              },
            },
          },
          responses: {
            201: { description: 'Создан, возвращает session token' },
            409: errorResponse('Логин занят'),
          },
        },
      },
      '/api/login': {
        post: {
          tags: ['account'],
          security: [],
          summary: 'Вход',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { type: 'object', required: ['username', 'password'], properties: { username: { type: 'string' }, password: { type: 'string' } } },
              },
            },
          },
          responses: { 200: { description: 'Session token' }, 401: errorResponse('Неверный логин или пароль') },
        },
      },
      '/api/logout': { post: { tags: ['account'], summary: 'Выход', responses: { 200: { description: 'ok' } } } },
      '/api/me': { get: { tags: ['account'], summary: 'Текущий пользователь', responses: { 200: { description: 'ok' }, 401: errorResponse('Требуется вход') } } },
      '/api/keys': {
        get: {
          tags: ['account'],
          summary: 'Список ключей пользователя',
          responses: {
            200: {
              description: 'Ключи без секретов + лимиты',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      ok: { type: 'boolean' },
                      keys: { type: 'array', items: { $ref: '#/components/schemas/ApiKey' } },
                      limits: { type: 'object', properties: { hourly: { type: 'integer' }, daily: { type: 'integer' } } },
                      mode: { type: 'string' },
                    },
                  },
                },
              },
            },
            401: errorResponse('Требуется вход'),
          },
        },
        post: {
          tags: ['account'],
          summary: 'Создать ключ',
          description: 'Секрет возвращается один раз в поле key; в KV хранится только SHA-256 хеш.',
          requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } },
          responses: {
            201: { description: 'Ключ создан' },
            401: errorResponse('Требуется вход'),
            429: errorResponse('Достигнут лимит активных ключей'),
          },
        },
      },
      '/api/keys/{id}/revoke': {
        post: {
          tags: ['account'],
          summary: 'Отозвать ключ',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Ключ отозван' }, 404: errorResponse('Ключ не найден') },
        },
      },
      '/api/config': {
        get: {
          tags: ['meta'],
          security: [],
          summary: 'Публичная конфигурация шлюза',
          description: 'Режим (upstream-proxy / gemini-fallback / unconfigured), лимиты, список моделей. Секретов не содержит.',
          responses: { 200: { description: 'ok' } },
        },
      },
      '/api/health': {
        get: {
          tags: ['meta'],
          security: [],
          summary: 'Статус сервиса',
          responses: { 200: { description: 'ok' } },
        },
      },
    },
  };
}

// ===========================================================================
// 703070-agent: device-code login for the terminal CLI, agent gateway key,
// /agent page and one-line installers. Additive only: no existing routes,
// handlers or KV keys are changed (agent keys live under agent:* prefixes).
// ===========================================================================
const AGENT_DEVICE_TTL_SECONDS = 600;
const AGENT_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days, matches sessions
const AGENT_INSTALL_SH_B64 = "IyEvYmluL3NoCiMgNzAzMDcwIGFnZW50IGluc3RhbGxlciBmb3IgTGludXggLyBtYWNPUwojICAgY3VybCAtZnNTTCBodHRwczovL2FwaS43MDMwNzAueHl6L2FnZW50L2luc3RhbGwuc2ggfCBzaApzZXQgLWV1CgpBUFA9IjcwMzA3MCIKUkVMRUFTRV9CQVNFPSIke0FHRU5UX1JFTEVBU0VfQkFTRV9VUkw6LWh0dHBzOi8vZ2l0aHViLmNvbS91anVqa20zMzcvNzAzMDcwLWFnZW50L3JlbGVhc2VzL2xhdGVzdC9kb3dubG9hZH0iCklOU1RBTExfRElSPSIke0FHRU5UX0lOU1RBTExfRElSOi0kSE9NRS8ubG9jYWwvYmlufSIKCmZhaWwoKSB7IGVjaG8gImVycm9yOiAkKiIgPiYyOyBleGl0IDE7IH0KCmNvbW1hbmQgLXYgY3VybCA+L2Rldi9udWxsIDI+JjEgfHwgZmFpbCAiY3VybCBpcyByZXF1aXJlZCIKY29tbWFuZCAtdiB1bmFtZSA+L2Rldi9udWxsIDI+JjEgfHwgZmFpbCAidW5hbWUgaXMgcmVxdWlyZWQiCgpPU19SQVc9JCh1bmFtZSAtcyB8IHRyICdbOnVwcGVyOl0nICdbOmxvd2VyOl0nKQpBUkNIX1JBVz0kKHVuYW1lIC1tKQoKY2FzZSAiJE9TX1JBVyIgaW4KICBsaW51eCopICAgT1M9ImxpbnV4IiA7OwogIGRhcndpbiopICBPUz0iZGFyd2luIiA7OwogICopIGZhaWwgInVuc3VwcG9ydGVkIE9TOiAkT1NfUkFXICh1c2UgaW5zdGFsbC5wczEgb24gV2luZG93cykiIDs7CmVzYWMKCmNhc2UgIiRBUkNIX1JBVyIgaW4KICB4ODZfNjR8YW1kNjQpIEFSQ0g9ImFtZDY0IiA7OwogIGFhcmNoNjR8YXJtNjQpIEFSQ0g9ImFybTY0IiA7OwogICopIGZhaWwgInVuc3VwcG9ydGVkIGFyY2hpdGVjdHVyZTogJEFSQ0hfUkFXIiA7Owplc2FjCgpCSU5fTkFNRT0iJHtBUFB9XyR7T1N9XyR7QVJDSH0iCgpUTVBESVJfSU5TVEFMTD0kKG1rdGVtcCAtZCkKdHJhcCAncm0gLXJmICIkVE1QRElSX0lOU1RBTEwiJyBFWElUIElOVCBURVJNCgpET1dOTE9BRF9VUkw9IiRSRUxFQVNFX0JBU0UvJEJJTl9OQU1FIgpDSEVDS1NVTVNfVVJMPSIkUkVMRUFTRV9CQVNFL2NoZWNrc3Vtcy50eHQiCgpCSU5fVE1QPSIkVE1QRElSX0lOU1RBTEwvJEFQUCIKZWNobyAiRG93bmxvYWRpbmcgJERPV05MT0FEX1VSTCAuLi4iCmlmIFsgLW4gIiR7QUdFTlRfQklOQVJZX1VSTDotfSIgXTsgdGhlbgogIERPV05MT0FEX1VSTD0iJEFHRU5UX0JJTkFSWV9VUkwiCiAgZWNobyAiRG93bmxvYWRpbmcgJERPV05MT0FEX1VSTCAuLi4iCmZpCmN1cmwgLWZzU0wgIiRET1dOTE9BRF9VUkwiIC1vICIkQklOX1RNUCIKY2htb2QgK3ggIiRCSU5fVE1QIgoKRVhQRUNURURfU0hBPSIiCmlmIGN1cmwgLWZzU0wgIiRDSEVDS1NVTVNfVVJMIiAtbyAiJFRNUERJUl9JTlNUQUxML2NoZWNrc3Vtcy50eHQiIDI+L2Rldi9udWxsOyB0aGVuCiAgRVhQRUNURURfU0hBPSQoYXdrIC12IGI9IiRCSU5fTkFNRSIgJyQyPT1iIHx8ICQyPT0iKiIgYiB7cHJpbnQgJDE7IGV4aXR9JyAiJFRNUERJUl9JTlNUQUxML2NoZWNrc3Vtcy50eHQiIHx8IHRydWUpCmZpCgppZiBbIC1uICIke0VYUEVDVEVEX1NIQTotfSIgXSAmJiBbICIkRVhQRUNURURfU0hBIiAhPSAibnVsbCIgXTsgdGhlbgogIGlmIGNvbW1hbmQgLXYgc2hhMjU2c3VtID4vZGV2L251bGwgMj4mMTsgdGhlbgogICAgQUNUVUFMX1NIQT0kKHNoYTI1NnN1bSAiJEJJTl9UTVAiIHwgYXdrICd7cHJpbnQgJDF9JykKICBlbGlmIGNvbW1hbmQgLXYgc2hhc3VtID4vZGV2L251bGwgMj4mMTsgdGhlbgogICAgQUNUVUFMX1NIQT0kKHNoYXN1bSAtYSAyNTYgIiRCSU5fVE1QIiB8IGF3ayAne3ByaW50ICQxfScpCiAgZWxzZQogICAgZWNobyAid2FybmluZzogbm8gc2hhMjU2c3VtL3NoYXN1bSBmb3VuZCwgc2tpcHBpbmcgY2hlY2tzdW0gdmVyaWZpY2F0aW9uIiA+JjIKICAgIEFDVFVBTF9TSEE9IiRFWFBFQ1RFRF9TSEEiCiAgZmkKICBbICIkQUNUVUFMX1NIQSIgPSAiJEVYUEVDVEVEX1NIQSIgXSB8fCBmYWlsICJjaGVja3N1bSBtaXNtYXRjaCAoZ290ICRBQ1RVQUxfU0hBLCB3YW50ICRFWFBFQ1RFRF9TSEEpIgogIGVjaG8gIkNoZWNrc3VtIE9LIgpmaQoKbWtkaXIgLXAgIiRJTlNUQUxMX0RJUiIKbXYgIiRCSU5fVE1QIiAiJElOU1RBTExfRElSLyRBUFAiCmxuIC1zZiAiJElOU1RBTExfRElSLyRBUFAiICIkSU5TVEFMTF9ESVIvYWdlbnQiCmNobW9kICt4ICIkSU5TVEFMTF9ESVIvJEFQUCIKZWNobyAiSW5zdGFsbGVkOiAkSU5TVEFMTF9ESVIvJEFQUCIKCiMgUEFUSDogYXBwZW5kIHRvIGEgc2hlbGwgcmMgZmlsZSBpZiB0aGUgaW5zdGFsbCBkaXIgaXMgbm90IGFscmVhZHkgb24gUEFUSC4KY2FzZSAiOiRQQVRIOiIgaW4KICAqIjokSU5TVEFMTF9ESVI6IiopIDs7CiAgKikKICAgIFRBUkdFVF9SQz0iIgogICAgIyBac2ggaWYgdGhhdCdzIHRoZSB1c2VyJ3Mgc2hlbGwgb3IgcmMgZXhpc3RzOyBvdGhlcndpc2UgLnByb2ZpbGUuCiAgICBpZiBbIC1uICIke1pTSF9WRVJTSU9OOi19IiBdIHx8IFsgLWYgIiRIT01FLy56c2hyYyIgXTsgdGhlbgogICAgICBUQVJHRVRfUkM9IiRIT01FLy56c2hyYyIKICAgIGVsc2UKICAgICAgVEFSR0VUX1JDPSIkSE9NRS8ucHJvZmlsZSIKICAgIGZpCiAgICBpZiBbIC1mICIkVEFSR0VUX1JDIiBdICYmIGdyZXAgLXEgIiRJTlNUQUxMX0RJUiIgIiRUQVJHRVRfUkMiIDI+L2Rldi9udWxsOyB0aGVuCiAgICAgIDoKICAgIGVsc2UKICAgICAgcHJpbnRmICdcbiMgNzAzMDcwIGFnZW50XG5jYXNlICI6JFBBVEg6IiBpbiAqIjolczoiKikgOzsgKikgZXhwb3J0IFBBVEg9IiVzOiRQQVRIIiA7OyBlc2FjXG4nICIkSU5TVEFMTF9ESVIiICIkSU5TVEFMTF9ESVIiID4+ICIkVEFSR0VUX1JDIgogICAgICBlY2hvICJBZGRlZCAkSU5TVEFMTF9ESVIgdG8gUEFUSCBpbiAkVEFSR0VUX1JDIgogICAgZmkKICAgIGVjaG8gIk5vdGU6IG9wZW4gYSBuZXcgdGVybWluYWwgKG9yIHJ1bjogZXhwb3J0IFBBVEg9XCIkSU5TVEFMTF9ESVI6XCRQQVRIXCIpIHRvIHVzZSB0aGUgY29tbWFuZCBpbW1lZGlhdGVseS4iCiAgICA7Owplc2FjCgppZiAiJElOU1RBTExfRElSLyRBUFAiIHZlcnNpb24gPi9kZXYvbnVsbCAyPiYxOyB0aGVuCiAgIiRJTlNUQUxMX0RJUi8kQVBQIiB2ZXJzaW9uCmVsc2UKICBlY2hvICJ3YXJuaW5nOiBpbnN0YWxsZWQgYmluYXJ5IGRpZCBub3QgcnVuIHRoZSB2ZXJzaW9uIGNoZWNrIiA+JjIKZmkKCmVjaG8gIiIKZWNobyAiRG9uZS4gU3RhcnQgNzAzMDcwIHdpdGg6IgplY2hvICIgICRBUFAiCmVjaG8gIkZpcnN0IHJ1biB3aWxsIGFzayB5b3UgdG8gbG9nIGluIHZpYSB0aGUgYnJvd3NlciAoZGV2aWNlIGNvZGUpLiIK";
const AGENT_INSTALL_PS1_B64 = "IyA3MDMwNzAgYWdlbnQgaW5zdGFsbGVyIGZvciBXaW5kb3dzIChQb3dlclNoZWxsKQojICAgcG93ZXJzaGVsbCAtTm9Qcm9maWxlIC1FeGVjdXRpb25Qb2xpY3kgQnlwYXNzIC1jICJpcm0gaHR0cHM6Ly9hcGkuNzAzMDcwLnh5ei9hZ2VudC9pbnN0YWxsLnBzMSB8IGlleCIKJEVycm9yQWN0aW9uUHJlZmVyZW5jZSA9ICJTdG9wIgoKJEFwcCA9ICI3MDMwNzAiCiRSZXBvQmFzZSA9ICJodHRwczovL2dpdGh1Yi5jb20vdWp1amttMzM3LzcwMzA3MC1hZ2VudC9yZWxlYXNlcy9sYXRlc3QvZG93bmxvYWQiCiRJbnN0YWxsRGlyID0gaWYgKCRlbnY6QUdFTlRfSU5TVEFMTF9ESVIpIHsgJGVudjpBR0VOVF9JTlNUQUxMX0RJUiB9IGVsc2UgeyBKb2luLVBhdGggJGVudjpMT0NBTEFQUERBVEEgIjcwMzA3MFxiaW4iIH0KCiMgQXJjaGl0ZWN0dXJlOiBwcmVmZXIgYW1kNjQgYnVpbGRzOyBhcm02NCBXaW5kb3dzIGlzIHJhcmUgZm9yIHRoaXMgdG9vbC4KJEFyY2ggPSAiYW1kNjQiCmlmICgkZW52OlBST0NFU1NPUl9BUkNISVRFQ1RVUkUgLW1hdGNoICJBUk02NCIpIHsgJEFyY2ggPSAiYW1kNjQiIH0gIyB4NjQgYnVpbGQgcnVucyB1bmRlciBBUk02NCBlbXVsYXRpb247IG5vIG5hdGl2ZSBhcm02NCBXaW5kb3dzIGJ1aWxkCiRCaW5OYW1lID0gIiR7QXBwfV93aW5kb3dzXyR7QXJjaH0uZXhlIgoKJFRtcCA9IEpvaW4tUGF0aCAkZW52OlRFTVAgIjcwMzA3MC1pbnN0YWxsIgpOZXctSXRlbSAtSXRlbVR5cGUgRGlyZWN0b3J5IC1Gb3JjZSAtUGF0aCAkVG1wIHwgT3V0LU51bGwKCnRyeSB7CiAgICBpZiAoJGVudjpBR0VOVF9CSU5BUllfVVJMKSB7CiAgICAgICAgJERvd25sb2FkVXJsID0gJGVudjpBR0VOVF9CSU5BUllfVVJMCiAgICAgICAgJEV4cGVjdGVkU2hhID0gJG51bGwKICAgIH0gZWxzZSB7CiAgICAgICAgJERvd25sb2FkVXJsID0gIiRSZXBvQmFzZS8kQmluTmFtZSIKICAgICAgICAkRXhwZWN0ZWRTaGEgPSAkbnVsbAogICAgICAgIHRyeSB7CiAgICAgICAgICAgICRTdW1zID0gKEludm9rZS1XZWJSZXF1ZXN0IC1VcmkgIiRSZXBvQmFzZS9jaGVja3N1bXMudHh0IiAtVXNlQmFzaWNQYXJzaW5nKS5Db250ZW50IC1zcGxpdCAiYG4iCiAgICAgICAgICAgIGZvcmVhY2ggKCRsaW5lIGluICRTdW1zKSB7CiAgICAgICAgICAgICAgICAkcGFydHMgPSAkbGluZS5UcmltKCkgLXNwbGl0ICdccysnCiAgICAgICAgICAgICAgICBpZiAoJHBhcnRzLkNvdW50IC1nZSAyIC1hbmQgKCRwYXJ0c1sxXS5UcmltU3RhcnQoJyonKSAtZXEgJEJpbk5hbWUpKSB7ICRFeHBlY3RlZFNoYSA9ICRwYXJ0c1swXTsgYnJlYWsgfQogICAgICAgICAgICB9CiAgICAgICAgfSBjYXRjaCB7IFdyaXRlLUhvc3QgIndhcm5pbmc6IGNvdWxkIG5vdCBkb3dubG9hZCBjaGVja3N1bXMudHh0IiB9CiAgICB9CgogICAgTmV3LUl0ZW0gLUl0ZW1UeXBlIERpcmVjdG9yeSAtRm9yY2UgLVBhdGggJEluc3RhbGxEaXIgfCBPdXQtTnVsbAogICAgJERlc3QgPSBKb2luLVBhdGggJEluc3RhbGxEaXIgIiRBcHAuZXhlIgogICAgV3JpdGUtSG9zdCAiRG93bmxvYWRpbmcgJERvd25sb2FkVXJsIC4uLiIKICAgIEludm9rZS1XZWJSZXF1ZXN0IC1VcmkgJERvd25sb2FkVXJsIC1PdXRGaWxlICREZXN0IC1Vc2VCYXNpY1BhcnNpbmcKCiAgICBpZiAoJEV4cGVjdGVkU2hhKSB7CiAgICAgICAgJEFjdHVhbFNoYSA9IChHZXQtRmlsZUhhc2ggLVBhdGggJERlc3QgLUFsZ29yaXRobSBTSEEyNTYpLkhhc2guVG9Mb3dlckludmFyaWFudCgpCiAgICAgICAgaWYgKCRBY3R1YWxTaGEgLW5lICRFeHBlY3RlZFNoYS5Ub0xvd2VySW52YXJpYW50KCkpIHsKICAgICAgICAgICAgUmVtb3ZlLUl0ZW0gJERlc3QgLUZvcmNlIC1FcnJvckFjdGlvbiBTaWxlbnRseUNvbnRpbnVlCiAgICAgICAgICAgIHRocm93ICJDaGVja3N1bSBtaXNtYXRjaCAoZ290ICRBY3R1YWxTaGEsIHdhbnQgJEV4cGVjdGVkU2hhKSIKICAgICAgICB9CiAgICAgICAgV3JpdGUtSG9zdCAiQ2hlY2tzdW0gT0siCiAgICB9CgogICAgIyBBZGQgaW5zdGFsbCBkaXIgdG8gdGhlIHVzZXIgUEFUSCBpZiBtaXNzaW5nLgogICAgJFVzZXJQYXRoID0gW0Vudmlyb25tZW50XTo6R2V0RW52aXJvbm1lbnRWYXJpYWJsZSgiUGF0aCIsICJVc2VyIikKICAgICRQYXJ0cyA9IEAoKQogICAgaWYgKCRVc2VyUGF0aCkgeyAkUGFydHMgPSAkVXNlclBhdGggLXNwbGl0ICI7IiB9CiAgICBpZiAoJFBhcnRzIC1ub3Rjb250YWlucyAkSW5zdGFsbERpcikgewogICAgICAgICROZXdQYXRoID0gKEAoJFBhcnRzKSArICRJbnN0YWxsRGlyKSAtam9pbiAiOyIKICAgICAgICBbRW52aXJvbm1lbnRdOjpTZXRFbnZpcm9ubWVudFZhcmlhYmxlKCJQYXRoIiwgJE5ld1BhdGgsICJVc2VyIikKICAgICAgICBXcml0ZS1Ib3N0ICJBZGRlZCAkSW5zdGFsbERpciB0byB5b3VyIHVzZXIgUEFUSCAob3BlbiBhIG5ldyB0ZXJtaW5hbCB0byBwaWNrIGl0IHVwKS4iCiAgICB9CgogICAgQ29weS1JdGVtIC1QYXRoICREZXN0IC1EZXN0aW5hdGlvbiAoSm9pbi1QYXRoICRJbnN0YWxsRGlyICJhZ2VudC5leGUiKSAtRm9yY2UKICAgICYgJERlc3QgdmVyc2lvbgoKICAgIFdyaXRlLUhvc3QgIiIKICAgIFdyaXRlLUhvc3QgIkRvbmUuIFN0YXJ0IDcwMzA3MCB3aXRoOiIKICAgIFdyaXRlLUhvc3QgIiAgNzAzMDcwIgogICAgV3JpdGUtSG9zdCAiRmlyc3QgcnVuIHdpbGwgYXNrIHlvdSB0byBsb2cgaW4gdmlhIHRoZSBicm93c2VyIChkZXZpY2UgY29kZSkuIgp9CmZpbmFsbHkgewogICAgUmVtb3ZlLUl0ZW0gJFRtcCAtUmVjdXJzZSAtRm9yY2UgLUVycm9yQWN0aW9uIFNpbGVudGx5Q29udGludWUKfQo=";
const AGENT_INSTALL_CMD_B64 = "QGVjaG8gb2ZmDQpyZW0gNzAzMDcwIGFnZW50IGluc3RhbGxlciBzaGltIGZvciBjbWQuZXhlIC0gcnVucyB0aGUgUG93ZXJTaGVsbCBpbnN0YWxsZXIuDQpwb3dlcnNoZWxsIC1Ob1Byb2ZpbGUgLUV4ZWN1dGlvblBvbGljeSBCeXBhc3MgLWMgImlybSBodHRwczovL2FwaS43MDMwNzAueHl6L2FnZW50L2luc3RhbGwucHMxIHwgaWV4Ig0K";

function agentDecodeB64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function agentNormalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function agentDisplayCode(code) {
  const c = agentNormalizeCode(code);
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

function agentMakeCode() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let code = "";
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return agentDisplayCode(code);
}

function agentEscapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

async function agentRateLimited(env, request, bucket, limit) {
  try {
    const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
    const key = `agent:rl:${bucket}:${ip}`;
    const current = Number.parseInt((await env.KV.get(key)) || "0", 10) || 0;
    if (current >= limit) return true;
    await env.KV.put(key, String(current + 1), { expirationTtl: 70 });
    return false;
  } catch {
    return false; // rate limiting is best-effort
  }
}

// Device token first, then the regular cabinet session token.
async function agentAuth(request, env) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) {
    const token = match[1].trim();
    try {
      const raw = await env.KV.get(`agent:token:${token}`);
      if (raw) {
        const rec = JSON.parse(raw);
        if (rec && rec.username) return { username: rec.username, token, device: true };
      }
    } catch {
      // fall through to session auth
    }
  }
  const session = await getAuth(request, env);
  if (session) return { username: session.username, token: session.token, device: false };
  return null;
}

async function agentDisplayUsername(env, username) {
  try {
    const raw = await env.KV.get(`user:${username}`);
    if (raw) {
      const rec = JSON.parse(raw);
      if (rec && rec.username) return rec.username;
    }
  } catch {
    // keep the KV key
  }
  return username;
}

async function agentGetDevice(env, code) {
  const normalized = agentNormalizeCode(code);
  if (!normalized) return null;
  try {
    const raw = await env.KV.get(`agent:device:${normalized}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function agentSaveDevice(env, rec) {
  const remaining = Math.max(60, Math.floor((Number(rec.expiresAt) - Date.now()) / 1000));
  await env.KV.put(`agent:device:${agentNormalizeCode(rec.code)}`, JSON.stringify(rec), {
    expirationTtl: Math.min(remaining, AGENT_DEVICE_TTL_SECONDS),
  });
}

async function handleAgentDeviceStart(request, env) {
  if (await agentRateLimited(env, request, "device-start", 10)) {
    return json({ ok: false, status: "rate_limited", error: "Слишком много попыток входа. Подожди минуту." }, 429, request);
  }
  const body = (await readJson(request)) || {};
  const code = agentMakeCode();
  const now = Date.now();
  const rec = {
    code,
    status: "pending",
    username: null,
    platform: typeof body.platform === "string" ? body.platform.slice(0, 80) : "",
    createdAt: now,
    expiresAt: now + AGENT_DEVICE_TTL_SECONDS * 1000,
    approvedAt: null,
    consumedAt: null,
  };
  await agentSaveDevice(env, rec);
  const origin = new URL(request.url).origin;
  return json(
    {
      ok: true,
      code,
      user_code: code,
      device_code: code,
      verification_url: `${origin}/agent?code=${encodeURIComponent(code)}`,
      verification_uri: `${origin}/agent`,
      expires_in: AGENT_DEVICE_TTL_SECONDS,
      interval: 3,
    },
    200,
    request
  );
}

async function handleAgentDeviceStatus(request, env, code) {
  const rec = await agentGetDevice(env, code);
  if (!rec) return json({ ok: false, status: "expired", error: "Код не найден или истёк." }, 404, request);
  if (Date.now() > Number(rec.expiresAt) && rec.status === "pending") {
    return json({ ok: true, status: "expired", code: agentDisplayCode(rec.code) }, 200, request);
  }
  return json(
    {
      ok: true,
      status: rec.status,
      code: agentDisplayCode(rec.code),
      username: rec.username ? await agentDisplayUsername(env, rec.username) : undefined,
      expires_at: new Date(Number(rec.expiresAt)).toISOString(),
    },
    200,
    request
  );
}

async function handleAgentDeviceApprove(request, env, code) {
  const auth = await getAuth(request, env); // cabinet session only
  if (!auth) return error("Сначала войди в аккаунт на этой странице.", 401, request);
  const rec = await agentGetDevice(env, code);
  if (!rec) return error("Код не найден или истёк. Запусти 703070 login ещё раз.", 404, request);
  if (rec.consumedAt) return error("Этот код уже использован. Запусти 703070 login ещё раз.", 409, request);
  if (rec.status === "approved") {
    return json({ ok: true, status: "approved", user: { username: await agentDisplayUsername(env, rec.username) } }, 200, request);
  }
  if (rec.status !== "pending" || Date.now() > Number(rec.expiresAt)) {
    return error("Код истёк. Запусти 703070 login ещё раз.", 410, request);
  }
  rec.status = "approved";
  rec.username = auth.username;
  rec.approvedAt = Date.now();
  await agentSaveDevice(env, rec);
  return json({ ok: true, status: "approved", user: { username: await agentDisplayUsername(env, auth.username) } }, 200, request);
}

// First poll after approval mints the device token; it is returned exactly once.
async function handleAgentDevicePoll(request, env, code) {
  const rec = await agentGetDevice(env, code);
  if (!rec) return json({ ok: true, status: "expired" }, 200, request);
  if (rec.status === "pending") {
    if (Date.now() > Number(rec.expiresAt)) return json({ ok: true, status: "expired" }, 200, request);
    return json({ ok: true, status: "pending" }, 202, request);
  }
  if (rec.status !== "approved") return json({ ok: true, status: "expired" }, 200, request);
  if (rec.consumedAt) return json({ ok: true, status: "expired", error: "Код уже использован." }, 200, request);

  const token = randomToken(32);
  await env.KV.put(
    `agent:token:${token}`,
    JSON.stringify({ username: rec.username, createdAt: Date.now(), code: agentDisplayCode(rec.code) }),
    { expirationTtl: AGENT_TOKEN_TTL_SECONDS }
  );
  rec.consumedAt = Date.now();
  await agentSaveDevice(env, rec);
  return json(
    {
      ok: true,
      status: "approved",
      token,
      access_token: token,
      token_type: "Bearer",
      user: { username: await agentDisplayUsername(env, rec.username) },
    },
    200,
    request
  );
}

// --- per-codebase key index helpers (replaced in the repo variant) ---
async function agentListKeys(env, username) {
  return readKeyIndex(env, username);
}
async function agentSaveKeys(env, username, keys) {
  return writeKeyIndex(env, username, keys);
}

async function agentEnsureGatewayKey(env, username) {
  const stored = await env.KV.get(`agent:gk:${username}`);
  if (stored) {
    const hash = await sha256Hex(stored);
    try {
      const raw = await env.KV.get(`apikey:${hash}`);
      const rec = raw ? JSON.parse(raw) : null;
      if (rec && !rec.revoked && rec.username === username) return stored;
    } catch {
      // recreate below
    }
    await env.KV.delete(`agent:gk:${username}`);
  }

  const keys = await agentListKeys(env, username);
  const activeCount = keys.filter((k) => !k.revoked).length;
  if (activeCount >= 10) {
    const err = new Error("Достигнут лимит активных ключей (10). Отзови один ключ в кабинете на api.703070.xyz.");
    err.status = 429;
    throw err;
  }
  const rawKey = `sk-703070-${randomToken(32)}`;
  const hash = await sha256Hex(rawKey);
  const meta = {
    id: randomToken(8),
    name: "703070-agent",
    prefix: rawKey.slice(0, 18) + "…",
    hash,
    createdAt: Date.now(),
    lastUsedAt: null,
    revoked: false,
  };
  keys.unshift(meta);
  await agentSaveKeys(env, username, keys);
  await env.KV.put(
    `apikey:${hash}`,
    JSON.stringify({
      username,
      id: meta.id,
      name: meta.name,
      prefix: meta.prefix,
      createdAt: meta.createdAt,
      revoked: false,
    })
  );
  await env.KV.put(`agent:gk:${username}`, rawKey);
  return rawKey;
}

async function handleAgentKey(request, env) {
  const auth = await agentAuth(request, env);
  if (!auth) return error("Требуется вход в аккаунт агента.", 401, request);
  try {
    const key = await agentEnsureGatewayKey(env, auth.username);
    return json({ ok: true, key, api_key: key, name: "703070-agent" }, 200, request);
  } catch (err) {
    return error(String(err?.message || err), err?.status || 500, request);
  }
}

async function handleAgentMe(request, env) {
  const auth = await agentAuth(request, env);
  if (!auth) return error("Требуется вход.", 401, request);
  return json(
    { ok: true, user: { username: await agentDisplayUsername(env, auth.username) }, device: Boolean(auth.device) },
    200,
    request
  );
}

async function handleAgentLogout(request, env) {
  const auth = await agentAuth(request, env);
  if (!auth) return json({ ok: true }, 200, request);
  if (auth.device) {
    await env.KV.delete(`agent:token:${auth.token}`).catch(() => {});
    const stored = await env.KV.get(`agent:gk:${auth.username}`).catch(() => null);
    if (stored) {
      try {
        const hash = await sha256Hex(stored);
        const keys = await agentListKeys(env, auth.username);
        const meta = keys.find((k) => k.hash === hash);
        if (meta && !meta.revoked) {
          meta.revoked = true;
          await agentSaveKeys(env, auth.username, keys);
          const raw = await env.KV.get(`apikey:${hash}`);
          const rec = raw ? JSON.parse(raw) : {};
          rec.revoked = true;
          rec.username = auth.username;
          rec.id = meta.id;
          await env.KV.put(`apikey:${hash}`, JSON.stringify(rec));
        }
      } catch {
        // best-effort revoke
      }
      await env.KV.delete(`agent:gk:${auth.username}`).catch(() => {});
    }
  }
  return json({ ok: true }, 200, request);
}

function agentLandingHtml(code) {
  const shown = agentDisplayCode(code);
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>703070 agent — вход</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;800&family=JetBrains+Mono:wght@500;700&display=swap" rel="stylesheet">
<style>
  :root{--cream:#f6f1e7;--ink:#141310;--red:#e8442a;--line:#141310;--muted:#6d675c}
  *{box-sizing:border-box}
  body{margin:0;background:var(--cream);color:var(--ink);font-family:Manrope,system-ui,sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px}
  .card{width:min(460px,100%);background:#fffdf7;border:2px solid var(--line);box-shadow:8px 8px 0 var(--ink);padding:28px}
  .eyebrow{font-family:"JetBrains Mono",monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--red);font-weight:700}
  h1{margin:8px 0 6px;font-size:30px;line-height:1.1;font-weight:800}
  p{color:var(--muted);line-height:1.5;margin:8px 0}
  .code{font-family:"JetBrains Mono",monospace;font-size:26px;font-weight:700;letter-spacing:.12em;text-align:center;border:2px dashed var(--ink);padding:12px;margin:16px 0;background:var(--cream)}
  label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}
  input{width:100%;padding:12px;border:1.5px solid var(--line);background:#fff;font:inherit;font-size:15px}
  input:focus{outline:3px solid var(--red);outline-offset:1px}
  .tabs{display:flex;gap:0;margin:18px 0 4px;border:1.5px solid var(--line)}
  .tabs button{flex:1;padding:10px;background:#fff;border:0;font:inherit;font-weight:700;cursor:pointer}
  .tabs button.active{background:var(--ink);color:var(--cream)}
  .btn{width:100%;padding:13px;margin-top:18px;background:var(--red);color:#fff;border:2px solid var(--line);font:inherit;font-weight:800;font-size:16px;cursor:pointer;box-shadow:4px 4px 0 var(--ink)}
  .btn:active{transform:translate(2px,2px);box-shadow:2px 2px 0 var(--ink)}
  .btn:disabled{opacity:.55;cursor:wait}
  .err{display:none;margin-top:14px;padding:10px 12px;border:1.5px solid var(--red);color:#a11f0d;background:#fdeee9;font-size:14px}
  .ok{display:none;margin-top:14px;padding:12px;border:2px solid var(--ink);background:#e9f5e3;font-weight:700}
  .hint{font-size:13px;margin-top:16px}
  code{font-family:"JetBrains Mono",monospace;background:var(--cream);padding:1px 5px;border:1px solid #ddd3bd}
</style>
</head>
<body>
<main class="card">
  <div class="eyebrow">703070 · agent</div>
  <h1>Вход в терминальный агент</h1>
  <p>Подтверди код из терминала своим аккаунтом 703070:</p>
  <div class="code" id="shown-code">${agentEscapeHtml(shown || "————-————")}</div>
  <label for="code-input">Код (можно изменить)</label>
  <input id="code-input" type="text" value="${agentEscapeHtml(shown)}" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH">
  <div class="tabs">
    <button type="button" id="tab-login" class="active">Вход</button>
    <button type="button" id="tab-register">Регистрация</button>
  </div>
  <label for="username">Логин</label>
  <input id="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="3-24 символа: a-z, 0-9, _">
  <label for="password">Пароль</label>
  <input id="password" type="password" autocomplete="current-password" placeholder="минимум 6 символов">
  <label for="confirm" id="confirm-wrap" style="display:none">Повтори пароль</label>
  <input id="confirm" type="password" autocomplete="new-password" style="display:none">
  <button class="btn" id="submit" type="button">Войти и подтвердить</button>
  <div class="err" id="error"></div>
  <div class="ok" id="done">Готово — можно возвращаться в терминал, агент войдёт сам.</div>
  <p class="hint">После входа CLI получит токен устройства и ключ шлюза <code>sk-703070-…</code> автоматически. Код действует 10 минут.</p>
</main>
<script>
(function(){
  var token = localStorage.getItem('voicechat.auth.token') || '';
  var mode = 'login';
  function $(id){ return document.getElementById(id); }
  function show(el, v){ el.style.display = v ? '' : 'none'; }
  function fail(msg){ var e=$('error'); e.textContent=msg||''; e.style.display=msg?'block':'none'; }
  async function api(path, opts){
    opts = opts || {};
    var headers = { 'Accept': 'application/json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (token && opts.auth !== false) headers['Authorization'] = 'Bearer ' + token;
    var resp = await fetch(path, { method: opts.method || 'GET', headers: headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    var text = await resp.text();
    var data = null;
    try { data = text ? JSON.parse(text) : null; } catch(e) {}
    if (!resp.ok) {
      var msg = (data && (data.error && (data.error.message || data.error) || data.message)) || ('Ошибка ' + resp.status);
      throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data || {};
  }
  function setMode(m){
    mode = m === 'register' ? 'register' : 'login';
    $('tab-login').classList.toggle('active', mode === 'login');
    $('tab-register').classList.toggle('active', mode === 'register');
    $('confirm-wrap').style.display = mode === 'register' ? '' : 'none';
    $('confirm').style.display = mode === 'register' ? '' : 'none';
    $('submit').textContent = mode === 'register' ? 'Создать аккаунт и подтвердить' : 'Войти и подтвердить';
    fail('');
  }
  async function approve(){
    var code = $('code-input').value.trim().toUpperCase();
    if (!code) throw new Error('Введи код из терминала.');
    await api('/api/agent/device/' + encodeURIComponent(code) + '/approve', { method: 'POST', body: {} });
    $('done').style.display = 'block';
  }
  $('tab-login').addEventListener('click', function(){ setMode('login'); });
  $('tab-register').addEventListener('click', function(){ setMode('register'); });
  $('submit').addEventListener('click', async function(){
    var btn = $('submit');
    try {
      fail('');
      btn.disabled = true;
      if (!token) {
        var username = $('username').value.trim();
        var password = $('password').value;
        if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) throw new Error('Логин: от 3 до 24 символов (a-z, 0-9, _).');
        if (password.length < 6) throw new Error('Пароль минимум 6 символов.');
        if (mode === 'register' && password !== $('confirm').value) throw new Error('Пароли не совпадают.');
        var data = await api(mode === 'register' ? '/api/register' : '/api/login', { method: 'POST', body: { username: username, password: password }, auth: false });
        token = data.token;
        localStorage.setItem('voicechat.auth.token', token);
        $('password').value = '';
        $('confirm').value = '';
      }
      await approve();
    } catch(e) { fail(e.message); }
    finally { btn.disabled = false; }
  });
  (async function init(){
    if (!token) return;
    try {
      await api('/api/me');
      var code = $('code-input').value.trim();
      if (code) await approve();
    } catch(e) {
      token = '';
      localStorage.removeItem('voicechat.auth.token');
    }
  })();
})();
</script>
</body>
</html>`;
}

function agentTextResponse(text, contentType) {
  return new Response(text, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Returns a Response for agent routes, or null to fall through to existing routing.
async function handleAgentRoute(request, env, url, path) {
  const method = request.method;

  if (path === "/agent" && method === "GET") {
    return new Response(agentLandingHtml(url.searchParams.get("code") || ""), {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  }
  if ((path === "/agent/install.sh" || path === "/i") && method === "GET") {
    return agentTextResponse(agentDecodeB64(AGENT_INSTALL_SH_B64), "text/x-shellscript; charset=utf-8");
  }
  if (path === "/agent/install.ps1" && method === "GET") {
    return agentTextResponse(agentDecodeB64(AGENT_INSTALL_PS1_B64), "text/plain; charset=utf-8");
  }
  if (path === "/agent/install.cmd" && method === "GET") {
    return agentTextResponse(agentDecodeB64(AGENT_INSTALL_CMD_B64), "text/plain; charset=utf-8");
  }

  if (path === "/api/agent/device" && method === "POST") return handleAgentDeviceStart(request, env);
  if (path === "/api/agent/device/poll" && method === "POST") {
    const body = (await readJson(request)) || {};
    const code = body.code || body.device_code || body.user_code || "";
    if (!code) return error("Укажи код устройства.", 400, request);
    return handleAgentDevicePoll(request, env, code);
  }
  if (path === "/api/agent/me" && method === "GET") return handleAgentMe(request, env);
  if (path === "/api/agent/logout" && method === "POST") return handleAgentLogout(request, env);
  if (path === "/api/agent/key" && (method === "GET" || method === "POST")) return handleAgentKey(request, env);

  const deviceMatch = path.match(/^\/api\/agent\/device\/([^/]+)(?:\/(poll|approve))?$/);
  if (deviceMatch) {
    let code = deviceMatch[1];
    try { code = decodeURIComponent(code); } catch { /* keep raw */ }
    const action = deviceMatch[2] || "";
    if (method === "GET" && action === "") return handleAgentDeviceStatus(request, env, code);
    if (method === "POST" && action === "approve") return handleAgentDeviceApprove(request, env, code);
    if (method === "POST" && action === "poll") return handleAgentDevicePoll(request, env, code);
    if (method === "POST" && action === "") return handleAgentDevicePoll(request, env, code);
    return error("Method not allowed", 405, request);
  }

  if (path === "/agent" || path.startsWith("/api/agent/")) {
    return error("Method not allowed", 405, request);
  }
  return null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      if (path === '/' || path.startsWith('/v1') || path === '/api/config' || path === '/openapi.json') {
        return new Response(null, { status: 204, headers: gwCors() });
      }
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      if (path === '/' || path === '/docs' || path === '/index.html') {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          return gwError('Method not allowed', 405, 'invalid_request_error', 'method_not_allowed');
        }
        return htmlResponse(LANDING_HTML);
      }

      if (path === '/api/config' && request.method === 'GET') {
        return await handleGatewayConfig(request, env);
      }

      if ((path === '/openapi.json' || path === '/v1/openapi.json') && request.method === 'GET') {
        return gwJson(buildOpenApi(env), 200, { 'Cache-Control': 'public, max-age=300' });
      }

      if (path === '/v1/models' && (request.method === 'GET' || request.method === 'HEAD')) {
        return await handleModels(request, env);
      }

      if (path === '/v1/chat/completions') {
        if (request.method !== 'POST') return gwError('Method not allowed: используй POST.', 405, 'invalid_request_error', 'method_not_allowed');
        return await handleChatCompletions(request, env, ctx);
      }

      if (path === '/v1/responses' || path === '/v1/messages') {
        if (request.method !== 'POST') return gwError('Method not allowed: используй POST.', 405, 'invalid_request_error', 'method_not_allowed');
        return await handlePassthrough(request, env, ctx, path);
      }

      if (path.startsWith('/v1/')) {
        return gwError(`Неизвестный endpoint ${path}. Доступны: /v1/models, /v1/chat/completions, /v1/responses, /v1/messages.`, 404, 'invalid_request_error', 'unknown_endpoint');
      }
    } catch (err) {
      console.error('gateway error', err);
      return gwError('Внутренняя ошибка шлюза. Попробуй позже.', 500, 'server_error', 'internal_error');
    }

    try {
      if (path === '/api/health' && request.method === 'GET') {
        const cfg = upstreamConfig(env);
        return json(
          {
            ok: true,
            service: 'voice-chat-api',
            time: new Date().toISOString(),
            gateway: {
              version: GW_VERSION,
              mode: gatewayMode(env),
              upstreamConfigured: cfg.configured,
              limits: gatewayLimits(env),
              endpoints: ['/v1/models', '/v1/chat/completions', '/v1/responses', '/v1/messages'],
            },
          },
          200,
          request
        );
      }

      const agentResp = await handleAgentRoute(request, env, url, path);
      if (agentResp) return agentResp;

      if (!path.startsWith('/api/')) {
        return error('Not found', 404, request);
      }

      if (path === '/api/register') {
        if (request.method !== 'POST') return error('Method not allowed', 405, request);
        return await handleRegister(request, env);
      }

      if (path === '/api/login') {
        if (request.method !== 'POST') return error('Method not allowed', 405, request);
        return await handleLogin(request, env);
      }

      if (path === '/api/logout') {
        if (request.method !== 'POST') return error('Method not allowed', 405, request);
        return await handleLogout(request, env);
      }

      if (path === '/api/me') {
        if (request.method !== 'GET') return error('Method not allowed', 405, request);
        return await handleMe(request, env);
      }

      if (path === '/api/chat') {
        if (request.method !== 'POST') return error('Method not allowed', 405, request);
        return await handleChat(request, env);
      }

      if (path === '/api/state') {
        if (request.method === 'GET') return await handleGetState(request, env);
        if (request.method === 'PUT') return await handlePutState(request, env);
        return error('Method not allowed', 405, request);
      }

      if (path === '/api/keys') {
        if (request.method === 'GET') return await handleListKeys(request, env);
        if (request.method === 'POST') return await handleCreateKey(request, env);
        return error('Method not allowed', 405, request);
      }

      const keyRoute = path.match(/^\/api\/keys\/([A-Za-z0-9_-]{1,64})(\/revoke)?$/);
      if (keyRoute) {
        const keyId = keyRoute[1];
        const isRevoke = Boolean(keyRoute[2]);
        if (request.method === 'DELETE' || (isRevoke && request.method === 'POST')) {
          return await handleRevokeKey(request, env, keyId);
        }
        return error('Method not allowed', 405, request);
      }

      return error('Not found', 404, request);
    } catch (err) {
      console.error('Worker error', err);
      return error('Внутренняя ошибка сервера. Попробуй позже.', 500, request);
    }
  },
};
