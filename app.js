(() => {
  'use strict'

  const API_BASE = 'https://api.703070.xyz'
  const SETTINGS_KEY = 'voicechat.settings.v1'
  const LOCAL_STATE_KEY = 'voicechat.state.v1'
  const AUTH_KEY = 'voicechat.auth.token'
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
    welcomeAuth: $('welcome-auth'),
    savedBadge: $('saved-badge'),
    tabSettings: $('tab-settings'),
    tabChats: $('tab-chats'),
    panelSettings: $('panel-settings'),
    panelChats: $('panel-chats'),
    chatsCount: $('chats-count'),
    chatsList: $('chats-list'),
    chatsNote: $('chats-note'),
    newChatBtn: $('new-chat-btn'),
    llmBaseUrl: $('llmBaseUrl'),
    llmApiKey: $('llmApiKey'),
    llmModel: $('llmModel'),
    systemPrompt: $('systemPrompt'),
    ttsProvider: $('ttsProvider'),
    ttsEndpointField: $('ttsEndpointField'),
    ttsEndpoint: $('ttsEndpoint'),
    ttsKeyField: $('ttsKeyField'),
    ttsApiKey: $('ttsApiKey'),
    ttsVoiceField: $('ttsVoiceField'),
    ttsVoiceId: $('ttsVoiceId'),
    ttsModel: $('ttsModel'),
    ttsModelField: $('ttsModelField'),
    voiceHint: $('voice-hint'),
    localVoiceField: $('localVoiceField'),
    localVoice: $('localVoice'),
    localVoiceHint: $('localVoiceHint'),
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
    accountBtn: $('account-btn'),
    userChip: $('user-chip'),
    logoutBtn: $('logout-btn'),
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
            .map((m) => ({
              id: typeof m.id === 'string' && m.id ? m.id : makeId(),
              role: m.role,
              content: m.content,
            }))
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

  function persistLocalState() {
    try {
      sessionStorage.setItem(
        LOCAL_STATE_KEY,
        JSON.stringify({
          conversations: state.conversations,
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
      conversations: state.conversations.map((c) => ({
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        messages: c.messages.map((m) => ({ id: m.id, role: m.role, content: m.content })),
      })),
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
        ...DEFAULT_SETTINGS,
        ...cloud.settings,
        settingsVersion: SETTINGS_VERSION,
        autoSpeak: Boolean(cloud.settings.autoSpeak),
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
    updateProviderFields()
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

  function isMobile() {
    return window.matchMedia('(max-width: 960px)').matches
  }

  function openSettings(tab) {
    if (tab === 'settings' || tab === 'chats') setSidebarTab(tab)
    els.app.classList.add('settings-open')
    if (isMobile() && state.sidebarTab === 'settings') {
      window.setTimeout(() => els.llmBaseUrl.focus(), 260)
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
      els.accountBtn.classList.add('hidden')
      els.userChip.textContent = `@${state.user.username}`
      els.userChip.classList.remove('hidden')
      els.logoutBtn.classList.remove('hidden')
      els.welcomeAuth.classList.add('hidden')
      els.chatsNote.textContent = 'Чаты сохраняются в аккаунте и доступны на других устройствах.'
    } else {
      els.accountBtn.classList.remove('hidden')
      els.userChip.classList.add('hidden')
      els.logoutBtn.classList.add('hidden')
      els.welcomeAuth.classList.remove('hidden')
      els.chatsNote.textContent = 'Войди в аккаунт, чтобы история чатов сохранялась на сервере и была доступна с других устройств.'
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

  function renderMessages() {
    els.messages.textContent = ''
    const messages = currentMessages()

    messages.forEach((msg) => {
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

    const empty = messages.length === 0 && !state.isSending
    els.welcome.classList.toggle('hidden', !empty)
    els.chat.scrollTop = els.chat.scrollHeight
  }

  function renderAll() {
    renderConversations()
    renderMessages()
    updateReplayButtons()
    updateSendState()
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
    const { _kind, ...fetchOptions } = options || {}
    try {
      return await fetch(url, { ...fetchOptions, signal: controller.signal })
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new AppError('Превышено время ожидания ответа. Проверь соединение и попробуй ещё раз.', {
          kind: _kind,
        })
      }
      if (err instanceof TypeError) {
        throw new AppError(
          'Сетевая ошибка или запрос заблокирован CORS. Проверь URL и интернет. Если ключ верный, но запрос не проходит — API, скорее всего, не разрешает вызовы из браузера (CORS): используй endpoint с поддержкой CORS или свой CORS-прокси.',
          { kind: _kind, cors: true }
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

    const conv = ensureActiveConversation()
    const userMsg = { id: makeId(), role: 'user', content: text }
    conv.messages.push(userMsg)
    if (conv.messages.filter((m) => m.role === 'user').length === 1) {
      conv.title = titleFromText(text)
    }
    touchConversation(conv)
    persistState()
    els.input.value = ''
    autoResizeInput()
    state.isSending = true
    renderConversations()
    renderMessages()
    updateSendState()

    try {
      const content = await requestLLM(conv.messages)
      const assistantMsg = { id: makeId(), role: 'assistant', content }
      conv.messages.push(assistantMsg)
      touchConversation(conv)
      persistState()
      state.isSending = false
      renderConversations()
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
        openSettings('settings')
      }
    }
  }

  /* ---------------------------- TTS ---------------------------- */

  function validateTtsSettings() {
    const s = state.settings
    const provider = s.ttsProvider
    if (provider === 'local') {
      if (!('speechSynthesis' in window)) {
        throw new AppError('Локальная озвучка не поддерживается этим браузером (нет Web Speech API speechSynthesis).', {
          kind: 'tts',
        })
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
    const msg = currentMessages().find((m) => m.id === id && m.role === 'assistant')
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
    els.localVoice,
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

  els.openSettings.addEventListener('click', () => openSettings())
  els.closeSettings.addEventListener('click', closeSettings)
  els.welcomeSettings.addEventListener('click', () => openSettings('settings'))
  els.welcomeAuth.addEventListener('click', () => openAuth('login'))
  els.backdrop.addEventListener('click', closeSettings)

  els.tabSettings.addEventListener('click', () => setSidebarTab('settings'))
  els.tabChats.addEventListener('click', () => setSidebarTab('chats'))
  els.newChatBtn.addEventListener('click', newChat)

  els.accountBtn.addEventListener('click', () => openAuth('login'))
  els.logoutBtn.addEventListener('click', logout)

  els.authForm.addEventListener('submit', submitAuth)
  els.authClose.addEventListener('click', closeAuth)
  els.authBackdrop.addEventListener('click', closeAuth)
  document.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode))
  })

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
  renderAll()
  autoResizeInput()
  updateAccountUI()
  restoreSession()
})()
