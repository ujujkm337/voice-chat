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
    messages.push({ role: m.role, content });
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

  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite';
  const upstreamBody = JSON.stringify({ model, messages, stream: true });

  let resp;
  try {
    resp = await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.GEMINI_API_KEY}`,
      },
      body: upstreamBody,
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

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/event-stream') && resp.body) {
    return new Response(resp.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
        ...corsHeaders(request),
      },
    });
  }

  // Fallback if upstream returned a normal JSON completion
  let data = null;
  try {
    const rawText = await resp.text();
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }
  const choice = data && data.choices && data.choices[0];
  let content = '';
  if (choice && choice.message) {
    if (typeof choice.message.content === 'string') {
      content = choice.message.content;
    } else if (Array.isArray(choice.message.content)) {
      content = choice.message.content
        .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
        .join('');
    }
  }
  content = (content || '').trim();
  if (!content) return error('Gemini вернул пустой ответ.', 502, request);
  return json({ ok: true, content, model }, 200, request);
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
