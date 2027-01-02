/**
 * Types for infra-plugin.js — the Infra Companion plugin SDK, plugin API v2.
 *
 * Plain JS: put `/// <reference path="./infra-plugin.d.ts" />` at the top of your script (or list
 * this file in jsconfig/tsconfig "include") to get autocomplete for the global `infra`.
 */

/** Languages the app ships. More may come: always keep a fallback. */
type InfraLocale = 'vi' | 'en' | 'ja' | (string & {})

/** Why the app refused a call. `aborted` comes from the SDK itself (an AbortSignal fired first). */
type InfraErrorCode =
  | 'invalid-message'
  | 'unavailable'
  | 'disabled'
  | 'incompatible'
  | 'unknown-method'
  | 'not-declared'
  | 'needs-consent'
  | 'invalid-params'
  | 'host-not-granted'
  | 'host-not-found'
  | 'blocked'
  | 'denied'
  | 'busy'
  | 'not-found'
  | 'needs-focus'
  | 'vault-locked'
  | 'no-terminal'
  | 'rate-limited'
  /** Not allowed in a scheduled check: nobody is at the computer. */
  | 'unattended'
  | 'failed'
  | 'aborted'

declare class InfraPluginError extends Error {
  readonly name: 'InfraPluginError'
  readonly code: InfraErrorCode | (string & {})
  constructor(code: string, message?: string)
}

interface InfraAppInfo {
  apiVersion: 2
  appVersion: string
  locale: InfraLocale
  pluginId: string
  pluginVersion: string
}

/** Colours of the app's current theme. Also set as CSS variables, e.g. `colors.edgeStrong` → `--infra-edge-strong`. */
interface InfraThemeColors {
  app: string
  panel: string
  elevated: string
  input: string
  hover: string
  edge: string
  edgeStrong: string
  content: string
  muted: string
  subtle: string
  accent: string
  accentHover: string
  accentFg: string
  accentSoft: string
  danger: string
  warning: string
  success: string
  [name: string]: string
}

interface InfraTheme {
  /** Theme id, e.g. "dark", "light", "neon". */
  theme: string
  scheme: 'dark' | 'light'
  colors: InfraThemeColors
  fontFamily: string
}

/** A MySQL connection the user set up for this plugin. Never contains an address, user name or password. */
interface InfraDbConnection {
  id: string
  label: string
}

/** Column alias → value as text (numbers and dates included), null for NULL. */
type InfraDbRow = Record<string, string | null>

type InfraDbStatementResult =
  | { name: string; status: 'ok'; rows: InfraDbRow[]; truncated: boolean }
  /** code: MySQL error number ("1142"), "connection-lost", "timeout" or "failed". */
  | { name: string; status: 'error'; code: string }
  /** The statement's condition (flavor, version) does not match this server. */
  | { name: string; status: 'skipped' }

type InfraDbRun =
  | {
      connected: true
      version: string
      flavor: 'mysql' | 'mariadb'
      /** false: the server (5.5) has no read-only sessions; statements are still SELECT / SHOW only. */
      readOnly: boolean
      /** Not null: stopped early, results holds what was read before that. */
      stopped: 'cancelled' | 'timeout' | null
      results: InfraDbStatementResult[]
    }
  /** code: MySQL error number, "tunnel", "login-script", "host-not-found", "refused", "timeout", "canceled", "ssh-…" or "failed". */
  | { connected: false; code: string }

/** One problem a scheduled check found. */
interface InfraCheckSignal {
  /**
   * Identity of the problem, up to 200 characters. Same key = same problem, so never put a measurement in it:
   * "disk_low", not "disk_4pct". One problem per object: "no_pk:shop.orders".
   */
  key: string
  /** "info" is only shown in the app, it never notifies. */
  level: 'danger' | 'warn' | 'info'
  /** One line, up to 160 characters. Goes into notifications: no secrets. Measurements belong here. */
  title: string
  /** Up to 500 characters. */
  detail?: string | null
}

