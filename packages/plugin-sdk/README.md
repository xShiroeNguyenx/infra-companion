# Infra Companion plugin SDK (plugin API v2)

Build plugins for [Infra Companion](https://github.com/xShiroeNguyenx/infra-companion), the desktop SSH client.
A plugin is a small static web app (HTML, CSS, JS) that the app shows as a tab, plus an optional hidden
background page. It runs in a sandboxed iframe and reaches the app only through the `infra` object
from this SDK. The app checks every call against the permissions the user granted.

- [`infra-plugin.js`](infra-plugin.js): the SDK, one file you copy into your plugin.
- [`infra-plugin.d.ts`](infra-plugin.d.ts): types, for autocomplete in your editor.
- [`template/my-plugin`](template/my-plugin): a starter plugin.
- [`examples/`](examples): four complete plugins (see [Examples](#examples)).

## Contents

- [Quick start](#quick-start)
- [Package layout](#package-layout)
- [manifest.json](#manifestjson)
- [Permissions](#permissions)
- [What a plugin page cannot do](#what-a-plugin-page-cannot-do)
- [API reference](#api-reference)
- [Events](#events)
- [Running commands on hosts](#running-commands-on-hosts)
- [Scheduled checks](#scheduled-checks)
- [Background page and palette commands](#background-page-and-palette-commands)
- [Matching the app theme](#matching-the-app-theme)
- [Themes for the app](#themes-for-the-app)
- [Languages](#languages)
- [Errors](#errors)
- [Updates and consent](#updates-and-consent)
- [Publishing](#publishing)
- [Debugging](#debugging)
- [Examples](#examples)

## Quick start

1. In the app, open the **Market** (the **Market** button on the tab bar, the shop icon in the left column, or the command palette), go to **Install from
   folder** and click **Open plugins folder**.
2. Copy [`template/my-plugin`](template/my-plugin) into that folder. The folder name must equal the
   `id` in `manifest.json`.
3. Click **Rescan**. The plugin appears in **Overview**. Turn it on, read the permission dialog and
   click **Allow**.
4. Open it: the **Open** button on its card, or its name in the command palette.
5. Edit `main.js`, then close and reopen the plugin's tab to load the change. After editing
   `manifest.json`, click **Rescan** first.

## Package layout

```
my-plugin/
  manifest.json        required
  index.html           a tab page (any name, listed in contributes.tabs)
  main.js
  style.css
  infra-plugin.js      copy of the SDK — the page cannot load scripts from anywhere else
  icon.svg             optional (.svg, .png or .webp), or use an emoji in the manifest
  background.html      optional hidden page (see below)
  scripts/*.sh|*.awk   optional scripts that run on hosts (permission hosts.exec)
```

Pages load the SDK first, then your code, with ordinary script tags (not `type="module"`):

```html
<script src="infra-plugin.js"></script>
<script src="main.js"></script>
```

Files the app serves to your pages: `.html .js .css .json .svg .png .jpg .jpeg .webp .woff2 .txt .md`.
Scripts in `scripts/` are never served to the page; the app reads them itself. Any other file in the
folder is ignored (the template ships `infra-plugin.d.ts` only for your editor).

Using a bundler or TypeScript is fine: build to a single classic script (IIFE) and keep the output
in the package. `import 'infra-plugin.js'` from your bundle also works; it sets the global `infra`.

## manifest.json

```json
{
  "apiVersion": 2,
  "id": "disk-report",
  "name": "Disk report",
  "version": "1.0.0",
  "description": "Which folders fill the disk, per host.",
  "author": "Your name",
  "category": "tools",
  "tags": ["Disk", "Report"],
  "icon": "icon.svg",
  "engines": { "infra": ">=0.13.0" },
  "permissions": ["hosts.exec"],
  "background": "background.html",
  "contributes": {
    "tabs": [{ "id": "main", "title": "Disk report", "titles": { "vi": "Báo cáo ổ đĩa" }, "entry": "index.html" }],
    "commands": [{ "id": "disk-report.scan", "title": "Disk report: scan the current host" }],
    "scripts": [{ "id": "du-top", "file": "scripts/du-top.sh", "interpreter": "sh", "description": "Lists the largest folders (read-only du)." }]
  }
}
```

| Field | Rules |
|---|---|
| `apiVersion` | Must be `2`. Without it the app treats the folder as an old v1 plugin. |
| `id` | Lower-case kebab-case, up to 64 characters, equal to the folder name. |
| `name` | Up to 100 characters. |
| `version` | Semver, e.g. `1.2.0`. |
| `description` | Optional, up to 1000 characters. Shown on the plugin card and before install. |
| `author` | Optional, up to 100 characters. |
| `category` | `monitoring`, `tools`, `utilities`, `system`, `appearance` or `other` (default). Used by the filter chips. |
| `tags` | Optional, up to 5 labels of 1–24 characters. |
| `icon` | A file in the package (`.svg`, `.png`, `.webp`) or one emoji. |
| `engines.infra` | Optional `>=X.Y.Z`. Older apps refuse to load the plugin. Leave it out unless you use an API added after the first v2 release. |
| `permissions` | See [Permissions](#permissions). An unknown permission is an error. |
| `background` | Optional HTML file for a hidden page that runs while the plugin is on. |
| `contributes.tabs` | Up to 8. `titles` may translate the title for `vi`, `en`, `ja`. A tab may have its own `icon`. |
| `contributes.commands` | Up to 32 palette commands. The id must start with `<plugin id>.`. `titles` works like for tabs. A plugin with commands needs a tab or a background page to receive them. |
| `contributes.scripts` | Up to 32. `interpreter` is `sh` or `awk` (needs `hosts.exec`), or `sql` (needs `db.query`). The file is at most 256 KiB, and `description` (up to 200 characters) is shown to the user. |
| `contributes.checks` | Up to 8 checks the user can put on a schedule. App 0.21.0+; older apps ignore the field. See [Scheduled checks](#scheduled-checks). |
| `contributes.themes` | Up to 4 themes for the app's own interface. Needs `theme`. See [Themes for the app](#themes-for-the-app). |

A plugin needs at least one tab, a background page, a theme or a check. A theme-only plugin is fine. A plugin
with only checks loads from app 0.21.0 on, so give it `"engines": { "infra": ">=0.21.0" }`.

## Permissions

| Permission | Lets the plugin |
|---|---|
| none | Use `storage`, `ui.notify`, `ui.copy`, `files.save`, `app.info` |
| `hosts.exec` | See the hosts the user picks for it (id, label, environment tags: never an address, user or key), run commands through the app's command policy, run its declared scripts |
| `db.query` | Run the SQL scripts it declares (`SELECT` / `SHOW` only) on MySQL / MariaDB connections the user sets up for it in the app. It never sees the address, user or password |
| `ai` | Use the AI provider the user configured (it may cost them money) and open the app's AI chat with data attached |
| `terminal.read` | Receive the output of the user's terminals. Shown with a warning: output can contain secrets |
| `terminal.insert` | Type into the active terminal **without Enter**; the user reads the text and presses Enter |
| `hosts.propose` | Propose hosts for the user to add, and propose removing hosts **it added itself**. Nothing changes until the user accepts in the app; credentials are never accepted and new hosts are not granted to the plugin |
| `theme` | Restyle the app itself with the themes in `contributes.themes`, once the user picks one. Shown with a warning and the full CSS |

Enabling a plugin grants everything it declares, after the user has read the list and every script's
source. Hosts are granted one by one: the user picks them in the app's host picker (`infra.hosts.pick`).

Ask for as little as you need. Every permission is a line in the dialog the user must accept.

## What a plugin page cannot do

The page is an iframe with `sandbox="allow-scripts"` and an opaque origin, under a strict CSP. In
practice:

- **No inline scripts** (`<script>…</script>`, `onclick="…"`): put all JS in `.js` files of the package.
- **No network**: no `fetch`, XHR, WebSocket, remote images or fonts, not even `fetch` of a file in
  your own package. Ship static data as a `.js` file that assigns a global, and load it with
  `<script src>`.
- **No `localStorage`, `sessionStorage`, IndexedDB or cookies**: use `infra.storage`.
- **No popups, child frames, or navigation** outside your package.
- **Forms never submit for real** (the sandbox has no `allow-forms`, so the browser would not even
  fire `submit`). `infra-plugin.js` fills the gap: clicking a submit button or pressing Enter in a
  field fires the `submit` event on the form, with the browser's rules (disabled button: nothing;
  `required` fields are checked first). So `onsubmit` and React `onSubmit` work as usual. Nothing is
  ever sent or navigated: read the fields in your handler.
- **No access to the app**: not its DOM, not its data. Your tab page and your background page do not
  share memory either; share state through `infra.storage`.

Inline `style` attributes and CSSOM changes (`el.style.width = …`) are allowed.

Output from servers is data, not markup: build the DOM with `textContent`, never `innerHTML` with
server output.

## API reference

Every method returns a Promise that rejects with an `InfraPluginError` (`err.code`, `err.message`)
when the app refuses or fails. Calls made before the app has verified the page are queued, not lost.

### General

| Member | Description |
|---|---|
| `infra.ready` | Resolves when the app has verified the page and sent the theme. |
| `infra.locale` | Current app language (`"vi"`, `"en"`, `"ja"`; `"en"` until the app says). |
| `infra.theme` | Last theme snapshot, or `null`. See [Matching the app theme](#matching-the-app-theme). |
| `infra.context` | `{ tab, suggestedHostId }`: the tab id this page was opened as (`null` for the background page) and the host of the terminal the user was in. The host is only a hint for `hosts.pick`; it grants nothing. |
| `infra.on(name, handler)` | Subscribe to an [event](#events). Returns an unsubscribe function. `theme.changed`, `locale.changed` and `tab.opened` replay their last value to late subscribers. |
| `infra.i18n(dicts, fallback = 'en')` | Returns `t(key, vars)` that reads the current locale on every call. `{name}` in a string is replaced from `vars`. |
| `infra.app.info()` | `{ apiVersion, appVersion, locale, pluginId, pluginVersion }` |
| `infra.commands.on(id, handler)` | A palette command was run. `"*"` matches every command. |
| `infra.call(method, params)` | Low-level call; prefer the helpers. |

### Hosts (permission `hosts.exec`)

| Method | Description |
|---|---|
| `hosts.list()` | Hosts granted to this plugin: `[{ id, label, tags }]`. |
| `hosts.pick({ title?, suggestedHostId? })` | Opens the app's host picker. Resolves with the host or `null` if the user cancels. Picking grants that host. `title` is shown as a question from your plugin. |
| `hosts.exec(hostId, command, options?)` | Runs a command under the app's policy (below). Resolves when it ends. |
| `hosts.runScript(hostId, scriptId, options?)` | Runs a script from `contributes.scripts`. |
| `hosts.cancel(jobId)` | Stops a running job. Passing `signal` in the options is simpler. |

### Databases (permission `db.query`, app 0.20.0+)

MySQL / MariaDB through a saved L tunnel or an SSH host. The user enters the user name and password in the
app's dialog; they are stored in the vault for this plugin only. A tunnel the app had to start for a script is stopped
when the script ends, unless something else is using it.

| Method | Description |
|---|---|
| `db.list()` | Connections set up for this plugin: `[{ id, label }]`. |
| `db.pick({ title?, suggestedId? })` | Opens the app's dialog to choose, add or edit a connection. `null` if the user cancels. |
| `db.runScript(connectionId, scriptId, { timeoutMs?, signal? })` | Runs a script declared with `"interpreter": "sql"`. Resolves with `{ connected: true, version, flavor, readOnly, stopped, results }`, or `{ connected: false, code }`. |

A `.sql` script is a list of named statements:

```sql
-- @query status
SHOW GLOBAL STATUS
-- @query waits mysql >=8.0
SELECT ... FROM performance_schema.data_lock_waits
-- @query status2 wait=10
SHOW GLOBAL STATUS
```

- Conditions after the name: `mysql` or `mariadb`, `>=8.0`, `<8.0`, `wait=N` (pause up to 30 s first).
  A statement whose condition does not match is `skipped`.
- One `SELECT` or `SHOW` per name. `/* */` comments, `INTO`, `FOR UPDATE`, `SLEEP()` and similar are refused
  before anything runs. There are no parameters.
- The session is read-only with a time limit per statement. One failed statement does not stop the others.
- Values arrive as text. Alias every column: rows are objects, so two columns with one name become one.
- Up to 40 statements per script, 20 000 rows per statement and 8 MiB per run.

### Proposing hosts (permission `hosts.propose`)

| Method | Description |
|---|---|
| `hosts.proposeAdd(hosts, { note? })` | Queues 1–500 hosts for review in the app's **API** tab: `[{ label?, hostname, port?, username?, protocol?, tags?, group?, password? }]`. Resolves with the proposal right away; nothing is added until the user accepts. |
| `hosts.proposeRemove(hostIds, { note? })` | Asks the user to remove hosts. Only hosts this plugin added: any other id rejects the whole call with `denied`. |
| `hosts.proposal(id)` | Status of one of this plugin's proposals: `{ id, kind, status, total, createdAt, expiresAt, decidedAt, added, removed, skipped }`. |
| `hosts.owned()` | Hosts this plugin added that are still there: `[{ id, label }]`. |

Rules the app enforces:

- **Passwords go one way only.** `password` is encrypted inside your page by the SDK (RSA-OAEP with a key the
  app makes for each run) before it leaves, so the app's UI and logs never see it in clear. The app re-encrypts
  it with its vault key, and stores it on the host when the user accepts (the user can untick that). No call
  returns a password, and a host's password is never readable by a plugin. A row with a password needs the
  vault unlocked (`vault-locked`). Keys, passphrases and tokens are never accepted; a plain `password` sent with
  `infra.call` is rejected too.
- The user picks how the other hosts sign in when reviewing.
- At most 20 proposals per plugin wait at once (`rate-limited`); a proposal expires after 7 days.
- A host with the same name as an existing one but a different address is flagged in the review and
  left unticked.
- Removing a host also removes its tunnels; the review lists them, and hosts that use it as a jump host.
- A host the plugin added is not granted to it: to run commands there, ask with `hosts.pick`.

Options for `exec` and `runScript`:

| Option | Meaning |
|---|---|
| `timeoutMs` | 1 000 – 900 000. Default 120 000. |
| `onData(lines, stream)` | Output as it arrives, split into lines; `stream` is `stdout` or `stderr`. |
| `signal` | An `AbortSignal`; aborting stops the job on the host. |
| `onStart(jobId)` | Called once the job has started. |
| `collect` | `false` to not keep the lines in the result (for big output you handle in `onData`). |
| `vars` | `runScript` only: named values, see [Scripts](#scripts). |
| `args` | `runScript` only: positional values. |

The result: `{ jobId, exitCode, error, timedOut, truncated, cancelled, stdout, stderr }`. A non-zero
`exitCode` does not reject. `error` is a classified connection problem (`auth`, `timeout`,
`refused`, `unreachable`, `dns`, `hostkey`, `agent`, `vault-locked`, `other`), never the raw message, which
could contain the host's address.

### Scheduled checks (app 0.21.0+)

The first three are only for the page in `contributes.checks[].entry`, the last two only for your tab. See
[Scheduled checks](#scheduled-checks).

| Method | Description |
|---|---|
| `checks.run(handler)` | Call it once. Runs `handler(run)` for the current run and reports the signals it returns. If it throws, the app records "could not check" with your message. |
| `checks.current()` | `{ runId, checkId, target: { kind, id, label } }`, or `null` on any other page. |
| `checks.report(runId, signals)` / `checks.fail(runId, message)` | What `run` uses. One of them ends the run. |
| `checks.schedules()` | App 0.25.0+. Your plugin's schedules: `checkId`, `target`, `everyMinutes`, `enabled`, `ready`, `lastOkAt`, `nextDueAt`, `lastFailure`… Use it to say on your page whether a host is being watched. |
| `checks.setup(targetId)` | App 0.25.0+. Opens the app's dialog to turn your checks on or off for a host or connection your tab may use. `true` when the user saved. Needs a click on your page (`needs-focus`). |

### AI (permission `ai`)

| Method | Description |
|---|---|
| `ai.ask({ system, input, maxTokens? })` | Asks the user's AI provider. Resolves with `{ text, truncated }`. The app masks secrets and host addresses before sending. |
| `ai.openChat({ title, brief, question?, hostIds? })` | Opens the app's AI chat with `brief` attached (and sends `question` if given). `hostIds` (granted hosts) let the assistant run read-only commands there. Needs focus (below). |

### Storage, files, UI, terminal

| Method | Description |
|---|---|
| `storage.get(key)` / `set(key, value)` / `delete(key)` / `keys(prefix?)` | Private to your plugin, encrypted in the app's vault, never synced. Keys: `[A-Za-z0-9._:-]`, up to 128 characters. Values: anything JSON can hold, up to 2 MiB each; 50 MiB and 10 000 keys per plugin. Fails with `vault-locked` while the vault is locked. |
| `files.save({ suggestedName, format, content })` | System Save dialog. `format`: `md`, `html`, `txt`, `json`, `csv`; content up to 10 MiB. Resolves with `{ saved, canceled }`. You never see the path. |
| `ui.notify(message, kind?)` | Toast. `kind`: `info`, `success`, `warning`, `error`. At most 5 per 10 seconds (`rate-limited`). |
| `ui.copy(text)` | Clipboard. Needs focus. |
| `terminal.subscribe(handler)` | Permission `terminal.read`. `handler({ sessionId, data })` with raw output, ANSI codes included. Resolves with an unsubscribe function for that handler. |
| `terminal.unsubscribeAll()` | Stops terminal output for **every** page of your plugin (tab and background share one subscription). |
| `terminal.insert(text)` | Permission `terminal.insert`. Types into the active terminal. Control characters, including newlines, are removed, so nothing runs until the user presses Enter. Needs focus. Fails with `no-terminal` when none is open. |

**Needs focus**: `ui.copy`, `terminal.insert` and `ai.openChat` work only while the user is
interacting with your page: the app window has focus and the focus is inside your iframe. Call them
from a click handler. A background page, a hidden tab, or a palette command can never do these.

## Events

| Event | Data |
|---|---|
| `theme.changed` | `{ theme, scheme, colors, fontFamily }`, on load and whenever the user changes theme |
| `locale.changed` | `{ lang }`, on load and whenever the language changes |
| `tab.opened` | `{ tab, suggestedHostId }`, on load of a tab page |
| `command.invoked` | `{ commandId }` |
| `exec.data` / `exec.exit` | Job output and end (the `hosts.*` helpers handle these for you) |
| `terminal.data` | `{ sessionId, data }` after `terminal.subscribe` |

## Running commands on hosts

### `hosts.exec`: free-form commands

The command goes through the same policy as the app's MCP server:

- familiar read-only commands (`df -h`, `uptime`, `tail -n 100 file`, `ps aux`, pipelines of
  read-only tools…) run at once;
- interpreters and anything the app is unsure about wait for the user to approve, in a dialog that
  names your plugin;
- commands that change the server are refused with `blocked`.

Up to 4 jobs per plugin at a time, 8 MiB of output per job.

### Scripts

For anything longer than a one-liner, declare a script. The user saw its source when they allowed
the plugin, so it runs without asking each time. Your page never sends shell text: it sends the
script id and values, and the app builds the command:

```
sh:  echo <base64 of the script> | base64 -d | env name='value' … nice -n 19 sh -s -- 'arg1' 'arg2'
awk: echo <base64 of the script> | base64 -d | nice -n 19 awk -v name='value' … -f /dev/stdin -- 'file' …
```

- In `sh`, `vars` become environment variables (`$lines`) and `args` become `$1`, `$2`, …
- In `awk`, `vars` become `-v` variables and `args` are input files.
- Names must match `^[a-z][a-z0-9_]{0,31}$` (lower case, so you cannot override `PATH` or `IFS`).
  Values are quoted by the app and may not contain control characters (no newlines), up to 4096
  characters each, 32 KiB in total, 64 positional arguments at most.
- The script arrives on **stdin** (`sh -s`). A command in it that reads stdin without a pipe or a
  file argument (a bare `cat`, `read`, `wc -l`) swallows the rest of your script. Give every such
  command its input explicitly.
- Write POSIX `sh`: the host's `sh` may be `dash` or `busybox`.
- Changing a script's content, or adding a permission, in a new version disables the plugin until
  the user allows it again. The app also re-reads the script before every run and refuses it if it
  no longer matches what the user approved.

See [`examples/access-log-analyzer/scripts/analyze.sh`](examples/access-log-analyzer/scripts/analyze.sh).

## Scheduled checks

A check is a page the app opens hidden on a schedule, with nobody at the computer. It looks at one host or one
database connection and returns the problems it found. The app compares them with the previous run and
notifies the user only when something changed.

```json
"contributes": {
  "scripts": [{ "id": "df", "file": "scripts/df.sh", "interpreter": "sh", "description": "Free space (read-only df)." }],
  "checks": [{
    "id": "disk",
    "title": "Disk space",
    "titles": { "vi": "Dung lượng đĩa", "ja": "ディスク容量" },
    "entry": "check.html",
    "target": "host",
    "scripts": ["df"],
    "defaultEveryMinutes": 60,
    "minEveryMinutes": 15
  }]
}
```

```js
// check.js, loaded by check.html after infra-plugin.js
infra.checks.run(async (run) => {
  const res = await infra.hosts.runScript(run.target.id, 'df')
  const disks = parse(res.stdout)
  if (res.error || !disks) throw new Error('df did not finish') // "could not check"
  return disks
    .filter((d) => d.used >= 85)
    .map((d) => ({ key: 'space:' + d.mount, level: d.used >= 95 ? 'danger' : 'warn', title: d.mount + ' is ' + d.used + '% full' }))
})
```

- `target` is `host` (scripts in `sh` / `awk`) or `db` (scripts in `sql`). `scripts` lists the only scripts a run
  may use; the user sees that list when turning the check on.
- Nothing is scheduled by installing a plugin. The user turns a check on per host or connection, under
  **Scheduled jobs → Plugin checks** or from your page with `checks.setup`, and picks how often. The app never runs one more often than every 5 minutes.
- Return `[]` only when you really looked and found nothing. If the output is cut short or a tool is missing,
  throw: the app then keeps the earlier problems open instead of calling them solved.

**Signals**

| Field | Rules |
|---|---|
| `key` | Identity of the problem, up to 200 characters. Same key, same problem, so never put a measurement in it: `disk_low`, not `disk_4pct`. One problem per object: `no_pk:shop.orders`. |
| `level` | `danger` notifies at once. `warn` notifies after two runs in a row. `info` is only shown in the list. |
| `title` | One line, up to 160 characters. It goes into notifications and, for `danger`, the user's webhook: no secrets. |
| `detail` | Optional, up to 500 characters. Shown in the app only. |

At most 50 signals per run. A duplicate key or a field that breaks a rule rejects the whole report.
A problem is over once it has been missing for two runs and at least an hour.

**What a run may do**

- Only `checks.*`, `app.info`, `storage.*` and the declared scripts, on `run.target.id`. Anything else rejects with
  `unattended`, even on a host the user picked for your tab.
- The app never shows a dialog during a run. An unknown host key or a missing password ends it as "could not check".
- A run has 3 minutes. The app keeps the clock and cancels what is still running.
- The page is hidden, so the browser slows timers down to about one per second. Wait for promises, not for `setTimeout`.
- Do not navigate away from the entry page: the run belongs to that page.
- Every run starts with a fresh page. Keep what you need between runs in `infra.storage`. Counters that only grow
  since the server started never go back to zero, so compare with the previous value yourself.
- Use a page of its own for the check, not your tab's page.

See [`examples/disk-check`](examples/disk-check).

## Background page and palette commands

`background` names a page with no UI that runs as long as the plugin is on, even with no tab open.
Use it to watch the terminal or to handle palette commands without opening a tab.

`command.invoked` goes to the background page if there is one. Otherwise the app opens the plugin's
first tab, brings it to the front and delivers the command there. A command handler never has focus
(the user clicked the palette, not your page), so it cannot copy or type into the terminal.

## Matching the app theme

This section is about your plugin's own pages. To restyle the app itself, see
[Themes for the app](#themes-for-the-app).

The SDK sets CSS variables on `<html>` and keeps them up to date. Use them and your plugin matches
every theme, including the user's custom accent colour:

```css
body { background: var(--infra-app); color: var(--infra-content); font-family: var(--infra-font); }
```

| Variable | Use |
|---|---|
| `--infra-app` | Page background |
| `--infra-panel`, `--infra-elevated` | Cards, raised surfaces |
| `--infra-input` | Inputs, code blocks |
| `--infra-hover` | Hover background |
| `--infra-edge`, `--infra-edge-strong` | Borders |
| `--infra-content`, `--infra-muted`, `--infra-subtle` | Text, secondary text, hints |
| `--infra-accent`, `--infra-accent-hover`, `--infra-accent-fg`, `--infra-accent-soft` | Accent |
| `--infra-danger`, `--infra-warning`, `--infra-success` | Status only |
| `--infra-font` | The app's font stack |

`<html>` also gets `data-infra-scheme="dark|light"`, `data-infra-theme="<id>"` and `color-scheme`.
With a custom accent colour, `--infra-accent-soft` can equal the accent itself; for a tinted
background prefer `color-mix(in srgb, var(--infra-accent) 20%, transparent)`.

## Themes for the app

A plugin with the `theme` permission can restyle the **whole app**, not just its own tab. Installing
the plugin changes nothing: the theme applies only when the user picks it (Settings → Appearance, or
**Use this theme** on the plugin card).

```json
{
  "apiVersion": 2,
  "id": "paper-theme",
  "name": "Paper",
  "version": "1.0.0",
  "category": "appearance",
  "permissions": ["theme"],
  "contributes": {
    "themes": [
      {
        "id": "paper",
        "name": "Paper",
        "names": { "vi": "Giấy", "ja": "和紙" },
        "base": "light",
        "style": "theme/paper.css",
        "preview": "theme/preview.png",
        "terminal": { "background": "#f7f0e1", "foreground": "#2b2622", "cursor": "#b8322a", "red": "#b8322a" }
      }
    ]
  }
}
```

| Field | Rules |
|---|---|
| `id` | Kebab-case, up to 40 characters, unique within the plugin. The app stores `"<plugin id>/<theme id>"`. |
| `name`, `names` | Up to 40 characters. `names` may translate it for `vi`, `en`, `ja`. |
| `base` | `dark`, `light` or `neon`: the built-in theme underneath yours. Every screen your CSS does not cover still looks like that theme. |
| `style` | A `.css` file in the package, at most 512 KiB. |
| `preview` | Optional `.png`, `.webp`, `.jpg` or `.svg`, shown on the theme card in Settings. |
| `terminal` | Optional xterm palette: `background`, `foreground`, `cursor`, `cursorAccent`, `selectionBackground`, `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white` and the eight `bright*` variants (`brightBlack` … `brightWhite`). Hex only: `#rgb`, `#rrggbb`, `#rrggbbaa`. Missing keys come from the base theme. |

`themes` needs the `theme` permission, and `theme` needs at least one theme.

### Files

The app window can load, for the theme in use: the style file, the preview, and any `.css`, `.woff2`,
`.svg`, `.png`, `.webp`, `.jpg` file in the **style file's folder** and its subfolders (up to 64 files,
16 MiB). Keep each theme in its own folder; a style file at the package root makes the whole package
its folder. Relative `url()` in your CSS resolves against the style file's folder.

Nothing else loads. The app's Content Security Policy only adds `infra-plugin:` for styles, fonts and
images, so `url(https://…)`, `@import` of a web URL and web fonts are blocked. Bundle your fonts as
`.woff2` (pick one with the glyphs your users need, e.g. Vietnamese diacritics and Japanese).

### Consent and updates

The permission dialog shows a warning and **the full text of every CSS file**, plus the list of fonts
and images. All files of a theme are pinned by hash like scripts: a new version that changes, adds or
removes any of them turns the theme off until the user approves again, and the app goes back to its
built-in theme meanwhile. A file edited on disk after the last scan is refused, not served.

### What your CSS can do

Anything: any selector, any property. The app does not filter theme CSS. That is why the user sees
it before allowing it, and why they can always get out:

- tray icon → **Use the default theme**;
- command palette → **Theme: back to default**;
- if your CSS fails to load, the app returns to the built-in theme and says so.

The app also leaves your theme when the plugin is turned off, removed, waiting for review or locked,
and comes back to it when that is fixed.

Scope every rule to your theme, so nothing leaks into another theme of the same plugin:

```css
:root[data-theme-plugin='paper-theme/paper'] {
  --c-app: #f3ead8;
  --c-panel: rgba(250, 244, 230, 0.88);
  --c-content: #2b2622;
  --c-accent: #b8322a;
  --c-accent-hover: #9c2a23;
  --c-accent-fg: #b8322a;
  --c-accent-soft: color-mix(in srgb, #b8322a 16%, transparent);
  --term-bg: #f7f0e1;
}
@font-face {
  font-family: 'Paper Serif';
  src: url('fonts/paper-serif.woff2') format('woff2');
}
:root[data-theme-plugin='paper-theme/paper'] body {
  font-family: 'Paper Serif', Georgia, serif;
}
:root[data-theme-plugin='paper-theme/paper'] #theme-deco-back .theme-deco-br {
  right: 0;
  bottom: 0;
  width: 420px;
  height: 260px;
  background: url('img/mountains.svg') no-repeat right bottom / contain;
  opacity: 0.5;
}
:root[data-theme-plugin='paper-theme/paper'][data-view='terminal'] #theme-deco-back {
  display: none; /* keep the terminal clean */
}
```

Your stylesheet is added last, so it wins ties with the built-in rules. A few built-in rules are
more specific (the neon theme, the background image); repeat an attribute to beat them, e.g.
`:root[data-theme-plugin='paper-theme/paper'][data-theme]`. While your theme is in use, the user's
custom accent colour and custom palette are not applied (inline styles would beat your CSS); Settings
tells them so.

### Keep it smooth

The app stays open all day, so a theme is drawn thousands of times. Measure with and without your
theme (scrolling, opening dialogs, switching tabs) before you publish. The usual culprits:

- **SVG with filters as a background or `border-image`.** `feTurbulence`, `feDisplacementMap` and
  friends are worked out again every time the browser paints a new piece of the screen, on the
  GPU. A paper texture and a brush frame drawn this way made scrolling about 15 times slower in one
  measured theme. Draw the SVG once into a WebP or PNG and ship that instead: it is decoded once and
  only copied after that. Plain SVG without filters (shapes, gradients) is fine.
- **`backdrop-filter`, `filter: blur()` and big blurred shadows** on things that cover large areas
  or move.
- **Animations** that run all the time.

A raster texture that tiles (`background-repeat`) costs almost nothing. For a frame that stretches
with the element, use `border-image: url(frame.webp) <slice> fill / <width>`: the corners keep their
shape at any size.

### Hooks

These are stable names you can target. Anything else (Tailwind utility classes, DOM structure) can
change between app versions.

**Attributes on `<html>`**

| Attribute | Values |
|---|---|
| `data-theme` | `dark`, `light`, `neon`: your theme's `base` |
| `data-theme-plugin` | `<plugin id>/<theme id>` while a plugin theme is in use |
| `data-view` | The screen in front: `home`, `terminal`, `sftp`, `vnc`, `plugin:<plugin id>`, `tool:<tool>` (e.g. `tool:plugins`, `tool:features`) |
| `data-modal` | The dialog that is open (e.g. `settings`, `snippets`); absent when none is |
| `data-layout` | The layout the user picked |
| `data-bg` | `on` when the user set a background image |

**Decoration layers**, present only while a plugin theme is in use. Both cover the window
(`position: fixed`), ignore the mouse and are hidden from screen readers. The slots inside are empty
`position: absolute` boxes: give them a size, a position and a background.

| Layer | Where | Slots |
|---|---|---|
| `#theme-deco-back` | Behind the app's content, above the background image | `.theme-deco-paper`, `.theme-deco-tl`, `.theme-deco-tr`, `.theme-deco-bl`, `.theme-deco-br`, `.theme-deco-side` |
| `#theme-deco-front` | Above the content, below dialogs and toasts | `.theme-deco-front-tl`, `.theme-deco-front-tr`, `.theme-deco-front-bl`, `.theme-deco-front-br` |

For anything in the content area to show the back layer, give its surface a translucent colour
(`--c-app`, `--c-panel`).

**Tool artwork**: every illustration `<img>` has `data-tool-art="<id>"`: the tool ids of the tool grid
that have a picture (e.g. `workspaces`, `snippets`, `tunnels`, `monitor`), plus `features`, `features-banner`, `setup`,
`sftp-connect`, `connect-server`, `connect-mascot`. Replace one with your own picture:

```css
:root[data-theme-plugin='paper-theme/paper'] img[data-tool-art='snippets'] {
  content: url('img/snippets.svg');
}
```

In light and dark bases these pictures are hidden (they belong to Neon) and an emoji shows instead,
so a theme on those bases also sets `display: block` on the picture and hides the emoji next to it
(`img[data-tool-art] + .ui-classic-only`).

**Tool tiles** (since 0.15.1): every tile of the Dashboard tool grid (`.ui-tool`) and every card on
"All features" (`.ui-feature`) carries `data-tool="<id>"`, including tools that have no picture and
show only an emoji (`.ui-tool-emoji`, or the `span` inside `.ui-feature-icon`). Plugin cards on "All
features" have no `data-tool`. To give every tool your own icon:

```css
:root[data-theme-plugin='paper-theme/paper'] [data-tool='keys'] .ui-tool-emoji {
  width: 40px;
  height: 40px;
  font-size: 0;
  background: url('img/keys.svg') center / contain no-repeat;
}
```

Plugin tiles on the Dashboard tool grid (since 0.15.3) have no `data-tool` either: they carry
`data-plugin="<plugin id>"` and show that plugin's own icon.

**Mascot** (since 0.15.3): the robot at the bottom of the Workbench icon bar (it opens the AI
assistant) is `.ui-mascot img[data-art='hub-robot']`. CSS cannot change an `<img>` source, so push
the original out of its box and draw yours as the background:

```css
:root[data-theme-plugin='paper-theme/paper'] .ui-mascot img[data-art='hub-robot'] {
  object-position: -9999px 0;
  background: url('img/mascot.webp') center / contain no-repeat;
}
```

**Update badge** (since 0.15.3): the number of plugin updates on the Market entries is
`.ui-update-badge` (also `[data-update-badge="<n>"]`).

**Colour variables** (on `:root`; the app's named colours such as `bg-panel` or `text-muted` read
them, so changing a variable restyles every place that uses it):

| Variable | Use |
|---|---|
| `--c-app` | Window background |
| `--c-panel`, `--c-elevated` | Panels and cards, raised surfaces (menus, dialogs) |
| `--c-input` | Inputs, code blocks |
| `--c-hover` | Hover background |
| `--c-edge`, `--c-edge-strong` | Borders |
| `--c-content`, `--c-muted`, `--c-subtle` | Text, secondary text, hints |
| `--c-accent`, `--c-accent-hover`, `--c-accent-fg`, `--c-accent-soft` | Accent: solid, hover, accent-coloured text, tinted background |
| `--c-danger`, `--c-warning`, `--c-success` | Status only |
| `--term-bg` | The area around the terminal canvas; match the palette's `background` |
| `--tone-violet`, `--tone-cyan`, `--tone-amber`, `--tone-blue`, `--tone-pink` | Tool tiles and illustrations |

**Classes** (`ui-*`, on the app's building blocks):

| Area | Classes |
|---|---|
| Window | `ui-app`, `ui-bg-image`, `ui-tabsbar`, `ui-tab`, `ui-tab-home`, `ui-market-btn`, `ui-lang-btn` and its menu `ui-lang-menu` (since 0.15.7), `ui-navrail`, `ui-navrail-item`, `ui-sidebar`, `ui-side-head`, `ui-side-row`, `ui-statusbar` |
| Surfaces | `ui-card`, `ui-card-head`, `ui-panel`, `ui-well`, `ui-tile`, `ui-row`, `ui-dialog`, `ui-menu`, `ui-toast` |
| Controls | `ui-btn`, `ui-btn-primary`, `ui-btn-default`, `ui-tbtn`, `ui-field`, `ui-input`, `ui-seg`, `ui-switch`, `ui-pill`, `ui-chiprow`, `ui-status`, `ui-progress`, `ui-meter` |
| Terminal | `ui-termframe`, `ui-termbar`, `ui-termbtn`, `ui-termseg` |
| Screens | `ui-dash-*` (dashboard), `ui-tool*` (tool grid), `ui-features*`, `ui-feature*` (all features), `ui-sftp-*`, `ui-connect*` (connecting screen), `ui-mon-*` (monitoring), `ui-tun*` (tunnels), `ui-snip-*` (snippets), `ui-host*` (host cards), `ui-settings` |
| Theme-only parts | `ui-neon-only` (shown only with `data-theme='neon'`), `ui-classic-only` (hidden with neon) |

The built-in neon theme in the app's `main.css` (`:root[data-theme='neon'] …` rules) is a complete
example of restyling these classes.

## Languages

```js
const t = infra.i18n({
  en: { hello: 'Hello {name}' },
  vi: { hello: 'Xin chào {name}' }
})
infra.on('locale.changed', render) // re-render with t(...) when the language changes
```

Tab and command titles in the manifest can be translated with `titles`. The description is one
string; English reaches the most users.

## Errors

| `err.code` | Meaning |
|---|---|
| `needs-consent` | The user has not allowed this version yet, or a script changed since |
| `not-declared` | The permission for this call is not in your manifest |
| `host-not-granted` / `host-not-found` | Ask again with `hosts.pick` |
| `blocked` | `hosts.exec` refused the command (it would change the server) |
| `denied` | The user declined the approval. After 3 declines in a row the app declines by itself until the plugin is turned off and on |
| `busy` | A dialog of yours is already open, or 4 jobs are running |
| `needs-focus` | Call it from a click in your page |
| `vault-locked` | Storage is unavailable until the user unlocks the app |
| `no-terminal` | `terminal.insert` with no terminal open |
| `rate-limited` | Too many toasts |
| `unattended` | Not available in a [scheduled check](#scheduled-checks), or not on that run's target |
| `invalid-params` | A parameter is missing, too long or malformed (the message says which) |
| `disabled`, `incompatible`, `unavailable` | The plugin is off, needs a newer app, or was removed |
| `failed` | Something went wrong in the app; details are not passed to plugins |
| `aborted` | From the SDK: your `AbortSignal` fired before the job started |

## Updates and consent

To ship a new version, raise `version`, replace the files and let the user click **Rescan**. A new
version that adds a permission, changes a script or changes a theme's files is turned off until the user reviews it: the
dialog shows what is new. Other changes apply when the tab reopens.

## Publishing

Users install from a **source**: a signed `catalog.json` plus your public key. No server is needed:
the catalog and the packages are static files (GitHub Releases works well), and the app checks every
signature and hash itself. [`publish/infra-publish.mjs`](publish/infra-publish.mjs) does the
publisher side. It is one file, Node 20+, no dependencies.

```sh
# once: keys + where your files will be served (an existing public repo with at least one commit)
node infra-publish.mjs init --name "Your name" --dist-repo you/plugins-dist

# once: back the keys up automatically after every change (USB drive, synced folder…)
node infra-publish.mjs backup --dir /path/to/backup-folder

# each release: pack a BUILT plugin folder and re-sign the catalog
node infra-publish.mjs pack dist/my-plugin --access public

# the link people paste into Market → Browse → "Enter code / add source"
node infra-publish.mjs link
```

The tool prints the `gh release` commands to upload the files; nothing is published until you run them.

**Keys live outside your repository**, in `~/.infra-publisher` (or `INFRA_PUBLISHER_DIR`):
`signing-key.pem`, `master.key`, `content-keys/`, `publisher.json`. Losing `signing-key.pem` means
every user has to add your source again; losing `master.key` means every activation code has to be
issued again. Never commit it.

### Backups

Every command that changes the folder (`init`, `pack`, `catalog`, `license issue`, `license revoke`,
`github`, `contact`, `price`) changes something you would lose with it: a new content key, a new
licence, a new catalog. So back it up after **every** such command, not once.

- `backup --dir <folder>` remembers the folder (in `publisher.json`) and takes the first copy. From
  then on each of those commands copies the whole publisher folder to
  `<folder>/infra-publisher-<UTC time>/` (on macOS / Linux readable by you only; Windows applies
  the folder's own permissions) and prints the path. The newest 20 copies are kept; the tool only
  deletes its own `infra-publisher-<time>` folders, nothing else in there.
- `backup` takes a copy now. `backup --off` stops the automatic copies. `INFRA_PUBLISHER_BACKUP=<folder>`
  overrides the remembered folder.
- The folder must be outside the publisher folder and outside every git repository: the tool refuses
  both, because these are secret keys. If the folder is missing (drive unplugged), the command still
  completes and prints a loud `WARNING: backup FAILED`; run `backup` once the drive is back.
- Without a backup folder, every such command ends with a one-line reminder.
- **Restore** by copying the newest `infra-publisher-<time>` folder back to `~/.infra-publisher`. An
  older copy works too, but loses what came after it: activation codes issued later drop out of the
  catalog (their holders cannot install or update until you issue new codes), **codes revoked later
  are no longer revoked** (revoke them again right away), and plugins packed later must be packed
  again under a new version.
  Catalogs signed from an older copy are still accepted by the app: the catalog `sequence` follows
  the clock (Unix seconds), so it does not go back with `publisher.json`.

### Restricted plugins

`--access restricted` makes a plugin installable only by people you choose:

- **Activation codes.** The user opens *Enter code* in the Market and sends you the machine code
  shown there (the **Buy** / **Get a code** button below does that for people who do not know you). You run
  `node infra-publish.mjs license issue --name "Holder" --machine XXXX-XXXX-XXXX-XXXX --plugins id1,id2 [--days 365]`,
  upload the new catalog, **then** send the printed `IPL1.…` code. A code works on that machine only,
  and only for the plugins you list. `--plugins` is required (since 0.15.2): write `--plugins "*"` to
  cover every plugin of your source, including the ones you publish later.
  `license revoke <id>` + uploading the catalog locks the plugin again the next time the app reads
  the catalog; `license list` shows what you issued.
- **GitHub sign-in (optional).** Pass `--github-repo you/private-repo --github-client-id <id>` to
  `init` (or later to `github`). Anyone who can read that repository can sign in from the Market
  and install. The client id comes from a GitHub App with *Device flow* enabled and read-only
  *Contents* permission, installed on that repository. The content keys go to a release of the
  private repository (the tool prints the command).

A restricted package stays encrypted on the user's disk and is decrypted in memory while the vault is
unlocked. This keeps the plugin away from people you did not give access to. It cannot stop someone
you **did** give access to from extracting it on their own machine: without a server, nothing can.

### Selling, or letting strangers ask for a code

People who find your restricted plugin in the Market see it locked. Give them a way to reach
you, and the locked card shows a **Buy** button (when the plugin has a price) or **Get a code**. The
button opens a dialog with three steps and the exact link, then opens your page with their machine
code already on the clipboard. Payment and sending the code stay yours: you still run
`license issue` and send the `IPL1.…` code yourself.

```sh
# where buyers go, for the whole source: a form, a shop page or an e-mail address
node infra-publish.mjs contact --url "https://example.com/buy?machine={machine}&plugin={plugin}" --label "Buy page"
node infra-publish.mjs contact --url "mailto:user@example.com?subject=Code%20for%20{name}&body={machine}"

# a price shown on the locked card (free text), optionally with the plugin's own page
node infra-publish.mjs price my-plugin "49 USD / year"
node infra-publish.mjs price my-plugin "49 USD / year" --buy-url "https://example.com/my-plugin"
node infra-publish.mjs pack dist/my-plugin --price "49 USD / year"     # same, while packing

node infra-publish.mjs price my-plugin --off      # remove its price and buy URL
node infra-publish.mjs contact --off              # remove the contact page
node infra-publish.mjs price                      # list prices and the link each button opens
```

- URLs: `https://` (no user:password) or `mailto:`, at most 500 characters, no spaces (write `%20`,
  and quote the URL in your shell because of `&`). `{machine}`, `{plugin}`, `{name}` and `{version}`
  are replaced, URL-encoded, when the buyer clicks; from the source-wide contact button in *Enter
  code*, the plugin ones are empty. Any other `{…}` is refused, so a typo shows up here, not on the
  buyer's screen.
- A plugin's `--buy-url` wins over the source `contact`. Prices: at most 40 characters. Only restricted
  plugins have a price; a price and buy URL carry over to the next `pack` of that plugin.
- `init` takes the same as `--contact-url <url> [--contact-label <text>]`.
- These commands re-sign the catalog and print the upload commands, like `pack`. The tool refuses
  anything the app would drop (and checks again when `catalog` re-signs a hand-edited
  `publisher.json`); without a contact or price the catalog is exactly what it was before.
- Older apps ignore these fields: they still list your plugins, without the button.

## Debugging

- A package with a broken manifest shows up under **Installed → Invalid packages**, with the reasons.
- The Market shows a recent-activity log: installs, updates, approvals.
- For the console and breakpoints, run the app from source (`pnpm dev` in the repository) and press
  F12: your iframes appear in the Console's frame selector.

## Examples

| Example | Shows |
|---|---|
| [`hello-world`](examples/hello-world) | Theme variables, languages, storage, clipboard, toasts, a palette command. No permissions. |
| [`output-highlighter`](examples/output-highlighter) | A background page watching the terminal (`terminal.read`), a palette command handled in the background, typing into the terminal (`terminal.insert`), sharing state between pages through storage. |
| [`disk-check`](examples/disk-check) | A [scheduled check](#scheduled-checks) with no page of its own: a read-only script, thresholds, translated signals (`hosts.exec`). |
| [`access-log-analyzer`](examples/access-log-analyzer) | Host picker, a declared read-only script with values passed safely, cancelling a job, saving a report, asking the AI and opening the AI chat (`hosts.exec`, `ai`). |

## License

MIT, like the app.
