(() => {
  'use strict'

  const API_BASE = 'https://api.703070.xyz'
  const SETTINGS_KEY = 'voicechat.settings.v1'
  const LOCAL_STATE_KEY = 'voicechat.state.v1'
  const AUTH_KEY = 'voicechat.auth.token'
  const MODES_KEY = 'voicechat.modes.v1'
  const SETTINGS_VERSION = 3

  const DEFAULT_SETTINGS = {
    settingsVersion: SETTINGS_VERSION,
    systemPrompt: '',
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
    settingsLoginBtn: $('settings-login-btn'),
    settingsLogoutBtn: $('settings-logout-btn'),
    accountLoggedOut: $('account-logged-out'),
    accountLoggedIn: $('account-logged-in'),
    settingsUsername: $('settings-username'),
    savedBadge: $('saved-badge'),
    tabSettings: $('tab-settings'),
    tabChats: $('tab-chats'),
    panelSettings: $('panel-settings'),
    panelChats: $('panel-chats'),
    chatsCount: $('chats-count'),
    chatsList: $('chats-list'),
    chatsNote: $('chats-note'),
    newChatBtn: $('new-chat-btn'),
    systemPrompt: $('systemPrompt'),
    localVoiceField: $('localVoiceField'),
    localVoice: $('localVoice'),
    localVoiceHint: $('localVoiceHint'),
    autoSpeak: $('autoSpeak'),
    newChatTopbar: $('new-chat-topbar'),
    chat: $('chat'),
    welcome: $('welcome'),
    messages: $('messages'),
    composer: $('composer'),
    input: $('input'),
    sendBtn: $('send-btn'),
    micBtn: $('mic-btn'),
    composerNote: $('composer-note'),
    attachments: $('attachments'),
    thinkingToggle: $('thinking-toggle'),
    searchToggle: $('search-toggle'),
    galleryBtn: $('gallery-btn'),
    fileBtn: $('file-btn'),
    cameraBtn: $('camera-btn'),
    galleryInput: $('gallery-input'),
    fileInput: $('file-input'),
    cameraInput: $('camera-input'),
    notifyBtn: $('notify-btn'),
    notifyText: $('notify-text'),
    toasts: $('toasts'),
    audio: $('audio-player'),
    authModal: $('auth-modal'),
    authBackdrop: $('auth-backdrop'),
    authClose: $('auth-close'),
    authTitle: $('auth-title'),
    authForm: $('auth-form'),
    authUsername: $('auth-username'),
    authPassword: $('auth-password'),
    authConfirmField: $('auth-confirm-field'),
    authConfirm: $('auth-confirm'),
    authError: $('auth-error'),
    authSubmit: $('auth-submit'),
  }

  function loadModes() {
    try {
      const raw = localStorage.getItem(MODES_KEY)
      const parsed = raw ? JSON.parse(raw) : null
      return { thinking: Boolean(parsed && parsed.thinking), webSearch: Boolean(parsed && parsed.webSearch) }
    } catch {
      return { thinking: false, webSearch: false }
    }
  }

  function saveModes() {
    try {
      localStorage.setItem(
        MODES_KEY,
        JSON.stringify({ thinking: state.thinkingMode, webSearch: state.webSearchMode })
      )
    } catch {
      // ignore
    }
  }

  const savedModes = loadModes()

  const state = {
    settings: loadSettings(),
    conversations: [],
    activeId: null,
    sidebarTab: 'settings',
    authToken: readAuthToken(),
    user: null,
    authMode: 'login',
    authBusy: false,
    isSending: false,
    audioCache: new Map(),
    playingId: null,
    loadingAudioId: null,
    recognition: null,
    isRecording: false,
    recognitionBase: '',
    savedTimer: null,
    cloudSaveTimer: null,
    cloudSaving: false,
    cloudQueued: false,
    lastCloudErrorAt: 0,
    currentLlmController: null,
    stopRequested: false,
    streamingMessageId: null,
    thinkingMode: savedModes.thinking,
    webSearchMode: savedModes.webSearch,
    pendingAttachments: [],
    addingFilesCount: 0,
    streamingConversationId: null,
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
      const merged = {
        settingsVersion: SETTINGS_VERSION,
        systemPrompt: typeof parsed.systemPrompt === 'string' ? parsed.systemPrompt : '',
        localVoiceURI: typeof parsed.localVoiceURI === 'string' ? parsed.localVoiceURI : '',
        autoSpeak: Number(parsed.settingsVersion) >= 2 ? Boolean(parsed.autoSpeak) : false,
      }
      if (parsed.settingsVersion !== SETTINGS_VERSION) {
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

  function readAuthToken() {
    try {
      return localStorage.getItem(AUTH_KEY) || ''
    } catch {
      return ''
    }
  }

  function writeAuthToken(token) {
    state.authToken = token || ''
    try {
      if (token) localStorage.setItem(AUTH_KEY, token)
      else localStorage.removeItem(AUTH_KEY)
    } catch {
      // ignore
    }
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID()
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }

  function createConversation() {
    const now = Date.now()
    return {
      id: makeId(),
      title: 'Новый чат',
      createdAt: now,
      updatedAt: now,
      messages: [],
    }
  }

  function sanitizeConversations(raw) {
    if (!Array.isArray(raw)) return []
    const result = []
    raw.forEach((c) => {
      if (!c || typeof c !== 'object') return
      const id = typeof c.id === 'string' && c.id ? c.id : makeId()
      const messages = Array.isArray(c.messages)
        ? c.messages
            .filter(
              (m) =>
                m &&
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string'
            )
            .map((m) => {
              const attachments = Array.isArray(m.attachments)
                ? m.attachments
                    .filter((a) => a && typeof a === 'object' && typeof a.name === 'string')
                    .map((a) => ({
                      id: typeof a.id === 'string' && a.id ? a.id : makeId(),
                      name: a.name.slice(0, 200),
                      type: typeof a.type === 'string' ? a.type : '',
                      size: Number(a.size) || 0,
                      kind: a.kind === 'image' || a.kind === 'text' ? a.kind : 'file',
                      mimeType: typeof a.mimeType === 'string' ? a.mimeType : 'application/octet-stream',
                    }))
                : []
              const sources = Array.isArray(m.sources)
                ? m.sources
                    .filter((src) => src && typeof src.title === 'string' && typeof src.url === 'string')
                    .slice(0, 6)
                    .map((src) => ({
                      title: src.title.slice(0, 200),
                      url: src.url,
                      snippet: typeof src.snippet === 'string' ? src.snippet.slice(0, 500) : '',
                    }))
                : []
              return {
                id: typeof m.id === 'string' && m.id ? m.id : makeId(),
                role: m.role,
                content: m.content,
                thinking: typeof m.thinking === 'string' ? m.thinking : '',
                sources,
                attachments,
              }
            })
        : []
      const createdAt = Number(c.createdAt) || Date.now()
      const updatedAt = Number(c.updatedAt) || createdAt
      result.push({
        id,
        title: typeof c.title === 'string' && c.title.trim() ? c.title.slice(0, 80) : 'Новый чат',
        createdAt,
        updatedAt,
        messages,
      })
    })
    return result
  }

  function loadLocalState() {
    try {
      const raw = sessionStorage.getItem(LOCAL_STATE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        const conversations = sanitizeConversations(parsed && parsed.conversations)
        const activeId =
          parsed && typeof parsed.activeId === 'string' && conversations.some((c) => c.id === parsed.activeId)
            ? parsed.activeId
            : conversations.length > 0
              ? conversations[0].id
              : null
        return { conversations, activeId }
      }
      // Legacy flat history migration
      const legacyRaw = sessionStorage.getItem('voicechat.history.v1')
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw)
        if (Array.isArray(legacy) && legacy.length > 0) {
          const conv = createConversation()
          conv.messages = legacy
            .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .map((m) => ({ id: String(m.id || makeId()), role: m.role, content: m.content }))
          if (conv.messages.length > 0) {
            const firstUser = conv.messages.find((m) => m.role === 'user')
            conv.title = firstUser ? titleFromText(firstUser.content) : 'Новый чат'
            return { conversations: [conv], activeId: conv.id }
          }
        }
      }
    } catch {
      // ignore broken storage
    }
    return { conversations: [], activeId: null }
  }

  function conversationForStorage(conv) {
    return {
      id: conv.id,
      title: conv.title,
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      messages: conv.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        thinking: m.thinking || '',
        sources: Array.isArray(m.sources) ? m.sources : [],
        attachments: Array.isArray(m.attachments)
          ? m.attachments.map((a) => ({
              id: a.id,
              name: a.name,
              type: a.type || '',
              size: a.size || 0,
              kind: a.kind || 'file',
              mimeType: a.mimeType || 'application/octet-stream',
            }))
          : [],
      })),
    }
  }

  function persistLocalState() {
    try {
      sessionStorage.setItem(
        LOCAL_STATE_KEY,
        JSON.stringify({
          conversations: state.conversations.map(conversationForStorage),
          activeId: state.activeId,
        })
      )
    } catch {
      // sessionStorage may be unavailable; data still lives in memory / cloud
    }
  }

  function titleFromText(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim()
    if (!clean) return 'Новый чат'
    return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean
  }

  function currentConversation() {
    if (!state.activeId) return null
    return state.conversations.find((c) => c.id === state.activeId) || null
  }

  function currentMessages() {
    const conv = currentConversation()
    return conv ? conv.messages : []
  }

  function ensureActiveConversation() {
    let conv = currentConversation()
    if (!conv) {
      conv = createConversation()
      state.conversations.unshift(conv)
      state.activeId = conv.id
    }
    return conv
  }

  function touchConversation(conv) {
    conv.updatedAt = Date.now()
  }

  /* ---------------------------- Cloud API ---------------------------- */

  async function apiRequest(path, options = {}) {
    const { method = 'GET', body, auth = false, timeoutMs = 20000 } = options
    const headers = { Accept: 'application/json' }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (auth && state.authToken) headers.Authorization = `Bearer ${state.authToken}`

    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), timeoutMs)
    let resp
    try {
      resp = await fetch(`${API_BASE}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      })
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new AppError('Сервер аккаунтов не ответил вовремя. Попробуй ещё раз.', { kind: 'api' })
      }
      throw new AppError(
        'Нет связи с сервером аккаунтов. Проверь интернет. Если запрос блокируется — возможно, проблема с CORS.',
        { kind: 'api', cors: true }
      )
    } finally {
      window.clearTimeout(timer)
    }

    let data = null
    try {
      const text = await resp.text()
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }

    if (!resp.ok) {
      const message =
        (data && typeof data.error === 'string' && data.error) ||
        `Ошибка сервера аккаунтов (${resp.status}).`
      throw new AppError(message, { kind: 'api', status: resp.status })
    }
    return data || {}
  }

  function buildCloudState() {
    return {
      settings: state.settings,
      conversations: state.conversations.map(conversationForStorage),
      activeId: state.activeId,
    }
  }

  async function loadCloudState() {
    const data = await apiRequest('/api/state', { auth: true })
    const cloud = data && data.state
    if (!cloud) {
      await saveCloudNow()
      return
    }
    const conversations = sanitizeConversations(cloud.conversations)
    state.conversations = conversations
    state.activeId =
      typeof cloud.activeId === 'string' && conversations.some((c) => c.id === cloud.activeId)
        ? cloud.activeId
        : conversations.length > 0
          ? conversations[0].id
          : null
    if (cloud.settings && typeof cloud.settings === 'object') {
      state.settings = {
        settingsVersion: SETTINGS_VERSION,
        systemPrompt: typeof cloud.settings.systemPrompt === 'string' ? cloud.settings.systemPrompt : '',
        localVoiceURI: typeof cloud.settings.localVoiceURI === 'string' ? cloud.settings.localVoiceURI : '',
        autoSpeak: Number(cloud.settings.settingsVersion) >= 2 ? Boolean(cloud.settings.autoSpeak) : false,
      }
      saveSettings()
    }
    fillForm()
    persistLocalState()
    renderAll()
  }

  function scheduleCloudSave() {
    if (!state.user) return
    setBadge('Сохранение…')
    window.clearTimeout(state.cloudSaveTimer)
    state.cloudSaveTimer = window.setTimeout(() => {
      saveCloudNow()
    }, 700)
  }

  async function saveCloudNow() {
    if (!state.user) return
    if (state.cloudSaving) {
      state.cloudQueued = true
      return
    }
    state.cloudSaving = true
    try {
      await apiRequest('/api/state', {
        method: 'PUT',
        body: buildCloudState(),
        auth: true,
      })
      setBadge('Сохранено в аккаунте', true)
      state.lastCloudErrorAt = 0
    } catch (err) {
      setBadge('Ошибка сохранения')
      const now = Date.now()
      if (now - state.lastCloudErrorAt > 15000) {
        state.lastCloudErrorAt = now
        toast(`Не удалось сохранить данные в аккаунт: ${err.message}`, 'error')
      }
    } finally {
      state.cloudSaving = false
      if (state.cloudQueued) {
        state.cloudQueued = false
        scheduleCloudSave()
      }
    }
  }

  function persistState() {
    persistLocalState()
    scheduleCloudSave()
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

    const remove = () => el.remove()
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
    els.systemPrompt.value = s.systemPrompt || ''
    populateLocalVoices()
    els.localVoice.value = s.localVoiceURI || ''
    els.autoSpeak.checked = Boolean(s.autoSpeak)
  }

  function readForm() {
    state.settings = {
      settingsVersion: SETTINGS_VERSION,
      systemPrompt: els.systemPrompt.value,
      localVoiceURI: els.localVoice.value,
      autoSpeak: els.autoSpeak.checked,
    }
    saveSettings()
  }

  function baseBadgeText() {
    if (state.user) return 'Сохранено в аккаунте'
    return 'Локально в этой сессии'
  }

  function setBadge(text, saved = false) {
    els.savedBadge.textContent = text
    els.savedBadge.classList.toggle('saved', saved)
  }

  function markSaved() {
    setBadge(state.user ? 'Сохранено в аккаунте' : 'Сохранено', true)
    window.clearTimeout(state.savedTimer)
    state.savedTimer = window.setTimeout(() => {
      setBadge(baseBadgeText(), Boolean(state.user))
    }, 1600)
  }

  function onSettingChange() {
    readForm()
    markSaved()
    scheduleCloudSave()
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

  function isMobile() {
    return window.matchMedia('(max-width: 960px)').matches
  }

  function openSettings(tab) {
    if (tab === 'settings' || tab === 'chats') setSidebarTab(tab)
    els.app.classList.add('settings-open')
    if (isMobile() && state.sidebarTab === 'settings') {
      window.setTimeout(() => els.systemPrompt.focus(), 260)
    }
  }

  function closeSettings() {
    els.app.classList.remove('settings-open')
  }

  function setSidebarTab(tab) {
    state.sidebarTab = tab === 'chats' ? 'chats' : 'settings'
    const isChats = state.sidebarTab === 'chats'
    els.tabSettings.classList.toggle('active', !isChats)
    els.tabChats.classList.toggle('active', isChats)
    els.tabSettings.setAttribute('aria-selected', String(!isChats))
    els.tabChats.setAttribute('aria-selected', String(isChats))
    els.panelSettings.classList.toggle('hidden', isChats)
    els.panelChats.classList.toggle('hidden', !isChats)
  }

  /* ---------------------------- Account UI ---------------------------- */

  function updateAccountUI() {
    if (state.user) {
      els.accountLoggedOut.classList.add('hidden')
      els.accountLoggedIn.classList.remove('hidden')
      els.settingsUsername.textContent = `@${state.user.username}`
      els.chatsNote.textContent = 'Чаты сохраняются в аккаунте и доступны на других устройствах.'
    } else {
      els.accountLoggedOut.classList.remove('hidden')
      els.accountLoggedIn.classList.add('hidden')
      els.chatsNote.textContent = 'Войди в аккаунт во вкладке «Настройки», чтобы история чатов сохранялась на сервере.'
    }
    setBadge(baseBadgeText(), Boolean(state.user))
  }

  function openAuth(mode = 'login') {
    setAuthMode(mode)
    els.authModal.classList.remove('hidden')
    window.setTimeout(() => els.authUsername.focus(), 60)
  }

  function closeAuth() {
    els.authModal.classList.add('hidden')
    els.authError.classList.add('hidden')
  }

  function setAuthMode(mode) {
    state.authMode = mode === 'register' ? 'register' : 'login'
    const isRegister = state.authMode === 'register'
    els.authTitle.textContent = isRegister ? 'Регистрация' : 'Вход'
    els.authSubmit.textContent = isRegister ? 'Создать аккаунт' : 'Войти'
    els.authConfirmField.classList.toggle('hidden', !isRegister)
    els.authPassword.autocomplete = isRegister ? 'new-password' : 'current-password'
    els.authError.classList.add('hidden')
    els.authError.textContent = ''
    document.querySelectorAll('.auth-tab').forEach((tab) => {
      const active = tab.dataset.authMode === state.authMode
      tab.classList.toggle('active', active)
      tab.setAttribute('aria-selected', String(active))
    })
  }

  function showAuthError(message) {
    els.authError.textContent = message
    els.authError.classList.remove('hidden')
  }

  async function submitAuth(event) {
    event.preventDefault()
    if (state.authBusy) return
    const username = els.authUsername.value.trim()
    const password = els.authPassword.value
    const confirm = els.authConfirm.value

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      showAuthError('Логин: от 3 до 24 символов, только латинские буквы, цифры и _.')
      return
    }
    if (password.length < 6) {
      showAuthError('Пароль должен быть не короче 6 символов.')
      return
    }
    if (state.authMode === 'register' && password !== confirm) {
      showAuthError('Пароли не совпадают.')
      return
    }

    state.authBusy = true
    els.authSubmit.disabled = true
    const prevLabel = els.authSubmit.textContent
    els.authSubmit.textContent = 'Подожди…'
    els.authError.classList.add('hidden')

    try {
      const path = state.authMode === 'register' ? '/api/register' : '/api/login'
      const data = await apiRequest(path, {
        method: 'POST',
        body: { username, password },
        auth: false,
      })
      if (!data.token || !data.user) throw new AppError('Сервер вернул неполный ответ.', { kind: 'api' })
      writeAuthToken(data.token)
      state.user = { username: data.user.username }
      els.authPassword.value = ''
      els.authConfirm.value = ''
      closeAuth()
      updateAccountUI()
      toast(
        state.authMode === 'register'
          ? `Аккаунт @${data.user.username} создан. Чаты и настройки будут сохраняться в аккаунте.`
          : `С возвращением, @${data.user.username}!`,
        'success'
      )
      await loadCloudState()
    } catch (err) {
      showAuthError(err.message || 'Не удалось выполнить запрос.')
    } finally {
      state.authBusy = false
      els.authSubmit.disabled = false
      els.authSubmit.textContent = prevLabel
    }
  }

  async function restoreSession() {
    if (!state.authToken) {
      updateAccountUI()
      return
    }
    try {
      const data = await apiRequest('/api/me', { auth: true })
      if (data && data.user && data.user.username) {
        state.user = { username: data.user.username }
        updateAccountUI()
        await loadCloudState()
        return
      }
      throw new AppError('Сессия недействительна.', { kind: 'api', status: 401 })
    } catch (err) {
      if (err instanceof AppError && err.status === 401) {
        writeAuthToken('')
        state.user = null
        updateAccountUI()
      } else {
        updateAccountUI()
        toast(`Не удалось проверить вход в аккаунт: ${err.message}`, 'error')
      }
    }
  }

  async function logout() {
    try {
      await apiRequest('/api/logout', { method: 'POST', auth: true })
    } catch {
      // ignore network errors on logout
    }
    writeAuthToken('')
    state.user = null
    stopAudio()
    state.audioCache.forEach((url) => URL.revokeObjectURL(url))
    state.audioCache.clear()
    state.conversations = []
    state.activeId = null
    persistLocalState()
    updateAccountUI()
    renderAll()
    toast('Вы вышли из аккаунта.', 'info')
  }

  /* ---------------------------- Conversations UI ---------------------------- */

  function formatChatTime(ts) {
    const date = new Date(ts)
    if (Number.isNaN(date.getTime())) return ''
    const now = new Date()
    const sameDay =
      date.getDate() === now.getDate() &&
      date.getMonth() === now.getMonth() &&
      date.getFullYear() === now.getFullYear()
    if (sameDay) {
      return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    }
    return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })
  }

  function renderConversations() {
    const sorted = state.conversations.slice().sort((a, b) => b.updatedAt - a.updatedAt)
    els.chatsCount.textContent = String(sorted.length)
    els.chatsList.textContent = ''

    if (sorted.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'chats-empty'
      empty.textContent = 'Чатов пока нет. Напиши первое сообщение — он появится здесь.'
      els.chatsList.appendChild(empty)
      return
    }

    sorted.forEach((conv) => {
      const item = document.createElement('div')
      item.className = `chat-item${conv.id === state.activeId ? ' active' : ''}`

      const main = document.createElement('button')
      main.type = 'button'
      main.className = 'chat-item-main'
      main.addEventListener('click', () => selectConversation(conv.id))

      const title = document.createElement('div')
      title.className = 'chat-item-title'
      title.textContent = conv.title || 'Новый чат'

      const preview = document.createElement('div')
      preview.className = 'chat-item-preview'
      const last = conv.messages.length > 0 ? conv.messages[conv.messages.length - 1] : null
      preview.textContent = last
        ? `${last.role === 'assistant' ? 'ИИ: ' : 'Вы: '}${last.content.replace(/\s+/g, ' ').slice(0, 64)}`
        : 'Пустой чат'

      const time = document.createElement('div')
      time.className = 'chat-item-time'
      time.textContent = formatChatTime(conv.updatedAt)

      main.appendChild(title)
      main.appendChild(preview)
      main.appendChild(time)

      const del = document.createElement('button')
      del.type = 'button'
      del.className = 'chat-delete'
      del.setAttribute('aria-label', 'Удалить чат')
      del.title = 'Удалить чат'
      del.textContent = '×'
      del.addEventListener('click', (e) => {
        e.stopPropagation()
        deleteConversation(conv.id)
      })

      item.appendChild(main)
      item.appendChild(del)
      els.chatsList.appendChild(item)
    })
  }

  function newChat() {
    const current = currentConversation()
    if (current && current.messages.length === 0) {
      closeSettingsOnMobile()
      els.input.focus()
      return
    }
    const conv = createConversation()
    state.conversations.unshift(conv)
    state.activeId = conv.id
    persistState()
    renderAll()
    closeSettingsOnMobile()
    els.input.focus()
  }

  function selectConversation(id) {
    if (!state.conversations.some((c) => c.id === id)) return
    if (state.playingId) stopAudio()
    state.activeId = id
    persistState()
    renderAll()
    closeSettingsOnMobile()
  }

  function deleteConversation(id) {
    const conv = state.conversations.find((c) => c.id === id)
    if (!conv) return
    if (state.isSending && state.streamingConversationId === id) stopGeneration()
    if (conv.messages.length > 0 && !window.confirm(`Удалить чат «${conv.title}»?`)) return
    if (state.activeId === id) {
      stopAudio()
      state.audioCache.forEach((url) => URL.revokeObjectURL(url))
      state.audioCache.clear()
    }
    state.conversations = state.conversations.filter((c) => c.id !== id)
    if (state.activeId === id) {
      state.activeId = state.conversations.length > 0 ? state.conversations[0].id : null
    }
    persistState()
    renderAll()
  }

  function closeSettingsOnMobile() {
    if (isMobile()) closeSettings()
  }

  /* ---------------------------- Rendering ---------------------------- */

  const LIB_URLS = {
    docx: 'https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js',
    xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
    pptx: 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js',
  }
  const loadedScripts = new Map()

  function loadScriptOnce(url) {
    if (loadedScripts.has(url)) return loadedScripts.get(url)
    const promise = new Promise((resolve, reject) => {
      const existing = Array.from(document.scripts).find((s) => s.src === url)
      if (existing) {
        resolve()
        return
      }
      const el = document.createElement('script')
      el.src = url
      el.async = true
      el.onload = () => resolve()
      el.onerror = () => reject(new Error('Не удалось загрузить библиотеку для создания файла. Проверь интернет.'))
      document.head.appendChild(el)
    })
    loadedScripts.set(url, promise)
    return promise
  }

  function sanitizeFileName(name, type) {
    let clean = String(name || '').trim().replace(/[\\/:*?"<>|]+/g, '_')
    clean = clean.replace(/^\.+/, '')
    if (!clean) clean = `file.${type}`
    if (!/\.[a-z0-9]{1,8}$/i.test(clean)) clean += `.${type}`
    return clean.slice(0, 120)
  }

  function extractFileArtifacts(content) {
    const artifacts = []
    const regex = /```file[: ]?([\w+-]+)([^\n]*)\n([\s\S]*?)```/gi
    const text = String(content || '').replace(regex, (full, rawType, extra, body) => {
      const type = String(rawType || 'txt').toLowerCase()
      let rest = body.replace(/^\r?\n/, '')
      let name = ''
      const extraName = String(extra || '').match(/filename\s*[:=]\s*["']?([^"'\n]+)/i)
      if (extraName) name = extraName[1].trim()
      if (!name) {
        const firstLineMatch = rest.match(/^\s*filename\s*[:=]\s*(.+)\s*(?:\r?\n|$)/i)
        if (firstLineMatch) {
          name = firstLineMatch[1].trim().replace(/^["']|["']$/g, '')
          rest = rest.slice(firstLineMatch[0].length)
        }
      }
      if (/^\s*---\s*(?:\r?\n|$)/.test(rest)) {
        rest = rest.replace(/^\s*---\s*(?:\r?\n|$)/, '')
      }
      artifacts.push({
        id: makeId(),
        name: sanitizeFileName(name, type),
        type,
        content: rest.replace(/\s+$/, ''),
      })
      return ''
    })
    return { text: text.trim(), artifacts }
  }

  function extractFallbackFileArtifacts(content, userText) {
    const wantsFile = /(файл|документ|тхт|txt|word|ворлд|docx|excel|эксель|таблиц|xlsx|презентац|pptx|скачать|сохрани)/i.test(
      userText || ''
    )
    if (!wantsFile) return { text: String(content || ''), artifacts: [] }
    const artifacts = []
    const regex = /```(docx|doc|xlsx|xls|pptx|ppt|txt|md|csv|json|html)\s*\n([\s\S]*?)```/gi
    let any = false
    const text = String(content || '').replace(regex, (full, rawType, body) => {
      any = true
      const type = rawType.toLowerCase()
      let rest = body.replace(/^\r?\n/, '')
      let name = ''
      const fn = rest.match(/^\s*filename\s*[:=]\s*(.+)\s*(?:\r?\n|$)/i)
      if (fn) {
        name = fn[1].trim().replace(/^["']|["']$/g, '')
        rest = rest.slice(fn[0].length)
      }
      if (/^\s*---\s*(?:\r?\n|$)/.test(rest)) rest = rest.replace(/^\s*---\s*(?:\r?\n|$)/, '')
      artifacts.push({
        id: makeId(),
        name: sanitizeFileName(name, type),
        type,
        content: rest.replace(/\s+$/, ''),
      })
      return ''
    })
    if (!any) return { text: String(content || ''), artifacts: [] }
    return { text: text.trim(), artifacts }
  }

  function parseStreamingFileBlocks(content) {
    const src = String(content || '')
    const pending = []
    let text = src.replace(/```file[: ]?([\w+-]+)([^\n]*)\n([\s\S]*?)```/gi, (full, rawType, extra, body) => {
      const type = String(rawType || 'txt').toLowerCase()
      let rest = body.replace(/^\r?\n/, '')
      let name = ''
      const extraName = String(extra || '').match(/filename\s*[:=]\s*["']?([^"'\n]+)/i)
      if (extraName) name = extraName[1].trim()
      if (!name) {
        const fn = rest.match(/^\s*filename\s*[:=]\s*(.+)\s*(?:\r?\n|$)/i)
        if (fn) name = fn[1].trim().replace(/^["']|["']$/g, '')
      }
      pending.push({ type, name: name ? sanitizeFileName(name, type) : '' })
      return ''
    })
    const openMatch = text.match(/```file[: ]?([\w+-]*)([^\n]*)(?:\n([\s\S]*))?$/i)
    if (openMatch) {
      const type = String(openMatch[1] || 'txt').toLowerCase() || 'txt'
      const extra = openMatch[2] || ''
      const body = openMatch[3] || ''
      let name = ''
      const extraName = extra.match(/filename\s*[:=]\s*["']?([^"'\n]+)/i)
      if (extraName) name = extraName[1].trim()
      if (!name) {
        const fn = body.match(/^\s*filename\s*[:=]\s*(.+)(?:\r?\n|$)/i)
        if (fn) name = fn[1].trim().replace(/^["']|["']$/g, '')
      }
      pending.push({ type, name: name ? sanitizeFileName(name, type) : '' })
      text = text.slice(0, openMatch.index)
    }
    return { text: text.trim(), pending }
  }

  function pendingArtifactText(type) {
    const t = String(type || '').toLowerCase()
    if (t === 'pptx' || t === 'ppt') return 'Создаю презентацию…'
    if (t === 'docx' || t === 'doc') return 'Создаю документ Word…'
    if (t === 'xlsx' || t === 'xls' || t === 'csv') return 'Создаю таблицу…'
    if (t === 'txt' || t === 'md') return 'Создаю текстовый файл…'
    return 'Создаю файл…'
  }

  function renderPendingArtifacts(wrap, pendingList) {
    const existing = wrap.querySelector('.artifact-pending-list')
    if (existing) existing.remove()
    if (!Array.isArray(pendingList) || pendingList.length === 0) return
    const list = document.createElement('div')
    list.className = 'artifacts-list artifact-pending-list'
    pendingList.forEach((item) => {
      const card = document.createElement('div')
      card.className = 'artifact-card artifact-generating'
      const icon = document.createElement('div')
      icon.className = 'artifact-icon'
      icon.textContent = String(item.type || 'file').toUpperCase().slice(0, 4)
      const info = document.createElement('div')
      info.className = 'artifact-info'
      const name = document.createElement('div')
      name.className = 'artifact-name'
      name.textContent = item.name || 'Файл'
      const meta = document.createElement('div')
      meta.className = 'artifact-meta'
      meta.textContent = pendingArtifactText(item.type)
      info.appendChild(name)
      info.appendChild(meta)
      const spinner = document.createElement('span')
      spinner.className = 'artifact-spinner'
      spinner.setAttribute('aria-hidden', 'true')
      card.appendChild(icon)
      card.appendChild(info)
      card.appendChild(spinner)
      list.appendChild(card)
    })
    wrap.appendChild(list)
  }

  function artifactTypeLabel(type) {
    const map = {
      docx: 'Word (DOCX)',
      doc: 'Word (DOCX)',
      xlsx: 'Excel (XLSX)',
      xls: 'Excel (XLSX)',
      pptx: 'PowerPoint (PPTX)',
      ppt: 'PowerPoint (PPTX)',
      txt: 'Текстовый файл',
      md: 'Markdown',
      csv: 'CSV-таблица',
      json: 'JSON',
      html: 'HTML',
      css: 'CSS',
      js: 'JavaScript',
    }
    return map[type] || String(type || 'файл').toUpperCase()
  }

  function writeFileBytes(blob, filename) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  async function buildDocxBlob(content) {
    await loadScriptOnce(LIB_URLS.docx)
    const docx = window.docx
    if (!docx || !docx.Document || !docx.Packer) throw new Error('Библиотека Word не загрузилась.')
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = docx
    const paragraphs = String(content || '')
      .split(/\r?\n/)
      .map((rawLine) => {
        const line = rawLine.trim()
        if (!line) return new Paragraph({ text: '' })
        const heading = line.match(/^(#{1,3})\s+(.*)$/)
        if (heading) {
          const level =
            heading[1].length === 1
              ? HeadingLevel.HEADING_1
              : heading[1].length === 2
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_3
          return new Paragraph({ text: heading[2], heading: level })
        }
        const bullet = line.match(/^[-*+]\s+(.*)$/)
        if (bullet) return new Paragraph({ text: bullet[1], bullet: { level: 0 } })
        return new Paragraph({ children: [new TextRun({ text: rawLine })] })
      })
    const doc = new Document({ sections: [{ properties: {}, children: paragraphs }] })
    return await Packer.toBlob(doc)
  }

  async function buildXlsxBlob(content) {
    await loadScriptOnce(LIB_URLS.xlsx)
    const XLSX = window.XLSX
    if (!XLSX) throw new Error('Библиотека таблиц не загрузилась.')
    const text = String(content || '')
    const fs = text.includes(';') && !text.includes(',') ? ';' : ','
    const workbook = XLSX.read(text, { type: 'string', FS: fs })
    if (!workbook || !workbook.SheetNames || workbook.SheetNames.length === 0) {
      throw new Error('Не удалось разобрать таблицу.')
    }
    workbook.SheetNames[0] = workbook.SheetNames[0] || 'Таблица'
    const array = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
    return new Blob([array], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  }

  async function buildPptxBlob(content) {
    await loadScriptOnce(LIB_URLS.pptx)
    const PptxGenJS = window.PptxGenJS
    if (!PptxGenJS) throw new Error('Библиотека презентаций не загрузилась.')
    const pptx = new PptxGenJS()
    pptx.layout = 'LAYOUT_WIDE'
    const slides = String(content || '')
      .split(/\r?\n\s*---\s*(?:\r?\n|$)/)
      .map((part) => part.trim())
      .filter(Boolean)
    if (slides.length === 0) slides.push('# Презентация')
    slides.forEach((slideText, index) => {
      const lines = slideText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      let title = ''
      const bullets = []
      lines.forEach((line) => {
        if (!title && /^#\s+/.test(line)) {
          title = line.replace(/^#\s+/, '')
          return
        }
        if (/^#{2,}\s+/.test(line)) {
          if (title) bullets.push(line.replace(/^#{2,}\s+/, ''))
          else title = line.replace(/^#{2,}\s+/, '')
          return
        }
        bullets.push(line.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, ''))
      })
      if (!title) title = `Слайд ${index + 1}`
      const slide = pptx.addSlide()
      slide.background = { color: 'F2EFE7' }
      slide.addText(title, {
        x: 0.6,
        y: 0.45,
        w: 12.1,
        h: 1.05,
        fontSize: 30,
        bold: true,
        color: '141414',
        fontFace: 'Arial',
      })
      slide.addShape(pptx.ShapeType.rect, {
        x: 0.62,
        y: 1.55,
        w: 1.15,
        h: 0.09,
        fill: { color: 'E8442A' },
        line: { color: 'E8442A' },
      })
      if (bullets.length > 0) {
        slide.addText(
          bullets.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })),
          {
            x: 0.78,
            y: 1.95,
            w: 11.8,
            h: 4.85,
            fontSize: 18,
            color: '2B2B2B',
            fontFace: 'Arial',
            valign: 'top',
          }
        )
      }
    })
    const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    let out
    try {
      out = await pptx.write({ outputType: 'arraybuffer' })
    } catch {
      out = await pptx.write({ outputType: 'blob' })
    }
    if (out instanceof ArrayBuffer) {
      return new Blob([out], { type: pptxMime })
    }
    if (out && out.buffer instanceof ArrayBuffer) {
      return new Blob([out.buffer], { type: pptxMime })
    }
    if (out instanceof Blob) {
      return new Blob([out], { type: pptxMime })
    }
    throw new Error('Не удалось собрать презентацию.')
  }

  async function downloadArtifact(artifact) {
    const type = String(artifact.type || 'txt').toLowerCase()
    let name = sanitizeFileName(artifact.name, type)
    if (type === 'pptx' && !/\.pptx$/i.test(name)) name = name.replace(/\.[a-z0-9]{1,6}$/i, '') + '.pptx'
    if (type === 'docx' && !/\.docx$/i.test(name)) name = name.replace(/\.[a-z0-9]{1,6}$/i, '') + '.docx'
    if (type === 'xlsx' && !/\.xlsx$/i.test(name)) name = name.replace(/\.[a-z0-9]{1,6}$/i, '') + '.xlsx'
    if (type === 'docx' || type === 'doc') {
      const blob = await buildDocxBlob(artifact.content)
      writeFileBytes(
        blob,
        name.replace(/\.doc$/i, '.docx')
      )
      return
    }
    if (type === 'xlsx' || type === 'xls') {
      const blob = await buildXlsxBlob(artifact.content)
      writeFileBytes(blob, name.replace(/\.xls$/i, '.xlsx'))
      return
    }
    if (type === 'pptx' || type === 'ppt') {
      const blob = await buildPptxBlob(artifact.content)
      writeFileBytes(blob, name.replace(/\.ppt$/i, '.pptx'))
      return
    }
    const mimeMap = {
      txt: 'text/plain;charset=utf-8',
      md: 'text/markdown;charset=utf-8',
      csv: 'text/csv;charset=utf-8',
      json: 'application/json;charset=utf-8',
      html: 'text/html;charset=utf-8',
      css: 'text/css;charset=utf-8',
      js: 'application/javascript;charset=utf-8',
      xml: 'application/xml;charset=utf-8',
    }
    const mime = mimeMap[type] || 'text/plain;charset=utf-8'
    writeFileBytes(new Blob([artifact.content], { type: mime }), name)
  }

  function createArtifactCard(artifact) {
    const card = document.createElement('div')
    card.className = 'artifact-card'

    const icon = document.createElement('div')
    icon.className = 'artifact-icon'
    icon.textContent = artifact.type.toUpperCase().slice(0, 4)

    const info = document.createElement('div')
    info.className = 'artifact-info'
    const name = document.createElement('div')
    name.className = 'artifact-name'
    name.textContent = artifact.name
    name.title = artifact.name
    const meta = document.createElement('div')
    meta.className = 'artifact-meta'
    meta.textContent = `${artifactTypeLabel(artifact.type)} · ${formatFileSize(new Blob([artifact.content]).size)}`
    info.appendChild(name)
    info.appendChild(meta)

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'artifact-download'
    btn.textContent = 'Скачать'
    btn.addEventListener('click', async () => {
      if (btn.disabled) return
      btn.disabled = true
      const prev = btn.textContent
      btn.textContent = 'Готовлю…'
      try {
        await downloadArtifact(artifact)
        btn.textContent = 'Готово'
        window.setTimeout(() => {
          btn.textContent = prev
          btn.disabled = false
        }, 1200)
      } catch (err) {
        btn.textContent = prev
        btn.disabled = false
        toast(`Не удалось создать файл: ${err && err.message ? err.message : 'ошибка'}`, 'error')
      }
    })

    card.appendChild(icon)
    card.appendChild(info)
    card.appendChild(btn)
    return card
  }

  function renderMessages() {
    els.messages.textContent = ''
    const messages = currentMessages()

    let lastUserText = ''
    messages.forEach((msg) => {
      const isStreaming = state.streamingMessageId === msg.id
      const rawContent = msg.content || ''
      let displayContent = rawContent
      let artifacts = []
      let pendingArtifacts = []
      if (msg.role === 'user') {
        lastUserText = rawContent
      } else if (isStreaming) {
        const streamingParsed = parseStreamingFileBlocks(rawContent)
        displayContent = streamingParsed.text
        pendingArtifacts = streamingParsed.pending
      } else {
        if (/```file[: ]?/i.test(rawContent)) {
          const parsed = extractFileArtifacts(rawContent)
          displayContent = parsed.text
          artifacts = parsed.artifacts
        } else if (rawContent.includes('```')) {
          const fallback = extractFallbackFileArtifacts(rawContent, lastUserText)
          if (fallback.artifacts.length > 0) {
            displayContent = fallback.text
            artifacts = fallback.artifacts
          }
        }
      }
      const wrap = document.createElement('div')
      wrap.className = `msg ${msg.role}${isStreaming ? ' streaming' : ''}`
      wrap.dataset.id = msg.id

      const role = document.createElement('div')
      role.className = 'msg-role'
      role.textContent = msg.role === 'user' ? 'Вы' : 'ИИ'
      wrap.appendChild(role)

      if (msg.thinking) {
        const details = document.createElement('details')
        details.className = 'thinking-block'
        details.open = isStreaming
        const summary = document.createElement('summary')
        summary.textContent = 'Размышления'
        const thinkingText = document.createElement('div')
        thinkingText.className = 'thinking-text'
        thinkingText.innerHTML = window.renderMarkdown(msg.thinking)
        details.appendChild(summary)
        details.appendChild(thinkingText)
        wrap.appendChild(details)
      }

      const hasContent = typeof displayContent === 'string' && displayContent.length > 0
      const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0
      const hasArtifacts = artifacts.length > 0
      if (hasContent || isStreaming || (!hasAttachments && !hasArtifacts)) {
        const bubble = document.createElement('div')
        bubble.className = 'bubble'
        if (msg.role === 'assistant') {
          bubble.innerHTML = window.renderMarkdown(displayContent)
        } else {
          bubble.textContent = displayContent
        }
        wrap.appendChild(bubble)
      }

      if (hasArtifacts) {
        const list = document.createElement('div')
        list.className = 'artifacts-list'
        artifacts.forEach((artifact) => list.appendChild(createArtifactCard(artifact)))
        wrap.appendChild(list)
      }
      if (pendingArtifacts.length > 0) {
        renderPendingArtifacts(wrap, pendingArtifacts)
      }

      if (hasAttachments) {
        const attWrap = document.createElement('div')
        attWrap.className = 'msg-attachments'
        msg.attachments.forEach((att) => {
          const chip = document.createElement('div')
          chip.className = 'msg-attachment'
          if (att.kind === 'image' && att.previewUrl) {
            const img = document.createElement('img')
            img.src = att.previewUrl
            img.alt = att.name || 'Фото'
            chip.appendChild(img)
          } else {
            const icon = document.createElement('span')
            icon.className = 'attachment-file-icon'
            icon.textContent = att.kind === 'image' ? 'IMG' : att.kind === 'text' ? 'TXT' : 'FILE'
            chip.appendChild(icon)
          }
          const name = document.createElement('span')
          name.textContent = att.name || 'файл'
          name.title = att.name || ''
          chip.appendChild(name)
          attWrap.appendChild(chip)
        })
        wrap.appendChild(attWrap)
      }

      if (Array.isArray(msg.sources) && msg.sources.length > 0) {
        const sources = document.createElement('div')
        sources.className = 'sources'
        const title = document.createElement('div')
        title.className = 'sources-title'
        title.textContent = 'Источники'
        const list = document.createElement('div')
        list.className = 'sources-list'
        msg.sources.forEach((src) => {
          if (!src || typeof src.url !== 'string' || !/^https?:\/\//i.test(src.url)) return
          const link = document.createElement('a')
          link.className = 'source-link'
          link.href = src.url
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          link.textContent = src.title || src.url
          const host = document.createElement('span')
          host.className = 'source-host'
          try {
            host.textContent = new URL(src.url).hostname
          } catch {
            host.textContent = src.url
          }
          link.appendChild(host)
          list.appendChild(link)
        })
        sources.appendChild(title)
        sources.appendChild(list)
        wrap.appendChild(sources)
      }

      if (msg.role === 'assistant' && state.streamingMessageId !== msg.id && hasContent) {
        const actions = document.createElement('div')
        actions.className = 'msg-actions'

        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'replay-btn'
        btn.dataset.replay = msg.id
        if (state.playingId === msg.id) btn.classList.add('playing')
        if (state.loadingAudioId === msg.id) btn.disabled = true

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

    const activeConvId = currentConversation() ? currentConversation().id : null
    const activeStreaming = state.isSending && state.streamingConversationId === activeConvId
    if (activeStreaming && !state.streamingMessageId) {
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

    const empty = messages.length === 0 && !activeStreaming
    els.welcome.classList.toggle('hidden', !empty)
    els.chat.scrollTop = els.chat.scrollHeight
  }

  function renderAll() {
    renderConversations()
    renderMessages()
    updateReplayButtons()
    updateSendState()
  }

  function updateStreamingMessageUI(id, msg) {
    const node = els.messages.querySelector(`.msg[data-id="${id}"]`)
    if (!node) return
    const parsed = parseStreamingFileBlocks(msg.content || '')
    const bubble = node.querySelector('.bubble')
    if (bubble) bubble.innerHTML = window.renderMarkdown(parsed.text)
    const thinking = node.querySelector('.thinking-text')
    if (thinking) thinking.innerHTML = window.renderMarkdown(msg.thinking || '')
    renderPendingArtifacts(node, parsed.pending)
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

  const SEND_ICON =
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 12l16-8-6 8 6 8-16-8Z" fill="currentColor"/></svg>'
  const STOP_ICON =
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/></svg>'

  function updateSendState() {
    const conv = currentConversation()
    const activeStreaming = state.isSending && state.streamingConversationId === (conv ? conv.id : null)
    if (activeStreaming) {
      els.sendBtn.disabled = false
      els.sendBtn.classList.add('stop')
      els.sendBtn.setAttribute('aria-label', 'Остановить ответ')
      els.sendBtn.title = 'Остановить ответ'
      els.sendBtn.innerHTML = STOP_ICON
      return
    }
    const uploading = state.addingFilesCount > 0
    const hasText = els.input.value.trim().length > 0
    const hasFiles = state.pendingAttachments.length > 0
    els.sendBtn.classList.remove('stop')
    els.sendBtn.setAttribute('aria-label', 'Отправить')
    els.sendBtn.innerHTML = SEND_ICON
    els.sendBtn.disabled = uploading || state.isSending || (!hasText && !hasFiles)
    els.sendBtn.title = uploading
      ? 'Дождись загрузки вложений…'
      : state.isSending
        ? 'ИИ отвечает в другом чате…'
        : 'Отправить'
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
    const { _kind, _signal, ...fetchOptions } = options || {}
    let userAborted = false
    const onExternalAbort = () => {
      userAborted = true
      controller.abort()
    }
    if (_signal) {
      if (_signal.aborted) {
        userAborted = true
        controller.abort()
      } else {
        _signal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }
    const timer = window.setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(url, { ...fetchOptions, signal: controller.signal })
    } catch (err) {
      if (userAborted || (_signal && _signal.aborted)) {
        throw new AppError('Генерация остановлена.', { kind: 'aborted' })
      }
      if (err && err.name === 'AbortError') {
        throw new AppError('Превышено время ожидания ответа. Проверь соединение и попробуй ещё раз.', {
          kind: _kind,
        })
      }
      if (err instanceof TypeError) {
        throw new AppError(
          'Сетевая ошибка или запрос заблокирован CORS. Проверь подключение к интернету и попробуй ещё раз.',
          { kind: _kind, cors: true }
        )
      }
      throw err
    } finally {
      window.clearTimeout(timer)
      if (_signal) _signal.removeEventListener('abort', onExternalAbort)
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

  async function requestLLM(history, handlers = {}) {
    const s = state.settings
    const messages = []
    if (s.systemPrompt.trim()) {
      messages.push({ role: 'system', content: s.systemPrompt.trim() })
    }
    history.forEach((m) => {
      const payload = { role: m.role, content: m.content || '' }
      if (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length > 0) {
        payload.attachments = m.attachments.map((a) => ({
          name: a.name,
          kind: a.kind,
          mimeType: a.mimeType,
          size: a.size,
          text: a.kind === 'text' ? a.text || '' : undefined,
          data: a.kind !== 'text' ? a.data || '' : undefined,
        }))
      }
      messages.push(payload)
    })

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
    }
    if (state.authToken) headers.Authorization = `Bearer ${state.authToken}`

    const controller = new AbortController()
    state.currentLlmController = controller
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 180000)

    try {
      let resp
      try {
        resp = await fetch(`${API_BASE}/api/chat`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            messages,
            thinking: state.thinkingMode,
            webSearch: state.webSearchMode,
          }),
          signal: controller.signal,
        })
      } catch (err) {
        if (state.stopRequested || (controller.signal.aborted && !timedOut)) {
          throw new AppError('Генерация остановлена.', { kind: 'aborted' })
        }
        if (timedOut || (err && err.name === 'AbortError')) {
          throw new AppError('Превышено время ожидания ответа. Проверь соединение и попробуй ещё раз.', { kind: 'llm' })
        }
        if (err instanceof TypeError) {
          throw new AppError(
            'Сетевая ошибка или запрос заблокирован CORS. Проверь подключение к интернету и попробуй ещё раз.',
            { kind: 'llm', cors: true }
          )
        }
        throw err
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase()

      if (!resp.ok) {
        let data = null
        try {
          data = await resp.json()
        } catch {
          data = null
        }
        const message =
          (data && typeof data.error === 'string' && data.error) || `Сервер ИИ вернул ошибку ${resp.status}.`
        throw new AppError(message, { kind: 'llm', status: resp.status })
      }

      let fullContent = ''
      let fullThinking = ''
      let sources = []
      let streamError = null

      const handleEvent = (json) => {
        if (!json || typeof json !== 'object') return
        if (json.type === 'sources') {
          sources = Array.isArray(json.sources) ? json.sources : []
          if (handlers.onSources) handlers.onSources(sources)
          return
        }
        if (json.type === 'thinking' && typeof json.delta === 'string') {
          fullThinking += json.delta
          if (handlers.onThinking) handlers.onThinking(fullThinking)
          return
        }
        if (json.type === 'content' && typeof json.delta === 'string') {
          fullContent += json.delta
          if (handlers.onContent) handlers.onContent(fullContent)
          return
        }
        if (json.type === 'error') {
          streamError = new AppError(json.error || 'Ошибка генерации ответа.', { kind: 'llm' })
          return
        }
        // Backward-compatible OpenAI chunk format
        const choice = json.choices && json.choices[0]
        const delta = choice && (choice.delta || choice.message)
        if (delta) {
          let piece = ''
          if (typeof delta.content === 'string') piece = delta.content
          else if (Array.isArray(delta.content)) {
            piece = delta.content
              .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
              .join('')
          }
          if (piece) {
            fullContent += piece
            if (handlers.onContent) handlers.onContent(fullContent)
          }
        }
      }

      if (contentType.includes('application/json')) {
        const data = await resp.json()
        if (data && typeof data.content === 'string') fullContent = data.content
        if (data && typeof data.thinking === 'string') fullThinking = data.thinking
        if (data && Array.isArray(data.sources)) sources = data.sources
        if (fullThinking && handlers.onThinking) handlers.onThinking(fullThinking)
        if (fullContent && handlers.onContent) handlers.onContent(fullContent)
        if (sources.length && handlers.onSources) handlers.onSources(sources)
      } else {
        if (!resp.body) {
          throw new AppError('Браузер не поддерживает потоковый ответ сервера.', { kind: 'llm' })
        }
        const reader = resp.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        try {
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })

            let newlineIndex
            while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, newlineIndex).replace(/\r$/, '')
              buffer = buffer.slice(newlineIndex + 1)
              if (!line.startsWith('data:')) continue
              const payload = line.slice(5).trim()
              if (!payload || payload === '[DONE]') continue
              let json
              try {
                json = JSON.parse(payload)
              } catch {
                continue
              }
              handleEvent(json)
              if (streamError) throw streamError
            }
          }
        } catch (err) {
          if (streamError) throw streamError
          if (state.stopRequested || (controller.signal.aborted && !timedOut)) {
            throw new AppError('Генерация остановлена.', { kind: 'aborted' })
          }
          if (timedOut) {
            throw new AppError('Превышено время ожидания ответа. Проверь соединение и попробуй ещё раз.', { kind: 'llm' })
          }
          throw err
        }
      }

      if (streamError) throw streamError
      const content = fullContent.trim()
      if (!content) {
        throw new AppError('Сервер ИИ вернул пустой ответ. Попробуй ещё раз.', { kind: 'llm' })
      }
      return {
        content,
        thinking: fullThinking.trim(),
        sources,
      }
    } finally {
      window.clearTimeout(timer)
      if (state.currentLlmController === controller) state.currentLlmController = null
    }
  }

  async function sendMessage() {
    if (state.isSending || state.addingFilesCount > 0) return
    if ('Notification' in window && Notification.permission === 'default') {
      requestNotifications()
    }
    const text = els.input.value.trim()
    const attachments = state.pendingAttachments.slice()
    if (!text && attachments.length === 0) return
    if (
      text &&
      !state.webSearchMode &&
      /(в интернете|в инете|в сети|погугли|загугли|поищи в|найди в интернете|найди в сети|глянь в инете|посмотри в интернете)/i.test(text)
    ) {
      state.webSearchMode = true
      setModeButton(els.searchToggle, true)
      saveModes()
    }

    const conv = ensureActiveConversation()
    const userMsg = {
      id: makeId(),
      role: 'user',
      content: text,
      attachments,
    }
    conv.messages.push(userMsg)
    if (conv.messages.filter((m) => m.role === 'user').length === 1) {
      conv.title = titleFromText(text || (attachments[0] && attachments[0].name) || 'Новый чат')
    }
    touchConversation(conv)
    state.pendingAttachments = []
    renderAttachments()
    persistState()
    els.input.value = ''
    autoResizeInput()
    state.isSending = true
    state.streamingMessageId = null
    state.streamingConversationId = conv.id
    state.stopRequested = false
    let pendingSources = []
    renderConversations()
    renderMessages()
    updateSendState()

    const ensureStreamingMessage = () => {
      let assistantMsg = conv.messages.find(
        (m) => m.id === state.streamingMessageId && m.role === 'assistant'
      )
      if (!assistantMsg) {
        assistantMsg = { id: makeId(), role: 'assistant', content: '', thinking: '', sources: pendingSources }
        conv.messages.push(assistantMsg)
        state.streamingMessageId = assistantMsg.id
        if (state.activeId === conv.id) renderMessages()
      }
      return assistantMsg
    }

    try {
      const result = await requestLLM(conv.messages, {
        onSources: (sources) => {
          pendingSources = sources
        },
        onThinking: (fullThinking) => {
          const assistantMsg = ensureStreamingMessage()
          if (!assistantMsg.sources || assistantMsg.sources.length === 0) assistantMsg.sources = pendingSources
          assistantMsg.thinking = fullThinking
          touchConversation(conv)
          if (state.activeId === conv.id) updateStreamingMessageUI(assistantMsg.id, assistantMsg)
        },
        onContent: (fullContent) => {
          const assistantMsg = ensureStreamingMessage()
          if (!assistantMsg.sources || assistantMsg.sources.length === 0) assistantMsg.sources = pendingSources
          assistantMsg.content = fullContent
          touchConversation(conv)
          if (state.activeId === conv.id) updateStreamingMessageUI(assistantMsg.id, assistantMsg)
        },
      })

      let assistantMsg = conv.messages.find(
        (m) => m.id === state.streamingMessageId && m.role === 'assistant'
      )
      if (!assistantMsg) {
        assistantMsg = {
          id: makeId(),
          role: 'assistant',
          content: result.content,
          thinking: result.thinking,
          sources: result.sources.length ? result.sources : pendingSources,
        }
        conv.messages.push(assistantMsg)
      } else {
        assistantMsg.content = result.content
        assistantMsg.thinking = result.thinking || assistantMsg.thinking || ''
        assistantMsg.sources = result.sources.length ? result.sources : pendingSources.length ? pendingSources : assistantMsg.sources || []
      }
      touchConversation(conv)
      state.streamingMessageId = null
      state.streamingConversationId = null
      state.isSending = false
      persistState()
      renderConversations()
      if (state.activeId === conv.id) renderMessages()
      updateSendState()

      notifyResponse(conv, result.content)
      if (state.settings.autoSpeak) {
        speakMessage(assistantMsg.id).catch((err) => {
          showError(err, 'tts')
        })
      }
    } catch (err) {
      const partial = state.streamingMessageId
        ? conv.messages.find((m) => m.id === state.streamingMessageId && m.role === 'assistant')
        : null

      if ((err instanceof AppError && err.kind === 'aborted') || state.stopRequested) {
        state.stopRequested = false
        state.currentLlmController = null
        state.isSending = false
        state.streamingMessageId = null
        state.streamingConversationId = null
        if (partial) {
          partial.content = (partial.content || '').trim()
          partial.thinking = (partial.thinking || '').trim()
          if (partial.content || partial.thinking) {
            touchConversation(conv)
            persistState()
          } else {
            conv.messages = conv.messages.filter((m) => m.id !== partial.id)
          }
        }
        renderConversations()
        if (state.activeId === conv.id) renderMessages()
        updateSendState()
        toast('Ответ остановлен.', 'info', 2200)
        return
      }

      state.isSending = false
      state.streamingMessageId = null
      state.streamingConversationId = null
      if (partial) {
        partial.content = (partial.content || '').trim()
        partial.thinking = (partial.thinking || '').trim()
        if (!partial.content && !partial.thinking) {
          conv.messages = conv.messages.filter((m) => m.id !== partial.id)
        } else {
          touchConversation(conv)
          persistState()
        }
      }
      renderConversations()
      if (state.activeId === conv.id) renderMessages()
      updateSendState()
      showError(err, 'llm')
      if (err instanceof AppError && err.kind === 'config') {
        openSettings('settings')
      }
    }
  }

  function stopGeneration() {
    if (state.currentLlmController) {
      state.stopRequested = true
      try {
        state.currentLlmController.abort()
      } catch {
        // ignore
      }
    }
    stopAudio()
  }

  /* ---------------------------- TTS ---------------------------- */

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

  async function speakMessage(id) {
    const msg = currentMessages().find((m) => m.id === id && m.role === 'assistant')
    if (!msg) return
    await speakLocal(msg.content, id)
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
    const conv = currentConversation()
    if (!conv || conv.messages.length === 0) {
      toast('Текущий чат уже пуст.', 'info')
      return
    }
    if (!window.confirm('Очистить сообщения в этом чате? Это действие нельзя отменить.')) return
    stopAudio()
    state.audioCache.forEach((url) => URL.revokeObjectURL(url))
    state.audioCache.clear()
    conv.messages = []
    conv.title = 'Новый чат'
    touchConversation(conv)
    state.loadingAudioId = null
    state.isSending = false
    persistState()
    renderAll()
    toast('Чат очищен.', 'success')
  }

  /* ---------------------------- Attachments & modes ---------------------------- */

  const MAX_FILE_SIZE = 8 * 1024 * 1024
  const MAX_TOTAL_SIZE = 10 * 1024 * 1024
  const MAX_FILES = 5

  function guessMimeType(name, type) {
    if (type) return type
    const n = String(name || '').toLowerCase()
    if (/\.(jpe?g)$/.test(n)) return 'image/jpeg'
    if (/\.png$/.test(n)) return 'image/png'
    if (/\.webp$/.test(n)) return 'image/webp'
    if (/\.gif$/.test(n)) return 'image/gif'
    if (/\.(heic|heif)$/.test(n)) return 'image/heic'
    if (/\.pdf$/.test(n)) return 'application/pdf'
    if (/\.txt$/.test(n)) return 'text/plain'
    if (/\.csv$/.test(n)) return 'text/csv'
    if (/\.json$/.test(n)) return 'application/json'
    if (/\.html?$/.test(n)) return 'text/html'
    if (/\.md$/.test(n)) return 'text/markdown'
    return 'application/octet-stream'
  }

  function formatFileSize(bytes) {
    const n = Number(bytes) || 0
    if (n < 1024) return `${n} Б`
    if (n < 1024 * 1024) return `${Math.round(n / 1024)} КБ`
    return `${(n / (1024 * 1024)).toFixed(1)} МБ`
  }

  function isTextFile(file) {
    const type = (file.type || '').toLowerCase()
    if (type.startsWith('text/')) return true
    if (['application/json', 'application/xml', 'application/javascript', 'application/x-yaml', 'application/x-sh'].includes(type)) {
      return true
    }
    const name = (file.name || '').toLowerCase()
    return /\.(txt|md|markdown|json|csv|tsv|xml|yaml|yml|toml|ini|cfg|conf|log|js|mjs|cjs|ts|tsx|jsx|css|scss|html|htm|py|java|c|cpp|h|hpp|cs|go|rs|rb|php|sh|bash|zsh|sql|env|gitignore)$/i.test(name)
  }

  async function readFileAsText(file) {
    if (typeof file.text === 'function') {
      try {
        return await file.text()
      } catch {
        // fallback to FileReader
      }
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'))
      reader.readAsText(file)
    })
  }

  async function readFileAsBase64(file) {
    if (typeof file.arrayBuffer === 'function') {
      try {
        const buffer = await file.arrayBuffer()
        const bytes = new Uint8Array(buffer)
        let binary = ''
        const chunk = 0x8000
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
        }
        return btoa(binary)
      } catch {
        // fallback to FileReader
      }
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('Не удалось прочитать файл'))
      reader.readAsDataURL(file)
    })
    return dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : dataUrl
  }

  function pendingTotalSize() {
    return state.pendingAttachments.reduce((sum, a) => sum + (Number(a.size) || 0), 0)
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || [])
    if (files.length === 0) return
    state.addingFilesCount += 1
    renderAttachments()
    updateSendState()
    try {
      for (const file of files) {
      if (state.pendingAttachments.length >= MAX_FILES) {
        toast(`Можно прикрепить не больше ${MAX_FILES} файлов за раз.`, 'error')
        break
      }
      if (file.size > MAX_FILE_SIZE) {
        toast(`Файл «${file.name}» больше 5 МБ и не добавлен.`, 'error')
        continue
      }
      if (pendingTotalSize() + file.size > MAX_TOTAL_SIZE) {
        toast('Суммарный размер вложений превышает 10 МБ.', 'error')
        break
      }
      const mime = guessMimeType(file.name, file.type)
      const kind = mime.startsWith('image/') ? 'image' : isTextFile({ name: file.name, type: mime }) ? 'text' : 'file'
      const entry = {
        id: makeId(),
        name: file.name || 'файл',
        type: mime,
        size: file.size || 0,
        kind,
        mimeType: mime,
      }
      try {
        if (kind === 'text') {
          let text = await readFileAsText(file)
          if (text.length > 40000) text = `${text.slice(0, 40000)}\n…`
          entry.text = text
        } else {
          entry.data = await readFileAsBase64(file)
          if (kind === 'image') entry.previewUrl = URL.createObjectURL(file)
        }
        state.pendingAttachments.push(entry)
      } catch (err) {
        console.warn('Attachment read failed', err)
        toast(`Не удалось прочитать файл «${file.name}»${err && err.message ? `: ${err.message}` : ''}.`, 'error')
      }
      }
    } finally {
      state.addingFilesCount = Math.max(0, state.addingFilesCount - 1)
      renderAttachments()
      updateSendState()
    }
  }

  function removeAttachment(id) {
    const att = state.pendingAttachments.find((a) => a.id === id)
    if (att && att.previewUrl) {
      try {
        URL.revokeObjectURL(att.previewUrl)
      } catch {
        // ignore
      }
    }
    state.pendingAttachments = state.pendingAttachments.filter((a) => a.id !== id)
    renderAttachments()
    updateSendState()
  }

  function renderAttachments() {
    els.attachments.textContent = ''
    const list = state.pendingAttachments
    const isLoading = state.addingFilesCount > 0
    els.attachments.classList.toggle('hidden', list.length === 0 && !isLoading)
    if (isLoading) {
      const loading = document.createElement('div')
      loading.className = 'attachment-chip attachment-loading'
      const icon = document.createElement('div')
      icon.className = 'attachment-file-icon'
      icon.textContent = '…'
      const meta = document.createElement('div')
      meta.className = 'attachment-meta'
      const name = document.createElement('div')
      name.className = 'attachment-name'
      name.textContent = 'Загрузка вложения…'
      meta.appendChild(name)
      loading.appendChild(icon)
      loading.appendChild(meta)
      els.attachments.appendChild(loading)
    }
    list.forEach((att) => {
      const chip = document.createElement('div')
      chip.className = 'attachment-chip'

      if (att.kind === 'image' && att.previewUrl) {
        const img = document.createElement('img')
        img.className = 'attachment-thumb'
        img.src = att.previewUrl
        img.alt = att.name || 'Фото'
        chip.appendChild(img)
      } else {
        const icon = document.createElement('div')
        icon.className = 'attachment-file-icon'
        icon.textContent = att.kind === 'text' ? 'TXT' : att.kind === 'image' ? 'IMG' : 'FILE'
        chip.appendChild(icon)
      }

      const meta = document.createElement('div')
      meta.className = 'attachment-meta'
      const name = document.createElement('div')
      name.className = 'attachment-name'
      name.textContent = att.name || 'файл'
      name.title = att.name || ''
      const size = document.createElement('div')
      size.className = 'attachment-size'
      size.textContent = formatFileSize(att.size)
      meta.appendChild(name)
      meta.appendChild(size)
      chip.appendChild(meta)

      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'attachment-remove'
      remove.setAttribute('aria-label', `Убрать ${att.name || 'файл'}`)
      remove.title = 'Убрать'
      remove.textContent = '×'
      remove.addEventListener('click', () => removeAttachment(att.id))
      chip.appendChild(remove)

      els.attachments.appendChild(chip)
    })
  }

  function setModeButton(btn, active) {
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-pressed', String(active))
  }

  function toggleThinkingMode() {
    state.thinkingMode = !state.thinkingMode
    setModeButton(els.thinkingToggle, state.thinkingMode)
    saveModes()
  }

  function toggleWebSearchMode() {
    state.webSearchMode = !state.webSearchMode
    setModeButton(els.searchToggle, state.webSearchMode)
    saveModes()
  }

  function triggerFileInput(input) {
    if (input) input.click()
  }

  /* ---------------------------- Notifications ---------------------------- */

  function updateNotifyUI() {
    if (!els.notifyBtn || !els.notifyText) return
    if (!('Notification' in window)) {
      els.notifyText.textContent = 'Уведомления не поддерживаются этим браузером.'
      els.notifyBtn.classList.add('hidden')
      return
    }
    if (Notification.permission === 'granted') {
      els.notifyText.textContent = 'Уведомления включены: браузер сообщит, когда ИИ ответит.'
      els.notifyBtn.textContent = 'Уведомления включены'
      els.notifyBtn.disabled = true
    } else if (Notification.permission === 'denied') {
      els.notifyText.textContent = 'Уведомления запрещены в настройках браузера для этого сайта.'
      els.notifyBtn.classList.add('hidden')
    } else {
      els.notifyText.textContent = 'Разреши уведомления, чтобы браузер сообщал, когда ИИ ответил.'
      els.notifyBtn.textContent = 'Включить уведомления'
      els.notifyBtn.disabled = false
      els.notifyBtn.classList.remove('hidden')
    }
  }

  async function requestNotifications() {
    if (!('Notification' in window)) {
      toast('Уведомления не поддерживаются этим браузером.', 'info')
      updateNotifyUI()
      return
    }
    if (Notification.permission === 'granted') {
      updateNotifyUI()
      return
    }
    if (Notification.permission === 'denied') {
      toast('Уведомления запрещены в настройках браузера для этого сайта.', 'error')
      updateNotifyUI()
      return
    }
    try {
      const permission = await Notification.requestPermission()
      updateNotifyUI()
      if (permission === 'granted') toast('Уведомления включены.', 'success')
      else if (permission === 'denied') toast('Уведомления отключены в браузере.', 'info')
    } catch {
      // ignore
    }
  }

  function notifyResponse(conv, content) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return
    try {
      let body = String(content || '').trim()
      if (body.includes('```file:')) {
        body = 'Файл готов — открой чат, чтобы скачать.'
      } else {
        body = body.replace(/[#*`_>\-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
        if (!body) body = 'Ответ готов.'
      }
      const title = conv && conv.title && conv.title !== 'Новый чат' ? `ИИ ответил · ${conv.title}` : 'ИИ ответил'
      const notification = new Notification(title, {
        body,
        icon: 'favicon.svg',
        tag: 'voicechat-answer',
        renotify: true,
      })
      notification.onclick = () => {
        window.focus()
        notification.close()
      }
    } catch {
      // ignore notification errors
    }
  }

  /* ---------------------------- Events ---------------------------- */

  const settingInputs = [els.systemPrompt, els.localVoice, els.autoSpeak]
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

  els.openSettings.addEventListener('click', () => openSettings())
  els.closeSettings.addEventListener('click', closeSettings)
  els.welcomeSettings.addEventListener('click', () => openSettings('settings'))
  els.backdrop.addEventListener('click', closeSettings)

  els.tabSettings.addEventListener('click', () => setSidebarTab('settings'))
  els.tabChats.addEventListener('click', () => setSidebarTab('chats'))
  els.newChatBtn.addEventListener('click', newChat)

  els.settingsLoginBtn.addEventListener('click', () => openAuth('login'))
  els.settingsLogoutBtn.addEventListener('click', logout)

  els.authForm.addEventListener('submit', submitAuth)
  els.authClose.addEventListener('click', closeAuth)
  els.authBackdrop.addEventListener('click', closeAuth)
  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode))
  })

  els.notifyBtn.addEventListener('click', requestNotifications)
  els.thinkingToggle.addEventListener('click', toggleThinkingMode)
  els.searchToggle.addEventListener('click', toggleWebSearchMode)
  els.galleryBtn.addEventListener('click', () => triggerFileInput(els.galleryInput))
  els.fileBtn.addEventListener('click', () => triggerFileInput(els.fileInput))
  els.cameraBtn.addEventListener('click', () => triggerFileInput(els.cameraInput))

  els.galleryInput.addEventListener('change', async (event) => {
    const input = event.target
    const files = Array.from(input.files || [])
    await addFiles(files)
    input.value = ''
  })
  els.fileInput.addEventListener('change', async (event) => {
    const input = event.target
    const files = Array.from(input.files || [])
    await addFiles(files)
    input.value = ''
  })
  els.cameraInput.addEventListener('change', async (event) => {
    const input = event.target
    const files = Array.from(input.files || [])
    await addFiles(files)
    input.value = ''
  })

  els.composer.addEventListener('submit', (event) => {
    event.preventDefault()
    const conv = currentConversation()
    const activeStreaming = state.isSending && state.streamingConversationId === (conv ? conv.id : null)
    if (activeStreaming) {
      stopGeneration()
      return
    }
    if (state.isSending || state.addingFilesCount > 0) return
    sendMessage()
  })

  els.input.addEventListener('input', () => {
    autoResizeInput()
    updateSendState()
  })

  els.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      if (!state.isSending && state.addingFilesCount === 0) sendMessage()
    }
  })

  els.micBtn.addEventListener('click', toggleRecognition)
  els.newChatTopbar.addEventListener('click', newChat)

  els.messages.addEventListener('click', (event) => {
    const btn = event.target.closest ? event.target.closest('.copy-code-btn') : null
    if (!btn) return
    const block = btn.closest('.code-block')
    const codeEl = block ? block.querySelector('pre code') : null
    const text = codeEl ? codeEl.textContent : ''
    if (!text) return
    window.copyTextToClipboard(text).then(() => {
      const prev = btn.textContent
      btn.textContent = 'Скопировано'
      btn.classList.add('copied')
      window.setTimeout(() => {
        btn.textContent = prev || 'Скопировать'
        btn.classList.remove('copied')
      }, 1600)
    })
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!els.authModal.classList.contains('hidden')) {
        closeAuth()
        return
      }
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

  const local = loadLocalState()
  state.conversations = local.conversations
  state.activeId = local.activeId

  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => populateLocalVoices()
  }
  fillForm()
  initSpeechRecognition()
  setSidebarTab('settings')
  updateNotifyUI()
  setModeButton(els.thinkingToggle, state.thinkingMode)
  setModeButton(els.searchToggle, state.webSearchMode)
  renderAttachments()
  renderAll()
  autoResizeInput()
  updateAccountUI()
  restoreSession()
})()