interface InfraCheckSchedule {
  /** Id in contributes.checks. */
  checkId: string
  target: { kind: 'host' | 'db'; id: string }
  everyMinutes: number
  enabled: boolean
  /** false: it will not run until the user acts (approve an update, pick another host…). */
  ready: boolean
  running: boolean
  /** Milliseconds since 1970, like every time here. */
  lastAttemptAt: number | null
  /** Last run that gave a result. */
  lastOkAt: number | null
  nextDueAt: number | null
  /** Set while the latest runs could not check. `reason` is a code: 'vault-locked', 'auth', 'timeout'… */
  lastFailure: { at: number; reason: string } | null
}

interface InfraCheckRun {
  runId: string
  /** Id in contributes.checks. */
  checkId: string
  /** The only host or database connection this run may touch. */
  target: { kind: 'host' | 'db'; id: string; label: string }
}

/** A host the user chose for this plugin. Never contains an address, user name or key. */
interface InfraHost {
  id: string
  label: string
  /** Environment tags the user set, e.g. "production". */
  tags: string[]
}

/** One host a plugin proposes to add. Never a password, key or token: the user picks how to sign in when reviewing. */
interface InfraHostProposalInput {
  /** Name shown in the app (≤ 120 characters). Defaults to the hostname. */
  label?: string
  hostname: string
  /** Default 22 for ssh, 23 telnet, 5900 vnc, 3389 rdp. */
  port?: number
  username?: string | null
  /** Default "ssh". */
  protocol?: 'ssh' | 'telnet' | 'vnc' | 'rdp'
  tags?: string[]
  /** Name of an existing group; matched by name when the user reviews. */
  group?: string | null
  /**
   * Optional password for this host (1–256 bytes, no control characters). The SDK encrypts it in your
   * page with the app's public key before it leaves, so the app's UI and logs only ever see ciphertext;
   * the app stores it in its encrypted vault once the user accepts. There is no way to read it back.
   */
  password?: string
}

/** A proposal waiting in (or decided in) the app's review queue. Times are epoch milliseconds. */
interface InfraHostProposal {
  id: string
  kind: 'add' | 'remove'
  status: 'pending' | 'accepted' | 'rejected' | 'expired'
  total: number
  createdAt: number
  expiresAt: number
  decidedAt: number | null
  /** kind "add": hosts the user added. */
  added: Array<{ id: string; label: string }>
  /** kind "remove": hosts the user removed. */
  removed: Array<{ id: string; label: string }>
  /** Rows the user left out. */
  skipped: number
}

interface InfraJobOptions {
  /** 1 000 – 900 000 ms. Default 120 000. */
  timeoutMs?: number
  /** Output as it arrives, already split into lines. */
  onData?: (lines: string[], stream: 'stdout' | 'stderr') => void
  /** Called with the job id once the job starts. */
  onStart?: (jobId: string) => void
  /** Abort to stop the job on the host (the result then has `cancelled: true`). */
  signal?: AbortSignal
  /** Keep every line in the result (default true). Set false for large output you handle in onData. */
  collect?: boolean
}

interface InfraRunScriptOptions extends InfraJobOptions {
  /** Environment variables for `sh` scripts, `-v name=value` for `awk`. Names: lower case, `^[a-z][a-z0-9_]{0,31}$`. */
  vars?: Record<string, string>
  /** Positional arguments: `$1 $2 …` for `sh`, input files for `awk`. The app quotes them. */
  args?: string[]
}

interface InfraJobResult {
  jobId: string
  /** null when the command did not exit normally (cancelled, timed out, connection lost). */
  exitCode: number | null
  /** Classified connection error: "auth", "timeout", "refused", "unreachable", "dns", "hostkey", "agent", "vault-locked", "other" — never the raw message. */
  error: string | null
  timedOut: boolean
  /** Output went over 8 MiB and the app stopped the job. */
  truncated: boolean
  cancelled: boolean
  /** Collected lines (empty when `collect: false`). */
  stdout: string[]
  stderr: string[]
}

interface InfraTerminalData {
  sessionId: string
  /** Raw terminal output, including ANSI escape sequences. */
  data: string
}

