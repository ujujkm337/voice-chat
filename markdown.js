(function () {
  'use strict'

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => {
      if (ch === '&') return '&amp;'
      if (ch === '<') return '&lt;'
      if (ch === '>') return '&gt;'
      if (ch === '"') return '&quot;'
      return '&#39;'
    })
  }

  function highlightCode(code, lang) {
    const l = String(lang || '').toLowerCase()
    const keywords = new Set([
      'const','let','var','function','return','if','else','for','while','do','switch','case','break','continue',
      'class','new','extends','super','this','import','from','export','default','async','await','try','catch',
      'finally','throw','typeof','instanceof','in','of','delete','void','yield','true','false','null','undefined',
      'def','elif','lambda','pass','with','as','not','and','or','is','None','True','False','self','print',
      'public','private','protected','static','final','int','float','double','string','bool','boolean','char',
      'struct','interface','enum','type','package','func','range','go','defer','chan','select','map','fn','mut',
      'impl','trait','use','mod','match','loop','where','insert','update','order','by','group','limit','join','on'
    ])
    const isHtml = l === 'html' || l === 'xml'
    const hashComment = /^(py|python|sh|bash|zsh|yaml|yml|toml|rb|ruby|perl)$/i.test(l)
    const commentPattern = hashComment ? '#[^\\n]*' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/'
    const strPattern = '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|`(?:\\\\.|[^`\\\\])*`'
    const numPattern = '\\b\\d+(?:\\.\\d+)?\\b'
    const wordPattern = '\\b[A-Za-z_$][A-Za-z0-9_$]*\\b'
    let regex
    if (isHtml) {
      regex = new RegExp('(<!--[\\s\\S]*?-->)|(<\\/?[A-Za-z][^>]*>)|(' + strPattern + ')|(' + numPattern + ')', 'g')
    } else {
      regex = new RegExp('(' + commentPattern + ')|(' + strPattern + ')|(' + numPattern + ')|(' + wordPattern + ')', 'g')
    }
    let out = ''
    let last = 0
    let m
    while ((m = regex.exec(code))) {
      if (m.index > last) out += escapeHtml(code.slice(last, m.index))
      const text = m[0]
      if (isHtml) {
        if (m[1]) out += '<span class="tok-com">' + escapeHtml(text) + '</span>'
        else if (m[2]) out += '<span class="tok-tag">' + escapeHtml(text) + '</span>'
        else if (m[3]) out += '<span class="tok-str">' + escapeHtml(text) + '</span>'
        else out += '<span class="tok-num">' + escapeHtml(text) + '</span>'
      } else if (m[1]) out += '<span class="tok-com">' + escapeHtml(text) + '</span>'
      else if (m[2]) out += '<span class="tok-str">' + escapeHtml(text) + '</span>'
      else if (m[3]) out += '<span class="tok-num">' + escapeHtml(text) + '</span>'
      else if (keywords.has(text)) out += '<span class="tok-key">' + escapeHtml(text) + '</span>'
      else out += escapeHtml(text)
      last = regex.lastIndex
    }
    out += escapeHtml(code.slice(last))
    return out
  }

  function formatInlineMarkdown(text) {
    const placeholders = []
    let s = escapeHtml(text)
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = placeholders.push('<code>' + code + '</code>') - 1
      return '\u0000' + idx + '\u0000'
    })
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>')
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>')
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => placeholders[Number(i)])
    return s
  }

  function renderMarkdownBlocks(text) {
    const lines = String(text || '').split('\n')
    const html = []
    let para = []
    let list = null
    let listItems = []

    const flushPara = () => {
      if (para.length) {
        html.push('<p>' + para.map(formatInlineMarkdown).join('<br>') + '</p>')
        para = []
      }
    }
    const closeList = () => {
      if (list) {
        html.push(
          '<' + list + '>' +
            listItems.map((item) => '<li>' + formatInlineMarkdown(item) + '</li>').join('') +
            '</' + list + '>'
        )
        list = null
        listItems = []
      }
    }

    lines.forEach((line) => {
      if (!line.trim()) {
        flushPara()
        closeList()
        return
      }
      const heading = line.match(/^(#{1,6})\s+(.*)$/)
      if (heading) {
        flushPara()
        closeList()
        const level = Math.min(heading[1].length + 1, 4)
        html.push('<h' + level + '>' + formatInlineMarkdown(heading[2]) + '</h' + level + '>')
        return
      }
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        flushPara()
        closeList()
        html.push('<hr />')
        return
      }
      const quote = line.match(/^\s*>\s?(.*)$/)
      if (quote) {
        flushPara()
        closeList()
        html.push('<blockquote>' + formatInlineMarkdown(quote[1]) + '</blockquote>')
        return
      }
      const ul = line.match(/^\s*[-*+]\s+(.*)$/)
      if (ul) {
        flushPara()
        if (list && list !== 'ul') closeList()
        list = 'ul'
        listItems.push(ul[1])
        return
      }
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
      if (ol) {
        flushPara()
        if (list && list !== 'ol') closeList()
        list = 'ol'
        listItems.push(ol[1])
        return
      }
      if (list) {
        listItems[listItems.length - 1] += '\n' + line.trim()
      } else {
        para.push(line.trim())
      }
    })
    flushPara()
    closeList()
    return html.join('')
  }

  function renderMarkdown(text) {
    const src = String(text || '').replace(/\r\n/g, '\n')
    const blocks = []
    const withPlaceholders = src.replace(/```([\w+#.-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = blocks.push({ lang: lang || 'text', code: code.replace(/\n$/, '') }) - 1
      return '\u0001CODE' + idx + '\u0001'
    })
    const parts = withPlaceholders.split(/(\u0001CODE\d+\u0001)/g)
    let html = ''
    parts.forEach((part) => {
      const match = part.match(/^\u0001CODE(\d+)\u0001$/)
      if (match) {
        const block = blocks[Number(match[1])]
        const langLabel = escapeHtml(block.lang || 'text')
        html +=
          '<div class="code-block"><div class="code-head"><span>' +
          langLabel +
          '</span><button type="button" class="copy-code-btn">Скопировать</button></div><pre><code>' +
          highlightCode(block.code, block.lang) +
          '</code></pre></div>'
      } else if (part) {
        html += renderMarkdownBlocks(part)
      }
    })
    return html
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    try {
      document.execCommand('copy')
    } catch {
      // ignore
    }
    ta.remove()
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text))
    }
    return Promise.resolve(fallbackCopy(text))
  }

  window.renderMarkdown = renderMarkdown
  window.copyTextToClipboard = copyTextToClipboard
})()
