/*!
 * Infra Companion plugin SDK — plugin API v2 (MIT)
 *
 * Copy this file into your plugin package and load it before your own script:
 *   <script src="infra-plugin.js"></script>
 *   <script src="main.js"></script>
 * It defines one global, `infra`. Types: infra-plugin.d.ts. Guide: README.md next to this file
 * (https://github.com/xShiroeNguyenx/infra-companion/tree/main/packages/plugin-sdk).
 *
 * Your page runs in a sandboxed iframe with an opaque origin: no network, no localStorage, no access
 * to the app. Everything goes through `infra`, and the app checks every call against the permissions
 * the user granted.
 */
;(function (root) {
  'use strict'

  var SDK_VERSION = '2.3.0'
  var RPC_VERSION = 2
  /** Events whose last value is replayed to handlers that subscribe late. */
  var STICKY = { 'theme.changed': true, 'locale.changed': true, 'tab.opened': true }
  /** exec.data / exec.exit can arrive before the call that started the job resolves. */
  var ORPHAN_MAX_EVENTS = 4000
  var ORPHAN_TTL_MS = 30000

  class InfraPluginError extends Error {
    constructor(code, message) {
      super(message || code)
      this.name = 'InfraPluginError'
      /** Machine-readable reason, e.g. 'needs-consent', 'host-not-granted', 'needs-focus'. */
      this.code = code
    }
  }

  function kebab(name) {
    return name.replace(/[A-Z]/g, function (c) {
      return '-' + c.toLowerCase()
    })
  }

  // ── passwords sent with a host proposal ─────────────────────────────────
  // A password never leaves this page in clear: it is encrypted here (RSA-OAEP, SHA-256) with the
  // app's public key, and only the app's main process can decrypt it. There is no call that gives it back.
  var PASSWORD_MAX_BYTES = 256

  function bytesToB64(bytes) {
    var s = ''
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
    return root.btoa(s)
  }

  function b64ToBytes(b64) {
    var s = root.atob(b64)
    var out = new Uint8Array(s.length)
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  }

  function sealPasswords(list, key) {
    var subtle = root.crypto && root.crypto.subtle
    if (!subtle || typeof root.TextEncoder !== 'function' || typeof root.btoa !== 'function') {
      return Promise.reject(new InfraPluginError('unavailable', 'This page cannot encrypt (no WebCrypto): passwords are never sent in clear'))
    }
    if (!key || typeof key.keyId !== 'string' || typeof key.publicKey !== 'string' || typeof key.label !== 'string') {
      return Promise.reject(new InfraPluginError('failed', 'The app did not send an encryption key'))
    }
    var enc = new root.TextEncoder()
    return subtle.importKey('spki', b64ToBytes(key.publicKey), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']).then(function (publicKey) {
      return Promise.all(
        list.map(function (host, index) {
          if (!host || typeof host !== 'object' || host.password == null) return host
          var bytes = typeof host.password === 'string' ? enc.encode(host.password) : null
          if (!bytes || bytes.length === 0 || bytes.length > PASSWORD_MAX_BYTES) {
            throw new InfraPluginError('invalid-params', 'hosts[' + index + '].password must be a string of 1-' + PASSWORD_MAX_BYTES + ' bytes')
          }
          var rest = {}
          Object.keys(host).forEach(function (k) {
            if (k !== 'password') rest[k] = host[k]
          })
          return subtle.encrypt({ name: 'RSA-OAEP', label: enc.encode(key.label) }, publicKey, bytes).then(
            function (sealed) {
              bytes.fill(0)
              rest.sealedPassword = key.keyId + '.' + bytesToB64(new Uint8Array(sealed))
              return rest
            },
            function () {
              throw new InfraPluginError('failed', 'Could not encrypt hosts[' + index + '].password')
            }
          )
        })
      )
    })
  }

  function safeCall(fn, arg) {
    try {
      fn(arg)
    } catch (e) {
      if (root.console) root.console.error('[infra-plugin] handler threw', e)
    }
  }

  /**
   * transport: { post(message), listen(handler) }. In a plugin page this is the parent window;
   * tests pass their own.
   */
  function createInfraClient(transport, options) {
    var opts = options || {}
    var doc = opts.document === undefined ? (typeof root.document !== 'undefined' ? root.document : null) : opts.document
    var autoTheme = opts.autoTheme !== false
    var seq = 0
    var pending = new Map()
    var listeners = new Map()
    var sticky = new Map()
    var jobs = new Map()
    var orphans = new Map()
    var readyResolve
    var ready = new Promise(function (resolve) {
      readyResolve = resolve
    })

    function call(method, params) {
      return new Promise(function (resolve, reject) {
        seq += 1
        var id = 'c' + seq
        pending.set(id, { resolve: resolve, reject: reject })
        try {
          transport.post({ v: RPC_VERSION, kind: 'call', id: id, method: method, params: params == null ? {} : params })
        } catch (e) {
          pending.delete(id)
          reject(new InfraPluginError('failed', 'Could not reach the app: ' + (e && e.message ? e.message : String(e))))
        }
      })
    }

    function on(name, handler) {
      if (typeof handler !== 'function') throw new TypeError('handler must be a function')
      var set = listeners.get(name)
      if (!set) {
        set = new Set()
        listeners.set(name, set)
      }
      // Wrap so the same function can subscribe twice and unsubscribe independently
      var entry = function (data) {
        handler(data)
      }
      set.add(entry)
      if (STICKY[name] && sticky.has(name)) {
        var last = sticky.get(name)
        Promise.resolve().then(function () {
          if (set.has(entry)) safeCall(entry, last)
        })
      }
      return function off() {
        set.delete(entry)
      }
    }

    function dispatch(name, data) {
      if (STICKY[name]) sticky.set(name, data)
      if (name === 'theme.changed') {
        applyTheme(data)
        readyResolve()
      }
      if (name === 'exec.data' || name === 'exec.exit') routeJobEvent(name, data)
      var set = listeners.get(name)
      if (set) Array.from(set).forEach(function (h) {
        safeCall(h, data)
      })
    }

    function handle(msg) {
      if (!msg || typeof msg !== 'object' || msg.v !== RPC_VERSION) return
      if (msg.kind === 'result') {
        var p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        if (msg.ok) p.resolve(msg.value)
        else {
          var e = msg.error || {}
          p.reject(new InfraPluginError(typeof e.code === 'string' ? e.code : 'failed', typeof e.message === 'string' ? e.message : 'The app refused the call'))
        }
      } else if (msg.kind === 'event' && typeof msg.name === 'string') {
        dispatch(msg.name, msg.data)
      }
    }

    // ── theme ───────────────────────────────────────────────────────────────
    function applyTheme(t) {
      if (!autoTheme || !doc || !t || typeof t !== 'object') return
      var el = doc.documentElement
      if (!el || !el.style) return
      var colors = t.colors && typeof t.colors === 'object' ? t.colors : {}
      Object.keys(colors).forEach(function (k) {
        if (typeof colors[k] === 'string' && colors[k] !== '') el.style.setProperty('--infra-' + kebab(k), colors[k])
      })
      if (typeof t.fontFamily === 'string' && t.fontFamily !== '') el.style.setProperty('--infra-font', t.fontFamily)
      el.style.colorScheme = t.scheme === 'light' ? 'light' : 'dark'
      if (el.dataset) {
        el.dataset.infraScheme = t.scheme === 'light' ? 'light' : 'dark'
        if (typeof t.theme === 'string') el.dataset.infraTheme = t.theme
      }
    }

    // ── jobs (hosts.exec / hosts.runScript) ─────────────────────────────────
    function routeJobEvent(name, data) {
      if (!data || typeof data.jobId !== 'string') return
      var job = jobs.get(data.jobId)
      if (job) {
        applyJobEvent(job, name, data)
        return
      }
      var o = orphans.get(data.jobId)
      if (!o) {
        o = { events: [], at: Date.now() }
        orphans.set(data.jobId, o)
      }
      if (o.events.length < ORPHAN_MAX_EVENTS) o.events.push([name, data])
      // Drop buffers nobody claimed (another page of the same plugin started that job)
      var now = Date.now()
      orphans.forEach(function (v, k) {
        if (now - v.at > ORPHAN_TTL_MS) orphans.delete(k)
      })
    }

    function applyJobEvent(job, name, data) {
      if (name === 'exec.data') {
        var lines = Array.isArray(data.lines) ? data.lines : []
        var stream = data.stream === 'stderr' ? 'stderr' : 'stdout'
        if (job.collect) Array.prototype.push.apply(job[stream], lines)
        if (job.onData) {
          try {
            job.onData(lines, stream)
          } catch (e) {
            if (root.console) root.console.error('[infra-plugin] onData threw', e)
          }
        }
        return
      }
      jobs.delete(job.id)
      if (job.signal && job.abortListener) job.signal.removeEventListener('abort', job.abortListener)
      job.resolve({
        jobId: job.id,
        exitCode: typeof data.exitCode === 'number' ? data.exitCode : null,
        error: typeof data.error === 'string' ? data.error : null,
        timedOut: data.timedOut === true,
        truncated: data.truncated === true,
        cancelled: data.cancelled === true,
        stdout: job.stdout,
        stderr: job.stderr
      })
    }

    function runJob(method, params, o) {
      var jopts = o || {}
      var signal = jopts.signal || null
      if (signal && signal.aborted) return Promise.reject(new InfraPluginError('aborted', 'Aborted before it started'))
      return call(method, params).then(function (value) {
        var jobId = value && value.jobId
        if (typeof jobId !== 'string') throw new InfraPluginError('failed', 'The app did not return a job id')
        return new Promise(function (resolve) {
          var job = { id: jobId, collect: jopts.collect !== false, stdout: [], stderr: [], onData: jopts.onData || null, resolve: resolve, signal: signal, abortListener: null }
          jobs.set(jobId, job)
          if (jopts.onStart) safeCall(jopts.onStart, jobId)
          if (signal) {
            job.abortListener = function () {
              call('hosts.cancel', { jobId: jobId }).catch(function () {})
            }
            signal.addEventListener('abort', job.abortListener)
            if (signal.aborted) job.abortListener()
          }
          var buffered = orphans.get(jobId)
          if (buffered) {
            orphans.delete(jobId)
            buffered.events.forEach(function (ev) {
              if (jobs.has(jobId)) applyJobEvent(job, ev[0], ev[1])
            })
          }
        })
      })
    }

    // ── i18n helper ─────────────────────────────────────────────────────────
    function currentLocale() {
      var l = sticky.get('locale.changed')
      return l && typeof l.lang === 'string' ? l.lang : 'en'
    }

    function i18n(dicts, fallback) {
      var fb = fallback || 'en'
      return function t(key, vars) {
        var d = dicts[currentLocale()] || {}
        var text = d[key]
        if (text === undefined) text = (dicts[fb] || {})[key]
        if (text === undefined) text = key
        if (vars) {
          text = String(text).replace(/\{(\w+)\}/g, function (m, name) {
            return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
          })
        }
        return text
      }
    }

    transport.listen(handle)

    var api = {
      sdkVersion: SDK_VERSION,
      apiVersion: RPC_VERSION,
      /** Resolves once the app has verified this page and sent the theme. */
      ready: ready,
      call: call,
      on: on,
      get locale() {
        return currentLocale()
      },
      get theme() {
        return sticky.get('theme.changed') || null
      },
      get context() {
        var t = sticky.get('tab.opened')
        return { tab: t && typeof t.tab === 'string' ? t.tab : null, suggestedHostId: t && typeof t.suggestedHostId === 'string' ? t.suggestedHostId : null }
      },
      i18n: i18n,
      app: {
        info: function () {
          return call('app.info', {})
        }
      },
      commands: {
        on: function (commandId, handler) {
          return on('command.invoked', function (data) {
            if (data && (commandId === '*' || data.commandId === commandId)) handler(data.commandId)
          })
        }
      },
      hosts: {
        list: function () {
          return call('hosts.list', {})
        },
        pick: function (o) {
          var p = o || {}
          var suggested = p.suggestedHostId !== undefined ? p.suggestedHostId : api.context.suggestedHostId
          return call('hosts.pick', { title: p.title == null ? null : p.title, suggestedHostId: suggested == null ? null : suggested })
        },
        exec: function (hostId, command, o) {
          var p = o || {}
          return runJob('hosts.exec', { hostId: hostId, command: command, timeoutMs: p.timeoutMs == null ? null : p.timeoutMs }, p)
        },
        runScript: function (hostId, scriptId, o) {
          var p = o || {}
          return runJob(
            'hosts.runScript',
            { hostId: hostId, scriptId: scriptId, vars: p.vars || {}, positional: p.args || [], timeoutMs: p.timeoutMs == null ? null : p.timeoutMs },
            p
          )
        },
        cancel: function (jobId) {
          return call('hosts.cancel', { jobId: jobId })
        },
        proposeAdd: function (hosts, o) {
          var p = o || {}
          var note = p.note == null ? null : p.note
          var list = Array.isArray(hosts) ? hosts : null
          var withPassword =
            list &&
            list.some(function (h) {
              return h && typeof h === 'object' && h.password != null
            })
          if (!withPassword) return call('hosts.proposeAdd', { hosts: hosts, note: note })
          return call('hosts.sealKey', {})
            .then(function (key) {
              return sealPasswords(list, key)
            })
            .then(function (rows) {
              return call('hosts.proposeAdd', { hosts: rows, note: note })
            })
        },
        proposeRemove: function (hostIds, o) {
          var p = o || {}
          return call('hosts.proposeRemove', { hostIds: hostIds, note: p.note == null ? null : p.note })
        },
        proposal: function (id) {
          return call('hosts.proposal', { id: id })
        },
        owned: function () {
          return call('hosts.owned', {})
        }
      },
      db: {
        list: function () {
          return call('db.list', {})
        },
        pick: function (o) {
          var p = o || {}
          return call('db.pick', { title: p.title == null ? null : p.title, suggestedId: p.suggestedId == null ? null : p.suggestedId })
        },
        runScript: function (connectionId, scriptId, o) {
          var p = o || {}
          var signal = p.signal || null
          if (signal && signal.aborted) return Promise.reject(new InfraPluginError('aborted', 'Aborted before it started'))
          seq += 1
          var runId = 'r' + seq + '-' + Math.random().toString(36).slice(2, 10)
          var cancel = function () {
            api.db.cancel(runId).catch(function () {})
          }
          if (signal) signal.addEventListener('abort', cancel)
          var done = function () {
            if (signal) signal.removeEventListener('abort', cancel)
          }
          var run = call('db.runScript', { connectionId: connectionId, scriptId: scriptId, runId: runId, timeoutMs: p.timeoutMs == null ? null : p.timeoutMs })
          run.then(done, done)
          return run
        },
        cancel: function (runId) {
          return call('db.cancel', { runId: runId })
        }
      },
      checks: {
        current: function () {
          return call('checks.current', {})
        },
        report: function (runId, signals) {
          return call('checks.report', { runId: runId, signals: signals })
        },
        fail: function (runId, message) {
          return call('checks.fail', { runId: runId, message: message })
        },
        schedules: function () {
          return call('checks.schedules', {})
        },
        setup: function (targetId) {
          return call('checks.setup', { targetId: targetId })
        },
        // Anything the handler throws becomes "could not check", never "no problem found"
        run: function (handler) {
          if (typeof handler !== 'function') throw new TypeError('handler must be a function')
          return api.checks.current().then(function (run) {
            if (!run) return null
            return Promise.resolve()
              .then(function () {
                return handler(run)
              })
              .then(function (signals) {
                if (!Array.isArray(signals)) throw new InfraPluginError('invalid-params', 'The check did not return a list of signals')
                return api.checks.report(run.runId, signals)
              })
              .catch(function (e) {
                if (root.console) root.console.error('[infra-plugin] check failed', e)
                var message = String((e && e.message) || e || '').trim().slice(0, 500) || 'The check failed'
                return api.checks.fail(run.runId, message).catch(function () {
                  return null
                })
              })
          })
        }
      },
      ai: {
        ask: function (o) {
          return call('ai.ask', { system: o.system, input: o.input, maxTokens: o.maxTokens == null ? null : o.maxTokens })
        },
        openChat: function (o) {
          return call('ai.openChat', { title: o.title, brief: o.brief, question: o.question == null ? null : o.question, hostIds: o.hostIds || [] })
        }
      },
      storage: {
        get: function (key) {
          return call('storage.get', { key: key })
        },
        set: function (key, value) {
          return call('storage.set', { key: key, value: value })
        },
        delete: function (key) {
          return call('storage.delete', { key: key })
        },
        keys: function (prefix) {
          return call('storage.keys', { prefix: prefix == null ? null : prefix })
        }
      },
      files: {
        save: function (o) {
          return call('files.save', { suggestedName: o.suggestedName, format: o.format, content: o.content })
        }
      },
      ui: {
        notify: function (message, kind) {
          return call('ui.notify', { message: message, kind: kind || 'info' })
        },
        copy: function (text) {
          return call('ui.copy', { text: text })
        }
      },
      terminal: {
        subscribe: function (handler) {
          var off = on('terminal.data', handler)
          return call('terminal.subscribe', {}).then(
            function () {
              return off
            },
            function (e) {
              off()
              throw e
            }
          )
        },
        unsubscribeAll: function () {
          return call('terminal.unsubscribe', {})
        },
        insert: function (text) {
          return call('terminal.insert', { text: text })
        }
      }
    }
    Object.keys(api).forEach(function (k) {
      var v = Object.getOwnPropertyDescriptor(api, k)
      if (v && v.value && typeof v.value === 'object' && k !== 'ready') Object.freeze(v.value)
    })
    return Object.freeze(api)
  }

  // ── forms ─────────────────────────────────────────────────────────────────
  // The sandbox has no `allow-forms`, so the browser drops form submission before it even fires the
  // `submit` event: `<form onsubmit>` / React `onSubmit` would silently never run. This gives forms
  // their `submit` event back (submit button click, Enter in a field) without ever navigating.
  var IMPLICIT_TYPES = { text: 1, search: 1, url: 1, tel: 1, email: 1, password: 1, number: 1, date: 1, 'datetime-local': 1, month: 1, week: 1, time: 1 }

  function isSubmitter(el) {
    if (!el || !el.tagName) return false
    var tag = String(el.tagName).toUpperCase()
    if (tag === 'BUTTON') return el.type === 'submit'
    return tag === 'INPUT' && (el.type === 'submit' || el.type === 'image')
  }

  function installFormShim(doc) {
    if (!doc || typeof doc.addEventListener !== 'function') return function () {}
    var nativeSubmits = 0
    function onNativeSubmit(e) {
      if (e.isTrusted) nativeSubmits++
    }
    function fire(form, submitter) {
      if (!form.noValidate && !(submitter && submitter.formNoValidate) && typeof form.reportValidity === 'function' && !form.reportValidity()) return
      var ev
      try {
        ev = new root.SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: submitter || null })
      } catch (_e) {
        ev = new root.Event('submit', { bubbles: true, cancelable: true })
      }
      form.dispatchEvent(ev)
    }
    function onClick(e) {
      if (e.defaultPrevented) return
      var el = e.target && typeof e.target.closest === 'function' ? e.target.closest('button, input') : null
      if (!isSubmitter(el) || el.disabled || !el.form) return
      var form = el.form
      var seen = nativeSubmits
      // A browser that does submit (no sandbox) fires its own event right after this click: skip then
      root.setTimeout(function () {
        if (nativeSubmits === seen) fire(form, el)
      }, 0)
    }
    function onKey(e) {
      if (e.key !== 'Enter' || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      var el = e.target
      if (!el || String(el.tagName).toUpperCase() !== 'INPUT' || !IMPLICIT_TYPES[el.type] || !el.form) return
      var form = el.form
      var fields = Array.prototype.slice.call(form.elements || [])
      var button = fields.filter(isSubmitter)[0]
      if (button) {
        // Same as the browser: Enter "clicks" the default button, which does nothing when disabled
        if (!button.disabled) button.click()
        return
      }
      var blocking = fields.filter(function (f) {
        return String(f.tagName).toUpperCase() === 'INPUT' && IMPLICIT_TYPES[f.type]
      })
      if (blocking.length === 1) {
        var seen = nativeSubmits
        root.setTimeout(function () {
          if (nativeSubmits === seen) fire(form, null)
        }, 0)
      }
    }
    doc.addEventListener('submit', onNativeSubmit, true)
    doc.addEventListener('click', onClick, false)
    doc.addEventListener('keydown', onKey, false)
    return function () {
      doc.removeEventListener('submit', onNativeSubmit, true)
      doc.removeEventListener('click', onClick, false)
      doc.removeEventListener('keydown', onKey, false)
    }
  }

  var sdk = { createInfraClient: createInfraClient, InfraPluginError: InfraPluginError, installFormShim: installFormShim, SDK_VERSION: SDK_VERSION }

  // Inside a plugin page: talk to the app through the parent window
  var win = typeof root.window !== 'undefined' ? root.window : null
  if (win && win.parent && win.parent !== win && typeof win.addEventListener === 'function') {
    var client = createInfraClient({
      post: function (message) {
        // '*' because this page has an opaque origin and so does not know the app's; the app checks
        // event.source, and the app is the only thing that can be the parent of this frame.
        win.parent.postMessage(message, '*')
      },
      listen: function (handler) {
        win.addEventListener('message', function (e) {
          if (e.source === win.parent) handler(e.data)
        })
      }
    })
    root.infra = client
    root.InfraPluginError = InfraPluginError
    sdk.infra = client
    if (win.document) installFormShim(win.document)
  }

  if (typeof module === 'object' && module && module.exports) module.exports = sdk
})(typeof globalThis !== 'undefined' ? globalThis : this)