interface InfraTabContext {
  /** Id of the tab (from contributes.tabs) this page was opened as; null for the background page. */
  tab: string | null
  /** Host of the terminal the user was working in — a hint for hosts.pick, not a grant. */
  suggestedHostId: string | null
}

interface InfraEventMap {
  'theme.changed': InfraTheme
  'locale.changed': { lang: InfraLocale }
  'tab.opened': { tab: string; suggestedHostId: string | null }
  'command.invoked': { commandId: string }
  'exec.data': { jobId: string; stream: 'stdout' | 'stderr'; lines: string[] }
  'exec.exit': { jobId: string; exitCode: number | null; error: string | null; timedOut: boolean; truncated: boolean; cancelled: boolean }
  'terminal.data': InfraTerminalData
}

type InfraSaveFormat = 'md' | 'html' | 'txt' | 'json' | 'csv'
type InfraNotifyKind = 'info' | 'success' | 'warning' | 'error'
type InfraTranslate = (key: string, vars?: Record<string, string | number>) => string

interface InfraClient {
  readonly sdkVersion: string
  readonly apiVersion: 2
  /** Resolves once the app has verified this page and sent the theme. Calls made earlier are queued, not lost. */
  readonly ready: Promise<void>
  /** Current app language ("en" until the app says otherwise). */
  readonly locale: InfraLocale
  readonly theme: InfraTheme | null
  readonly context: InfraTabContext

  /** Subscribe to an app event. theme.changed, locale.changed and tab.opened replay their last value. Returns an unsubscribe function. */
  on<K extends keyof InfraEventMap>(name: K, handler: (data: InfraEventMap[K]) => void): () => void
  /** Low-level call. Prefer the typed helpers below. */
  call(method: string, params?: Record<string, unknown>): Promise<unknown>
  /** `const t = infra.i18n({ en: {...}, vi: {...} })`, then `t('key', { n: 3 })` — uses the current locale on every call. */
  i18n(dicts: Record<string, Record<string, string>>, fallback?: string): InfraTranslate

