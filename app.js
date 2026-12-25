(() => {
  'use strict'

  const SETTINGS_KEY = 'voicechat.settings.v1'
  const HISTORY_KEY = 'voicechat.history.v1'
  const SETTINGS_VERSION = 2

  const DEFAULT_SETTINGS = {
    settingsVersion: SETTINGS_VERSION,
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
    systemPrompt: '',
    ttsProvider: 'local',
    ttsEndpoint: '',
    ttsApiKey: '',
    ttsVoiceId: '',
    ttsModel: '',
    localVoiceURI: '',
    autoSpeak: false,
  }

  const $ = (id) => document.getElementById(id)

  const els = {
    app: $('app'),
    sidebar: $('sidebar'),
    backdrop: $('backdrop'),
    openSettings: $('open-settings'),
    closeSettings: $('close-settings'),
    welcomeSettings: $('welcome-settings'),
    savedBadge: $('saved-badge'),
    llmBaseUrl: $('llmBaseUrl'),
    llmApiKey: $('llmApiKey'),
    llmModel: $('llmModel'),
    systemPrompt: $('systemPrompt'),
    ttsProvider: $('ttsProvider'),
    ttsEndpointField: $('ttsEndpointField'),
    ttsEndpoint: $('ttsEndpoint'),
    ttsApiKey: $('ttsApiKey'),
    ttsVoiceId: $('ttsVoiceId'),
    ttsModel: $('ttsModel'),
    ttsModelField: $('ttsModelField'),
    voiceHint: $('voice-hint'),
    localVoiceField: $('localVoiceField'),
    localVoice: $('localVoice'),
    localVoiceHint: $('localVoiceHint'),
    ttsKeyField: $('ttsKeyField'),
    ttsVoiceField: $('ttsVoiceField'),
    autoSpeak: $('autoSpeak'),
    clearChat: $('clear-chat'),
    chat: $('chat'),
    welcome: $('welcome'),
    messages: $('messages'),
    composer: $('composer'),
    input: $('input'),
    sendBtn: $('send-btn'),
    micBtn: $('mic-btn'),
    composerNote: $('composer-note'),
    toasts: $('toasts'),
    audio: $('audio-player'),
  }

  const state = {
    settings: loadSettings(),
    messages: loadHistory(),
    isSending: false,
    audioCache: new Map(),
    playingId: null,
    loadingAudioId: null,
    recognition: null,
    isRecording: false,
    recognitionBase: '',
    savedTimer: null,
  }

  class AppError extends Error {
    constructor(message, options = {}) {
      super(message)
      this.name = 'AppError'
      this.kind = options.kind || 'api'
      this.status = options.status || 0
      this.cors = Boolean(options.cors)
    }
  }

  /* ---------------------------- Storage ---------------------------- */

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY)
      if (!raw) return { ...DEFAULT_SETTINGS }
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS }
      const merged = { ...DEFAULT_SETTINGS, ...parsed }
      if (parsed.settingsVersion !== SETTINGS_VERSION) {
        // v2: voice output is disabled by default
        merged.autoSpeak = false
        merged.settingsVersion = SETTINGS_VERSION
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged))
        } catch {
          // ignore
        }
      }
      return merged
    } catch {
      return { ...DEFAULT_SETTINGS }
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings))
    } catch {
      toast('Не удалось сохранить настройки: localStorage недоступен в этом браузере.', 'error')
    }
  }

  function loadHistory() {
    try {
      const raw = sessionStorage.getItem(HISTORY_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      return parsed
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({
          id: String(m.id || makeId()),
          role: m.role,
          content: m.content,
        }))
    } catch {
      return []
    }
  }

  function saveHistory() {
    try {
      sessionStorage.setItem(
        HISTORY_KEY,
        JSON.stringify(
          state.messages.map(({ id, role, content }) => ({ id, role, content }))
        )
      )
    } catch {
      // sessionStorage may be unavailable (private mode) — history still lives in memory
    }
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID()
    }
    return `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }

  /* ---------------------------- Toasts ---------------------------- */

  function toast(message, type = 'info', duration = type === 'error' ? 12000 : 3500) {
    const el = document.createElement('div')
    el.className = `toast ${type}`
    el.setAttribute('role', type === 'error' ? 'alert' : 'status')

    const icon = document.createElement('div')
    icon.className = 'toast-icon'
    icon.textContent = type === 'error' ? '!' : type === 'success' ? '✓' : 'i'

    const body = document.createElement('div')
    body.className = 'toast-body'
    body.textContent = message

    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'toast-close'
    close.setAttribute('aria-label', 'Закрыть уведомление')
    close.textContent = '×'

    const remove = () => {
      el.remove()
    }
    close.addEventListener('click', remove)

    el.appendChild(icon)
    el.appendChild(body)
    el.appendChild(close)
    els.toasts.appendChild(el)

    while (els.toasts.children.length > 5) {
      els.toasts.firstElementChild.remove()
    }

    if (duration > 0) {
      window.setTimeout(remove, duration)
    }
  }

  /* ---------------------------- Settings UI ---------------------------- */

  function fillForm() {
    const s = state.settings
    els.llmBaseUrl.value = s.llmBaseUrl || ''
    els.llmApiKey.value = s.llmApiKey || ''
    els.llmModel.value = s.llmModel || ''
    els.systemPrompt.value = s.systemPrompt || ''
    els.ttsProvider.value = s.ttsProvider || 'local'
    els.ttsEndpoint.value = s.ttsEndpoint || ''
    els.ttsApiKey.value = s.ttsApiKey || ''
    els.ttsVoiceId.value = s.ttsVoiceId || ''
    els.ttsModel.value = s.ttsModel || ''
    populateLocalVoices()
    els.localVoice.value = s.localVoiceURI || ''
    els.autoSpeak.checked = Boolean(s.autoSpeak)
    updateProviderFields()
  }

  function readForm() {
    state.settings = {
      settingsVersion: SETTINGS_VERSION,
      llmBaseUrl: els.llmBaseUrl.value.trim(),
      llmApiKey: els.llmApiKey.value.trim(),
      llmModel: els.llmModel.value.trim(),
      systemPrompt: els.systemPrompt.value,
      ttsProvider: els.ttsProvider.value,
      ttsEndpoint: els.ttsEndpoint.value.trim(),
      ttsApiKey: els.ttsApiKey.value.trim(),
      ttsVoiceId: els.ttsVoiceId.value.trim(),
      ttsModel: els.ttsModel.value.trim(),
      localVoiceURI: els.localVoice.value,
      autoSpeak: els.autoSpeak.checked,
    }
    saveSettings()
  }

  function markSaved() {
    els.savedBadge.textContent = 'Сохранено'
    els.savedBadge.classList.add('saved')
    window.clearTimeout(state.savedTimer)
    state.savedTimer = window.setTimeout(() => {
      els.savedBadge.textContent = 'Сохраняется в этом браузере'
      els.savedBadge.classList.remove('saved')
    }, 1600)
  }

  function onSettingChange() {
    readForm()
    updateProviderFields()
    markSaved()
  }

  function populateLocalVoices() {
    const synth = window.speechSynthesis
    if (!synth) {
      els.localVoice.disabled = true
      els.localVoiceHint.textContent = 'Web Speech API (speechSynthesis) не поддерживается этим браузером.'
      return
    }
    const voices = synth.getVoices()
    const select = els.localVoice
    const current = state.settings.localVoiceURI || select.value || ''
    select.textContent = ''
    const auto = document.createElement('option')
    auto.value = ''
    auto.textContent = 'Автоматически (ru-RU)'
    select.appendChild(auto)

    const sorted = voices.slice().sort((a, b) => {
      const aRu = /^ru([-_]|$)/i.test(a.lang) ? 0 : 1
      const bRu = /^ru([-_]|$)/i.test(b.lang) ? 0 : 1
      if (aRu !== bRu) return aRu - bRu
      return a.name.localeCompare(b.name)
    })
    sorted.forEach((voice) => {
      const opt = document.createElement('option')
      opt.value = voice.voiceURI
      opt.textContent = `${voice.name} — ${voice.lang}${voice.localService ? ' · локальный' : ''}`
      select.appendChild(opt)
    })
    const exists = Array.from(select.options).some((o) => o.value === current)
    select.value = exists ? current : ''
    if (voices.length > 0) {
      els.localVoiceHint.textContent = `Найдено голосов: ${voices.length}. Русский голос выбирается автоматически, если не выбран вручную.`
    } else {
      els.localVoiceHint.textContent = 'Голоса ещё загружаются. Если список пуст — используется системный голос ru-RU.'
    }
  }

  function updateProviderFields() {
    const provider = els.ttsProvider.value
    const isLocal = provider === 'local'
    els.ttsEndpointField.classList.toggle('hidden', provider !== 'custom')
    els.localVoiceField.classList.toggle('hidden', !isLocal)
    els.ttsKeyField.classList.toggle('hidden', isLocal)
    els.ttsVoiceField.classList.toggle('hidden', isLocal)
    els.ttsModelField.classList.toggle('hidden', isLocal)

    if (provider === 'elevenlabs') {
      els.voiceHint.textContent = 'Голос из библиотеки ElevenLabs (voice_id).'
      els.ttsModel.placeholder = 'eleven_multilingual_v2'
    } else if (provider === 'fish') {
      els.voiceHint.textContent = 'reference_id голоса из Fish Audio.'
      els.ttsModel.placeholder = 'speech-1.5 (необязательно)'
    } else if (provider === 'custom') {
      els.voiceHint.textContent = 'Голос, который принимает ваш TTS endpoint (поле voice).'
      els.ttsModel.placeholder = 'tts-1'
    }
  }

  function openSettings() {
    els.app.classList.add('settings-open')
    if (window.matchMedia('(max-width: 960px)').matches) {
      window.setTimeout(() => els.llmBaseUrl.focus(), 260)
    } else {
      els.llmBaseUrl.focus()
    }
  }

  function closeSettings() {
    els.app.classList.remove('settings-open')
  }

  /* ---------------------------- Rendering ---------------------------- */

  function renderMessages() {
    els.messages.textContent = ''

    state.messages.forEach((msg) => {
      const wrap = document.createElement('div')
      wrap.className = `msg ${msg.role}`
      wrap.dataset.id = msg.id

      const role = document.createElement('div')
      role.className = 'msg-role'
      role.textContent = msg.role === 'user' ? 'Вы' : 'ИИ'

      const bubble = document.createElement('div')
      bubble.className = 'bubble'
      bubble.textContent = msg.content

      wrap.appendChild(role)
      wrap.appendChild(bubble)

      if (msg.role === 'assistant') {
        const actions = document.createElement('div')
        actions.className = 'msg-actions'

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'replay-btn'
        btn.dataset.replay = msg.id
        if (state.playingId === msg.id) btn.classList.add('playing')
        if (state.loadingAudioId === msg.id) {
          btn.disabled = true
        }

        const svgNS = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(svgNS, 'svg')
        svg.setAttribute('viewBox', '0 0 24 24')
        svg.setAttribute('width', '14')
        svg.setAttribute('height', '14')
        svg.setAttribute('aria-hidden', 'true')
        const path = document.createElementNS(svgNS, 'path')
        path.setAttribute('d', 'M4 9v6h4l5 4V5L8 9H4Zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4Z')
        path.setAttribute('fill', 'currentColor')
        svg.appendChild(path)

        const label = document.createElement('span')
        label.textContent = state.loadingAudioId === msg.id ? 'Синтез…' : 'Повторить'
        btn.appendChild(svg)
        btn.appendChild(label)

        btn.addEventListener('click', () => {
          speakMessage(msg.id).catch((err) => showError(err, 'tts'))
        })

        actions.appendChild(btn)
        wrap.appendChild(actions)
      }

      els.messages.appendChild(wrap)
    })

    if (state.isSending) {
      const typing = document.createElement('div')
      typing.className = 'msg assistant typing'
      typing.setAttribute('aria-label', 'ИИ печатает')
      const bubble = document.createElement('div')
      bubble.className = 'bubble'
      for (let i = 0; i < 3; i += 1) {
        const dot = document.createElement('span')
        dot.className = 'typing-dot'
        bubble.appendChild(dot)
      }
      typing.appendChild(bubble)
      els.messages.appendChild(typing)
    }

    const empty = state.messages.length === 0 && !state.isSending
    els.welcome.classList.toggle('hidden', !empty)
    els.chat.scrollTop = els.chat.scrollHeight
  }

  function updateReplayButtons() {
    els.messages.querySelectorAll('.replay-btn').forEach((btn) => {
      const id = btn.dataset.replay
      btn.classList.toggle('playing', state.playingId === id)
      const label = btn.querySelector('span')
      if (state.loadingAudioId === id) {
        btn.disabled = true
        if (label) label.textContent = 'Синтез…'
      } else {
        btn.disabled = false
        if (label) label.textContent = state.playingId === id ? 'Играет…' : 'Повторить'
      }
    })
  }

  function updateSendState() {
    els.sendBtn.disabled = state.isSending || els.input.value.trim().length === 0
  }

  function autoResizeInput() {
    els.input.style.height = 'auto'
    els.input.style.height = `${Math.min(els.input.scrollHeight, 160)}px`
  }

  /* ---------------------------- HTTP / errors ---------------------------- */

  function extractApiMessage(data) {
    if (!data) return ''
    if (typeof data === 'string') return data.slice(0, 300)
    if (Array.isArray(data)) {
      return data
        .map((item) => {
          if (typeof item === 'string') return item
          if (item && typeof item === 'object') return item.message || item.msg || item.detail || ''
          return ''
        })
        .filter(Boolean)
        .join('; ')
        .slice(0, 300)
    }
    if (typeof data !== 'object') return ''
    const err = data.error
    if (typeof err === 'string') return err.slice(0, 300)
    if (err && typeof err === 'object') {
      if (typeof err.message === 'string') return err.message.slice(0, 300)
      if (typeof err.code === 'string') return err.code.slice(0, 300)
      try {
        return JSON.stringify(err).slice(0, 300)
      } catch {
        return ''
      }
    }
    if (typeof data.message === 'string') return data.message.slice(0, 300)
    if (typeof data.detail === 'string') return data.detail.slice(0, 300)
    if (Array.isArray(data.detail)) return extractApiMessage(data.detail)
    return ''
  }

  function statusMessage(status, kind, detail) {
    const who = kind === 'tts' ? 'TTS' : 'LLM'
    let base
    if (status === 400) {
      base = `${who}: некорректный запрос (400). Проверь URL, название модели и voice_id.`
    } else if (status === 401 || status === 403) {
      base = `${who}: неверный API-ключ или доступ запрещён (${status}). Проверь ключ и права доступа.`
    } else if (status === 402) {
      base = `${who}: закончились средства или лимит тарифа (402).`
    } else if (status === 404) {
      base = `${who}: endpoint или модель не найдены (404). Проверь Base URL, название модели и voice_id.`
    } else if (status === 413) {
      base = `${who}: слишком большой запрос (413). Сократи сообщение.`
    } else if (status === 422) {
      base = `${who}: провайдер отклонил параметры запроса (422).`
    } else if (status === 429) {
      base = `${who}: превышен лимит запросов или закончилась квота (429). Попробуй позже или проверь тариф.`
    } else if (status >= 500) {
      base = `${who}: ошибка на стороне провайдера (${status}). Попробуй ещё раз позже.`
    } else {
      base = `${who}: ошибка запроса (${status}).`
    }
    if (detail) return `${base} Детали: ${detail}`
    return base
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), timeoutMs)
    try {
      const { _kind, ...fetchOptions } = options || {}
      return await fetch(url, { ...fetchOptions, signal: controller.signal })
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new AppError('Превышено время ожидания ответа. Проверь соединение и попробуй ещё раз.', {
          kind: options && options._kind,
        })
      }
      if (err instanceof TypeError) {
        throw new AppError(
          'Сетевая ошибка или запрос заблокирован CORS. Проверь URL и интернет. Если ключ верный, но запрос не проходит — API, скорее всего, не разрешает вызовы из браузера (CORS): используй endpoint с поддержкой CORS или свой CORS-прокси.',
          { kind: options && options._kind, cors: true }
        )
      }
      throw err
    } finally {
      window.clearTimeout(timer)
    }
  }

  async function parseErrorResponse(resp, kind) {
    let text = ''
    try {
      text = await resp.text()
    } catch {
      text = ''
    }
    let detail = ''
    if (text) {
      try {
        detail = extractApiMessage(JSON.parse(text))
      } catch {
        detail = text.replace(/\s+/g, ' ').trim().slice(0, 300)
      }
    }
    throw new AppError(statusMessage(resp.status, kind, detail), {
      kind,
      status: resp.status,
    })
  }

  function showError(err, kind) {
    if (err instanceof AppError) {
      let msg = err.message
      if (kind && err.kind && err.kind !== kind) {
        msg = `${kind === 'tts' ? 'TTS' : 'LLM'}: ${msg}`
      }
      toast(msg, 'error')
      return
    }
    const fallback =
      kind === 'tts'
        ? `Не удалось получить озвучку: ${err && err.message ? err.message : 'неизвестная ошибка'}.`
        : `Не удалось получить ответ: ${err && err.message ? err.message : 'неизвестная ошибка'}.`
    toast(fallback, 'error')
  }

  /* ---------------------------- LLM ---------------------------- */

  function buildChatUrl(baseUrl) {
    const base = baseUrl.trim().replace(/\/+$/, '')
    if (/\/chat\/completions$/i.test(base)) return base
    return `${base}/chat/completions`
  }

  function buildCustomTtsUrl(endpoint) {
    const base = endpoint.trim().replace(/\/+$/, '')
    if (/\/audio\/speech$/i.test(base)) return base
    return `${base}/audio/speech`
  }

  function extractAssistantContent(data) {
    const choice = data && data.choices && data.choices[0]
    if (!choice) return ''
    const message = choice.message || choice.delta || {}
    const content = message.content
    if (typeof content === 'string') return content.trim()
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part
          if (part && typeof part.text === 'string') return part.text
          if (part && typeof part.content === 'string') return part.content
          return ''
        })
        .join('')
        .trim()
    }
    if (typeof choice.text === 'string') return choice.text.trim()
    return ''
  }

  async function requestLLM(history) {
    const s = state.settings
    const baseUrl = s.llmBaseUrl.trim()
    const model = s.llmModel.trim()

    if (!baseUrl) {
      throw new AppError('Укажи Base URL для LLM в настройках.', { kind: 'config' })
    }
    if (!model) {
      throw new AppError('Укажи название модели LLM в настройках.', { kind: 'config' })
    }

    let url
    try {
      url = buildChatUrl(baseUrl)
      new URL(url)
    } catch {
      throw new AppError('Base URL для LLM указан некорректно. Пример: https://openrouter.ai/api/v1', {
        kind: 'config',
      })
    }

    const messages = []
    if (s.systemPrompt.trim()) {
      messages.push({ role: 'system', content: s.systemPrompt.trim() })
    }
    history.forEach((m) => {
      messages.push({ role: m.role, content: m.content })
    })

    const headers = { 'Content-Type': 'application/json' }
    if (s.llmApiKey.trim()) {
      headers.Authorization = `Bearer ${s.llmApiKey.trim()}`
    }

    const resp = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          stream: false,
        }),
        _kind: 'llm',
      },
      120000
    )

    if (!resp.ok) {
      await parseErrorResponse(resp, 'llm')
    }

    let data
    try {
      data = await resp.json()
    } catch {
      throw new AppError('LLM вернул ответ не в формате JSON. Проверь, что Base URL ведёт на OpenAI-совместимый API.', {
        kind: 'llm',
      })
    }

    const content = extractAssistantContent(data)
    if (!content) {
      const detail = extractApiMessage(data)
      throw new AppError(
        `LLM вернул пустой ответ.${detail ? ` Детали: ${detail}` : ' Проверь модель и Base URL.'}`,
        { kind: 'llm' }
      )
    }
    return content
  }

  async function sendMessage() {
    if (state.isSending) return
    const text = els.input.value.trim()
    if (!text) return

    const userMsg = { id: makeId(), role: 'user', content: text }
    state.messages.push(userMsg)
    saveHistory()
    els.input.value = ''
    autoResizeInput()
    state.isSending = true
    renderMessages()
    updateSendState()

    try {
      const content = await requestLLM(state.messages)
      const assistantMsg = { id: makeId(), role: 'assistant', content }
      state.messages.push(assistantMsg)
      saveHistory()
      state.isSending = false
      renderMessages()
      updateSendState()

      if (state.settings.autoSpeak) {
        speakMessage(assistantMsg.id).catch((err) => {
          showError(err, 'tts')
        })
      }
    } catch (err) {
      state.isSending = false
      renderMessages()
      updateSendState()
      showError(err, 'llm')
      if (err instanceof AppError && err.kind === 'config') {
        openSettings()
      }
    }
  }

  /* ---------------------------- TTS ---------------------------- */

  function validateTtsSettings() {
    const s = state.settings
    const provider = s.ttsProvider
    if (provider === 'local') {
      if (!('speechSynthesis' in window)) {
        throw new AppError('Локальная озвучка не поддерживается этим браузером (нет Web Speech API speechSynthesis).', { kind: 'tts' })
      }
      return
    }
    if (!s.ttsVoiceId.trim()) {
      throw new AppError('Не указан Voice ID для TTS. Открой настройки и заполни поле Voice ID.', { kind: 'config' })
    }
    if (provider === 'custom') {
      if (!s.ttsEndpoint.trim()) {
        throw new AppError('Не указан TTS Endpoint URL. Открой настройки и заполни адрес TTS.', { kind: 'config' })
      }
      return
    }
    if (!s.ttsApiKey.trim()) {
      throw new AppError(
        `Не указан API-ключ для TTS (${provider === 'elevenlabs' ? 'ElevenLabs' : 'Fish Audio'}). Открой настройки и заполни ключ.`,
        { kind: 'config' }
      )
    }
  }

  function base64ToBlob(base64, mime) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new Blob([bytes], { type: mime || 'audio/mpeg' })
  }

  async function requestTTS(text) {
    validateTtsSettings()
    const s = state.settings
    const provider = s.ttsProvider
    const model = s.ttsModel.trim()

    let url
    let headers = {}
    let body

    if (provider === 'elevenlabs') {
      if (!s.ttsVoiceId.trim()) {
        throw new AppError('Не указан voice_id ElevenLabs.', { kind: 'config' })
      }
      url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(s.ttsVoiceId.trim())}?output_format=mp3_44100_128`
      headers = {
        'Content-Type': 'application/json',
        'xi-api-key': s.ttsApiKey.trim(),
      }
      body = {
        text,
        model_id: model || 'eleven_multilingual_v2',
      }
    } else if (provider === 'fish') {
      url = 'https://api.fish.audio/v1/tts'
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${s.ttsApiKey.trim()}`,
      }
      body = {
        text,
        reference_id: s.ttsVoiceId.trim(),
        format: 'mp3',
      }
      if (model) body.model = model
    } else {
      try {
        url = buildCustomTtsUrl(s.ttsEndpoint)
        new URL(url)
      } catch {
        throw new AppError('TTS Endpoint URL указан некорректно. Пример: https://api.openai.com/v1/audio/speech', {
          kind: 'config',
        })
      }
      headers = { 'Content-Type': 'application/json' }
      if (s.ttsApiKey.trim()) {
        headers.Authorization = `Bearer ${s.ttsApiKey.trim()}`
      }
      body = {
        model: model || 'tts-1',
        input: text,
        voice: s.ttsVoiceId.trim(),
        response_format: 'mp3',
      }
    }

    const resp = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        _kind: 'tts',
      },
      90000
    )

    if (!resp.ok) {
      await parseErrorResponse(resp, 'tts')
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase()
    if (contentType.includes('application/json')) {
      const textBody = await resp.text()
      let parsed
      try {
        parsed = JSON.parse(textBody)
      } catch {
        throw new AppError('TTS вернул JSON вместо аудио.', { kind: 'tts' })
      }
      const maybeAudio =
        (parsed && typeof parsed.audio === 'string' && parsed.audio) ||
        (parsed && parsed.data && typeof parsed.data === 'string' && parsed.data) ||
        (parsed && parsed.data && typeof parsed.data.audio === 'string' && parsed.data.audio) ||
        ''
      if (maybeAudio) {
        const clean = maybeAudio.replace(/^data:audio\/[^;]+;base64,/, '')
        return base64ToBlob(clean, 'audio/mpeg')
      }
      const detail = extractApiMessage(parsed) || textBody.slice(0, 250)
      throw new AppError(`TTS вернул JSON вместо аудио.${detail ? ` Детали: ${detail}` : ''}`, { kind: 'tts' })
    }

    const buffer = await resp.arrayBuffer()
    if (!buffer || buffer.byteLength === 0) {
      throw new AppError('TTS вернул пустой аудиофайл.', { kind: 'tts' })
    }
    const mime = contentType.startsWith('audio/') ? contentType.split(';')[0] : 'audio/mpeg'
    return new Blob([buffer], { type: mime })
  }

  function stopAudio() {
    els.audio.pause()
    els.audio.onended = null
    els.audio.onerror = null
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
    }
    state.playingId = null
    updateReplayButtons()
  }

  function speakLocal(text, id) {
    return new Promise((resolve, reject) => {
      const synth = window.speechSynthesis
      if (!synth) {
        reject(new AppError('Локальная озвучка не поддерживается этим браузером (нет speechSynthesis).', { kind: 'tts' }))
        return
      }
      stopAudio()
      const utterance = new SpeechSynthesisUtterance(text)
      const voices = synth.getVoices()
      const savedVoiceURI = state.settings.localVoiceURI
      let voice = null
      if (savedVoiceURI) {
        voice = voices.find((v) => v.voiceURI === savedVoiceURI) || null
      }
      if (!voice) {
        voice = voices.find((v) => /^ru([-_]|$)/i.test(v.lang)) || null
      }
      if (voice) {
        utterance.voice = voice
        utterance.lang = voice.lang
      } else {
        utterance.lang = 'ru-RU'
      }
      utterance.rate = 1
      utterance.pitch = 1

      state.playingId = id
      updateReplayButtons()

      utterance.onend = () => {
        if (state.playingId === id) {
          state.playingId = null
          updateReplayButtons()
        }
        resolve()
      }
      utterance.onerror = (event) => {
        if (state.playingId === id) {
          state.playingId = null
          updateReplayButtons()
        }
        const code = event && event.error
        if (code === 'canceled' || code === 'interrupted') {
          resolve()
          return
        }
        reject(
          new AppError(
            `Локальная озвучка не сработала (${code || 'ошибка'}). Проверь, что в системе смартфона установлен русский голос синтеза речи.`,
            { kind: 'tts' }
          )
        )
      }
      synth.speak(utterance)
    })
  }

  async function playAudioForMessage(id, blobUrl) {
    stopAudio()
    state.playingId = id
    els.audio.src = blobUrl
    els.audio.onended = () => {
      state.playingId = null
      updateReplayButtons()
    }
    els.audio.onerror = () => {
      state.playingId = null
      updateReplayButtons()
      toast('Не удалось воспроизвести аудио. Возможно, формат не поддерживается браузером.', 'error')
    }
    updateReplayButtons()
    try {
      await els.audio.play()
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        state.playingId = null
        updateReplayButtons()
        toast('Браузер заблокировал автозапуск звука. Нажми «Повторить» на сообщении ИИ.', 'info')
      } else {
        state.playingId = null
        updateReplayButtons()
        throw err
      }
    }
  }

  async function speakMessage(id) {
    const msg = state.messages.find((m) => m.id === id && m.role === 'assistant')
    if (!msg) return

    if (state.settings.ttsProvider === 'local') {
      await speakLocal(msg.content, id)
      return
    }

    if (state.audioCache.has(id)) {
      await playAudioForMessage(id, state.audioCache.get(id))
      return
    }

    if (state.loadingAudioId) return
    state.loadingAudioId = id
    updateReplayButtons()

    try {
      const blob = await requestTTS(msg.content)
      const url = URL.createObjectURL(blob)
      state.audioCache.set(id, url)
      state.loadingAudioId = null
      updateReplayButtons()
      await playAudioForMessage(id, url)
    } catch (err) {
      state.loadingAudioId = null
      updateReplayButtons()
      throw err
    }
  }

  /* ---------------------------- Voice input ---------------------------- */

  function initSpeechRecognition() {
    const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognitionCtor) {
      els.micBtn.disabled = true
      els.micBtn.title = 'Голосовой ввод не поддерживается этим браузером'
      els.composerNote.textContent = 'Голосовой ввод (Web Speech API) не поддерживается этим браузером'
      return
    }

    const recognition = new SpeechRecognitionCtor()
    recognition.lang = 'ru-RU'
    recognition.interimResults = true
    recognition.continuous = false
    recognition.maxAlternatives = 1

    recognition.onstart = () => {
      state.isRecording = true
      els.micBtn.classList.add('recording')
      els.micBtn.setAttribute('aria-label', 'Остановить голосовой ввод')
      els.composerNote.textContent = 'Слушаю… Говори на русском'
    }

    recognition.onresult = (event) => {
      let finalText = ''
      let interimText = ''
      for (let i = 0; i < event.results.length; i += 1) {
        const transcript = event.results[i][0] ? event.results[i][0].transcript : ''
        if (event.results[i].isFinal) finalText += transcript
        else interimText += transcript
      }
      const addition = `${finalText}${interimText}`.trim()
      const base = state.recognitionBase
      els.input.value = base && addition ? `${base} ${addition}` : base || addition
      autoResizeInput()
      updateSendState()
    }

    recognition.onerror = (event) => {
      const code = event && event.error
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        toast('Нет доступа к микрофону. Разреши микрофон в настройках браузера для этого сайта.', 'error')
      } else if (code === 'no-speech') {
        toast('Речь не распознана. Попробуй ещё раз и говори чуть громче.', 'info')
      } else if (code === 'audio-capture') {
        toast('Микрофон не найден или занят другим приложением.', 'error')
      } else if (code === 'network') {
        toast('Ошибка сети при распознавании речи. Проверь подключение.', 'error')
      } else if (code === 'aborted') {
        // stopped by user
      } else {
        toast(`Ошибка голосового ввода: ${code || 'неизвестная ошибка'}.`, 'error')
      }
    }

    recognition.onend = () => {
      state.isRecording = false
      els.micBtn.classList.remove('recording')
      els.micBtn.setAttribute('aria-label', 'Голосовой ввод')
      els.composerNote.textContent = 'Голосовой ввод использует Web Speech API браузера'
      updateSendState()
    }

    state.recognition = recognition
  }

  function toggleRecognition() {
    if (!state.recognition) return
    if (state.isRecording) {
      try {
        state.recognition.stop()
      } catch {
        // ignore
      }
      return
    }
    state.recognitionBase = els.input.value.trim()
    try {
      state.recognition.start()
    } catch {
      toast('Не удалось запустить распознавание речи. Возможно, оно уже запущено.', 'info')
    }
  }

  /* ---------------------------- Chat actions ---------------------------- */

  function clearChat() {
    if (state.messages.length === 0) {
      toast('Чат уже пуст.', 'info')
      return
    }
    if (!window.confirm('Очистить историю чата? Это действие нельзя отменить.')) return
    stopAudio()
    state.audioCache.forEach((url) => URL.revokeObjectURL(url))
    state.audioCache.clear()
    state.messages = []
    state.loadingAudioId = null
    state.isSending = false
    saveHistory()
    renderMessages()
    updateSendState()
    toast('Чат очищен.', 'success')
  }

  /* ---------------------------- Events ---------------------------- */

  const settingInputs = [
    els.llmBaseUrl,
    els.llmApiKey,
    els.llmModel,
    els.systemPrompt,
    els.ttsProvider,
    els.ttsEndpoint,
    els.ttsApiKey,
    els.ttsVoiceId,
    els.ttsModel,
    els.autoSpeak,
  ]
  settingInputs.forEach((input) => {
    input.addEventListener('input', onSettingChange)
    input.addEventListener('change', onSettingChange)
  })

  document.querySelectorAll('.reveal-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.reveal)
      if (!input) return
      const visible = input.type === 'text'
      input.type = visible ? 'password' : 'text'
      btn.textContent = visible ? 'Показать' : 'Скрыть'
      btn.setAttribute('aria-label', visible ? 'Показать ключ' : 'Скрыть ключ')
    })
  })

  els.openSettings.addEventListener('click', openSettings)
  els.closeSettings.addEventListener('click', closeSettings)
  els.welcomeSettings.addEventListener('click', openSettings)
  els.backdrop.addEventListener('click', closeSettings)

  els.composer.addEventListener('submit', (event) => {
    event.preventDefault()
    sendMessage()
  })

  els.input.addEventListener('input', () => {
    autoResizeInput()
    updateSendState()
  })

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      if (!state.isSending) sendMessage()
    }
  })

  els.micBtn.addEventListener('click', toggleRecognition)
  els.clearChat.addEventListener('click', clearChat)

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeSettings()
      if (state.isRecording && state.recognition) {
        try {
          state.recognition.stop()
        } catch {
          // ignore
        }
      }
    }
  })

  /* ---------------------------- Init ---------------------------- */

  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => populateLocalVoices()
  }
  fillForm()
  initSpeechRecognition()
  renderMessages()
  updateSendState()
  autoResizeInput()
})()
