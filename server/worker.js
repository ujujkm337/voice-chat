const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const MAX_STATE_BYTES = 900 * 1024;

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      if (path === '/api/health' && request.method === 'GET') {
        return json({ ok: true, service: 'voice-chat-api', time: new Date().toISOString() }, 200, request);
      }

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

      return error('Not found', 404, request);
    } catch (err) {
      console.error('Worker error', err);
      return error('Внутренняя ошибка сервера. Попробуй позже.', 500, request);
    }
  },
};