  app: {
    info(): Promise<InfraAppInfo>
  }
  commands: {
    /** A palette command from manifest contributes.commands was run. Pass "*" for every command. */
    on(commandId: string, handler: (commandId: string) => void): () => void
  }
  /** list / pick / exec / runScript / cancel: permission `hosts.exec`. propose* / proposal / owned: permission `hosts.propose`. */
  hosts: {
    /** Hosts the user has chosen for this plugin. */
    list(): Promise<InfraHost[]>
    /** Opens the app's host picker. null when the user cancels. Picking a host grants it to the plugin. */
    pick(options?: { title?: string | null; suggestedHostId?: string | null }): Promise<InfraHost | null>
    /**
     * Runs a command through the same policy as the app's MCP server: familiar read-only commands run
     * at once, others wait for the user's approval, commands that change the server are refused (`blocked`).
     * Resolves when the command ends — a non-zero exit code is not an error.
     */
    exec(hostId: string, command: string, options?: InfraJobOptions): Promise<InfraJobResult>
    /** Runs a script declared in manifest contributes.scripts. The user saw its source when they allowed the plugin. */
    runScript(hostId: string, scriptId: string, options?: InfraRunScriptOptions): Promise<InfraJobResult>
    cancel(jobId: string): Promise<null>
    /**
     * Queues hosts for the user to review in the app (1–500 per proposal). Nothing is added until the
     * user accepts; new hosts are NOT granted to the plugin (use pick to run commands on them).
     * A row may carry a \`password\` (encrypted in your page by the SDK); keys and tokens are never accepted.
     * Rejects with \`invalid-params\` if a row is wrong, \`vault-locked\` when a row has a password and the vault is locked,
     * \`rate-limited\` when 20 proposals are already waiting.
     */
    proposeAdd(hosts: InfraHostProposalInput[], options?: { note?: string | null }): Promise<InfraHostProposal>
    /**
     * Asks the user to remove hosts — only hosts this plugin added (see owned). Rejects with `denied`
     * if any id is not one of them. Nothing is removed until the user accepts.
     */
    proposeRemove(hostIds: string[], options?: { note?: string | null }): Promise<InfraHostProposal>
    /** Status of a proposal this plugin made. Rejects with `not-found` for any other id. */
    proposal(id: string): Promise<InfraHostProposal>
    /** Hosts this plugin added that the user has not removed. `vault-locked` while the vault is locked. */
    owned(): Promise<Array<{ id: string; label: string }>>
  }
  /** Permission `db.query`. MySQL / MariaDB through a saved tunnel or an SSH host; needs app 0.20.0. */
  db: {
    /** Connections the user set up for this plugin. */
    list(): Promise<InfraDbConnection[]>
    /** Opens the app's dialog to choose, add or edit a connection. null when the user cancels. */
    pick(options?: { title?: string | null; suggestedId?: string | null }): Promise<InfraDbConnection | null>
    /** Runs a script with interpreter "sql" from contributes.scripts. A failed connection resolves with connected: false. */
    runScript(connectionId: string, scriptId: string, options?: { timeoutMs?: number | null; signal?: AbortSignal }): Promise<InfraDbRun>
    cancel(runId: string): Promise<null>
  }
  /** Checks from contributes.checks, run on a schedule the user turned on. Needs app 0.21.0. */
  checks: {
    /**
     * Call once in the check page. Runs the handler for the current run and reports what it returns: [] means
     * "checked, all good". If it throws, the app records "could not check" with your message.
     */
    run(handler: (run: InfraCheckRun) => InfraCheckSignal[] | Promise<InfraCheckSignal[]>): Promise<null>
    /** null when the page was not opened by the scheduler. */
    current(): Promise<InfraCheckRun | null>
    /** At most 50 signals with unique keys; one invalid signal rejects the whole report. */
    report(runId: string, signals: InfraCheckSignal[]): Promise<null>
    fail(runId: string, message: string): Promise<null>
    /** Your plugin's schedules, on every target. For your tab, not for a run. Needs app 0.25.0; older apps reject with `invalid-message`. */
    schedules(): Promise<InfraCheckSchedule[]>
    /**
     * Opens the app's dialog to turn your checks on, change how often they run or turn them off, for one host or
     * connection your tab may use. Resolves to true when the user saved. Only while the user is interacting with
     * your page (`needs-focus`). Needs app 0.25.0.
     */
    setup(targetId: string): Promise<boolean>
  }
  /** Permission `ai`. Uses the AI provider the user configured (it may cost them money). */
  ai: {
    ask(options: { system: string; input: string; maxTokens?: number | null }): Promise<{ text: string; truncated: boolean }>
    /** Opens the app's AI chat with your data attached. Only while the user is interacting with your page (`needs-focus`). */
    openChat(options: { title: string; brief: string; question?: string | null; hostIds?: string[] }): Promise<null>
  }
  /** Private storage of this plugin, encrypted in the app's vault. Fails with `vault-locked` while the vault is locked. */
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<null>
    delete(key: string): Promise<null>
    keys(prefix?: string | null): Promise<string[]>
  }
  files: {
    /** Shows the system Save dialog. The plugin only suggests a name; it never sees the path. */
    save(options: { suggestedName: string; format: InfraSaveFormat; content: string }): Promise<{ saved: boolean; canceled: boolean }>
  }
  ui: {
    /** Toast in the app, at most 5 per 10 s. */
    notify(message: string, kind?: InfraNotifyKind): Promise<null>
    /** Only while the user is interacting with your page (`needs-focus`). */
    copy(text: string): Promise<null>
  }
  terminal: {
    /** Permission `terminal.read`. Resolves with an unsubscribe function for this handler. */
    subscribe(handler: (data: InfraTerminalData) => void): Promise<() => void>
    /** Stops terminal.data for every page of this plugin (tab and background share one subscription). */
    unsubscribeAll(): Promise<null>
    /** Permission `terminal.insert`. Types into the active terminal without Enter; control characters are removed. Needs focus. */
    insert(text: string): Promise<null>
  }
}

declare const infra: InfraClient

interface Window {
  infra: InfraClient
}
