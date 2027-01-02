# Changelog

All notable changes to Infra Companion are documented here.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## [0.25.0] — 2027-01-02

### Added

- **Plugins can offer scheduled checks from their own page.** A plugin's page can now show whether its checks are on for a server, when the next one runs and why the last one did not. Its button opens an app dialog where you choose the checks and how often they run. Until now this was only under Market → Installed → Schedule checks.
  - Only you can turn a check on or change it: the plugin asks, and nothing is saved until you press the button in the dialog.
  - A plugin sees only its own schedules. It never gets server addresses or error text.
  - For plugin authors: `checks.schedules()` and `checks.setup()`, in SDK 2.3.0.

## [0.24.0] — 2027-01-01

### Added

- **Claude Code, Codex and other AI tools connected over MCP can read your AI skills and propose new ones.** Turn it on with **Let outside AI read and propose skills** on the MCP server page. It is off by default. Three tools appear: `list_skills`, `skill_view` and `propose_skill`.
  - Nothing is saved without you. Every proposal goes to the same review queue as the in-app assistant's, shows which AI tool sent it, and raises a notification.
  - To change a skill, the AI must first read its current version, so it cannot overwrite an edit you just made. Locked skills cannot be changed, and a proposal you have not reviewed from the in-app assistant is not replaced.
  - Addresses in a skill are hidden from the AI and put back when it sends an update. Skills can still name servers you have not shared.
  - Commands in a skill get no extra rights: they go through the same read-only filter and approval prompt.

## [0.23.1] — 2027-01-01

### Fixed

- **SFTP, MCP and every other tool now reach servers behind password SSH hops without `sshpass` on the gate.** When a login script goes through several servers and types a password at each `ssh`, the terminal worked but SFTP, MCP, Monitoring, Bulk run, tunnels and scans failed with `env: sshpass: No such file or directory` unless someone installed `sshpass` on the servers in between. The app now answers those password prompts itself, with nothing to install.
  - Passwords of `ssh` steps no longer appear in the process list of the servers in between, where other users could read them with `ps`. Passwords of `su` and `sudo` steps already stayed out of it.
  - A wrong password is reported with the step that refused it, after a single sign-in attempt.

## [0.23.0] — 2026-12-31

### Added

- **The Infra office tab is now an office you can look into.** Each host group is a row of desks and each server is a screen. You sit at the servers where you have a session open, and an AI agent sits at the ones it is working on. A screen turns red or amber when the server has an alert.
  - Pick a group in the new list on the left, or click its desks, to see all its servers and its recent activity on the right. The list can be searched by group or server name.
  - Zoom in up to 200%, or widen the room to hide the side columns. The app remembers the wide view.
  - A row draws up to five servers, those with an alert or something running first.
  - Only desks with activity move. Movement stops when the app is in the background or your system is set to reduce motion.
- **Lost-connection alerts from the infrastructure map show whether the connection came back.** Each one now says **Recovered at** with the time, or **Not recovered**. Turn on **Not recovered** in Notifications to see only what still needs a look. Alerts already recorded get a status too.
  - The map stops tracking a connection it has not seen for 24 hours, so older alerts without a recovery say **Recovery unknown** and are left out of the filter.

### Changed

- **The infra office takes less than half the height it used to on the Dashboard**, so favorites, monitoring and recent connections are visible sooner. Host groups sit in a row next to this computer (up to five per row) and the counters are one thin line; hover a counter for its details.
- **"Reconnected" notifications from the infrastructure map say when the connection was lost and for how long.** The lost-connection alert can be on an earlier day or further down the list, which made it look as if a server had reconnected without ever losing the connection. In a grouped notification, every occurrence shows its own time. Notifications recorded before this version stay as they were.
- **Signing in to Google Drive tells you right away if the Drive permission was not ticked.** Google lets you sign in without it, so the app used to say it was connected and the first sync failed with a 403. A connection that already works is kept.

## [0.22.1] — 2026-12-30

### Fixed

- **No more false "lost connection" alerts when a server calls itself.** A web server that forwards requests to another site on the same machine, or to an app on `localhost`, opens many connections that last a fraction of a second. The infrastructure map scans every two minutes, so it could miss them twice in a row and report the connection as lost, then as back a few minutes later. The map now checks whether that port is still open on the server, and only reports a loss when it is closed. When the port opens again you are told right away, without waiting for a scan that catches a connection. Connections to other machines are reported as before.

## [0.22.0] — 2026-12-29

### Added

- **The daily report can list pieces of work instead of servers, ready to paste into a timesheet.** The app only sees which commands ran on which server. An AI assistant connected over MCP (Claude Code, Codex…) knows what they were for, so it can now add one line for each finished piece of work with the new `log_work` tool: what it was, whether it was fixed or only investigated, and the outcome.
  - The short version is at the top of the report and is put together from these items without AI, for example `- Investigate and fix table locks on db-01.`
  - You can add, edit and remove items, and change their status, in the report. The text follows. An item you removed is not added again by the assistant.
  - When you tell the assistant that something is fixed, it updates the same item, even after today's report was created.
  - **Report language** in the report settings sets the language of the summary, the work items and the short version (English, Vietnamese or Japanese), whatever language the app uses.
  - On by default. To turn it off, untick **Let AI assistants (MCP) add work items** in the report settings. Items are encrypted in the vault, and the tool never touches a server. Reconnect MCP in the assistant to get the new tool, and again after changing either setting.
  - A day without work items is still listed by server, as before.
- **Codex CLI can power every AI feature, without an API key.** Choose **Codex CLI (signed-in account)** in AI settings to use the ChatGPT account you signed in with on the Codex panel for the AI assistant, error explanations, plugins, skills and the daily report.
  - Questions go to OpenAI through that account and count toward its usage limits. Each step usually takes 10–15 seconds, slower than an API.
  - Codex only writes text here: it cannot run commands, use tools or search the web. The assistant still uses the app's own tools, with the same approval prompts and password masking.
  - AI settings show whether Codex is signed in, with a button to open the Codex panel. Leave the model empty to let the account choose, or load the list of models it can use.
  - If Codex is missing, not signed in, out of quota or cannot use the chosen model, the message says which one and what to do.
- **The daily report can be written by Codex while everything else uses another provider.** Choose it under **Written by** in the report settings.

### Changed

- **AI writes the daily report by piece of work.** The summary and the short version now have one line for each piece of work. If you pasted your own entries into **Writing style**, the short version still copies how they look. The summary can have up to 8 lines, up from 4.
- **The daily report says why AI could not write it**, such as no key, not signed in or out of quota. Before, it used the automatic summary without a word.
- **Looking up the server list or the infrastructure map over MCP no longer counts as work in the daily report.**
- **More room for server names in the sidebar.** Servers are indented less, the group's colour line runs down the whole group, and the scrollbar is thinner. The star of a favourite is right after its name, and the handle that resizes the sidebar no longer covers the scrollbar.

## [0.21.0] — 2026-12-28

### Added

- **Plugins can check your servers on a schedule and tell you when something changed.** Click **Schedule check** on the plugin's card in the Market, or open **Scheduled jobs → Plugin checks**, then choose the servers or MySQL connections and how often. Installing a plugin never turns a check on.
  - You are told about a new problem, one that got worse, one that is over, and three runs in a row that could not check. A problem that stays open is reported once. Minor ones must be seen twice in a row, and a problem is over after an hour without it. The first run gives one line about what was already there.
  - Serious problems also go to an OS notification and the Monitoring webhook if you use them. Minor ones stay in Notifications and on the Dashboard.
  - Each check shows its open problems, its history, and how many of the last 24 hours' runs happened, with the reason for any that did not.
  - A run can only use the scripts you approved, on the one server or connection it was set up for. It never opens a question: an unknown host key or a password that is not saved ends it as "could not check".
  - The app must be running, in the tray at least, with the vault unlocked. Tick **Remember on this machine** when unlocking if checks should run overnight.
  - For plugin authors: `contributes.checks` and `infra.checks`, documented in the plugin SDK README, with a new sample plugin, `disk-check`. A plugin has to add this before its checks appear in the list.

### Fixed

- **A plugin now learns that a server refused the login.** It used to get a general error, so it could not say that the password or key was the problem.

## [0.20.1] — 2026-12-28

### Fixed

- **The infrastructure map reports a dead connection once, not again and again.** When a server kept trying to reach a machine that did not answer, the attempt (SYN-SENT) showed up in some scans and not in others, and every gap started a new alert, so one dead backend could fill Notifications. The same happened with CLOSE-WAIT moving around its limit. Now one problem gives one alert, and a new alert comes only after an hour of scans without it. Time when the app is closed does not count as quiet, and neither does a scan whose output was cut short. If the problem never goes away, you may get a reminder after a day, then about once a week.

## [0.20.0] — 2026-12-25

### Added

- **Plugins can read a MySQL or MariaDB database through a tunnel, with a user and password you enter in the app.** A plugin with the new `db.query` permission asks you to choose a connection. You pick one of your saved L tunnels or an SSH host, type the MySQL user and password, and can test it before saving. The server needs no `mysql` command.
  - The password is stored encrypted in the vault. The plugin only gets the name of the connection, never the address, the user or the password. Each plugin has its own connections, and removing the plugin deletes them.
  - A plugin can only run the SQL scripts it ships with. **Allow plugin…** shows their full text, and changing one asks for your permission again. Only `SELECT` and `SHOW` are accepted, in a read-only session, with limits on time, rows and size.
  - If the tunnel was not running, the app starts it and stops it again when the plugin is done. It stays on if you started it, if replication or another part of the app needs it, or while another program is still connected through it.
  - A host reached through a login script cannot be used directly, because the connection would end at the gate. Create a tunnel to the database and choose that.
  - For plugin authors: `infra.db.list`, `pick`, `runScript` and `cancel`, documented in the plugin SDK README.

### Fixed

- **A database connection that drops while idle can no longer close the app.** This could affect the replication screen when the server or the tunnel cut the connection between two checks.

## [0.19.3] — 2026-12-25

### Fixed

- **The 3D character's speech bubble now points at the character wherever it stands.** The bubble had a single frame with its tail fixed about two thirds of the way across. Near the left edge of the window the tail pointed at empty space more than 100 px away. Near the right edge it was off by about 30 px. Dragged up to the top edge, the bubble covered the character. There are now four frames, with the tail at the bottom left, bottom middle, bottom right, and top middle, and the app picks the one that reaches the character and lines the tail tip up with the character's centre. When there is no room above the character, the bubble opens below it with the tail pointing up.

## [0.19.2] — 2026-12-25

### Changed

- **The 3D character rests when you are not using the app.** When the app window stays on screen while you work in another app, the character kept drawing 30 frames a second. On one machine that was about a third of a CPU core for drawing plus another third for the graphics process, all day, even in bubble mode. Now it stops after ten seconds without focus and holds its last pose, which brings both to zero. Pointing at the window, switching back to the app or an incoming alert wakes it at once, and an alert still gets its expression, bubble and buttons. It never stops in the middle of peeking out, strolling, a bubble or a menu, and the glow and sparkles around it pause with it.
- **Minimising the app now frees the character's graphics memory too.** After a minute minimised to the taskbar, the character is taken off the graphics card, as it already was after a minute in the tray, and comes back when you open the app.

## [0.19.1] — 2026-12-25

### Fixed

- **The infrastructure map no longer reports lost connections to internet services.** Services such as Google, CDNs and third-party APIs answer from a different IP every few minutes, so a server talking to them kept switching addresses and the old address looked lost (`Lost connection to …:443` on several hosts, with nothing actually down). A connection is now reported lost only when the other end has a fixed address: a private IP, loopback, or one of your hosts (including hosts with a public IP). Connections to internet services still show on the map, and a connection that gets no answer (SYN-SENT) or piles up CLOSE-WAIT is still reported for any address. Existing false alerts clear themselves at the next scan, without a "reconnected" notice. While the vault is locked the map keeps the old behaviour, so it never quietly stops watching one of your hosts.

## [0.19.0] — 2026-12-25

### Added

- **Plugins can propose adding hosts, and propose removing the hosts they added.** A plugin with the new `hosts.propose` permission sends a list of hosts to the same review queue as the API for external tools (the **API** tab). Nothing changes until you accept it there.
  - **Adding** works like an API proposal: you tick the rows, pick the group, how to sign in and the jump host. Keys and tokens are never accepted; a password only as described below. New hosts are not granted to the plugin, so to run commands on them it still has to ask with the host picker.
  - **Removing** only covers hosts that came from that plugin's accepted proposals. Hosts you added yourself or through an API token are out of its reach. The review lists what goes with each host (its tunnels, replication pairs that use it, hosts that use it as a jump host) and asks you to confirm. Ownership is checked again when you click, so a host you deleted and added back by hand is not removed.
  - **A plugin may send a password with a host, one way only.** The SDK encrypts it inside the plugin page with a key the app makes for each run, so the app window and its logs only ever see ciphertext. The app re-encrypts it with the vault key at once; until you review, only that ciphertext waits in the queue, and it is deleted when the proposal is accepted, rejected or expires. The review shows which rows came with a password, and **Use the passwords the plugin sent** can be unticked. No plugin call returns a password, and a plugin cannot read the password of any host. A row with a password needs the vault unlocked. Keys and tokens are never accepted, and the API for external tools still refuses passwords in any form.
  - Each plugin can have at most 20 proposals waiting, and a proposal expires after 7 days, the same as an API token.
  - SDK 2.1.0: `infra.hosts.proposeAdd` (with an optional `password` per host), `proposeRemove`, `proposal` and `owned`, documented in the plugin SDK README and the **Plugin SDK** tab.
- **Same name, different address.** When a proposal (from a plugin or an API token) has a host with the same name as one you already have but a different address or port, the review flags it in red and leaves it unticked. A look-alike entry could otherwise make you connect to the wrong machine and type your password there.
- **Where a host came from.** The host editor shows when a host was added from a plugin's or an API token's proposal.

## [0.18.0] — 2026-12-24

### Added

- **Daily report.** At a time you choose (18:00 by default), the app writes down what you did in the tool that day in 3–4 lines, one line per piece of work, and keeps every report. Each line says which server and what was done, for example `web-01: read logs httpd/error_log, restarted httpd, checked httpd status`, `Had Claude Code (MCP) check app-01: checked load / CPU, read logs app/worker.log`, or `Asked AI about app-02: “Why does the worker use 100% CPU?”`. Open it from the Command Palette or the tools menu (`Daily report`). Each report lists the day's activity: SSH sessions, terminal commands (with what each one did), SFTP, bulk runs, scheduled jobs you run by hand, process / service / log / Docker / disk / cron checks, DB locks, patches, replication, security scans, SSH keys, folder sync, plugins, AI chats, AI assistants you let check servers over MCP, and new hosts. You can edit the summary, copy it as Markdown or export a `.md` file. Browse past reports by month or search them.
  - Only what you did goes in. Things the app does on its own, such as monitoring alerts and scheduled jobs that start at their time, are left out.
  - Each report covers the time from the cut-off the day before to the cut-off that day, so work done after the cut-off goes into the next report. Days with no work get no report. If the app was closed or locked at the cut-off, missed days (up to 7) are created the next time you unlock it. **Create now** makes today's report up to this moment; at the cut-off it is updated with the full day.
  - To say what you did, the commands you ran are kept with passwords and tokens masked (the same masking as command history), and only the table name and kind of statement are taken from SQL passed to `mysql -e` / `psql -c`. On servers without shell integration, the command is read from the prompt line on screen when you press Enter, and only when that line looks like a shell prompt (`[deploy@app-01 ~]$ …`). A password typed at a `Password:` prompt is not shown on screen, so it is never read. Keystrokes are never recorded, and turning off **Save command history** stops this too. Checks that AI assistants ran over MCP are read from the MCP activity log, so they count even if they ran before the report was set up. Reports and the activity log are encrypted in the vault. The activity log is kept for 90 days; reports are kept until you delete them.
  - A summary you edited by hand is never overwritten: creating the report again only refreshes the activity list.
  - **Short version for your timesheet.** Under the summary, **Shorten with AI** rewrites the day into one short entry you can paste into a timesheet or work log. Paste a few entries you wrote before into **Writing style** (plus optional instructions such as "English, one line") and the AI copies how you write: language, length and how items are joined. It gets the report summary, the servers and what was done, but no commands. You can edit, copy or delete the short version; creating the report again keeps it and tells you when the report changed after it was written.
  - Optional: **Let AI write the summary** (off by default) sends the activity list (host names, what was done, the masked commands and the questions you asked AI; no command output) to the AI provider you configured. If the AI fails, the automatic summary is used.

## [0.17.0] — 2026-12-24

### Added

- **AI skills: the assistant learns how your team troubleshoots.** A skill is a short note that says when to use it, the steps and commands to run, and the traps to avoid. The AI assistant follows the note when a question matches.
  - **Light on tokens.** The assistant sees only each skill's name and one-line description, and opens the full note only when it needs it. The chat shows this as *Following skill · name*.
  - **A skill is a note, not a permission.** Commands from a skill still go through the same read-only filter and approval prompts as any other command. Fix commands are only shown to you, with a copy button.
  - **The AI never saves a skill on its own.** The 🧠 **Save as skill** button in the chat asks the AI to read the conversation and draft a new skill, or a fix to a skill it used. The draft waits in the new **AI skills** tab (also in Ctrl+K). There you compare it with the current version, then accept it, edit it before accepting, or drop it. If the skill changed after the AI read it, the tab shows what differs between the two so you can merge them by hand.
  - **Suggestions.** After an answer, a strip under the chat may offer to save or fix a skill. This happens when the assistant thinks what it found is worth keeping, when an investigation took 4 steps or more without a skill, or when a command failed after following a skill. Nothing runs until you click. Each conversation is asked at most once, and **Dismiss** means not again.
  - **You stay in charge.** You can write and edit skills yourself. **Pin** a skill to keep it first in the list. **Lock** it so the AI cannot propose changes. **Archive** it to hide it without deleting. You can also restore any of the last 30 versions.
  - **Every draft is checked before it is saved.** A password, key or token blocks saving, and only its line number is shown. Hidden characters are refused. Lines that look like prompt injection, raw IP addresses and commands the filter would block are flagged.
  - Skills are encrypted in the vault and are not synced to other machines. You can keep up to 200.
- **API for external tools.** A new tab (also in Ctrl+K) turns on a REST API so scripts, a CMDB or CI on this machine can talk to the app. It listens on `127.0.0.1` only, on its own port, separate from the MCP server.
  - **One token per script, each with its own permissions:** read hosts (names, groups, tags, but no addresses, users or sign-in methods), propose hosts, read monitoring, read notifications. You can change a token's permissions or revoke it at any time, and it takes effect at once. A token is shown once; the app keeps only its hash.
  - **Adding hosts in bulk is a proposal, not a write.** A script sends a list of up to 500 hosts. It goes into a review queue and shows up as a notification. In the review window you untick the rows you do not want (hosts that already exist are unticked for you), pick the group, how to sign in (a key from the vault, the SSH agent, or ask for the password) and a jump host, then add them all at once. If one host fails, none is saved.
  - **The API never accepts credentials.** A password, key, token or auth field in a proposal is refused with `secret_field`. The API cannot run commands or edit or delete hosts.
  - **Documentation is in the tab:** every endpoint with its permission and an example response, the fields of a host proposal, error codes, limits, and ready-to-copy examples for curl, PowerShell and Node.js that keep the token out of the command line.
- **Your Google profile picture.** After you sign in for Google Drive sync, the status bar, the sync window and your own messages in the AI chat show your Google picture instead of a letter or an icon. The picture is saved, checked again every 3 days, and downloaded again only if it changed.

### Changed

- **The Market button is on the tab bar in every layout**, not only in Infra. Workbench and Navigator keep their Market entry at the bottom of the left column, but that entry can be hidden when the window is short.

---

## [0.16.1] — 2026-12-24

### Changed

- **Notification center, redesigned.** The bell in the status bar and *Notifications* in Ctrl+K now open it as a tab, so it can stay open next to your terminals. The popup is still there for other entry points, with an **Open in tab** button.
  - **See the trend first.** A stacked bar chart shows how many critical, warning, recovered and marker events came in each day. Click a bar to jump to that day. Next to it, **Hosts with the most alerts** ranks your servers; click one to see only that server.
  - **Choose what to look at.** Pick the whole fleet, a group (with its subgroups) or one host, and the last 7, 14 or 30 days. Tabs filter by source (Monitoring, Replication, server checks, Tunnel, URL, Map, Terminal and the rest under **More**). You can also filter by severity and switch on **Unread only**.
  - **Search by host, IP or text.** Press `/` to jump to the search box. Typing without Vietnamese accents still finds accented text.
  - **Similar events are grouped.** Repeats of the same alert become one row with a count, such as *3 times*. When the only difference is a number, such as 20, 22 and 26 connections in `CLOSE-WAIT` to the same service, the repeats are grouped too. The same alert on several servers shows as *3 hosts*. Expand a row to see the details and every time it happened. Switch **Group similar** off to see every event on its own row.
  - **Each day has a 24-hour strip** with a tick for every event, so you can see at a glance when things went wrong.
  - **Act on a row:** mark a whole group as read with ✓, or use **…** to see only that host, copy the text or delete the event.
  - The app now keeps up to 5000 events in view instead of 1000, enough for 30 days on a busy fleet.

### Fixed

- **No more false "lost connection / reconnected" pairs from the infrastructure map when a client closes its connections after every request**, for example Apache `ProxyPass … disablereuse=On` or HTTP without keep-alive. Such connections are almost never open at the moment of a scan, so the map thought they were lost. Scans now also count the server's own recently closed outgoing connections (`TIME-WAIT`, counted on the server, at most 200 lines). A connection with any of them still counts as in use.
- **A connection that was unsteady once is no longer treated as unsteady for days.** Whether a connection is steady is now worked out from its last 30 scans, about an hour, instead of its whole history.
- **A connection that keeps dropping and coming back no longer fills the notification center.** After 2 *lost* alerts within an hour, further drops and reconnects of that connection still show on the map but add no new events, until it has been quiet for an hour.

---

## [0.16.0] — 2026-12-23

### Added

- **Infrastructure map.** A new tab under Across the fleet (also in Ctrl+K) that draws your servers as a diagram and shows what breaks when one of them fails.
  - **It opens on a matrix of clusters, so a large system stays readable.** The app groups servers that do the same job into clusters, such as the 5 application servers, each MySQL primary with its replicas, or the Elasticsearch nodes, and keeps Production and Staging apart. Rows are the clusters that call, columns the clusters they call, and each cell is the number of connections between the two, shaded darker for more. A ▲ marks stuck connections, a ✕ a lost connection or a server that is down, and a ⇄ a link between Production and Staging, such as a staging server using the production database. Click a cell to see every server-to-server connection behind it. With only a few clusters the same numbers show as a **List** of cards, one per calling cluster, and a switch above the matrix moves between List and Table.
  - **Clusters view** lays the same clusters out in fixed columns, entry, applications, data and external, with one line per pair of clusters. Expand a cluster to see its servers, and click a server to open it in the **Every host** view, the detailed map of every server and connection.
  - **Fix the clusters the app got wrong.** Rename a cluster, set its environment or column, move a server to another cluster or into a new one, merge two clusters, or go back to the suggestion. Only your changes are saved, so clusters still follow new scans.
  - **It starts from what the app already knows:** your hosts and groups, the SSH jump paths, tunnels, replication clusters and URL checks. Each server shows its live CPU, RAM and traffic from Monitoring, with a green, orange or red dot.
  - **Scan to see which service talks to which.** The app reads the open TCP connections on each host over its usual SSH path (`hostname -I` and `ss`, or `netstat` where `ss` is missing). These commands only read, need no root, and install nothing. It then draws a line from each server to the ones it connects to, named after the service and showing how many connections, for example `MySQL ×24` or `HTTP 8080 ×14`. Visitors from the internet are grouped into one Internet node. Connections to outside services are grouped by service. SSH itself is left out. Up to 4 hosts are scanned at a time, and **Stop** ends a scan you started: hosts not reached yet are skipped. With **Auto rescan** on, hosts that scanned fine are read again every 2 minutes while the tab is visible.
  - **New servers and services are pointed out.** A private address your servers talk to that is not in your host list appears as a dashed node and in a suggestions list. Its **Add as host** button opens the host editor, filled in from the server that saw it: same group, jump path, user and key, but no password. A port that started listening within the last 24 hours is marked NEW.
  - **Connections in trouble turn orange:** connection attempts nobody answers (`SYN-SENT`), and connections the other side closed while this server never finished closing them (20 or more in `CLOSE-WAIT`).
  - **A lost connection turns into a red dashed line.** The app remembers which connections a server keeps open scan after scan. When a steady one is missing from two scans in a row, the line stays on the map in red, a banner names it, and the server that lost it, plus everything that depends on that server, is outlined as affected. Connections that come and go, such as a nightly job, are never reported as lost.
  - **Alerts go to the notification center and the tray.** A lost connection, a reconnect, a connection nobody answers for two scans, and a pile of `CLOSE-WAIT` each become an event under the new Map source that names the server, the other end and the service, such as web-01 losing MySQL on app-03. With OS notifications on, you also get a tray notification. When many happen at once, such as one database taking ten servers down with it, they are grouped into a single notification.
  - **Watch in background.** While the tab is closed, the app still rescans every 2 minutes the hosts that have Monitoring on, are answering it and were scanned for the map before, two at a time. It only runs while the vault is unlocked and does not keep the vault from locking. A host that needs a password typed in, or has a host key the app has not seen, is skipped instead of popping up a prompt. Turn it off with the **Watch in background** box.
  - **Traffic on each line.** Lines show how much data flows, for example `MySQL ×24 · 1.3 MB/s`, and clicking a line shows each direction. It is the average between the last two scans, read from the byte counters of `ss`, so it appears from the second scan. On machines whose `ss` has no byte counters, the details panel says so.
  - **Scan with sudo, per host.** Tick it in a host's details to see the process names of every user. The app runs `sudo -n`, which never asks for a password: if sudo wants one, the normal scan runs and the panel tells you. Each scan may add a line to the server's authentication log.
  - **The AI assistant and MCP clients can read the map.** Two new tools: `get_infra_map` lists what each shared host connects to and which connections are lost or not answered, and `impact_of` lists what is affected if a node fails. They only see shared hosts and never see an address: an unknown machine is called `unknown-1`, an outside service `external-443`.
  - **When a server stops answering, everything that depends on it is outlined in orange**, directly or through other servers, and a banner says how many nodes are affected. **What if this fails** shows the same for any node without anything being down, and **What if this whole cluster fails** does it for a cluster, with a list of the affected clusters under the banner.
  - **Focus on one server.** **Focus on this node** in a server's details shows only that server and its neighbours one or two steps away, so you can read one corner of a large map. What counts as affected is still worked out on the whole map.
  - **Click a node for details:** live metrics, the services it offers and how many clients each has, what it depends on, who depends on it, its SSH path and tunnels. From there you can open a terminal, scan it again or add it to Monitoring.
  - **Draw what the app cannot see.** Add nodes for things you cannot SSH into, such as a load balancer, a CDN, a firewall or an outside API, and drag from one node's dot to another to draw a dependency. They count when working out what is affected. Node positions are remembered on this computer and are not synced.
  - **Export SVG** saves the map as an image in every view: the whole host map in the positions you arranged, including the parts outside the view, or the cluster matrix and columns.
  - **Pick a group** so a large fleet stays readable, and turn each kind of line on or off. Large layers wrap into several rows, and line labels hide when you zoom far out.
  - **Light on your computer.** A hidden tab costs nothing. Lines move for 4 seconds when something changes and then stay still, because moving lines keep the GPU busy. On a test map of 100 servers and 210 lines, the open, idle tab used about 0.1% of one CPU core and about 50 MB of extra memory.

### Changed

- **Disk Analyzer, redesigned.** *What is filling the disk* now opens straight as a tab, with no popup asking for a server first. Choose the server on the page itself. The page shows a ring with how full the filesystem is, its total, used and free space, every filesystem as a card (fullest first, virtual ones folded away), a **Quick analysis** with the next step and a **Copy** button for the suggested command, a larger directory map, and directory details with a **Large files** tab. You can also type a path and press Enter to go straight there.
- **The label filter in the server list is called Labels**, like everywhere else in the app (in English and Japanese it said Tags).

### Fixed

- **Disk scans no longer end in a timeout with nothing to show.** `du` on a large directory with a cold cache could run past the app's limit, and the whole result was thrown away, including the filesystem list that had already been read. Now `df` and `du` run over one connection instead of two, and `du` stops on the server itself after a time limit you choose under **Settings** (90 seconds, 5 or 15 minutes). When it stops, you see the subdirectories it already measured, a note saying what is missing, and buttons to measure again for longer. *Find largest files* is limited the same way.

---

## [0.15.7] — 2026-12-23

### Added

- **Switch the language from anywhere.** A 🌐 button with the current language code sits at the right end of the tab bar in every layout, and on the unlock screen, so you can change language before you sign in. The menu names each language in its own script (Tiếng Việt, English, 日本語), so you can find your way back after picking one you cannot read. The Command Palette lists the other languages too. Settings → Appearance still has the same choice. Theme plugins can style the button and its menu with `ui-lang-btn` and `ui-lang-menu`.

---

## [0.15.6] — 2026-12-23

### Added

- **The server list on the left is easier to search when you have many machines.** Groups are now cards, and a filter bar sits under the search box: **All**, **★** (favourites) and **Tags ▾** (pick labels, a machine must have all of them), plus a sort menu (name, or most recently connected) that orders the machines inside each group. A group marked as production carries a **PROD** badge, so you notice it before you type a command.
- **A right-click menu on the tray icon that matches your theme.** It lists your starred tunnels with their state, **All tunnels** with a search box, a ⭐ next to each tunnel to pin it to the tray, and **Start all**, **Stop all** and **Restart all**. Click a tunnel to start or stop it. On macOS a click on the icon opens it. On Linux the system menu stays, because the tray there does not report right-clicks.
- **The 3D character speaks in a drawn speech bubble.** The bubble is now an image frame that stretches to the text instead of a plain box.
- **New icons** for the AI assistant, Codex and the 3D character cards, in the Neon theme.

### Changed

- **Tools sit in the group that matches what they do.** *Rotate SSH keys* and *What needs patching* moved to **Secrets & security**; *MCP server*, *MCP Installer* and the phone remote to **Application**; *Docker* to **Diagnostics**; *Domain → server* (it edits your local hosts file) to **Your session**. The ⋯ menu, the Dashboard and All features all follow the same list.
- **Fleet inventory starts with no machine selected.** Before, every SSH machine was ticked, so one click could scan the whole fleet. The new picker has a search box, groups you can tick as a whole, a count of what you picked, **Select all** (**Select shown** while you search) and **Select none**, and it stays within the window however many machines you have.
- **Fleet inventory shows 15 machines per page** instead of 12, so a full page fills three rows of five on a wide window.

### Fixed

- **The 3D character fades again when you point at it over a plugin tab.** With *click through* on, the character turns see-through under the pointer so you can click what is behind it. Over a plugin page that stopped working, because a plugin runs in a separate process and the app never heard the pointer there. The app now asks for the real pointer position while a plugin page is open.

---

## [0.15.5] — 2026-12-22

### Added

- **What needs patching now exports a finished report you can send on.** **HTML report** and **Markdown report** replace "Copy Markdown". The report has a header (machine, OS, scan time, report time, report ID, status), an executive summary, status and recommendations, a risk summary by CVE (donut chart), packages to patch by severity, a per-machine overview, the core packages to patch (current → target), the top vulnerabilities with their descriptions, and next actions. The HTML file is one self-contained page with no scripts and no external links, and prints cleanly. A language picker next to the buttons sets the language of the report (Vietnamese, English or Japanese), whatever the app uses. CSV export stays.

### Fixed

- **A machine that never finishes connecting no longer freezes a whole scan.** Fleet inventory, the infrastructure map's scan and the security audit now give up on a machine after two minutes and report it as failed, instead of waiting forever for a password or host-key prompt that never shows. Before, one stuck machine left the scan "running" for good, and in the background scan the machine was never scanned again.
- **When the gate in front of a machine has no `sshpass`, every tool now says so.** A machine reached through a login script with a password step runs its commands through `sshpass` on the gate. If the gate lacks it, scans, Bulk, Docker and the rest used to show a bare `env: sshpass: No such file` (or just "unknown"), while the terminal worked. They now say which program is missing and where to install it.

---

## [0.15.4] — 2026-12-22

### Added

- **What needs patching keeps a history of your scans.** Every finished scan is saved (the latest 60), with its full result encrypted in the vault. Open **History** to see each scan with its date, machines, packages and CVEs per rating, plus an arrow showing whether the Critical count went up or down since the scan before. Open any scan to read it again, scan the same machines again from it, or delete it. If the vault is locked, the list still shows but the details need an unlock, and the screen says so.
- **Compare two scans.** **Compare with previous** (on a saved scan, and on every row of the history) lists the CVEs that appeared, the ones that were fixed and how many stayed. Only machines that scanned fine both times are compared, so a machine that failed to connect is never counted as "fixed". `apt` machines, which have no CVE ids offline, are compared by security package.
- **Export a scan** to send to your team: **Download CSV** (one row per machine and item, opens in Excel; cells that could start a formula are neutralised).
- **A new machine picker** for What needs patching: a strip of fleet numbers (machines, up to date, need patching, pending reboot), a group tree on the left (tick a group to select it with its sub-groups) and a searchable table with each machine's status and last scan time.

### Changed

- **What needs patching opens as a tab**, no longer as a pop-up.
- The result screen has its buttons pinned at the bottom, so **Scan again** is always visible however long the CVE list is. The summary band shows the CVE count, security packages and last scan as three tiles.

### Fixed

- **Security audit could get stuck on "Scanning 1/1…"** with no way out. It now has a **Stop** button that keeps the machines already done, ignores progress from any other run, and gives up on a machine that has not finished connecting after two minutes (it used to wait forever for a host-key or password prompt).
- **"Could not recognise the package manager"** told you nothing. A machine whose detection command could not run now says so, with the reason; a machine that really has no `apt`, `dnf`, `yum` or `apk` says that, with its operating system. Detection also checks the usual install paths, so a machine whose exec PATH lacks `/usr/sbin` is no longer reported as unknown.

---

## [0.15.3] — 2026-12-21

### Added

- **The Market shows when plugins have updates.** A number appears on every Market entry: the **Market** button in the tab bar (Infra layout) and the shop icon in the left column (Navigator and Workbench). It counts the plugins you installed that have a newer version in their source. The app checks your sources 20 seconds after it starts and then every six hours, so the number shows up without opening the Market. While there is something to update, clicking the entry opens the Market straight on **Updates** (the tab shows the count too). Nothing updates by itself: you choose what to update.

- **What needs patching shows severity and CVE ids** on `dnf` / `yum` machines (RHEL, Rocky, Alma, CentOS, Fedora). Each security package now carries the distribution's rating (Critical, Important, Moderate, Low) and the CVE ids it fixes. Machines with a Critical patch come first and get their own line in the summary. Each card counts packages per rating and the CVEs fixed, and the package list groups security packages by rating with their CVE ids. It is read from the same cached `updateinfo` data, so it is still read-only and offline. `apt` cannot tell severity or CVE ids offline, and Debian/Ubuntu machines say so instead of guessing. This lists vulnerabilities that already have an OS package fix; it is not a scanner for application libraries.
- **What needs patching has a new layout.** A summary band shows the CVE count, security packages and the time of the last scan. Next to it, a "Needs patching" tile gives the package total, and a "Risk summary" counts vulnerabilities per rating; each CVE is counted once even when it is on several machines. Each machine card shows its operating system and the core packages it must patch (kernel, glibc, OpenSSL…) as *installed version → fixed version*. It also has a **Security vulnerabilities** table with one row per CVE: rating, affected package, installed version, fixed version and a short description. Each CVE id opens its NVD page in your browser. On `dnf` / `yum` machines, the installed version now comes from `rpm -qa`, because `check-update` only prints the new version. Descriptions are read from the machine's own `updateinfo` cache. They load automatically when you scan one machine, and with **Load descriptions** when you scan several. Everything stays read-only and offline.

### For theme authors

- **Two new places a theme can restyle**: the robot at the bottom of the Workbench icon bar (`.ui-mascot img[data-art='hub-robot']`) and the update badge (`.ui-update-badge`). Plugin tiles on the Dashboard tool grid carry `data-plugin` instead of `data-tool`. See the SDK guide.

### Fixed

- **Plugins can be pinned to the Dashboard tool row.** Plugins that are on and have a page are now in the row and in **✎ Arrange**, with their own icon, like any tool. Tick one to pin it, or drag it into place. Opening a plugin from anywhere (the row, **All features**, the Market) counts as a use, so a plugin you open often gets a tile on its own. A pinned plugin that you turn off or remove keeps its place and comes back there when you turn it on again.
- In **✎ Arrange**, dragging a pinned tool could drop it one place off when the pin list still held a plugin that was off or removed.

---

## [0.15.2] — 2026-12-21

### Added

- **The Market shows suggested sources.** Until now you only saw the free plugins of the official source; plugins from other publishers appeared only after you pasted their source link or an activation code. Now the official source can suggest other sources, and the app adds them to **Browse** by itself, with a **Suggested** badge. You see their plugins, prices and the **Buy** / **Get a code** buttons right away, without asking anyone for a link first. Nothing is installed until you click **Install**, and restricted plugins still need a code.
  - Every suggested source is signed. The app takes suggestions only from the official source, and at most 8.
  - Don't want one? **Hide source** removes it, and the app won't add it again. If you later add it yourself with its link or a code, it stays like any source you added.

### Changed

- **Plugins is now called Market, and it is one click away.** Before, it was only in the `⋯` menu and on **All features**. Now:
  - the **Infra** layout has a **Market** button on the right of the tab bar;
  - the **Navigator** and **Workbench** layouts have a shop icon just above ⚙ in the left column.
  
  Both open the Market straight on its **Browse** page, which was called *Marketplace*. The `⋯` menu and the Command Palette entries are called **Market** too. Nothing else changed: your plugins, sources and codes stay as they are.

### For plugin authors

- **Keep your theme smooth.** The SDK guide has a new section on what makes a theme slow. The main one is SVG backgrounds or frames that use filters (`feTurbulence` and similar): the GPU works them out again on every repaint, which made scrolling about 15 times slower in one theme we measured. Draw them once into WebP or PNG instead.
- **`infra-publish license issue` now needs `--plugins`.** Before, leaving it out made a code that opens **every** plugin of your source, including ones you publish later, which is easy to do by accident. Now the command stops and asks. Write the plugin ids (`--plugins my-plugin`), or `--plugins "*"` if you really want all of them. Codes you already issued keep working.

---

## [0.15.1] — 2026-12-19

### Changed

- **Clearer names in Settings → Appearance.** The layout setting (Infra default, Navigator, Workbench) is now called **UI layout** instead of *Theme (layout)*, and Dark / Light / Neon plus the themes from plugins are now under **Theme** instead of *Color mode*. Only the names changed: your choices stay as they are.

### For plugin authors

- **Themes can give every tool its own icon.** Every tile in the Dashboard tool grid and every tool card on **All features** now carries `data-tool="<id>"`, including the tools that only have an emoji. Before, a theme could only replace the tools that have a picture. Plugin cards on **All features** have no `data-tool`, so a theme never replaces a plugin's own icon. The SDK guide has an example.

---

## [0.15.0] — 2026-12-19

### Added

- **Themes from plugins.** A plugin can now bring themes that restyle the whole app: colors, fonts, textures, corner art and the terminal's colors. The layout and every feature stay the same.
  - Pick one in **Settings → Appearance → Themes from plugins**, or click **Use this theme** on the plugin's card in Plugin Center. To go back, pick Dark, Light or Neon again.
  - Before you allow a theme, **Allow plugin…** shows a red warning and the full text of its CSS. Theme CSS can change anything you see, including the buttons of the command approval dialog, so only allow themes from people you trust.
  - If a theme makes the app hard to use, the tray icon has **Use the default theme**, and the Command Palette has **Theme: back to default**.
  - A theme switches off by itself when its plugin is turned off, removed or locked, or when an update changes the theme's files. Settings says why, and the theme comes back once it is usable again (after an update, allow the plugin again first). If its CSS fails to load, you get a notification and the built-in theme.
  - While a plugin theme is on, your own accent color and custom palette are kept but not applied.
- **Buy or ask for a code from a locked plugin.** When a publisher adds a contact page to their source, a restricted plugin you have no code for shows its price and a **🛒 Buy** button (or **📩 Get a code** without a price). The button shows the exact link it will open, copies this computer's code for you, then opens the publisher's page or a new e-mail. **🔑 Enter code / add source** has the same button for each such source. Only `https` and `mailto` links are opened, and the link carries nothing but this computer's code and the plugin's id, name and version.

### For plugin authors and publishers

- **Themes:** `contributes.themes` in `manifest.json` (up to four, each with a CSS file, a preview image and an optional terminal palette), the `theme` permission and the `appearance` category. The SDK guide lists the hooks a theme can style: attributes on `<html>` for the current screen and open dialog, decoration layers behind and in front of the content, and the tool pictures. A theme loads only the files in its own folder, and the app re-checks them against what the user allowed.
- **Publishing tool (`infra-publish.mjs`):** `contact --url <url> [--label <text>]` sets the contact page for a whole source (`{machine}`, `{plugin}`, `{name}` and `{version}` in the link are filled in when the buyer clicks). `price <plugin-id> "<text>" [--buy-url <url>]` sets a plugin's price and its own buy page, and `pack` takes `--price` and `--buy-url` too.

---

## [0.14.0] — 2026-12-18

### Added

- **Free plugins in the Marketplace.** The official Marketplace now lists Hello World, Output Highlighter and Access Log Analyzer. Install them with one click: no code and no source link needed. If you still have the older versions of these three (marked *Not isolated*), remove those first; Plugin Center tells you when it needs that.
- **Your plugins on the All features page.** A new **Plugins** group shows a card for each plugin that is on and has a page. Click a card to open that page. The search box finds plugins too. With no plugins yet, a card takes you to the Marketplace.
- **The host picker for plugins matches the app's own.** When a plugin asks for a server, you get the same picker as the app's tools: All / Recent / Favourites tabs, search, groups and ⭐. The server the plugin suggests is already selected and marked *Suggested*. Only SSH hosts are listed, because plugin commands run over SSH.

### Changed

- **A clearer SDK page in Plugin Center.** **SDK & development** now walks through five steps: folder layout, `manifest.json`, the plugin API, testing and publishing. Each step has code you can copy, and the testing step has buttons that open the plugins folder and rescan it. Links go to the guide, the template and the sample plugins on GitHub.
- **Publishing tool (`infra-publish.mjs`) for plugin publishers:**
  - **Automatic backups.** Run `backup --dir <folder>` once. From then on, every command that changes your keys or codes copies the key folder there and keeps the newest 20 copies. The folder must be outside every git repository.
  - **Restoring an older backup no longer breaks your source.** A catalog's number now follows the clock, so a catalog signed from an older backup is still newer than the one the app last saw.

### Removed

- **Log analysis.** The tool is gone from All features, the ⋯ menu, the Command Palette, the Dashboard and the tab bar. So are its parts: access and error log reports, run history, export to .md and .html, *Run* on suggested commands, *Ask AI* with follow-up questions, and the multi-host `tail -F` Logs tab. The 3D assistant's Monitoring alert now has only a Monitoring button, and the assistant no longer suggests this tool.
  - If you had pinned it or used it often, it drops out of the Dashboard grid and the assistant's quick menu on its own.
  - AI chats you saved with a log report attached still open, and you can keep asking about them.
  - Docker logs (`-f`) and Local dev logs are unchanged.

---

## [0.13.1] — 2026-12-18

This is 0.13.0 for Windows. The Windows build of 0.13.0 stopped at an automated check and was never published, so Windows goes straight from 0.12.6 to this version. On macOS and Linux nothing changes from 0.13.0.

### Added (from 0.13.0)

- **Plugin Center replaces the Plugins dialog.** **⋯ → 🧩 Plugins** opens it as a tab, with your plugins, recent activity, the Marketplace, Updates and an SDK page.
- **Sandboxed plugins.** Each plugin runs in its own process, cut off from the app, your files, the network and other plugins. Before it runs it shows its permissions and the full text of every script it may run on a server, and it only reaches the hosts you pick for it.
- **Install plugins from sources** that a publisher shares as a link, with signed catalogs and an **Updates** tab. **Restricted plugins** unlock with an activation code made for your computer, or by signing in with GitHub.
- **A plugin SDK for developers** in `packages/plugin-sdk`.
- **Older plugins keep working** and are marked *Not isolated*.

The full list is under 0.13.0 below.

### Fixed

- **The plugin publishing tool** (`packages/plugin-sdk/publish/infra-publish.mjs`) **no longer starts with a `#!` line.** On a Windows checkout with CRLF line endings, that line kept the tool from loading in tests, and that is what stopped the Windows build. Run it with `node` as before.

---

## [0.13.0] — 2026-12-18

### Added

- **Plugin Center replaces the Plugins dialog.** It opens as a tab, from **⋯ → 🧩 Plugins** or the Command Palette. It has an overview with counts and recent activity, your installed plugins with search, category filters and ⭐ favourites, the Marketplace, Updates, an SDK page and steps to install a plugin from a folder.
- **A new kind of plugin that runs in a sandbox.** Each plugin is a small web page running in its own process, cut off from the app, your files, the network and other plugins. Everything it does goes through the app:
  - **You see what it asks for before it runs.** Installing shows its permissions and the full text of every script it may run on a server. An update that adds a permission or changes a script turns the plugin off until you approve it again.
  - **It only reaches the servers you pick.** A plugin that works on servers sees only the hosts you choose for it in the app's host picker, and never their addresses, users or keys. Its commands follow the same rules as the AI assistant: familiar read-only commands run, others wait for your approval under the plugin's name, and commands that change a server are refused.
  - **It can use the AI you have set up**, with the same masking of secrets as everywhere else, and open the AI assistant with its findings attached.
  - **Its data is stored encrypted in your vault.** It can copy to the clipboard while you are working in it and save files through the system Save dialog.
  - Plugin tabs follow the app's theme and language, and plugin commands appear in the Command Palette.
- **Install plugins from sources.** Paste a source link from a publisher under **Marketplace → 🔑 Enter code / add source**, then install with one click. Each source's catalog is signed: the app refuses a tampered catalog, or an older one served in its place, and checks every package before installing it. The **Updates** tab lists newer versions.
- **Plugins limited to the people a publisher chooses.** A restricted plugin stays encrypted, even on your disk. You unlock it in one of two ways:
  - **An activation code made for this computer.** The same 🔑 dialog shows *This computer's code* for you to send to the publisher, and the code they send back works on this computer only.
  - **Sign in with GitHub**, when the publisher lets members of a GitHub repository use the plugin.

  Codes, sign-in tokens and decryption keys are kept in the encrypted vault, and a restricted plugin stops while the vault is locked. If the publisher withdraws access, the plugin locks the next time the app checks its sources, which it does every few hours.
- **A plugin SDK for developers**, in `packages/plugin-sdk`: a one-file library with TypeScript types, an English guide, a starter template, a publishing tool that packs, signs and issues activation codes, and the three sample plugins rewritten for the sandbox (Hello World, Output Highlighter, Access Log Analyzer).

### Changed

- **Older plugins keep working and are marked *Not isolated*.** They run with full access to your computer, so only keep the ones whose author you trust. The old Marketplace list is still at the bottom of the Marketplace tab.

---

## [0.12.6] — 2026-12-18

### Added

- **Bubble mode for the 3D assistant.** The character shrinks to a round glass frame with just its head and shoulders, for when the full figure takes too much room. Switch with 🔵 in the right-click menu or the **Bong bóng** size button in the settings; 🧍 brings the whole body back.
  - **Drag it anywhere**, no key needed. It stays inside the window, keeps its place between sessions, and steps aside when the AI column opens. `Ctrl` + scroll changes its size.
  - **Collapse it to a dot** with the **–** on its rim or ➖ in the menu. Click the dot to open it again.
  - **Alerts still come through.** The rim turns red, amber or green to match the alert, and the speech bubble and its buttons work as usual.
  - **Lighter on the graphics card.** On our test machine graphics use went from about 7% at the default size to under 3% in the bubble, and to zero when collapsed, because a collapsed character is not drawn at all.
- **Alert bubbles have buttons that open the right tool**: Monitoring, Log analysis on the host that raised the alert, URL checks, Replication or Tunnels. A button only opens the tool; it runs nothing. A bubble with buttons stays twelve seconds and does not disappear while your cursor is on it.
- **The assistant celebrates when something is fixed.** When a monitoring threshold, replication, a URL check, a tunnel or a server connection comes back to normal, the bubble turns green with ✅ and confetti falls around the character.
- **It dozes off when you leave.** After five idle minutes (ninety seconds between 23:00 and 05:00) its eyes droop, its head nods and a few Z's float away. Any mouse move, key, alert or opening its chat wakes it.
- **Focus mode** (*Chế độ tập trung*), in the right-click menu (🎯) or at the bottom of the settings, turns off everything the character does to catch your eye: peeking out, strolling, effects, tips and tool introductions. Alerts still come through.
- **`Ctrl+Shift+I` opens the chat bubble from anywhere in the app.** If the character is off, it appears first.
- **Save the character as a PNG with a transparent background** (*Chụp ảnh (PNG)* in the right-click menu), cropped close to the figure and up to 2048 pixels on its long side.
- **The assistant introduces tools you have not opened yet**, with a **Mở thử** button. Each tool comes up once at most, at most two a day and six in all, and then it stops for good.

### Fixed

- **A download that fails right at the start no longer leaves an empty `.part` file behind** (for example a character or motion pack that turns out larger than expected).

---

## [0.12.5] — 2026-12-17

### Added

- **Ask a follow-up about the AI answer in Log analysis.** A box under the answer takes your next question, such as "is this IP a proxy or a bot?" or "which step should I run first?".
  - **The conversation continues in the AI assistant column.** It starts with the same summary numbers and the answer you just read, so you do not have to explain the context again.
  - **The AI can check what it guessed.** The analysed server is pinned to the conversation, so the AI can run read-only commands on it under the same approval rules as any assistant chat.
  - **It is kept with your other chats.** The conversation is saved in the assistant's history. Further questions from the same box continue it.

### Changed

- **The HTML export of Log analysis has a new layout.**
  - A menu at the top jumps between sections and shows how many items each one has.
  - The summary is a row of cards with the change from the previous period.
  - Anomalies sit in two columns.
  - The AI fix guide is split into numbered steps, each marked *Check* or *Changes the server*.
  - Hover a chart column for its figures; each chart also has a table of the numbers behind it.
  - The error table filters by level or by a word.
  - Every command has a **Copy** button, and **Dark theme** switches the colours.
  - **Print / PDF** prints every row, even while the table is filtered, and leaves the buttons out.

  It is still one file that loads nothing from the network. It runs only one small script built into the file, and with scripts turned off it still shows everything, without the buttons. The Markdown export is unchanged.
- **The 3D assistant gives its graphics memory back while the app sits in the tray.** After a minute in the tray the character is unloaded. On our test machine graphics memory dropped from about 330 MB to about 110–145 MB. Open the app again and the character is back in under a second, with its chat, position and angle as you left them. This applies to the tray only, not to minimising to the taskbar.
  - **The desktop character stops drawing as soon as it is hidden**, and closes after three minutes without an alert. It also closes when you open the app again.

### Fixed

- **The window no longer freezes when you bring the app back from the tray after minimising it.** The window used to reappear but stay frozen. The same fix applies when an AI approval or a setup prompt needs the window while it is minimised.
- **Clicking an alert notification while the app is in the tray now opens the window.** This covers alerts from Monitoring, Replication, the infrastructure map and URL checks. Before, the click did nothing because the window was hidden.
- **The 3D assistant appears where you last moved it.** The saved position was ignored when the app started. You can now also move it right up to the left edge of the window. If the window gets smaller, the character is pulled back inside.
- **The dialog for removing a character no longer mentions outfits**, which were removed in 0.9.5. It now says that the `.vrm` file on your disk is not deleted, and that you can add it again later. The user guide and README describe the assistant as it is today.

---

## [0.12.4] — 2026-12-17

### Added

- **Your 3D assistant now peeks out from other parts of the window to wave.** Every two or three minutes, while you are not typing, clicking or scrolling, the character sinks out of sight, appears somewhere else in the app, waves, and goes back to its place. A visit takes about seven seconds.
  - **It appears in different places and ways**: rising from the bottom edge of a panel, coming up through a ring of light in the middle of a large one, or leaning out from behind a side edge. When there is room, it picks a spot away from the last one.
  - **It stays out of your way.** Type, click or scroll and it hurries back. It does not start while you are chatting with it, or while a dialog or the assistant's own menu or settings are open.
  - **It is on by default.** To turn it off, open the assistant's settings and switch off *Thỉnh thoảng ló ra chào* (peek out to wave) under *Hiển thị*. It also stays off when your system is set to reduce motion.

### Fixed

- **Downloading an update no longer shifts the bottom row of Help → About.** The progress was shown in a wide button that pushed the note next to it onto a second line. It is now a progress bar in the update message on the same tab, and that message also tells you when the update is ready to install.

---

## [0.12.3] — 2026-12-17

### Added

- **Labels on hosts.** Mark a host as **Production**, **Staging**, **Development**, **Test** or **Local**, or type a label of your own. Each label has its own colour, and a host can have up to 8.
  - **See them where you work**: on the Hosts page, in the sidebar, in the server pickers and at the top of each terminal pane, so you know whether you are typing on production or staging.
  - **Filter and search**: click a label on the Hosts page to list only its hosts, or type its name in a search box.
  - **Label many hosts at once**: select them on the Hosts page and click **Label**. For a single host, use its `⋯` menu or the edit dialog.
  - **Production makes the app more careful.** A dangerous command on that host asks you to retype its name, and the cron and Docker dialogs warn you, the same as for a group marked PRODUCTION. Hosts in such a group show the Production label by themselves, with a dashed border.
  - Labels are synced and included in the CSV and JSON exports. The AI Assistant and MCP clients can read the labels of the hosts you share with them.
- **Test connection** in the Add and Edit host dialogs, next to Cancel. It connects with what is typed in the form, then disconnects, so you can check a host before saving it. A password left empty uses the saved one.
  - **SSH hosts are logged in to for real**, through their jump hosts. If it fails, the dialog names the machine that failed and the reason: wrong username, password or key, timeout, port refused, unknown host name, or a jump host that cannot reach the server.
  - **Telnet, VNC and RDP hosts** are checked for an open port only, and serial hosts for the COM port. The result says that login was not tested.
  - Nothing is saved and no command runs on the server. A login script is not run either, and the dialog tells you so.
- **Export report** in Log analysis, next to *Result of …*. Save the report as **Markdown** (.md) to paste into an issue or keep editing, or as an **HTML page** (.html) with charts that opens in any browser and prints to PDF.
  - Both contain the summary, every anomaly with what to check and the commands, the top lists and the error log. The AI answer is included if you asked for one. The text is in the language the app is using.
  - Passwords and tokens that the app recognises are masked. The file itself is not encrypted and contains the server name, visitor IPs and paths, so review it before you share it.
- **Nine built-in background images.** Open Settings → **Background image** and click a picture to use it right away. Five are dark and suit the Dark and Neon modes; four are bright and suit Light. If you already use an image of your own, it is kept: it appears as the first tile, **Your image**, so you can switch back at any time. The pictures come with the app, so they also work offline.

### Changed

- **The uptime watcher is now called Server connection check, and its switch is in Settings → Application.** It is an on/off switch rather than a tool, so it is no longer in *All features*, the `⋯` menu or the Dashboard tool row. You can still turn it on and off from the `⋮` menu of the Hosts page. If it was on, it stays on; if it was off, it stays off.
  - **Its description now says what it does**: once a minute the app tries to connect to each saved server, without logging in, and shows a green or red dot next to its name. It also says what to expect: each try can leave a line in the server's SSH log, and a server you reach only through a jump host may show red even though it works.
  - If you had pinned it to the Dashboard tool row, that pin is removed and the others keep their order.

### Fixed

- **VNC and RDP hosts without a username can be opened.** The app insisted on an SSH username that these hosts do not need, so they failed to open. The same happened with the key when their group used an SSH key.
- **Esc closes only the dialog on top.** Pressing Esc in a password prompt also closed the host form behind it, and what you had typed was lost.

---

## [0.12.2] — 2026-12-16

### Changed

- **MCP Installer has an easier server picker.** The Server field shows the chosen server with its group and address. It opens a list with a search box, ★ Favorites at the top and your groups below, each with its number of servers and folding open or shut. Each server shows whether it is online, and the chosen one has a tick. Click a server to pick it, or use ↑/↓, Enter and Esc. It replaces a plain list that was hard to read on Windows, with white menus and pale text.
- **The Agent menu at the top of MCP Installer is readable again.** It opens in the app's own colours instead of a white Windows menu.
- **A new picture greets you in MCP Installer** before a setup session starts: the assistant at her laptop, in place of the plain server icon.

---

## [0.12.1] — 2026-12-16

### Fixed

- **The macOS download is back.** 0.12.0 shipped for Windows and Linux only: two checks of the log analysis tests assumed the GNU `ls` of Linux servers and failed on the macOS build machine, so its build stopped. The tests now also cover the names-only way the program lists files when `ls` cannot print times. Nothing changes in the app itself.

---

## [0.12.0] — 2026-12-16

### Added

- **Log analysis**, a new tab under *All features* → 🔬 Log analysis. Instead of reading log lines, you get a report of what went wrong on a server and when.
  - **Pick a server, a period and the logs.** The period is the last hour, 24 hours, 3 days or 7 days. **Find log files** lists the access and error logs it finds (Apache, nginx, Tomcat, PHP-FPM…). Tick several, add a path of your own, or use `*` for dated files such as `catalina.*.log`. Rotated and `.gz` files are read too.
  - **The counting happens on the server**, in a read-only `awk` program at low priority (`nice 19`). Only counts, top lists and error messages come back, never the raw log. While it reads, a progress screen shows each step, the file being read, lines read, reading speed and time left.
  - **Overview** shows the overall status, requests, unique IPs, error rate, average and peak rate and bandwidth, each against the previous period. Below are traffic over time with 4xx and 5xx (bursts marked on the chart), status codes, the busiest paths and IPs, a table per file, and the error log over time with its most frequent messages.
  - **Anomalies and Security** list what the rules found, each with what to check: a high 5xx rate or burst, a path that fails often, one IP or range taking a large share, sensitive paths probed or answered, login probing, the web server or PHP-FPM out of workers, segfaults, PHP fatal errors and memory limits, backend timeouts, a full disk, out of memory, DB connection errors and deadlocks, Java exceptions in Tomcat logs, and new kinds of error.
  - **Run a suggested command** with its **Run** button. The tab switches to Logs and runs it on the report's own server, with no server or file to choose. The app rebuilds the command from the report, so Run only ever runs these read-only checks, never a command written by the AI.
  - **Ask AI**, only when you press it, sends the summary numbers (not the logs) to your AI provider to explain the likely cause. Its **fix guide** sits in its own highlighted card below, numbered in order, with steps that change the server marked ⚠️. The app does not run those.
  - **Earlier runs are kept**, encrypted in the vault: the last 10 per server, together with the AI answer. Coming back to the tab opens the latest one, and **Result of …** picks or deletes an earlier run.

### Changed

- **Watch a log is now the Logs tab of Log analysis** and is no longer a separate tool. It works with or without a report and has two modes. **Server being analysed** follows a log on that server, with the report's files suggested. **Free** works as before: any servers, several at once with a `[machine]` prefix on each line, and any path.
- **Lavender Cat is redrawn.** She is still the lavender-haired cat girl, now with glasses and a ribboned dress, and she is a 5 MB download instead of 8 MB. If you downloaded the old Lavender Cat, the app removes it the next time it opens. If she was your character, opening the virtual assistant offers the new Lavender Cat to download, not the default character.

### Fixed

- **AI answers are no longer empty with reasoning models** such as Gemini 2.5. They could spend the whole answer limit thinking and return nothing, so the button looked like it did nothing. The limit is raised, and an answer that still comes back empty now says why, including when the provider's content filter blocked it.

---

## [0.11.4] — 2026-12-16

### Changed

- **Replication is now a monitoring page.** It opens as a tab instead of a window. The cluster picker sits at the top, with Status, Data drift and History tabs. A large **Measure now** button sits at the top right and pulses until the first reading. The Actions menu next to it adds, edits, tests, sets alert thresholds or deletes a cluster.
  - **Six totals** at the top: replicas, how many run both threads, the worst lag, how fast the master writes its binlog, bytes fetched but not yet applied, and the overall health.
  - **A diagram** shows the master and each replica, with its lag on the line. Click a replica to jump to its row. Beside it, a summary of the threads, reading the master, background watch and the latest data drift run.
  - **The master's details** in one strip: host, server ID, binlog position, binlog format, GTID, version and read_only.
  - **Two charts** of the readings since the app started: lag per replica (the five that lag most, with the threshold drawn as a line) and the master's binlog write rate. The rate comes from the binlog position between two readings, so it shows how much the master writes, not network speed.
  - **The replica list** has In sync, Warning and Error filters and a search. Each row shows both threads, lag, both binlog gaps and both positions; click it for the diagnosis and the commands to copy. A replica with an error opens by itself.
  - **Amber now follows your lag threshold** from Alert thresholds, so the page and the notifications agree. Before, the page always used 60 seconds.
- **Data drift is easier to read.** Pick the replica at the top. Six totals sum up the scan, the table list shows only the tables that differ by default, and column and index differences sit side by side, saying what differs: missing, type, length, NULL, default, attribute, unique or the columns in an index. Click a table to see only its differences.
- **A table is no longer called "Match" when its row counts differ.** The quick scan compares InnoDB row estimates, which can differ a little between two servers with the same data, so a small difference is not flagged as a problem. Before, such a table still said "Match" right next to a difference like -14. It now says "Small difference" and counts under "Worth counting". A new **Tick tables that differ** button selects these tables so you can press Exact count straight away.
- The app still only reads. Fix commands are shown for you to copy, never run, and destructive ones ask first.

---

## [0.11.3] — 2026-12-15

### Changed

- **URL checks is now a monitoring page.** It opens as a tab, with six totals at the top for the last 24 hours, 7 days or 30 days: URLs monitored, up, warning, down, average response time and availability. Click up, warning or down to filter the list.
  - **The list is grouped** (Website, API, Internal or any name you choose, set in a new Group field), with a search and a status filter. Each URL shows its availability for the chosen period and its last response time, and a ⋯ menu to check now, edit, pause or resume, copy the URL or delete it.
  - **The selected URL has five tabs.** Overview shows an availability ring, the last response time compared with the average, the status code, the number of checks and how long it has been up, a response-time chart (hover for the numbers; red marks where checks failed) and the recent events. History lists every check, newest first, with a "failures only" switch. Check shows the last result and how the URL is checked. Alerts explains when you are notified and lists every event in the period. Settings is the edit form.
  - **A new warning state.** A URL turns amber when its last check failed but not yet enough times in a row to alert, when its certificate has less than 30 days left, or when it answers slower than a new optional slow threshold. Being slow never sends a notification.
  - The method and the linked server are now chosen with buttons and the server picker instead of drop-down lists.
- **SSH key rotation is now a full page in four steps**: choose servers, choose or generate the key, configure, run.
  - **Servers** are picked by group chip or search, in a list, card or matrix view. A server that logs in with the key about to be removed is marked "old key".
  - **The key** can be one you already have, with its type, bits and fingerprint shown, or a new one generated as ed25519 or RSA 4096. By default the newest key is picked, not the first in the list, which was often the old key itself.
  - **Each server shows live progress** through connect, back up, push the new key, test login with it, and remove the old key. `~/.ssh/authorized_keys` is copied to a dated backup before anything is written, and a server whose backup fails is left untouched.
  - **Saved hosts switch to the new key** once it has logged in. A host that used the removed key always switches, so the app never locks itself out. The old key is still never removed before the new one has logged in, servers still run one at a time with "Stop after this server", and you confirm before it starts.
- **Trusted fingerprints (TOFU) is redesigned.**
  - **Six totals** at the top (all, trusted, to review, key changed, and more). Click one to filter the list. Search, group, status and time filters sit above a table that matches each fingerprint to its saved server and group.
  - **A details panel** shows the algorithm and key length, the hosts sharing the same key, and the `ssh-keygen -lf` command to compare against the server's console.
  - **Key changes are remembered.** When you accept a new host key, the app now keeps the previous fingerprint and when it changed, listed in a Changes tab. Before, the old fingerprint was overwritten without a trace.
  - **Add a fingerprint by hand**: paste a line from `ssh-keygen -lf` and the algorithm and fingerprint fill in. Replacing an existing one shows old and new side by side to confirm.
  - Forget several at once (with a confirmation), and copy the list, the filtered rows or the selected rows as CSV.
- **SSH Keys is redesigned.**
  - **Each key is a card** with its type, whether it was generated or imported, when, how many hosts use it and its fingerprint. Buttons copy the public key, rename it, show its passphrase (after the master password) or delete it.
  - **Below the cards**, the selected key's type, length in bits, full SHA256 fingerprint (the same as `ssh-keygen -lf`), comment and the hosts that use it.
  - **Keys can be renamed.** Generate key offers RSA 4096 for older servers next to ed25519, and a key file can be dropped onto the import box.

### Fixed

- **Adding a server to an AI chat is readable again.** The + button next to "Working on" opened Windows' own drop-down list, with pale text on a white background. It now opens a server picker in the app's colours, in every theme.
  - **Find a server:** All, Recent and Favorites tabs, a search that matches name, address, user and group, and the groups with how many servers match in each, shown as a row of chips since the picker fits the width of the chat panel.
  - **Each row** shows whether the server is reachable (when background checks are on), its address, its group, and a ☆ to pin it to Favorites, shared with the sidebar. Servers already in the chat stay in the list, marked Working on or Added.
  - **Choose** with a click and Add to chat, a double-click, or ↑ ↓ and Enter. Tick "Also open a terminal to it" to connect at the same time.

## [0.11.2] — 2026-12-15

### Added

- **The character rises out of its glowing ring when it appears**, then waves hello. The ring opens and spins fast, a column of light rises from it, and the character comes up through the ring in 1.8 seconds, then raises a hand and waves with a smile. It plays when the app opens, when you turn the character on and when you switch to another model, not when you move it or resize the window. If you turned the ring off, it shows only for this entrance and then fades. The wave is generated by the app, so it works without downloading the motion clips. When Windows is set to reduce animations, the character appears at once.

## [0.11.1] — 2026-12-15

### Changed

- **Inventory is now a page of server cards.** Six totals sit at the top: servers, Linux/Unix machines inventoried with the most common OS, Windows (RDP) hosts, CPU cores, memory and storage. Each machine gets a card with its address and OS, a drawing coloured by what it runs (app, web, database or cache, guessed from its software), bars for CPU, memory and disk, and the main software it runs, such as Nginx, PHP, Tomcat, MySQL or Redis.
  - **A status on every card.** Online, Warning (CPU, memory or disk over the limit, or a reboot is required), Offline (Monitoring cannot reach it, or the last collection failed), Collected some time ago, or Not collected.
  - **Live numbers when Monitoring runs.** While Monitoring measures a host, its card shows Monitoring's CPU, memory and disk. Otherwise it shows the numbers from the last collection, with load per core in place of CPU.
  - **Filters** by status, OS and group, next to the search you already had. Cards come 12 to a page.
  - **Click a card for its details:** system, network, every piece of software with its version, and what changed since the previous collection. From there, or from the ⋯ menu on the card, you can collect it again, open a terminal or remove it from inventory.
  - **Table** keeps the previous table, with changed cells in yellow.
- **Collection reads a little more:** available memory, load average and the total size of local disks. CSV export gains a `disk_total_mb` column at the end. Machines collected before this version show their storage once you collect them again.
- **Processes (top) is redesigned, and opens only as a tab.** The top of the page shows the machine: OS, uptime, cores, and cards for CPU, memory and the `/` disk.
  - **Real CPU usage for the machine.** It is measured between two scans, like `top`, and drawn as a small line. The per-process CPU% still comes from `ps`, which is an average since the process started.
  - **CPU and memory by user** as two rings, plus a count of processes by state: running, sleeping, stopped, and waiting on I/O or zombie when there are any. Click a state to list only those processes.
  - **Tabs** for CPU, RAM, By user and Tree, with the filter and auto-refresh every 5 seconds next to them.
  - **Click a process for its details:** the full command line, parent, state, start time, threads, memory and the systemd service it belongs to. A Threads tab lists the busiest threads with their hex id, to match a Java thread dump. An Open files tab lists files, sockets and pipes, or says that you need to log in as that user or root to see them. The app does not read the process's environment, which often holds passwords.
  - **Actions:** Terminate (TERM), Kill (-9), and Restart service when the process belongs to a systemd service. Each one asks first.
  - **Machine trend** for CPU and memory while the page is open, up to one hour.
- **A workspace is now a group of servers, and Workspaces opens as a tab.** Give a group a name and a description, and pick its servers from your SSH hosts, grouped as in the sidebar. Saving the tabs you have open as the group's layout is optional.
  - **Each group shows its health:** how many servers are online, in warning or offline, the average CPU, memory and disk, and the first few servers with a status dot. Numbers come from Monitoring when a server is being monitored, otherwise from its last Inventory collection.
  - **Monitor the group** adds all its servers to Monitoring. Groups that are already being monitored keep running.
  - **Open** brings back the saved layout. A group without one opens a terminal per server, and asks first when that is more than five tabs.
  - **The panel on the right** shows the selected group: description, status, layout, average resources and the server list, with a button to open a terminal on each server. Cards or a table, sorted by newest, name or number of servers.
  - **Workspaces you saved before keep working:** their servers are read from their saved tabs.
- **Docker is redesigned as a dashboard.** The top of the page counts containers by state (running, needs a look, paused, stopped; click one to filter) and shows how much of the machine Docker uses: CPU as a share of all cores, and memory against the machine's total from `docker info`. It refreshes every 15 seconds while the tab is visible, which you can turn off.
  - **Containers** are grouped by compose project, each group with its CPU and memory and buttons to start, stop or restart the whole project. Groups fold away. A second view is one sortable table. Tick several containers to start, stop or restart them in one go. Each row shows state, uptime, health, ports, CPU and memory.
  - **Click a container for its details:** ports and whether they are open to every address or only one, networks, mounts, compose project and folder, processes, and network and disk I/O.
  - **Compose** draws your projects around the Docker host, each with its services, and the lines show which projects are running, partly running or have a problem. The panel of a project shows its folder and compose file, its containers, and its connections: which host port leads to which service, and which service waits for which (from `depends_on`). Below are charts for Docker's CPU and memory while the page is open, containers by project and containers by state.
  - **Images, Volumes and Networks** each have a tab that shows which containers use what, and what nothing uses.
  - **Create container** builds a `docker run` command from a short form (image, name, ports, environment, volumes, restart policy, network), copies it and opens a terminal to the host for you to run. The ⋯ menu of a project copies `docker compose logs -f` or `pull` and `up -d` for it the same way. The app does not run these itself.
  - **Logs** open in a panel docked at the bottom, so the list stays in view while you read or follow them.
  - **Whole fleet scans only the hosts you pick**, instead of every host at once. Pick them one by one, by group, by workspace, or with "Hosts with Docker", which selects the hosts where an earlier scan found Docker. The app remembers which hosts have Docker on this computer, including from viewing one host, and dims the hosts that do not.
  - Listing containers no longer asks Docker to work out each container's disk size, which slowed `docker ps` on hosts with large containers.

### Fixed

- The count of inventoried hosts included hosts you had deleted, so it could read 10/10 while a host had never been collected.
- The confirmation for killing a process had a button labelled "Delete". It now says which signal it sends.

## [0.11.0] — 2026-12-14

### Changed

- **Services (systemd) is now a room you read at a glance.** Pick a host and its services sit in four zones by state: Failed, Running, Finished / waiting (one-shot jobs that completed) and Stopped. Each service is a block. Click one to see its state, whether it starts at boot and its category, with Start, Stop, Restart and its last 120 log lines.
  - **Two views.** Room shows the host as a drawn server room, a dark one for the Dark and Neon themes and a light one for Light. The banner carries the host name, the screens on the back wall show health and resources, and each state has its own glass platform. Services sit in the slots drawn on the platforms: ten for Running, four each for Finished / waiting and Stopped, three rows for Failed. When a state has more, its last slot reads +N and opens the List view filtered to that state. List shows every service. The kiosk in front of the door opens a terminal to the host. When the page is too narrow to read the room, it shows the List.
  - **Services opens as a tab.** The popup version is gone, so the room always has the width it needs.
  - **Health first.** A ring shows the share of services in use that have not failed, with the count of each state. Stopped services do not count, and one failed service never rounds up to 100%. Click a state to show only it.
  - **The host in one line.** OS, uptime and whether systemd reports running or degraded, read in the same scan as the services, plus load, memory and the disk of `/`. If Monitoring is running for the host, its real CPU usage replaces load. Terminal opens an SSH session to the host, and System info opens Inventory.
  - **A 24-hour trend.** Each scan records how many services were in each state, and hovering the chart shows the numbers at that time. While the page is visible it rescans every minute (you can turn this off), so the trend covers the times the page was open. Gaps are times nobody was looking.
  - **Quick actions.** Restart every failed service, one at a time. Reload systemd after editing a unit file (`daemon-reload`). Enable or disable the selected service at boot. Each one asks before it runs.
  - **Categories.** Services are grouped by name into web, database, container, monitoring, security, network, system and other. Click a category to show only it.
  - **Enabled but stopped is flagged.** A service set to start at boot that is not running gets an amber dot, because that is usually one that died or was stopped by hand.

### Fixed

- The confirmation before Start, Stop or Restart in Services had a button labelled Delete. It now says Run.

## [0.10.2] — 2026-12-10

### Added

- **Where the DB is stuck.** A new page under Diagnostics (also in Ctrl+K) for a MySQL or MariaDB server that has stopped answering. When the database sits behind an SSH server, pick one of your saved tunnels: the app starts the tunnel if it is not running and connects from your computer, so nothing has to be installed on the SSH server. When MySQL runs on the SSH host itself, pick the host instead, and the app runs the mysql client there over the host's usual SSH path, including jump hosts and login scripts. Either way it reads the processlist, the open transactions and the lock waits, then shows:
  - **Who is blocking whom.** Each blocking chain starts with the connection holding the lock, followed by every connection waiting behind it, with user, client address, database, how long it has run and its query. Row locks are marked Confirmed, because InnoDB records who waits for whom. Table locks (MyISAM) and metadata locks are marked Suspected: no table records who holds them, so the app infers it from both queries naming the same table and the holder running since before the others started waiting.
  - **What else needs a look.** Connections that sleep while still holding a transaction (the usual cause of a stuck ALTER TABLE), long transactions, long queries, and connections waiting for a lock whose holder could not be found. You choose what counts as long: 10 seconds to 5 minutes.
  - **The KILL command to end it, for you to copy.** KILL QUERY when stopping the query is enough, KILL when the connection holds a transaction, because its locks stay until the transaction ends. The app never runs it. Copying asks first and says what the command will do, for example that KILL rolls back every uncommitted change.
  - **Every connection that is doing something**, in a table you can filter, and the tables currently in use.

  Through a tunnel it logs in with a MySQL user and password you type, kept only while the page is open and never saved. On a host it can also use the credentials already on the server (~/.my.cnf or socket login); a typed password then goes through a private temporary file on the server, never on the command line. A replication cluster's saved credentials work too. If a tunnel is running but cannot reach MySQL, the page says so and shows where the tunnel points. Everything it runs is a read-only SELECT. If the MySQL user cannot see other users' connections, the page says so, so an empty result is not mistaken for a healthy server. It can scan again every 10 seconds.

- **MCP Installer: the agent writes configuration files, and you review what changes.** A new tool, `setup_write_file`, lets the agent create or replace one text file on the host, such as an Nginx site, a systemd unit or an `.env` file.
  - **You see the diff before anything is written.** The app reads the file that is on the host now and shows the lines that would be added and removed. A new file shows all its lines as added.
  - **Every file asks you, even after you approved the whole list.** The list holds commands, not file contents, so approving it cannot cover a file.
  - **Nothing is lost or half-written.** The old file is kept as a backup next to it, and its owner and permissions stay. The new content arrives in a temporary file first and replaces the old one in one step. If the file changed after you reviewed it, nothing is written. On AlmaLinux and other SELinux systems the file gets the right security label.
  - **Files that could lock you out are marked.** Writing SSH, sudo, login, network or firewall settings shows the same warning as a risky command.
  - **The report shows each file's diff** and where the backup is.
- **MCP Installer: passwords stay out of the agent's reach.** The agent writes `{{secret:name}}` where a password belongs, for example the MariaDB root password. When a command or file needs a value, its approval card asks for it. You type one or press Generate for a random 24-character password. A new Secrets tab lists every secret of the session; Copy puts a value on the clipboard, which clears itself after a minute.
  - **The value is filled in on the host only when the command runs.** It goes through the command's input, not the command line, so other users on the host cannot see it in the process list.
  - **Every output masks the value back to `{{secret:name}}`:** what the agent reads, the log on screen and the report. The report lists the names only.
  - **Once a command has used a secret, its value cannot change**, because the host already has it. Values live only in memory: locking the vault or quitting the app forgets them, so copy a generated password before you leave.

## [0.10.1] — 2026-12-10

### Added

- **A glowing ring under the character's feet.** When the character stands in the app, a magic circle lies on the floor under it: a glowing outer ring, a slowly turning ring of marks, a six-pointed star turning the other way, a soft pulse and a few rising sparks, in the theme's accent colour. It follows the character when it walks and when you change its size, and its feet stand on it. With the ring on, the character's default spot is a little higher, just enough for the whole ring to show above the status bar; a spot you dragged it to is kept. It never catches clicks meant for the app behind it, and it is drawn by the browser's compositor, so it costs next to nothing. Turn it off with "Glowing ring under the feet" in the character settings, under Display. It is not drawn inside the settings dialog, which has its own platform, and it stops moving when Windows is set to reduce animations.

### Changed

- **The Help dialog has a new layout.** The header has an icon and a short description, and the four tabs (About, Shortcuts, What's new, Troubleshooting) are buttons with icons. About shows the app name and version up top, with build information and links in two cards; each link is a tile that opens in your browser. The result of "Check for updates" is now a coloured banner (green when you are up to date, amber when the new release is still being built, red when the check fails), and the Check for updates and Copy system information buttons stay at the bottom. Shortcuts shows the app and terminal shortcuts side by side, and Troubleshooting shows the exact system information that will be copied before you paste it into an issue.

## [0.10.0] — 2026-12-10

### Added

- **MCP Installer: an AI agent sets up a new server as root while you watch.** Open it from All features or Ctrl+K. Pick an SSH host, write what you want installed (for example "Nginx + PHP 8.3 + MariaDB, open ports 80/443, a site for example.com") and click "Send the request to the agent". You confirm with your master password, and the app checks how it can become root on that host: logged in as root, sudo without a password, or sudo with the password stored for the host. The request then goes to Codex in the app, or you copy a ready-made message for another agent such as Claude Code. The agent reads the request through the MCP server, sends its plan, and runs its commands one by one.
  - **You approve every command.** Each one appears on the screen with Run, Decline and Edit, so you can fix a command before it runs. With "Approve the list", the agent sends its whole list of commands first and you approve it once. Commands that could lock you out of SSH, wipe a disk, delete data, run a script downloaded from the internet or hide characters still ask on their own. A few commands are always refused, such as deleting the whole filesystem or a fork bomb.
  - **Only the agent you hand the task to can use the session.** The message for the agent carries a session key that it must pass on every call. Other agents connected to the same MCP server are refused, cannot see the output and cannot end the session, and the screen names them. "Change agent" makes a new key for another agent and withdraws the commands the previous one sent that have not run yet.
  - **Nothing runs while you are not watching.** An approved command only starts while the MCP Installer screen is open and the window is not minimized. Leave the screen and the next command waits for you. You can pause the session, stop one command, or stop everything; stopping really ends the command on the server, not only the connection.
  - **You see what happens as it happens.** The screen shows the steps of the plan with their progress, the live output of every command, the commands that ran with who approved them, the configuration files that changed, and the host's CPU, memory and disk when Monitoring is on.
  - **Root access ends on its own.** It lasts 2 hours by default (1 to 4 hours in Advanced options, and +1h extends it), and each command stops after 30 minutes by default (10 or 60 minutes in Advanced options). It also ends when the agent says it is done, when you click Stop or Finish, when the vault locks and when the app quits.
  - **A report is saved at the end.** A Markdown file in Documents/Infra Companion/Setup/<host> lists the request, the agent's summary, the packages installed or upgraded, the services enabled, the new listening ports and users, the changed files, and every command with its result. The app measures the host before and after the session to fill it in. The last saved reports are listed on the screen.

### Security

- **Passwords of su and sudo steps in login scripts no longer appear in the server's process list.** Before, commands sent through a host with a login script (Bulk run, Monitoring, SFTP, tunnels, MCP) carried the su or sudo password on the command line, so other users on that server could read it with `ps` while the command ran. The app now waits for the password prompt and types the password, the same way you would. Password prompts no longer show up in the output of log tails either. Passwords for ssh hops through a gate are still handed to sshpass, which hides them from its own process entry.

---

## [0.9.5] — 2026-12-09

### Added

- **A new default character, Violet Scholar.** A violet-haired student in a white uniform and plaid skirt, made for Infra Companion. When you turn on the assistant for the first time, it is the character offered for download. If you already use another character, nothing changes; Violet Scholar shows up as a download in the character settings, and Pink Pastel stays available there too.
- **A command library in Snippets.** Click "Command library" at the top of the Snippets page (or "Add common commands" when you have no snippets yet) to pick from about 35 everyday commands: disk and memory use, top processes, service status and restart, logs, open ports, ping, DNS and HTTP checks, Docker, and package updates. They are grouped by category; tick the ones you want and add them in one click. Commands you already have are marked and skipped. Parts like {{service}} or {{host}} are asked for when you run the snippet. Once added, they are ordinary snippets you can edit, rename or delete. Nothing is added on its own, so snippets you deleted never come back.
- **A Hosts page in the Workbench layout.** Click the Hosts icon on the icon bar to see every host in a table: name and address, group, protocol, user, when you last connected, status, and a Connect button with a ⋯ menu (open as a split, SFTP, notes, favorite, edit, duplicate, delete). On the left, pick a group, Favorites or Ungrouped. Hover a group to edit or delete it, or add one with +. Above the table you can filter by protocol and by status, sort by name, by group or by last connection, and switch to group cards. Each card shows how many hosts are online and can open the whole group as splits. Tick several hosts to open them side by side. Long lists are split into pages, and you choose how many rows a page shows. Status comes from the uptime watcher. When it is off, the page says so and lets you turn it on. Ctrl+K jumps to the search box. Adding hosts and groups, importing an ssh config and exporting are on the page too.

### Changed

- **The ⚡ button on the tab bar opens a new Quick commands panel.** Before, it was a plain list of snippet names that ran off the bottom of the window once you had many. The panel now fits the space below the button, and a long list scrolls inside it. It has a search box, category filters with counts, and commands grouped by category. Each command shows its description (or the command itself), a ▶ button and a ☆ to add it to Favorites. At the bottom you can show only Favorites, show what you ran Recently, or open the Snippets page. Use ↑ and ↓ to pick a command, Enter to run it and Esc to close. Pin the panel to keep it open after running a command. Running still opens the box where you choose the sessions and fill in the variables.
- **Workbench layout: the column next to the icon bar is now always the host list.** Before, Tunnels, Snippets, Workspaces and Tools replaced the host list with a narrow panel. Now every icon on the bar (Dashboard, Hosts, SFTP, Tunnels, Snippets, MCP server, Workspaces, Phone remote and All features) shows its full page in the main area, without adding a tab. The icon lights up while its page is showing. Tabs are only opened when you start a tool from All features or from the tools on the Dashboard. To collapse the host list, use the « button next to the app name or Ctrl+Shift+H. While the list is collapsed, a » button at the top of the icon bar brings it back.
- **The host list has a new top section and bottom row.** "Add host" moved from the bottom row to the top of the list, as a large button, so it is easy to find. Its ▾ opens the dialog with SSH, RDP, VNC, Telnet or Serial already picked, or creates a new group. Below it are Import (from ~/.ssh/config, from PuTTY, MobaXterm, WinSCP and Termius, or from the cloud), Export, and Scan, which opens the Network Toolbox on the port scan. The ^ next to "Host manager" hides these buttons when you only need the list. The list options sit inside the search box. Groups and Favorites always show how many hosts they hold, and each group has its ⋯ menu in view. The bottom row now has Quick connect: type user@host or user@host:port to open a session without saving a host, or pick a recent one. When the list is narrow, the buttons show their icon above the label, and Keys shows only its icon.
- **The 3D character starts at half its old size (50%).** At 100% it stood almost half as tall as the window and covered the bottom of the page you were reading. After updating, everyone starts again at 50%, including people who had changed the size before. Change it with Ctrl + mouse wheel or the size buttons in the character settings. The ↺ button there now goes back to 50%. From then on the size you pick is kept.
- **The 3D character is simpler to set up, in a redesigned settings dialog.** The dialog has a title with a short description, and its settings sit in four cards: Character and Mouse actions on the left, Display and Notifications on the right. Each switch now says what it does right under its name. The size slider is replaced by three buttons, Small (50%, the default), Medium (55%) and Large (60%); if you set another size with Ctrl + mouse wheel, the card says you are using a custom size. The character stands between the columns on a glowing base, with buttons below it to reset its size and angle, try a motion, and stop it. To add a character, drop a .vrm file onto the "Add character from a VRM file" box, or click the box to pick one. At the bottom, "Reset to defaults" puts every character setting back as it was when installed and keeps the character you picked; "Turn off assistant" sits next to Close. Hair and clothes always sway, the character always follows the mouse with its eyes, and it always takes a short walk when you have been idle for a while, as long as the motion pack is downloaded. Walking was off by default before, so most people will see it for the first time. The "Airplane" pose now plays now and then while the character is idle.

### Removed

- **Outfits, the Motions menu and the motion list in the character settings.** The right-click menu around the character now has six items: Ask AI, Expressions, Switch character, Settings, Reset size and angle, and Tools. Outfits you saved are no longer applied, so the character shows all its clothes and accessories again; the saved file is left on your computer. Choosing when each motion plays is gone too, and motions follow the app's defaults again. Four motions that only played when you clicked them (Startle, Slow run, Step exercise and the long Airplane) were removed, and their files are deleted from your computer the next time the app starts.

---

## [0.9.4] — 2026-12-09

### Added

- **Snippets is now a full page instead of a popup.** It opens as a tab, so you can keep it next to your terminals. On the left are the categories and tags, with a count for each. In the middle is the list, with search, a category filter, A→Z or Z→A order, a list or grid view, and pages with a choice of 8, 12, 20 or 50 rows. On the right you edit the selected snippet in place. The command box has line numbers and can be enlarged, and Ctrl+S saves. If you switch to another snippet with unsaved changes, the app asks first.
- **Choose a snippet's category yourself.** Leave it on "Automatic" and the app still picks the category from the command, as before. Pick one and it stays, even when you change the command.
- **Tags and a description for each snippet.** Click a tag on the left to show only the snippets that have it. Search also looks in tags and descriptions.
- **Work on several snippets at once.** Tick snippets to run them together, move them to another category, or delete them. Running several joins them into one script in list order, and asks for each variable only once.
- Export files now include each snippet's category, tags and description. Older versions of the app can still import these files; they just skip the new fields.

### Changed

- **The Add host / Edit host dialog has a new layout.** It is wider, with a menu on the left that jumps to each part: Basic info, Advanced, Jump hosts, Environment variables and Startup. The protocol is now a row of buttons instead of a dropdown, and the main fields have icons. Advanced, Jump hosts and Environment variables fold away. They open on their own when you edit a host that already uses them, and a count shows how many jump hosts or variables are set. Jump hosts can now be moved up or down to change their order. The startup snippet is picked right in its header. The Save and Cancel buttons stay at the bottom while you scroll. Every field and check works as before.
- The Snippets popup is gone. The menu, the command palette, the Tools page and the Snippets side panel now all open the new page.

## [0.9.3] — 2026-12-09

### Added

- **Start with the system.** Settings → Application has a switch that opens the app when you sign in. It reads the real state from the system, so turning it off in Task Manager → Startup shows here too, and it tells you if the system refused the change. It is only available in the installed app.
- **Choose how long a command must run before you are notified.** "Notify when a long command finishes" now has a seconds box (5 to 3600, default 20) instead of the fixed 20 seconds.
- **Highlight presets.** Four ready-made pattern sets: Default, System log (journalctl, syslog, dmesg, OOM), Web log (4xx/5xx in access logs, app errors) and Build / CI (failed steps, non-zero exit codes). They only color text, like the default patterns. If you have edited your patterns, the app asks before replacing them.
- **Copy and paste the sensitive command list.** The guard pattern list has Copy and Paste buttons, so you can move your list to another machine. Paste reads one pattern per line, skips blank and duplicate lines, and asks before replacing the current list.
- **Cursor themes.** Settings has a new "Mouse cursor" page with eight cursor sets drawn by the app: Aurora (follows your accent colour), Cyber Blue, Violet Glow, Matrix Green, Crystal Glass, Holo Gradient, Minimal Dark and Pixel Pro. One set covers every cursor the app uses: the normal arrow, the hand on buttons, the link cursor, the text cursor in inputs and the terminal, resize arrows on dividers, move, grab, help, busy, wait and "not allowed" on disabled buttons. Click a set to preview it, hover the tiles to try each cursor for real, then press Apply. The cursors only apply inside the app window; the Windows cursor does not change. "Busy" and "Wait" are still images, because Chromium cannot animate cursors.

### Changed

- **Workbench layout: the icon bar now opens MCP server and Phone remote directly.** They take the places of SSH Keys and History. Both still open from the command palette (Ctrl+K), and SSH Keys is also on the Tools page.
- **The Tunnels page has a new layout.** It opens with six counters: SSH hosts, tunnels (and how many start with the app), running, stopped (and how many have errors), ports held on this machine, and remote targets.
- **New topology view: this machine → SSH hosts → tunnels → targets.** Click a host to see its tunnels and where each one leads. Each tunnel has its own Start/Stop button. The table below then shows only that host. Switch between topology and list with the buttons at the top. The app remembers your choice.
- **Tunnels are now listed in a table.** It has columns for name, local (bind) address, target and status. You can search, and filter by host, status (now including "Stopped") and type. Each row has Start/Stop, copy address, edit, duplicate and delete. Duplicate opens the form filled in, except the local port, because two tunnels cannot share a port.
- **Bulk actions.** Tick several tunnels, or all of them, to start, stop, turn auto-start on or off, or delete them in one go. Delete asks for confirmation. "Start all" and "Stop all" buttons sit at the top of the page.
- The bottom panel of the Workbench keeps its compact two-column list.
- **The old single cursors are gone.** The 19 separate cursors (arrows, ring, dot, heart, sword and so on) were replaced by the cursor sets above. If you had picked one of the drawn cursors, the app switches you to Aurora. If you had picked a system cursor, you go back to the system default. Cursors you added from your own image files stay as they were. Cursor settings moved from the Terminal page to the new Mouse cursor page.
- **The MCP server page has a new layout.** A header shows whether the server is running and has a Start/Stop button. Below it are six counters: server status and port, shared hosts, AI clients that have called in, calls in the last 24 hours, calls waiting for your approval, and calls blocked or denied. The call counts come from the log the app keeps.
- **Overview and Requests tabs on the MCP page.** Overview shows the diagram with the five latest calls under it. Each shared host now has a small line showing how often the AI called it in the last hour. Requests shows the whole log, with search and filters by result.
- **The right column of the MCP page is split into three cards: connection, client configuration and shared hosts.** Connection now shows the endpoint address with a copy button. In shared hosts you can set one level for every host in the current filter at once. "Run automatically" is left out of that list on purpose: it still has to be turned on one host at a time.
- **Settings has a new look.** The header shows a short description, and every item in the left menu has its own icon. Every page except Local dev now lays its options out as cards side by side instead of one long column, under a title with its own icon. On/off choices are switches instead of pairs of Enable/Disable buttons.
- **Appearance:** each color mode shows a small picture of the app in those colors. Languages and the startup page are cards you click. The accent color has eight ready-made colors next to the color picker.
- **Background image:** choose between "Computer" and "Link (URL)". You can now drop an image file straight onto the page. A large preview shows a small app window with your image, fit, position, opacity and blur. Position is picked on a small grid. Fit, position, opacity and blur stay visible but greyed out until you choose an image.
- **Terminal:** a live preview shows sample terminal output in your font, size, line height, cursor style and pane frame. GPU acceleration is now an on/off switch. A shortcut button takes you to the Mouse cursor page.
- **Auto-complete:** each option is its own card with an on/off switch. A new "Try it" box lets you type a shortcut and see the dropdown the terminal would show, using your own shortcuts.
- **Highlight & alerts:** a preview shows a sample log colored with your current patterns. Rules have arrow, delete and alert switches in place of the old symbols.
- **Sensitive command guard:** the pattern list has line numbers. A new "Try a command" box tells you whether a command would ask for confirmation, and which pattern it matched. It uses the same check as the terminal.
- **Keyboard shortcuts:** keys are shown as key caps, the list can be searched, and a changed shortcut can be reset on its own.

---

## [0.9.2] — 2026-12-09

### Fixed

- **The whole window no longer slides up when you use a background image.** With a background image set, the window could suddenly shift up by about 30 pixels: the top of the side bar and the tab bar were cut off, and an empty strip appeared under the status bar. It happened when something on screen scrolled itself into view. The window now stays in place.

---

## [0.9.1] — 2026-12-09

### Changed

- **The 3D character no longer opens in a tall panel while it loads.** The first time it loads, the app used to show a framed panel with "Loading model…", a progress bar and the settings underneath, and only then the character. Now only a small spinner appears where the character will stand, the same as when you switch to another character. Hover over the spinner to see the progress.
- **New look for the Fleet security check, in the popup and in its tab.** Machines are picked from a larger list that shows each machine's address, group and, when the uptime watcher is on, whether it is online. You can search by name or address and filter by group or to online machines only, and "Select all" and "Select none" apply only to the machines on screen. After a scan, a summary row counts the machines scanned, the machines with findings, the clean ones and the ones that could not be scanned. Results can be shown as cards or as a table and sorted by severity, score or name. In the table, click a row to see its findings and the runbook for each one.
- **New look for Runbooks, in the popup and in its tab.** The left column lists the categories with how many runbooks each has, plus "My runbooks", and below them the runbooks of the chosen category. You can also switch to **Favorites** (press the star on a runbook) or **Recent** (the last runbooks you opened). Each step can be folded away, and its Copy and Send buttons sit next to the command. A column on the right shows the runbook's details, quick actions and related runbooks on the same topic. When the window is narrow, that column is hidden and its actions move into the buttons next to the title.
- **Copy all commands, or copy the runbook as Markdown.** "Copy all commands" puts every command of the variant you are viewing on the clipboard, each with a `# n. step` comment line, using the values you filled in. If one of the steps is marked dangerous, the app asks first. "Copy as Markdown" copies the whole runbook, with its warnings, steps and notes, to paste into a wiki or a ticket.
- **New look for the Network Toolbox, with three more tools.** The host box, a Run button and six tool tiles are now at the top, and the results appear in a panel below with quick targets (`1.1.1.1`, `8.8.8.8`, `example.com`, `localhost`) and the hosts you tried last. The new tools are:
  - **Traceroute**, which shows every hop with its address and times.
  - **HTTP check**, which does one GET without following redirects and shows the status code, the time and how many days the HTTPS certificate has left.
  - **Port check**, which tests a single TCP port.

  Every tool runs from your computer, and nothing is saved. On Linux without `traceroute`, the app uses `tracepath`; if neither command is installed, it says so.
- **New look for Compare config, in the popup and in its tab.** It now goes in three steps: select hosts, file path, compare.
  - **Select hosts:** quick-pick chips for groups and workspaces, a host list you can search and show as a grid or a list, and a summary and tips on the side.
  - **File path:** the path to compare, with recent paths, and a card for each view mode.
  - **Compare:** a header shows the hosts, the file and the view mode, with "Read again" and "Reconfigure". You can switch between Baseline, Group and Columns without reading the files again.
  - **Baseline view:** pick a server to compare with the baseline and see both files side by side with line numbers. A summary shows how many lines changed, were added or were removed, with the list of differing lines (click one to jump to it). You can also copy the diff or the file of either server.

---

## [0.9.0] — 2026-12-09

### Changed

- **The AI Assistant and the AI troubleshooter are now one chat that can look at your servers itself.** Before, the assistant knew nothing about the machine you were on and forgot each question as soon as it answered. The troubleshooter started every session with `uptime`, even though the app already had the monitoring, and it asked you to approve every single command.
  - The assistant now works with tools, the same ones the app's MCP server gives an outside AI: the list of hosts, the latest monitoring, **the load and CPU history**, recent alerts, the inventory, and read-only commands. Each call shows up as a row in the answer: what it ran, on which host, and how it ended. Click a row to see the result.
  - It works on **the host of the terminal you are in**. Name another saved host in your question (*"compare with web-01"*) and that host joins the conversation. You can also pin a host with **＋** above the question box. The row above the box shows which hosts the assistant may use.
  - **Familiar read-only commands run straight away** (`ps`, `df`, `journalctl`…). An unusual command opens the same approval dialog the MCP server uses. A command that changes the server (`systemctl restart`, `rm`…) is always refused. **■ Stop** ends the answer at once.
  - Fixes are written out as commands, each with **↵ Insert into terminal**. The command is typed into the terminal without Enter, so you read it and run it yourself.
  - **Attach terminal** (on by default) sends the last 60 lines of the terminal you are in with your question. Passwords, keys and host addresses are masked before anything leaves the app.
  - It remembers the whole conversation, and **⟲** lists earlier ones. The last 50 are kept in the vault, encrypted, and are not synced to other computers. Saved sessions of the old troubleshooter are listed there too: open one to continue it as a chat.
  - Answers can now show tables, numbered lists and headings. A wide table scrolls sideways inside the answer.
  - **A new layout.** Each message shows who wrote it and when, and each answer shows the model that wrote it. A command the assistant ran appears as a card: the command with its host and a copy button, then the result with its status. A long output shows its first lines and **Show all**. The final answer sits in a **Conclusion** card, with **Copy answer** and **Ask again** under it.
  - **Opened as a tab, the assistant gets a left column**: your conversations, **templates** (system check, last 24 hours, error logs, security review, restart a service), and the **commands it ran** in this conversation. A template fills in the question box so you can adjust it before sending. Clicking a command inserts it into the terminal without running it.
  - The question box shows **Working on: host** and the model in use (click it to change the model), and has a **Send** button.
  - The AI column now has two tabs: **✨ Assistant** and **🤖 Codex**.
- **The AI settings can load the list of models your API key can use.** Press **Load list** next to the model field and pick one. For OpenAI the list also shows the date a model will be retired, when OpenAI gives one. Models the assistant cannot use (embeddings, speech, images) are left out.
- **The AI settings show which API key is saved**: the key field ends with the key's last 4 characters, and a line under it reads "Using the key ending in …abcd". The full key never leaves the encrypted vault.
- **When a model stops working, the error offers the replacement.** Some providers list models that are closed to new users (Gemini does). When the error names a replacement, a **Use <model> and ask again** button switches to it and resends your question. A model that has failed this way is marked ⚠ and moved to the end of the list the next time you press **Load list**.
- **The default Gemini model is now `gemini-flash-latest`**, a name Google keeps pointing at its current Flash model.
- **A new notice when you close the window to the tray.** It used to be the system's own notification, which showed "Electron" and its atom icon instead of the app. It is now a small card in the corner of the screen with the app's icon, in the colours of your theme (Dark, Light or Neon).
  - It closes by itself after a few seconds. A thin bar at the bottom shows the time left, and it waits while the pointer is over it.
  - **Pin** keeps it open, **✕** closes it, and clicking the card brings the window back.
  - It does not take the keyboard focus, so you can keep typing in another app.
- **A new layout for Point a domain at a server.** Each server is now a card with its IP, its status and its latency. The app checks this itself when the dialog opens: it connects to the port the browser will use (443, 80 or the port in the group's URL) and closes the connection without sending anything. **Check again** repeats it. A **Table** view shows the same servers as rows.
  - Under the cards, **About** shows the selected server: its IP, the URL that will open, its status, latency and note.
  - Each server can have a short **note** (for example "main LB" or "under maintenance").

### Fixed

- **Gemini answered every question with an error if you had never picked a model.** The old default, `gemini-2.0-flash`, was shut down by Google on 1 June 2026, and the app had saved that name into your settings. That saved default is now treated as the new one, so it works again without any change from you.
- **An AI error about a model now tells you what to do.** If the model name is wrong or the provider has retired it, the answer says so and offers **Open AI settings**, instead of only showing the provider's raw error.

### Removed

- **The separate AI troubleshooter (🩺 Diagnose)** is gone from the tools menu, the dashboard and the palette. The assistant above does the same job. Your saved diagnoses are kept and can still be opened.

### Known limits

- `gpt-4o-mini`, still the default OpenAI model, is due to be retired by OpenAI on 14 January 2027. Use **Load list** to pick a newer model before then.
- For Ollama, the model must support tool calls (for example `llama3.1` or `qwen2.5`). If it does not, the answer says so.

## [0.8.1] — 2026-12-08

### Changed

- **The Codex panel has a new start screen.** It is now a column of cards, and it fits the side column as well as a full tab, in every theme:
  - a header with the Codex CLI version;
  - the CLI status, with **Update Codex** and **Check again**;
  - **Account**: the signed-in account with its plan and quota, where the sign-in is read from, and which profile is in use;
  - **Working folder**, with whether Codex will reach your servers and a larger **Start session** button;
  - **Earlier sessions**: each row shows the first message, the folder, the date and the model.

### Fixed

- **The Codex panel now works on your servers instead of on this computer.** Until now a Codex session started with no idea it was inside Infra Companion and no way to reach your hosts. Asked *"check whether app-01 has a problem"*, it went through this Windows computer instead.
  - A new session now connects to the app's own MCP server by itself, so you do not have to add it to Codex's config. The MCP server must be turned on. Codex then reaches your servers with the same five tools as any other AI client: list the hosts, latest monitoring, recent alerts, inventory, and read-only commands.
  - Codex is also told where it runs: a host you name is a host saved in the app, never this computer. To check a server it looks up the host, then its monitoring and alerts, then runs a few read-only commands.
  - Everything an outside AI is limited by still applies. Codex only sees the hosts you shared on the MCP page. Commands that change a server are refused. Commands that need your approval open the same approval dialog. Each call is listed in the MCP activity.
  - The start screen of the Codex panel says whether Codex will reach your servers, and how many hosts are shared. If the MCP server is off or no host is shared, it says so before you start, with a button that opens the MCP page. Changes there apply to the next session.
  - Sessions you reopen from *Earlier sessions* get the same connection and guidance.

## [0.8.0] — 2026-12-08

### Added

- **Phone remote: check on your servers and open a terminal from your phone**, even when you are away from this computer. Open it from *All features* → 📱 **Phone remote**. It stays off until you turn it on, and every host is hidden from the phone until you choose otherwise.
  - The app listens on this computer only (`127.0.0.1`) and reaches the phone through a Cloudflare tunnel, so you do not open any port on your router.
  - The first time you turn it on, the app downloads `cloudflared` (about 40–60 MB) from Cloudflare's release page on GitHub. It checks the file's hash before running it, and again each time it starts it. If this computer cannot reach GitHub, you can point to a `cloudflared` you installed yourself.
  - **Quick** mode needs no Cloudflare account. Its `*.trycloudflare.com` address changes every time the tunnel restarts, and the phone has to pair again after each change. Cloudflare offers this mode for testing only.
  - **Fixed** mode uses a tunnel you create in Cloudflare Zero Trust on your own domain. You paste its address and tunnel token into the app, and the token is kept encrypted in the vault. A phone paired once keeps working after restarts. This mode has not been tried with a real Cloudflare account yet.
  - The page says *Ready* only after a test request has gone through the tunnel and come back. If it cannot start, it says why: the port is taken, the download failed or did not match its hash, Cloudflare is limiting how often quick tunnels can be created, and so on.
- **Pairing a phone takes a QR code, a 6-digit code and a PIN.**
  - Press **Create QR code** and scan it with the phone's camera. The code works once and expires after 2 minutes.
  - The computer then asks you to compare a 6-digit code with the one on the phone. Approve only if they match: this stops someone who saw the QR code from pairing first.
  - The phone then sets a PIN of 6–12 digits. The computer, not the phone, checks it. After 5 wrong tries the phone is locked for 15 minutes, and after 10 it is revoked.
  - A phone session ends after 15 minutes without use and after 12 hours at most. After that the phone asks for the PIN again.
  - Traffic between the phone and this computer is end-to-end encrypted, so Cloudflare cannot read it. The phone never receives a password or a key, because every SSH connection runs on this computer. While the vault is locked, the phone can do nothing.
  - The page the phone opens also comes through Cloudflare, so whoever controls that path could in theory change it. The Phone remote page says so: turn the feature on only when you need it.
- **You choose what the phone can do with each host**, in the right column of the Phone remote page:
  - *Hidden*, the default: the phone does not see the host.
  - *View only*: monitoring, no terminal.
  - *Control, confirm*: the phone can open a terminal, and each command typed there needs a tap to confirm.
  - *Control, auto-run*: the same, except that read-only commands run straight away.

  On a host in a production group, a command that needs confirmation also needs the host name typed again. Only SSH hosts can be controlled.
- **The phone page has four tabs: Hosts, Terminal, Tunnels and Alarms.** It uses the phone's language (Vietnamese, English or Japanese).
  - *Hosts* lists the hosts you shared, with their monitoring numbers when this computer is monitoring them.
  - *Terminal* opens an SSH session that runs on this computer and shows it on the phone. A command typed in the command box runs at once only when it is read-only and the host is set to *auto-run*. Otherwise the phone shows the command and the reason it needs confirmation, and waits for a tap.
  - **Direct typing** sends keys straight to the terminal, for `vim`, `top` or `less`. You turn it on for one session at a time, and a red label stays on screen while it is on.
  - A phone can keep up to 6 terminals open.
  - *Tunnels* starts and stops the tunnels of the hosts you shared.
  - *Alarms* lists the alarms and recoveries of those hosts, with a badge for new ones.
  - The phone never asks for a password. If a host's password is not saved, or this computer has not trusted its host key yet, the phone says so. Connect to that host once on the computer first.
- **Everything the phone does shows on the computer.**
  - While a phone is connected, the status bar shows *📱 name is in control* and a **Disconnect now** button.
  - A terminal opened from the phone appears as a tab with a 📱 badge. It keeps the phone's screen size instead of filling the window.
  - Closing the page on the phone leaves the session running, so the phone can pick it up again.
  - Pairing, connecting, opening a terminal, each command run, direct typing, and tunnels started or stopped are recorded in **Notifications** under the new *Phone* source. Values that look like secrets are masked in the commands.
  - *Paired devices* lists each phone with the dates it was paired and last used. **Revoke** closes its sessions at once.
- **The reason an AI's command needs your approval now follows the app's language** (Vietnamese, English or Japanese), for example *the command touches SSH keys* or *`python3` can run any code or command*. It is used in the MCP approval dialog and on the phone.
  - On the phone, a command that changes something, such as `systemctl restart`, still shows its reason in Vietnamese only.
  - The *blocked* step of the AI troubleshooter is also still in Vietnamese only.

### Changed

- **The dialog where you approve an AI's command (MCP) has a new layout** in every colour mode.
  - It names the AI client and the host, and shows the exact command in its own box with a copy button.
  - It says why it is asking, with file names and commands set in code style.
  - Three cards spell out what approving means: the permission lasts 5 minutes, works once, and covers this exact command on this host only.
  - A countdown shows when the request will be denied automatically. **Deny** has the focus, so pressing Enter out of habit never runs the command.
- **The metrics history window has a new layout** in every colour mode. You open it with the chart button on a monitoring card, or from a card in *Monitoring history* on the Dashboard.
  - Choose **1 hour**, **6 hours**, **24 hours**, **7 days** or **Custom**. A custom range has a start and an end date and time; it must be at least 10 minutes long and within the last 30 days.
  - Ranges of up to 6 hours within the last 2 days show one point per minute. Longer or older ranges show 10-minute averages. The line under the charts says which.
  - Six cards at the top show the latest Load, CPU, CPU steal, RAM, Disk and TCP connections, each with its peak in the range.
  - Each chart has a time axis and a value axis. Markers, alerts and recoveries appear on the charts as dashed lines, and the events of the range are listed below them.
  - **Export CSV** saves the range to a file, one row per point. **Expand** makes the window and its charts larger. **Refresh** reloads the data.
  - The bottom of the window adds a marker at the current time (*Mark now*), as before.

### Fixed

- **A question you do not answer within 2 minutes now closes.** This covers an AI's command, a host key, a password and a plugin's question. The app already treated such a question as a no after 2 minutes, but the dialog stayed open, and answering it later did nothing. Now the dialog closes and a notice says it was treated as a no.
- **A dialog that fails to draw no longer leaves the whole window black.**
  - If one of the questions above cannot be shown, it is answered with a no, a notice gives the error, and the next question appears.
  - If another part of the window fails, the window shows the error and a **Reload** button instead of a blank screen.

## [0.7.2] — 2026-12-08

### Changed

- **The SFTP page and SFTP tabs have a new layout** in every colour mode.
  - The page opens with a header: an icon, the title and a one-line description, a status label (*Not connected*, *Connecting…* or `user@host` in green), then **Select host**, or **Change host** and **Disconnect** once a host is open.
  - While no host is open, your local files take the larger share on the left. The right side shows *Connect to host* with an illustration in Neon, a **Select host** button whose **▾** lists up to six favourite or recently used SSH hosts, and four cards that say what the page does. The *Sync* card opens the *Folder sync* tool.
  - Each pane has one toolbar: the path box with a ☆ to bookmark the open folder, **← →** to go back and forward through the folders you visited, **↑** for the parent folder, refresh, new folder, **Upload** on the Local pane or **Download** on the Remote pane, and a filter button. In a narrow pane the path box moves to its own row so it stays readable.
  - **The ← → arrows between the two panes are gone.** Upload sends what is selected on the left into the folder open on the right, and Download does the reverse. Without a host, *Upload* is greyed out and its tooltip says to select a host first.
  - A wide pane shows a column on the left with *All*, *Folders*, *Files*, *Recent* (changed in the last 7 days, newest first) and *Bookmarks*, plus filters by file type (Code, Config, Document, Archive, Image, Other) with a count for each. The filter button shows or hides this column in any pane, and a dot on it tells you a filter is on.
  - Bookmarked folders are kept on this computer, one list for the local disk and one per host, with up to 30 each.
  - The file list has a checkbox per row, an icon and colour per file type, a *Type* column when there is room, and sorting by clicking a column header.
- **You can select several files at once**: Ctrl+click adds or removes one, Shift+click selects a range, the header checkbox or **Ctrl+A** selects everything shown, and **Esc** clears the selection. Upload, Download and Delete work on the whole selection. **Delete** asks once for all of them.
- The bar under each pane shows how many items there are (and how many the filter shows), how many are selected, **Rename**, **Delete** and a **⋯** menu with *Select all*, *Clear selection* and *Copy paths*. On the Remote pane the same menu also has *Edit in local editor*, *chmod*, *Compress* and *Extract*.
- In the file list, **Enter** opens the selected folder, **Backspace** goes to the parent folder and **Delete** deletes the selection.
- **The Tunnels panel of the Workbench theme has a new layout.**
  - The header shows how many tunnels are running, **+** to add one, and a **⋯** menu with *Open the tunnel manager*, *Open in tab*, *Detach*, *Start favorite tunnels*, *Stop all* and *Close panel*.
  - A search box finds tunnels by name, route, host or port, ignoring Vietnamese accents. The chips under it are *All*, *Running* and *Favorites*, plus *Errors* while a tunnel has failed. A filter button narrows the list by type (L, R, D) and by host.
  - Each row is coloured by its state (green running, amber opening, red failed), has a ★ to pin it as a favourite, an icon for the kind of tunnel, and a state pill you click to start or stop it. A **⋮** menu adds *Copy address*, *Edit*, *Start automatically when the app opens* and *Delete*. Clicking the name shows the full route and the error.
  - The bottom of the panel shows how many tunnels there are, how many run and how many are stopped.
- **The Snippets panel of the Workbench theme has a new layout.**
  - Snippets are grouped by what the command does (*System*, *Service*, *Network*, *Logs*, *Containers*, *Packages*, *Other*). The app works the group out from the command, so existing snippets are grouped without any change on your side. Groups fold and stay folded.
  - A search box, chips for each group and *Favorites*, and a view menu that turns grouping off, shows only snippets with variables, or folds every group.
  - Each row shows the first line of the command and how many variables it asks for, with ☆ to pin it, ▶ to run it, a copy button and a **⋯** menu with *Edit* and *Delete*.
- **+ in the Tunnels and Snippets panels opens the editor straight on an empty form**, and *Edit* opens it on that tunnel or snippet, instead of opening the list first.
- Both panels stay readable down to the narrowest panel width (200 px): buttons that do not fit move into the row's menu.

### Added

- **Snippets can be exported to a JSON file and imported back**, with the *Import* and *Export* buttons at the bottom of the Snippets panel. Import skips snippets whose name and command you already have, and skips broken entries, then says how many it added and skipped. The file is plain text, so keep passwords out of your commands.

## [0.7.1] — 2026-12-08

### Changed

- **The Neon colour mode now covers the whole app.** In 0.7.0 it styled the Dashboard, *All features*, the terminal frame and the dialogs, while the rest kept the plain Dark look. Now these parts are Neon too:
  - the host column of the *Infra default* layout, with a highlight on the host under the mouse;
  - the Navigator menu, where the open page has a glowing bar, and its pages;
  - the status bar at the bottom of the window;
  - the Settings page, where the selected choice in each row (layout, colour mode, language…) glows;
  - drop-down menus such as *Run snippet* and the host and group `⋯` menus;
  - the outline buttons inside the tools, the column headers and row highlight of tables such as *Processes* and *Docker*, and clickable cards such as *History*;
  - the command palette, the command history and the notifications in the corner. An error notification keeps its red and glows red.

  Dark and Light look the same as before.
- **The Navigator menu uses line icons instead of emoji**, in every colour mode. They are the same icons as the Workbench icon bar, so the two layouts match. The open page's icon takes the accent colour.

## [0.7.0] — 2026-12-07

### Changed

- **The *All features* page has a new layout** in every colour mode.
  - The page opens with a title, a one-line introduction and a larger search box. **Ctrl+K** (⌘K on a Mac) jumps to the search box while the page is open, and **Esc** clears it.
  - Each group has an icon, a short description, the number of tools and an arrow to fold it away. Folded groups are remembered on this computer. While you search, every group opens so no match is hidden.
  - Each tool is a card with a larger icon, its name, the first two lines of its description and an arrow. Hover a card to read the whole description.
- **The top of the Dashboard is a header block** in every colour mode: a server icon, the title and today's date, a status label, then quick connect (with a `>_` prompt) and a larger **+ New terminal** button.
  - The label reads *Needs attention (n)* in red when the *Needs attention* strip has entries.
  - It reads *Systems stable* in green when nothing is wrong and the uptime watcher is on.
  - It reads *No alerts* in grey when nothing is wrong but the uptime watcher is off. In that case the app cannot know whether a server stopped answering, so it does not claim the system is stable.
- **The lower half of the Dashboard has a new layout** in every colour mode. Each section has an icon and a clearer heading.
  - **Favorites** are cards with a server icon, the name and `user@host`, coloured like the host's group. While the uptime watcher runs, a dot shows whether the host answers.
  - **Monitoring history** cards show the latest Load as a large number, coloured blue, amber or red by level, above a 24-hour area chart. Every card uses the same 24-hour axis, and periods when monitoring was off stay empty instead of being joined by a line.
  - **Recent connections** has a range picker (24 hours, 7 days, 30 days, all) that the app remembers, and the heading counts the hosts you connected to in that range. This replaces the *today / 7 days* counts. Each row has a ✓, the address and a clock or a date. History only records successful connections, so there is no failure count.
  - **Workspaces** are cards showing how many tabs, panes and SFTP tabs each one has.
  - **Tunnels**: the icon colour shows the state. Each row has **▶ Start / ■ Stop**, a button that opens a terminal to the tunnel's host, and an arrow that shows the route, the host and the error if the tunnel failed.
- **A new connecting screen in the terminal**, in every colour mode. While a pane connects it shows the target (`user@host:port`), the saved host name and a moving bar. The bar has no percentage, because SSH does not report its progress. After a few seconds the screen also shows how long you have been waiting.
  - It has **Log**, **Record** and **Cancel** buttons. Logging or recording from here captures the session from the first byte, including the server's greeting at login.
  - It appears only after a short moment, so a connection that opens at once does not flash it.
  - In a small pane, such as one of four split panes, it keeps only the target, the bar and the buttons.
- **The terminal toolbar** has line icons on Split, Broadcast, Log, Record and Commands instead of emoji, plus a **⚙** button that opens Settings.
- **The Tunnels tab in the Workbench bottom panel** is one list in two columns instead of blocks grouped by host. It falls back to one column when the panel is narrow. The host a tunnel goes through is shown in small text after its name.
  - **▶ Start / ■ Stop** is a round button with a ring that shows the state: green when running, amber and turning while starting, red when it failed, no ring when stopped.
  - **Edit**, **Details** and **Delete** are hexagon buttons. **Details** opens a line under the tunnel with its route, the host and the error if it failed.
- **The Workbench bottom panel shows what an AI is doing instead of a log viewer.** The *Log* tab is replaced by 🔌 **AI (MCP)**. It lists each command an outside AI (Claude Code, Codex…) runs on your servers through the MCP server, newest first, as it happens. You can watch it without leaving the terminal.
  - The top line says whether the MCP server runs or why it does not, and how many hosts you share. It also warns when you share none. **Turn on / Turn off** and **Settings…** (opens the MCP page) sit next to it.
  - Click a line to read the whole command, why it was blocked or failed, and the full date.
  - When commands are waiting for your approval, the tab title shows how many in amber. You still answer them in the approval prompt.
  - *Watch a log* is still in *All features* and the command palette. If the bottom panel was last left on *Log*, it now opens on *Monitoring*.
- **The Monitoring dialog, where you choose hosts and alert thresholds, has a new layout** in every colour mode.
  - The header has an icon and a one-line description. The buttons stay at the bottom while the rest scrolls: a summary of how many hosts are selected and the Load / RAM / Disk thresholds, then **Save thresholds**, **Open in tab** and **Start monitoring (n)**.
  - Hosts are cards in a grid, or rows in a compact list (the app remembers which). Each one has a checkbox, a server icon, the name, the group, a 24-hour Load sparkline when there is monitoring history, and a status: *Monitoring*, *Connecting* or *Collection failed*. *Online* and *Offline* appear only while the uptime watcher runs, because without it the app does not know.
  - A column on the left lists all hosts, each group, hosts without a group and each workspace, with how many are selected in each. Click one to show only those hosts. It replaces the quick-select buttons. **Select all** and **Clear** act on the hosts shown.
  - You can search by host or group name, show only selected or unselected hosts, and filter by status.
  - Each threshold has an icon and ▲▼ buttons (the arrow keys work too), and shows *Off* when empty. ▲ on an empty threshold starts from a suggested value.
  - *Alert when offline* is a switch with a one-line explanation. Per-host thresholds and service checks fold away under their own headings. The webhook has its own row with **Send test**.

### Added

- **A Neon colour mode to try out**, next to Dark and Light: Settings → Appearance → **Neon**. The background is deep night blue-violet, the accent is violet, and cards have a coloured border with a soft glow. The infra office is fully Neon:
  - The agents card glows violet, the tunnels & transfers card cyan and the resources card amber. In a wide window the three cards have slanted sides and fit together like pieces. In a narrow window they stack and get two cut corners instead. The rows inside each card take the card's colour and light up on hover.
  - The island map and the side panel have glowing frames.
  - *Live / Replay* and the time ranges are pill switches.
  - The host filters are glowing pills.
  - Host cards have cut corners, a large stacked-server icon and a status dot before the name. Each card takes the colour of its group's island on the map. A card lights up when selected, and glows red or amber when the server has an alert.
  - Resource bars and the transfer progress bar use gradients.

  The tool tiles at the top of the Dashboard are taller and each has its own colour and glow. A tile lifts slightly when you hover it. 34 tools get new glowing artwork, used both on the Dashboard and on the *All features* page. The security and data tools, Codex, Plugins and the character keep their emoji in the same tile.

  On the *All features* page:
  - The title is a gradient.
  - The search box is a glowing pill.
  - Artwork sits at the top right when the window is wide.
  - Each tool card glows in its own colour on hover.

  The Dashboard header gets a violet gradient with a glow, a glowing stacked-server icon, a light wave running behind it and a glowing **+ New terminal** button. Its status label glows in its own colour.

  In the lower half of the Dashboard, the cards have coloured borders that glow on hover. Favorites and monitoring cards use the same stacked-server icon as the office, and workspaces get artwork.

  The terminal gets a Neon frame:
  - The tab bar has rounded tabs, and the open tab has a violet-to-pink gradient with a glow.
  - The toolbar is taller with rounded buttons. A button that is on glows in its colour: amber for Broadcast, red for Log and Record.
  - The terminal area sits in a rounded frame with a violet glow.
  - The connecting screen has a glowing server illustration, light waves along the bottom and a character in the corner when the pane is large enough.

  The tunnel list and the AI (MCP) list in the Workbench bottom panel have a violet-tinted frame, and the tunnel list's round and hexagon buttons glow in their colour.

  In the Monitoring dialog the selected host cards glow violet, the chosen item in the left column lights up, and a light wave runs behind the header.

  In every tool and dialog, text boxes, drop-down lists and message boxes have rounded corners and a violet-tinted border, and glow while you type in them. Tables, diagrams and empty states sit in a panel with a soft violet gradient, and result and log boxes get a violet-tinted border. Checkboxes, radio buttons, sliders and scrollbars are violet. Some parts of the tools, such as their toolbar buttons and tables, still use the plain Dark look.

  Every dialog gets rounded corners with a violet glow, and primary buttons a violet gradient. The terminal uses a matching background, cursor and selection colour. Dark and Light look as before, except that the small status labels in the infra office (*waiting for approval*, *blocked or failed*, *opening…*) are now rounded pills with a thin border in every mode. Custom palette colours are stored separately for Neon, as they already were for Dark and Light.
- **A *New Neon theme* button at the right end of the tab bar**, shown only while you use Dark or Light. It pulses until you open it for the first time, then stays still.
  - It opens a preview with **Try Neon**, **Later** and **Don't show again**.
  - **Try Neon** turns the whole app Neon behind the preview, which then offers **Keep Neon** or **Back to Dark** (or Light). Clicking elsewhere keeps Neon.
  - Once you have tried Neon or chosen *Don't show again*, the button does not come back. You can still switch in Settings → Appearance → *Color mode*.
  - It does not pulse when your system is set to reduce motion.

---

## [0.6.8] — 2026-12-07

### Changed

- **Infra office: "Running jobs" becomes "Tunnels & transfers running".** Jobs started by the app are rare, so the card was almost always empty. It now lists the file transfers in progress in your SFTP tabs (server, files left, progress, speed, time left; click to go to the tab) and the tunnels that are open (name, server, `type :port → destination`; amber while still opening; click to open Tunnels). Scheduled jobs that are running still appear, at the end. The counter at the top and the summary line follow: *tunnels & transfers*. Replay is unchanged, because tunnels and transfers are not recorded in history.
- **Infra office: new icons on the count tiles** for your sessions, AI agents and tunnels & transfers: glowing neon artwork, in the office tab and on the dashboard. The same icons replace the small figures next to the counts on each island's name tag.
- **The Workbench side panel starts a little narrower** (230 px instead of 260), so on a 1920-pixel screen the bottom panel fits five monitoring cards in one row. A width you dragged yourself is kept.

---

## [0.6.7] — 2026-12-07

### Changed

- **Monitoring cards have a new look**, in the dock, the Monitoring tab, the Workbench bottom panel and the detached window. A coloured band down the left edge shows the connection state (green, amber while connecting, red on error), each server has a stacked-server icon, **Load** comes first with a large percentage and a thick bar, and CPU, RAM and Disk each get an icon and a rounded bar that turns amber above 70% and red above 90%. Network, connections and the busiest process share one line, and service uptimes are chips. A card that is still connecting shows a server in a ring with a heartbeat line instead of an empty box. No figure was taken away: the CPU breakdown, swap, run queue, inode warning and the explanations on hover are all still there.
- **The chart button at the top right of a card opens the history window** (1 hour or 24 hours, every metric, with events marked) instead of unfolding three small charts inside the card. Unfolding made the card much taller, so in the Workbench bottom panel it no longer fit and in a grid it stretched the whole row. The detached monitor window opens the same history window.
- **The left column has a new look to match.** In the Workbench theme the column opens with the app name, the version you are running and a tagline. The icon bar uses line icons in rounded tiles; the open panel's tile lights up in the accent colour with a soft glow and a marker joining it to the panel, and the robot at the bottom opens the AI assistant. The Tools panel has a search box with a magnifier and larger rows; each category has an icon and folds away (remembered), Notifications shows how many are unread, and the tool you are looking at right now is highlighted. Close the panel with « next to the app name. In the host list (every theme that shows it) each group has a folder in its own colour, the collapsed count sits in a small badge, a line in the group colour joins the hosts to their group, and every host has a small server icon in the group colour with its watcher dot on the corner. Favourites lose their yellow box and use a yellow line instead.
- **In the Workbench bottom panel the cards are short enough to fit the panel** (240 px by default): name and uptime share one line next to the server icon, Load becomes a bar row like CPU, RAM and Disk, and the load figures with the CPU breakdown, then network with connections and the busiest process, each take a single line. Service chips use one row. A line that does not fit ends in "…"; hover it to read everything.

---

## [0.6.6] — 2026-12-07

### Changed

- **Infra office has a new layout: a control centre instead of a floor plan.** This computer sits in the middle and each host group is an island around it, with the group's servers drawn as blocks. A block lights up in the group's colour when something is running on that server and turns red or amber when it has an alert. Only the islands where something is happening move; the rest of the screen stays still.
  - **Counters at the top**: groups, servers, how many answer (when the uptime watcher is on), your sessions, agents calling, running jobs and alerts.
  - **Recent activity** on the right: calls made by AI agents, job runs, alerts and recoveries, newest first. Click a line to open that server.
  - **Agents in the last 10 minutes**: one card per AI client with the servers it touched, the last command it ran, and whether a call is waiting for your approval or was blocked. A card stays for 10 minutes after the agent's last call and shows how long ago that was, so an agent that calls now and then does not keep vanishing between calls.
  - **Running jobs**: how long each job has been running and a bar that estimates how far along it is. The estimate comes from how long the job took last time and is labelled as an estimate; jobs do not report progress.
  - **Resources**: average CPU and memory, the fullest disk and total network traffic of the servers Monitoring is watching. The card says how many servers that is, and stays empty when Monitoring is off.
  - **A card for every server** at the bottom, with filters (online, has a job, has your session, through MCP, alerts), a search box, and CPU, memory and a load line for servers that Monitoring is watching. Click an island to show only that group.
  - **Click a server** — a block or a card — to see who is there and what they are doing, jump to your tab, or open a terminal.
- **A group with more than eight servers is drawn as eight blocks**, choosing the servers with an alert or with something running first. Every server still has its own card below.
- **New artwork**: a robot stands at the centre for this computer and glows when something is running, and each AI agent card shows a character portrait (the same agent always gets the same one).
- **The Dashboard shows the infra office** right under the tools: the counters, the island map and recent activity, so you see what is happening on the fleet as soon as you open the app. **Click an island** to open that group's full host list under the map, with SSH, SFTP and *open all as splits*; **click a server** to see who is working on it and open a terminal. **Open in full →** goes to the office tab. In the Navigator layout this is on the Dashboard page, which is off by default; the Hosts page is unchanged.
- **Replay keeps working in the new layout**: pick a slot on the timeline and the islands, counters, agent and job cards and the list on the right show that moment.

### Removed

- **The room-and-desk floor plan and the walking figures** are gone; the control centre replaces them.
- **The host-group cards on the Dashboard** are gone; the islands of the office replace them, and clicking an island opens the same full host list. The row of four number tiles is gone too: hosts and groups are on the office counters, and today's and this week's connection counts moved into the *Recent connections* header.

---

## [0.6.5] — 2026-12-05

### Added

- **Docker: follow a container's log live.** Open a container's logs and click **Follow live**: new lines appear as the container writes them, like `docker logs -f`, without leaving the tab. **Stop** ends it; so does closing the log, choosing another host or leaving the view. The newest 2,000 lines are kept.
- **Docker: see what is using the disk.** A new **Disk usage** view next to *Containers* shows how much space Docker takes on the host and how much of it can be freed, split into images, containers, volumes and build cache, and lists the images from largest to smallest with the untagged ones marked.
  - **Clean-up commands to copy.** Each part has a button that copies the matching `docker … prune` command. The app never runs it: it first shows the command and what it will delete — with a stronger warning for volumes, which hold data — and you paste it into a terminal on the host yourself.
- **Processes: a parent–child tree.** Switch from **List** to **Tree** to see which process started which. Each branch shows the CPU or memory of the whole branch and how many processes are in it, so you can tell that a pool of workers is the heavy part even when no single worker is. Branches open and close, the heaviest branch comes first, and filtering keeps the parents of what you searched for.
- **Infra office: bulk runs and file transfers appear as people.** A bulk command puts a figure with a lightning mark at every host it runs on; it stays a few seconds after it finishes and turns red where the command failed. An SFTP session that is transferring files carries a box, and the desk details say how many files and how far along.
- **Infra office: Replay.** Click **Replay** to go back in time: a timeline of the last hour, 6 hours, 24 hours or 7 days shows how much happened in each slot and where something ended in an error. Click a slot and the floor plan shows who was working on which machine then; click a desk to read the commands you ran, the calls an AI made and the jobs that ran there. It is built from the history the app already keeps, so SFTP, VNC and bulk runs — which are not recorded — are not in it.

### Changed

- **Processes now reads every process on the machine**, not only the 60 heaviest. *CPU by user* and *RAM by user* therefore add up over the whole machine. The list shows the first 100 rows with a **Show all** link. On a machine with more than 5,000 processes the app says that the list was cut.

### Security

- **Updated two libraries used by the packaging tools** (`tar` and `minimatch`), which clears the remaining known security advisories in them. One low-impact advisory is left, in a library that only the packaging tool uses and in a code path the build does not go through. None of this is part of the installed app.
- **The app is now built and tested on Node 24**, the same major version as the runtime inside the app. The tests that need the built-in SQLite module used to be skipped on the build servers; they now run before every release.

---

## [0.6.4] — 2026-12-05

### Added

- **Infra office: see who is working on which server right now.** *All features* → 🏢 **Infra office**. Each host group is a room and each host is a desk. Every small figure at a desk is something that is really happening:
  - **you** — a terminal, SFTP or VNC session you have open on that host;
  - **an AI** — a call made through the MCP server, shown at the desk for about 20 seconds; it stays longer while a command is waiting for your approval, and is marked red when the call was blocked, refused or failed;
  - **a job** — a scheduled job that is running on that host.
- **People walk in and out.** When something starts, its figure walks from the door (this computer) to the desk, stopping at the gate first when the host sits behind a jump host; when it ends, the figure walks back. Nothing moves while nothing changes, and the walk is skipped when your system asks for reduced motion.
- **A desk with an unacknowledged alert is outlined** in red or amber, and the counters at the top show how many sessions, AI calls, jobs and alerting desks there are.
- **Click a desk** to see who is there and what they are doing — including the command an AI ran — jump to the tab that holds your session, or open a terminal to that machine.
- The screen only knows what goes through the app. Someone who reaches a server with another tool does not appear, and the app does not ask servers who is logged in.

---

## [0.6.3] — 2026-12-05

### Added

- **Docker: see the containers on your servers.** *All features* → 🐳 **Docker**. Pick a host and the app lists its containers over the host's own SSH route — jump hosts and login scripts included — so you no longer type `docker ps` by hand.
  - **Grouped by Compose project**, with standalone containers at the end. Each row shows the image, the status, the published ports, and CPU and memory from `docker stats`.
  - **Counts at the top** — needs a look, running, paused, stopped — and each one is a filter. A container that keeps restarting, is unhealthy or dead, or exited with an error code is marked and listed first.
  - **Start, stop and restart** ask before they run, and say so when the host is in a PRODUCTION group.
  - **Logs**: the last 200 lines of a container, shown under the list.
  - **Shell**: copies the `docker exec -it … sh` command and opens a terminal to the host, for you to paste once you are logged in. The app does not type it for you.
  - **Whole fleet**: click *Scan* and every SSH host becomes a tile with how many containers are running and how many need a look. Click a tile to open that host. The scan only runs when you ask, because it connects to each host.
  - **When Docker cannot be read, the app says why**: not installed, the SSH user is not allowed to use Docker, the daemon is not running, or sudo asks for a password. If the user lacks permission you can switch that host to `sudo`; the choice is remembered per host and only works where sudo needs no password.

### Security

- **Updated the tools used to build and package the app** (electron-builder, Vite, Vitest, sharp and the libraries they bring in). This clears the known security advisories in them that had a compatible fix. None of these tools are part of the installed app, so nothing changes in how it behaves.

---

## [0.6.2] — 2026-12-05

### Added

- **A "What's new" dialog after an update.** The first time you open the app after it has been updated, a dialog shows what changed in the version you are now running. It appears once per version, after the vault is unlocked, and you can read it again any time under *Help* → *What's new*. It does not appear on a fresh install.
- **Tunnels are drawn as a map.** In the Tunnels tab you now see this machine on the left, the hosts your tunnels go through in the middle, and each tunnel on the right, joined by lines. A running tunnel has a green moving line, one that is starting is amber, and one that failed is red with the reason next to it. Tunnels through the same host are grouped together, so you can see at a glance what each host carries. The Start, Stop, Edit and Delete buttons are unchanged. Narrow panels and the pop-up keep the plain list.
- **Replication shows the cluster as a diagram.** The master is on the left and every replica on the right, with the current lag written on the line between them. A replica that is in sync is green, one that is lagging is amber, and one whose replication is broken is red and its line stops moving. Click a replica to open its details and diagnosis below.
- **Bulk Execution is now a tab with a grid of servers.** Every SSH host is a tile, grouped the same way as in your address book. Click tiles to select them — or select a whole group at once — then run the command and watch each tile change colour as it finishes. Hosts that return identical output share a letter, and a host whose output differs from the rest is outlined, so the odd one out is visible without reading every result. Click a tile to see that host's output. Because it is a tab, you can keep working elsewhere while a long command runs; closing the tab cancels the run.
- **URL monitoring shows 24 hours of uptime per URL.** Each URL has a strip of bars covering the last 24 hours in half-hour steps: green when every check passed, amber when some failed, red when all failed, grey when nothing was measured. The uptime percentage sits next to it, and a row of counters at the top tells you how many URLs are healthy, failing, not checked yet or disabled.
- **Disk usage has a space map.** Above the list, every subdirectory is a tile whose area matches its size, so the one eating the disk is the biggest thing on screen. Click a tile to go into that directory. A striped tile stands for files sitting directly in the current directory — click it to list the largest ones — and directories too small to draw are merged into one grey tile.
- **Crontab shows a 24-hour timeline.** Each job is a row with a mark for every run today, on the server's clock. A bar chart on top shows how many jobs share each hour, and runs that fall in the same quarter-hour as another job are amber, so crowded times stand out. Jobs that do not run today, run at boot, or use a schedule the app cannot read say so instead of showing an empty row.
- **Package updates show the whole fleet as a grid.** After a scan every machine is a tile with its number of pending updates: red when security fixes are waiting, amber when a reboot will be needed, green when it is up to date. Click a tile to jump to that machine's details. Machines still waiting to be scanned are shown too.
- **The security check shows a score ring per machine.** Each machine gets a ring filled according to its score and a bar split by severity, weakest machine first. Click one to open its findings. A machine that could not be scanned is drawn as a broken ring, not as a score of zero.
- **Key rotation shows the three steps for every host.** Push the new key, test the login, remove the old key: each host has a row where finished steps turn green and a failed step turns red, so you can see exactly where a host stopped. Hosts still waiting, and hosts skipped because you stopped the run, are listed as well.
- **Processes show who is using the machine.** A bar above the table splits CPU (or RAM, whichever you sort by) between users, and each row has a small bar next to its CPU and memory figures. Click a user to filter the table. The bar covers the 60 heaviest processes the list shows, not the whole machine.
- **Services start with a count of each state.** Four tiles show how many services are failed, running, finished or waiting, and stopped. Click a tile to see only those. Failed services are now listed first.
- **Scheduled jobs show their recent runs as a strip.** Each job has one bar per run for its last 30 runs, oldest on the left: green for success, red for failure, amber for a skipped run, taller when the run took longer. Click the strip to open the run list.
- **Notifications have a 14-day overview.** A bar per day shows how many alerts, recoveries and markers there were; click a day to jump to it. Each day also has a 24-hour strip with a mark at the time of every event, and the hosts with the most alerts are listed as buttons that filter the list.
- **Folder comparison shows where the differences are.** A bar splits the files by status and each status is a filter. Below it, every top-level folder that has differences gets its own bar; click a folder to see only its files.
- **SSH keys show which hosts use them.** When the key list has room, each key is drawn on the left with a line to every host that logs in with it. A key no host uses is marked, the list shows the number of hosts per key, and deleting a key warns you how many hosts still use it.
- **Sync shows this computer and its sync destinations as a small diagram**, with a dot per destination: green once it has synced, amber when Google Drive needs you to sign in again.

### Changed

- **Tunnels in the bottom panel use a compact layout.** The panel is wide but short, so the map needed constant scrolling there. Tunnels are now grouped by host in blocks side by side, one line per tunnel, with the same buttons. The Tunnels tab keeps the map.
- **The MCP server opens in its own tab instead of a pop-up**, with a diagram of how it works: the AI clients on the left, this machine in the middle, and the hosts you share on the right.
  - **The computer is the switch.** Click it to turn the MCP server on or off. Its screen lights up while the server is running and turns red, with the reason below it, if the server is enabled but could not start.
  - **Every shared host appears as a server joined to the computer by a line**, coloured by its access level. The line of a host lights up for a moment whenever an AI calls it, and you can stop sharing a host straight from the diagram.
  - **Recent activity sits right under the diagram**, where long commands have room; the list of hosts to share is in the right-hand column.
  - **A newly created token can be hidden** without closing the tab.

### Security

- **Updated the WebSocket library behind the embedded VNC viewer** (`ws` 8.23.1), which fixes a way for a connection to make the app use more and more memory. The viewer's bridge only listens on this machine and needs a one-time token, so the exposure was small.

---

## [0.6.1] — 2026-12-03

### Fixed

- **The approval prompt for an AI command sometimes never appeared.** With a detached monitor or tunnel window open, or the desktop character showing, the question could be sent to one of those windows instead of the main one — nobody saw it, and after two minutes the command was treated as refused. The prompt now always opens in the main window.
- **You notice the prompt while working in another program.** When an AI command is waiting for approval, the main window is restored if it was minimised and its taskbar button flashes. It does not take keyboard focus, so nothing you are typing elsewhere lands in the prompt.
- **Scheduled jobs could lose a host-key question the same way** when a detached window was open; that question now goes to the main window too.

---

## [0.6.0] — 2026-12-03

### Added

- **MCP server: let an external AI work with the hosts you choose.** *All features* → 🔌 **MCP server**. The app opens a port on this machine only, and an AI client such as Claude Code or Codex can connect to it and ask about your servers — without ever being given an address, a user name or a password.
  - **What the AI can do**: list the hosts you shared (label and ID only), read their latest monitoring sample, read recent alerts, read the fleet inventory, and run **read-only** commands over SSH.
  - **Every host is hidden until you share it**, and each one has its own level: *data only*, *read-only commands — always ask*, or *read-only commands — run automatically*.
  - **Commands that change a server are refused**: anything that writes, deletes, restarts or installs never runs, on any host.
  - **"Run automatically" only covers well-known read commands** (`cat`, `tail`, `grep`, `df`, `ps`, `journalctl`, `systemctl status`, `docker logs`…). Anything else — a shell or script interpreter, a database client, shell variables, a wildcard outside `/var/log`, a file that may hold credentials (`.env`, SSH keys, `/etc/shadow`…) — waits for you to approve it in the app, where you see the exact command, the host and the reason. No answer within two minutes counts as a refusal. AI clients give up on a call long before that, so after about 20 seconds the AI is told the command is waiting for approval and asks again; your answer is remembered for five minutes for that exact command and used once, so you are not prompted twice.
  - **Protected by a token.** The app stores only a hash of it, so the token is shown once when you create it; creating a new one disables the old one immediately. The dialog gives ready-to-paste configuration for Claude Code, Codex and Claude Desktop.
  - **Secrets are masked** in command output before it reaches the AI (private keys, `password=…`, tokens in URLs and config lines), and long output is truncated with a note saying so. This is a best-effort safety net, not a guarantee — share with care.
  - **Recent activity** lists every call the AI made: which tool, which host, which command, and whether it ran, was refused or was declined by you.
  - While the vault is locked the AI can do nothing, and AI calls do not keep the vault from locking itself.
  - Not yet: commands that change a server, opening tabs, file transfers and tunnels through MCP; using other MCP servers from the built-in AI.

### Fixed

- **The AI troubleshooter could be asked to run a write command hidden behind `timeout`** (for example `timeout 5 rm …`) and its read-only check let it through to the approval step as if it were harmless. Such commands are now refused like any other write command.

---

## [0.5.4] — 2026-12-02

### Added

- **SFTP transfers now go through a queue.** Send a folder or several items and they line up instead of running one after another with no overview: two files transfer at a time per host, the rest wait their turn, and you can keep browsing and adding more while it works.
  - **Speed and time left.** The transfer list shows how many files are running, waiting and done, the current speed, and an estimate of the time remaining.
  - **Automatic retry.** A transfer that fails for a passing reason (a dropped packet, a timeout) is tried again up to two more times, with a short pause in between. Failures that would only repeat, such as a missing file, no permission or a full disk, stop at once with the reason shown on the row.
  - **Retry and tidy up by hand.** Retry one failed file or all of them, remove a file that is still waiting, and clear finished rows.
  - Sending the same file to the same place twice while it is still pending no longer transfers it twice.
  - Not yet: pausing, resuming or cancelling a file that is already being transferred.
- **Compress and extract on the server, from the SFTP remote pane.** Select a file or folder and press **Compress** to get a `.tar.gz` next to it, or select an archive (`.tar`, `.tar.gz`/`.tgz`, `.tar.bz2`, `.tar.xz`, `.zip`) and press **Extract**. The work runs on the server itself, so a large folder no longer has to travel through your machine to be packed.
  - Nothing is ever overwritten: an archive or folder whose name is taken gets `-2`, `-3`… instead, and extracting always goes into a new folder.
  - Works on hosts reached through a login script, under the same user the SFTP pane is browsing as.
  - If the server lacks `tar` or `unzip`, or a file cannot be read, the message says so.

### Fixed

- **After removing a character, the character list in the settings could no longer be opened** until you switched to another window and back. Removing now asks inside the app instead of through a system dialog.

---

## [0.5.3] — 2026-11-20

### Added

- **A third character: Lilac Bloom.** A girl in lilac with a frilled, flower-trimmed dress, made for Infra Companion. It is a 7 MB download offered in the character settings, next to Pink Pastel and Lavender Cat.
- **Click the character and she makes a heart with her hands.** Hearts float up from between her hands while she holds the pose, and she smiles. Clicks alternate between the heart and the earlier "Pose" motion.
- **Two more motions.** Opening the chat now alternates between a nod and a bow, and the idle rotation gains a third motion where she looks around.

### Changed

- **"Character" in the menu, palette and sidebar always opens the character settings**, instead of hiding the character when it was already showing. "Turn off the assistant" now sits at the bottom of the settings, away from the everyday items in the radial menu where it was easy to hit by accident.
- **The character settings are reorganised.** Everything about who is on screen (model info, switching, adding a file, downloading a character) is in one group, and the motion list fills the rest of its column instead of scrolling in a small box.
- **Loading your own `.vrma` clips from a folder has been removed.** Clips assigned that way no longer play on their own; the built-in motions and their role settings are unchanged.

---

## [0.5.2] — 2026-11-19

### Added

- **A second character: Lavender Cat.** A winter cat girl with lavender hair, also made for Infra Companion. It is an 8 MB download offered in the character settings, next to Pink Pastel, and it uses the same motions and expressions. New users still get Pink Pastel from the first-time setup; switch between the two in the model list at any time.

---

## [0.5.1] — 2026-11-18

### Changed

- **Two more motions are the project's own.** The second idle pose and the celebration when an alert clears replace the third-party clips that used to play there.
- **The character reacts to five more kinds of tool.** Opening a bulk-run, file-transfer, log, security or monitoring tool now plays a matching motion; before, the character stood still for these. If you already had the motion pack, the new clips are fetched automatically the next time the character opens.

### Fixed

- **Feet stay on the ground during motions.** The character's hips were held rigidly in place while a motion played, so any motion that shifts weight, dips or dances made the feet slide and lift instead. The hips now move as the motion intends, and the character is still kept from walking out of its frame.
- **Error colours no longer bleed into vi, less or htop.** Lines coloured in the normal terminal could reappear as stray coloured blocks on top of a full-screen program, most visibly right after opening a session. Colours are now removed while such a program is open and restored when it exits.

---

## [0.5.0] — 2026-11-18

### Changed

- **The app has its own character.** The sample model is now Pink Pastel, a character made for Infra Companion, replacing the third-party model. It is a 5 MB download instead of 14 MB. The earlier sample model is retired: if you had downloaded it, the app removes it on first launch and asks you to download Pink Pastel instead. A `.vrm` file you picked from your own disk is not touched.
  - It blinks and has the five expressions the app uses (happy, relaxed, surprised, sad, angry).
  - It is published for use inside this app only; the author keeps the rights.
- **One download sets the character up.** Opening the character for the first time now shows a large prompt in the middle of the window with a single button that fetches the model and its motions together. The motions used to be a second download tucked in the character's menu, so a new character stood still and could not stroll. To use your own `.vrm` file, pick "Choose another model" in the character settings afterwards.
- **Strolling uses the project's own walk, unaltered.** The character now walks with its own clip, and no longer paces sideways across the window: it walks diagonally toward you, growing larger, then turns and walks back to its spot. The clip plays exactly as it is: the "walking style" setting is gone. The walk always plays at the clip's own speed; the slow/medium/fast pace setting is gone.
- **Three motions are now the project's own.** The idle pose, the nod when chat opens and the frightened reaction to an alert replace the third-party clips that used to play there, and a step-in-place clip joins the manual list. The other situations keep their existing clips. If you already had the motion pack, the new clips are fetched automatically the next time the character opens.
- **The character's hands rest outside its clothes.** A standing character used to drop its hands beside the hip joints, which suits a slim outfit. On a model with puffy sleeves or a wide skirt that spot is inside the skirt, so the arms were pressed into the body and the shoulders looked slumped. The app now measures each model when it loads (how wide the body and clothes are at hand height, and how thick the forearm is with its sleeve) and moves the hands out by that much.
  - A model in a slim outfit barely changes: its arms open by 2 to 4 degrees.
  - Long hair hanging to the hips is not counted as body width, and a tail or wings cannot push an arm out sideways: the extra reach is capped.
  - Only the standing pose changes. Motion clips play as before.

### Fixed

- **Stopping monitoring now stops every host.** Pressing Stop while hosts were still connecting left the remaining ones running out of sight: they kept their SSH connection and could still raise "lost connection" alerts until the app was restarted.

---

## [0.4.12] — 2026-11-11

### Added

- **🖍 The terminal colours what matters.** Lines with `error`, `fatal`, `failed`, `exception` are marked in red, and `warn` or `deprecated` in yellow, right in the terminal as they arrive. Output already on screen is coloured too. Only the matching words are coloured, so the rest of the line keeps its own colours. Change the patterns in **Settings → Highlight & alerts**.
  - A pattern is plain text (case-insensitive) or a `/regex/`. Pick one of five colours. Colour just the matched text, or give the whole line a soft background. Where two patterns overlap, the higher one in the list wins, and you can reorder them.
  - Lines you type yourself are never coloured, so `grep -i error app.log` does not light up your own command.
  - Nothing is coloured inside full-screen programs such as vim, less or htop.
  - A **Try it** box shows exactly how a pasted log line will look and whether it will raise an alert, so you can get a regex right without waiting for that line to appear on the server.
  - A pattern that could freeze the terminal, such as `(a+)+`, is refused with an explanation. So is one that matches an empty string and would therefore match everywhere.
- **Alerts on a pattern.** Tick *Alert* on a pattern, such as `Out of memory`. When a new line matches while you are looking elsewhere (another tab, or another window), you get a notification. The alert is also recorded in the notification center under a new **Terminal** filter, and the character reacts as it does to a monitoring alert.
  - Each pattern alerts at most once a minute per pane. The next alert says how many matching lines were folded in, so a burst of 500 identical errors is one alert, not 500.
  - The notification center stores only the pane name and the pattern, never the log line itself, because a log line can contain a token or a password. The line appears in the notification and stays in the terminal.
  - Patterns ship with alerts off. You choose which logs deserve an interruption.
- **Ctrl+↑ / Ctrl+↓ jump between prompts.** Scroll straight to where the previous command started instead of hunting through its output. The first Ctrl+↑ goes to the command you just ran. If a command is still running, it goes to where that command started. The prompt you land on flashes briefly, so you can see it even when it is already on screen. Ctrl+↓ walks forward and returns to the bottom.
  - It needs shell integration, the same OSC 133 snippet that shows exit codes. Without it, the keys reach the terminal as before, and a one-time hint explains how to turn it on.
  - Both keys can be changed in **Settings → Keyboard shortcuts**. The cheat sheet on the Dashboard and in Help now shows arrow keys as ↑ ↓.

### Notes

- Colours stay correct when the screen is redrawn. After `clear` or Ctrl+L, old colours do not stick to new text. When a multi-line progress display (`docker pull`, `apt`) rewrites a line in place, the colouring follows the new text.
- The cost is small. In a test feeding 40,000 lines in 400 bursts, with 10,000 lines of scrollback, output took about 10% longer with highlighting on. Only the last 3,000 lines of a single huge burst, like `cat` of a big file, are scanned.
- When the app is minimised to the tray, Chromium slows the timers of hidden windows. Alerts can therefore arrive a little later than the line itself. Terminal output was already handled this way.

### Security

- **Electron 42.11.14 → 42.11.18.** Electron is the runtime the app ships with, so this update reaches every install. It closes [GHSA-jr5w-w6x2-84p9](https://github.com/advisories/GHSA-jr5w-w6x2-84p9): intermediate certificates of the eMudhra certificate authority were compromised, and until now the app would trust them on its HTTPS connections, including the one that downloads updates. The installer again ships with no known vulnerabilities. The remaining alerts GitHub shows for the repository are all in build and test tools, which never reach the installer.

## [0.4.11] — 2026-11-11

### Added

- **👻 Click through the character.** Turn on *Click xuyên qua* in the character settings (🖱 Thao tác). Clicks, scrolling and dragging on the character now reach the terminal or page behind it, so it never gets in the way of your work. Hover over the character and it fades almost away, so you can read what is underneath. Move the mouse off and it comes back. It is off by default.
- **Ctrl + right-click still opens the character's menu while click-through is on.** Only that one gesture on the character is caught; the app behind does not see it at all, not even the button press. A plain right-click, or a Ctrl + right-click anywhere else, still goes to the app behind. The menu and every panel opened from it stay clickable as usual, and clicking elsewhere closes the menu like any popup.
- The character tells you how to reach its menu when you turn click-through on. While it is on, the character stops offering tips about touching, dragging and right-clicking, since those now go to the app behind. The list of gestures in the settings shows only the ones that still work.

- **⚡ Monitoring can start by itself when the app opens.** While hosts are being watched, press **⚡ Start when the app opens** next to **■ Stop**, in the floating dock, the Monitoring tab or the Workbench bottom panel. The hosts you are watching are remembered. Every time the app opens, they are watched again as soon as the vault unlocks, including when it unlocks itself with "remember on this computer". It is the same ⚡ as a tunnel's *start automatically*.
  - The button has three looks. Grey means off. Orange with a filled ⚡ means these exact hosts will start; press it to turn this off. Dashed orange *Update auto-start* means a different set is saved, because you started again with other hosts; press it to save the hosts on screen instead.
  - **■ Stop** only ends the current session; the saved hosts stay. Locking and unlocking the vault never restarts monitoring you stopped.
  - If a saved host has been deleted or is no longer SSH, the app tells you when it opens and removes it from the list, instead of quietly showing one card fewer every time.
  - The choice belongs to this computer, like host favorites. It saves only which hosts to watch, never a password or key.

### Changed

- **The open tab stands out at a glance.** It used to differ from the other tabs only by a slightly darker background, which disappeared completely with a background image turned on, so every tab looked the same. The open tab now has an accent-coloured background, an accent line along its bottom edge, bold text, and its ✕ button always showing. The bottom line matches the tabs of the Workbench bottom panel. The group colour stripe (red for production and so on) stays on the top edge. Switching tabs does not shift the other tabs, even though the bold text is wider. The 🏠 button is highlighted the same way when the Dashboard is open.

### Fixed

- **Right-clicking the character opens its menu again after it has been walking.** When the character stops after a walk, it stays where it stopped. From then on its menu opened outside the window, so right-clicking seemed to do nothing until the character happened to walk back to its usual spot. The same shift also pushed the speech bubble, the chat bubble and the side panels (expressions, outfits, motions, characters) away from the character, often off-screen. All of them now appear next to the character wherever it stands, including while the settings panel shrinks the character to fit.
- **Speech bubbles no longer fade with the character.** While the AI dock or the settings panel is open, the character is dimmed. Its speech bubble used to dim with it, which made alerts hard to read. The bubble is now always fully visible.

## [0.4.10] — 2026-10-15

### Added

- **A softer way of walking for the character.** The only freely licensed walk clip is a brisk, athletic stride. It suits a male character, but on a female one it looked rough: arms swinging wide with elbows bent, the head bouncing at every step. A new *Dáng đi* setting next to the walking pace offers **Mềm mại** (graceful, the default) and **Mạnh mẽ** (the original clip). Measured on a real model, the graceful style changes the walk like this:
  - Arms swing about half as far (34 → 18 cm), hang closer to the body, and the elbows relax from 43° to a gentle 25°.
  - Steps are about 16% shorter, and the hips sway a little more.
  - The head bobs a third less and stays steadier.
- **The feet still match the ground in the new style.** Shorter steps move the character forward more slowly. The walking speed is measured again *after* the style is applied, so the frame slides exactly as far as the feet step.

### Changed

- **The style is applied while the clip plays; no new motion file is created.** It works with every model, VRM 0.x and 1.0 alike, because it never assumes which way a bone's axes point. Each bone's swing is scaled around its average position over the step cycle, and the arm adjustments use directions measured from the bones themselves. The legs are not time-smoothed, because a foot that lags behind the beat slides on the ground.

## [0.4.9] — 2026-10-14

### Added

- **The character takes a walk when you are not using the app.** Turn on *Đi dạo lúc rảnh* in the character settings, and after 30 seconds without a key press or mouse movement it turns sideways and walks along the bottom of the window. It covers two to four stretches, stopping between them to turn and face you, then rests for one to three minutes before going again. The last stretch always ends exactly where you placed it. Touching the keyboard or mouse stops it on the spot. Opening the settings or the AI dock sends it straight back to its place. It does not walk while the window is minimised or in the tray. It needs the motion pack from the 🎬 menu, and it is off by default.
- **The steps match the ground.** The walking speed is not a guessed number. It is measured from the clip itself, from how fast the foot on the ground moves backwards relative to the hips, and converted to pixels through the real camera, so it stays right at every zoom level. A fixed speed would make the character either slide like it is on ice or drift behind its own steps.
- **Choose the pace: slow, normal or fast.** The clip slows down by the same ratio as the movement, so the feet keep matching the ground at any pace.
- **After an alert, the character runs back to its place.** If an alert arrives while the character is away from its usual spot, it plays its reaction where it stands, then runs back once the reaction is over. The next time you look for it, it is where you left it.

### Changed

- **Motions blend into each other instead of snapping.** Every switch between a motion clip and the character’s own idle movement used to jump from one pose to the next in a single frame. The most visible case was the end of every reaction clip, and stopping after a walk. Each switch now blends over 0.3 seconds.
- **Walking costs almost nothing extra.** The character walks in place while its frame slides sideways. The 3D scene draws the same number of pixels as when it stands still, and the sliding is done by the compositor without recalculating the page layout.

### Security

- **Electron 42.4.0 → 42.11.14.** Electron is the runtime the app ships with, so its fixes reach every install. This update closes six advisories. Among them, popups and frames opened from sandboxed content could lose that sandbox, and protocol responses could reuse the wrong session cache. It stays on the same major version, so the terminal’s native module keeps working without a rebuild.
- **js-yaml 4.2.0 → 4.3.2**, used by the auto-updater to read the release manifest. The fixes stop crafted YAML from tying up the CPU.
- `pnpm audit --prod`, which covers everything that goes into the installer, now reports **no known vulnerabilities**. The alerts GitHub still lists come from build and test tools such as the packager, the bundler and the test runner, which never ship to users.

---

## [0.4.8] — 2026-10-12

### Fixed

- **Editing a host in the Workbench layout works again.** Opening *Edit host* from the host list on the left drew the dialog squashed into that narrow column, with its left half cut off, so the form could not be used at all. Dialogs position themselves against the nearest container that sets its own position. In Workbench, the side panel does exactly that so its edge can be dragged to resize it, and every dialog opened from inside the panel was trapped in a column about 300 px wide. The panel also disables text selection. The other two layouts never showed the problem only because nothing around their host list happens to set a position. Dialogs are now drawn on a layer at the root of the window, so they cover the whole app wherever they are opened from. This applies to adding, duplicating and editing hosts and groups, notes, and every confirmation box. Notifications still appear above dialogs, and the vault lock screen above everything. One dialog keeps its old behaviour on purpose: the warning before a risky command stays inside the terminal pane it belongs to, so with split panes or broadcast you can see which pane is asking, and it hides with its tab instead of floating over another one.

---

## [0.4.7] — 2026-10-12

### Fixed

- **"What is filling the disk" no longer loses whole disks mounted below the folder you are looking at.** The scan deliberately stays on one filesystem (`du -x`); without that it would wander into `/proc`, `/sys` and network mounts. The side effect was that a 500 GB volume mounted at `/mnt/…` showed up as `/mnt` — **4 KB**. The list of filesystems above it said 99%, but nothing in the folder view led there, and opening `/mnt` only reported "no subdirectories left". Filesystems mounted below the current folder now get their own box, fullest first, and each one opens with a click. The folder row that contains them carries a tag such as *+1 filesystem · 495 GB*, shown in red when one of them is nearly full. When the filesystem you are on still has room but one mounted below it does not, the verdict says so and offers to go straight there. Real filesystems in the top strip can also be clicked to scan them directly. Things that would only add noise are left out: `tmpfs`, Docker's `overlay` mounts (they share the root disk), snap's loop devices (always 100%) and bind mounts of the disk you are already on.

### Added

- **Space that is used but nowhere to be found.** At the root of a filesystem, the app now compares what `df` reports as used with what `du` can actually count. When the gap is large (at least 1 GB *and* 10% of the used space, which rules out the journal and other metadata), the verdict names the likely causes. The most common one is files that were deleted while a process still holds them open, such as a log removed by hand while mysqld or java is still writing to it. That space only comes back when the process closes the file or restarts, so no amount of digging through folders will find it. The other causes are data hidden underneath a mount point, and an SSH user that cannot read everything. The verdict comes with a read-only `lsof +L1` command for that filesystem and a button to copy it. The app does not run the command itself: it needs `sudo`, and what to restart is the on-call person's decision. This check used to land on "this branch is tiny, go up a level", which is meaningless at the root of a disk.
- **Out of inodes, not out of space.** The scan now also reads `df -i`, in the same SSH round-trip. A disk that is out of inodes rejects new files with "No space left on device" while `df -h` still shows room, and `du` measures bytes, so it can never explain this. Inode usage at or above 75% now appears next to the filesystem's size. At 90% the verdict switches to the inode problem ahead of everything else, and offers a command that counts files per directory (`du --inodes`) so you can find the folder full of sessions or cache. Filesystems with no fixed inode table, such as btrfs or vfat, are left alone instead of being reported as 0%.
- **The largest files under the current folder.** When the verdict says "the space is in files sitting directly in this folder", there was nothing to do next except open a terminal. A *Find largest files* button now lists the 20 biggest files of 50 MB or more, searching the whole subtree but staying on the same filesystem. Each file shows when it was last modified, because a large file that changed a few minutes ago is usually the one still growing. Click a row to copy its full path. The search runs only when you press the button, because `find` over a large disk can take a while, and the list is cleared when you move to another folder. On BusyBox systems, whose `find` lacks `-printf`, the result is empty and the screen says that this may be the reason.

---

## [0.4.6] — 2026-09-17

### Fixed

- **The assistant no longer repeats itself when you open a tool.** Opening Monitoring — or any tool the character reacts to — made its speech bubble flicker between two lines over and over, as if something had broken. It had: saying a line set the bubble state, that re-rendered the panel, which rebuilt the function used to play a motion clip, which re-triggered the very effect that speaks the line. Each lap fed the next, so the loop ran for as long as the tool stayed open. The clip settings are now kept stable across renders, and the reaction is tied to the tool being opened rather than to the identity of a function, so one tool opening produces exactly one line. Closing and reopening still greets you again.
- **Monitoring no longer loses track of Apache, Tomcat and other services on busy servers.** The service line under each host showed only some of what was running — on a server with a large Apache or PHP-FPM pool, `httpd` or `java` would simply never appear, from the very first reading onward, with no error to explain it. The command asked the server for its processes and kept only the first 40 lines; since processes come back in start order, a prefork pool of 40+ workers filled that budget by itself and every other service was cut off before the app could group the list by name. The order is stable, so each reading cut at exactly the same place and the missing service never came back. The list is now grouped by service first and trimmed afterwards, and it holds up to eight services instead of four. Services with identical uptimes are ordered by name so the line stops reshuffling between readings.

### Changed

- **Comparing replication data now shows you the exact comparison exists.** The panel opened on an empty screen with a single "Quick scan" button, and the two buttons that compare tables *precisely* — an exact `COUNT(*)`, or `CHECKSUM TABLE` for the content itself — only appeared once a scan had finished. Nothing on that first screen mentioned them, so the precise comparison was effectively invisible unless you already knew it was there. The quick scan now runs by itself when the panel opens, since it only reads `information_schema` and takes a couple of seconds, and the results are followed by a line explaining the second step: tick the tables you care about, then choose counting or checksumming. Both buttons also explain, on hover, what they run and why they are slower — and, while nothing is ticked, say that a table has to be selected first. The heavy comparison is still never automatic: it reads every row on both servers, so it stays a deliberate choice.
- **The tray menu no longer lists every tunnel you own.** With a dozen or more saved, right-clicking the tray icon produced a list taller than the screen — the one tunnel you wanted was somewhere in the middle of it. The menu now shows only the tunnels you have starred ⭐, and moves the rest into an *All tunnels* submenu, so everything is still reachable without opening the app. Stars are the ones you already set in the tunnels list; nothing new to configure. If you have not starred anything yet, the menu falls back to showing the tunnels that are currently running — the ones worth switching off — with a hint about starring, rather than going blank.

### Added

- **Monitoring can now tell you when Apache, Tomcat or another service dies.** Until now a host had to become unreachable before anything was raised; a web server that stopped while the machine stayed up produced no alert at all, and the load average even looked *better* afterwards. Monitoring settings now carry a list of services that must be running — Apache, Nginx, Tomcat/JVM, PHP-FPM, MySQL/MariaDB, PostgreSQL, Redis and Node — with nothing ticked until you choose, plus a box for any other process name. Apache is matched as `httpd` or `apache2` and MySQL as `mysqld` or `mariadbd`, so a fleet running both families of distribution does not report false failures. An alert fires after roughly nine seconds of continuous absence, which keeps restarts and deploys quiet, and it names the service so you know what to fix without opening the app. It reaches the same four places as any other alert: the toast, the notification centre (at the same severity as an unreachable host), the system notification and the webhook.
- **A service is only reported as dead on machines that actually run it.** The list is shared by every monitored host, which would normally mean a database server complaining forever about the Tomcat it was never meant to have. Instead each host remembers the services it has been seen running, and only a change from running to absent raises anything — so one list can safely cover the whole fleet. The trade-off is deliberate: a service already dead before the app started is not counted as missing, and monitoring stays silent until it comes back at least once.
- **Stop all tunnels, from the tray.** A single item, showing how many are running, for the moment before you close the laptop or change networks. It only appears when there is something to stop, and works whether or not the vault is unlocked.
- **A one-line summary at the top of the tunnel list.** "2/14 running", visible the moment the menu opens — the tooltip said this already, but only if you knew to hover and wait.
- **The tray can send you straight to the unlock prompt.** When the vault is locked the menu used to state the fact and leave you to find your own way in; that line is now clickable, and it brings the window up with the master password field focused.

---

## [0.4.5] — 2026-09-15

### Fixed

- **Replication no longer reports missing rows on tables that are perfectly in sync.** The quick scan compared `information_schema.TABLES.TABLE_ROWS`, which for InnoDB is an estimate sampled from a few random index pages — MySQL's own documentation puts the error at 40–50%, and the two servers compute their statistics independently at different moments. Two servers holding identical data routinely produced different numbers, so the 5% threshold flagged almost every large table: you counted by hand, found everything present, and the tool still said rows were missing. The row check is now a hint rather than a verdict — it needs a 30% gap to say anything, it is labelled *worth counting* in plain text instead of a warning colour, and `COUNT(*)` remains the only thing that decides. Missing tables, engine and collation differences are unaffected; those are measured exactly.
- **Replication filters are read from the replica at compare time.** They used to come from the last polling snapshot held in memory, so opening the app and pressing Compare straight away found nothing — and tables excluded by `Replicate_Ignore_Table` were reported as out of sync. The comparison now asks the replica directly, falling back to the snapshot if the query is refused.
- **Replication opened as a tab now fills the window properly.** It was pinned to the 820px width meant for the dialog, leaving half the screen empty. It now takes the width it needs with a margin of about 15% on each side — full-bleed would stretch a history row across the whole screen, which is no easier to read than a cramped one. Comparison tables also anchor their columns to the left with fixed widths, so the numbers sit beside the table name instead of drifting to the far edge.
- **The assistant on the desktop appears for every alert, not just the first one.** With the app in the tray it would show up once and then stay silent, so the alerts most likely to be missed — the ones arriving while nobody is looking at the app — went unannounced. The window holding it is kept alive between alerts rather than rebuilt each time, which is what makes it appear within a second instead of after a 40MB model load; but if the process behind that window died, nothing noticed. The window object still looked healthy, so each new alert was delivered to it and it was told to show itself: a transparent, empty window, reported as a success. Its death is now detected and the window rebuilt on the next alert, and an alert that arrives before the failure is noticed rebuilds it too rather than being dropped. Alerts queued while that happens are kept.
- **Opening the assistant for the first time no longer leaves you stuck.** With no model loaded yet, the invitation to download or choose one came with the entire settings panel — display toggles, notifications, the gesture table, motion settings — appended below it, none of which means anything without a character to apply it to. The frame does not scroll, so the panel ran off the bottom of the screen, taking the only button that closes it with it. The first-run screen now shows just the two ways to get a model, and the frame carries its own ✕ so there is always a way out.

### Added

- **Tables you sync by hand can be excluded from the comparison.** Many setups keep a few tables out of replication without declaring `Replicate_Ignore_Table`, so there is nothing for the app to read — and those are exactly the tables people know will differ. Each pair can now list its own patterns (`app.sessions`, `app.tmp_%`, or just a database name for all of it), and matching tables are marked as intentional and sorted to the bottom instead of raising an alarm.
- **The assistant reacts to what you are doing, not just to failures.** Opening a tool used to move it only for two of the forty-five — everything else left it standing still, which rather defeats the point of having someone beside you while you work. Twenty-seven tools now fall into six kinds of work (running commands across the fleet, moving files, reading logs, handling keys and security, watching monitors, comparing at length); each gets its own motion, a fitting expression and a line in the speech bubble. Tools where a performance would just be noise — Settings, Help — stay quiet on purpose.
- **The thirteen built-in clips can be reassigned too.** Their roles used to be fixed in code while your own clips could be assigned freely — the same job under two different rules. Every clip now sits in one list with the same dropdown: leave it alone to keep the default (the entry reads ↺ and names it), pick another moment to override it, or choose *chỉ khi bấm* to stop it running on its own. Only clips you actually change are stored, so a future adjustment to the defaults still reaches you.

### Notes

- The six new roles appear in the clip dropdown as well, so you can give each kind of work its own motion. A tool outside the mapping never triggers anything — the list is deliberately limited to work that lasts long enough for company to be welcome.

---

## [0.4.4] — 2026-09-15

### Added

- **Load a whole folder of `.vrma` clips at once.** Motion packs arrive as a folder of files — the official VRoid Project set is seven — and loading them one at a time meant seven trips through a file dialog. **📂 Nạp cả thư mục** scans one folder, loads every clip it finds, plays the first one immediately and lists the rest to switch between. Nothing is copied to disk: the clips are read from where you keep them and held only for the session.
- **Give your own clips a job.** Each clip in the folder list has a dropdown: play it when the assistant is idle, when the chat opens, when you touch it, when an alert fires, when everything recovers, or while you are reading a long diff. A clip you assign **wins over the built-in one** for that moment; roles you leave unset keep using the CC0 clips as before, so assigning a few takes nothing away. Leave the dropdown blank and the clip only plays when you click it.
- **The folder is remembered between sessions.** Reopen the app and the clips and their roles come straight back. Only the **path** and the role table are stored — never the files themselves, which would put a second copy of licensed clips inside the app's own folder. If the folder has moved or been deleted, the app says so rather than quietly forgetting.
- **A pointer to the official free motion pack**, next to the load buttons. pixiv's VRoid Project gives away seven `.vrma` animations on BOOTH, and their licence permits use — including commercial use, with a credit line — but forbids redistributing the files in a form that can be extracted. So the app links to the download and reads what you fetched; it never ships the clips or fetches them for you.

### Changed

- **"Import from PuTTY / MobaXterm / WinSCP / Termius…" is now just "Import from another client…".** Four product names made the menu entry wide enough to be clipped in the sidebar. Searching still works by the name you actually remember — typing *putty*, *moba*, *winscp* or *termius* in the command palette or the tools menu finds it, and the full list stays in the feature description.
- **The assistant's settings panel is organised into labelled groups.** Four checkboxes, a slider, a dropdown and a gesture table used to sit loose beside each other with nothing to say which belonged to which. Settings now fall under small captioned headings — Hiển thị, Thông báo, Thao tác on one side; Trợ lý ảo, Chuyển động on the other — each column sits on its own panel, and every toggle is a framed row you can click anywhere on rather than a bare checkbox. The layout follows Desktop Companion's settings window; the colours stay with whichever theme you have chosen.
- **The two columns beside the assistant match too.** Expressions, outfits, motions and model switching used to be bare lines of text floating over the 3D scene, where they blended into whatever was behind them. Each entry is now a framed card, the selected one is highlighted, both columns carry a caption (the second reads *(tiếp)*, so a split list does not look like two lists that happen to share a name), and the close button sits at the foot of the column where scrolling cannot hide it. Columns are also only as tall as the longer list rather than a fixed height that left a blank slab at the bottom.
- **The action buttons moved to a footer bar.** *Chọn model khác* and *Tắt trợ lý ảo* used to sit at the end of the right-hand column, which grows with every clip you load — far enough that they scrolled out of sight. They now sit at the bottom of the frame and stay put.

### Fixed

- **Folders are scanned case-insensitively.** A pack downloaded on Windows often carries `.VRMA`, which a plain suffix comparison drops silently — the app would report an empty folder while you were looking straight at the files.
- **The two columns of the assistant's settings are balanced again.** Adding the folder loader put three more blocks in one column, leaving it 2.6× as tall as the other. The gesture reference moved across to balance them: it is a fixed block that never grows, so it is the cheapest thing to move, and the other column is the one that stretches with what you load.

### Notes

- The folder scan reads one level deep and stops at 60 files. Pointing it at a drive root or a Downloads folder would otherwise pull thousands of files into memory with no sign of what it was doing; a real motion pack is a flat folder of a few dozen at most. Files too large or unreadable are skipped and reported rather than swallowed, so a pack of seven that loads six tells you why.

---

## [0.4.3] — 2026-09-15

### Changed

- **The character is now called your "virtual assistant"** throughout the interface — in the tool menu, the radial menu, the settings panel and the feature list, in all three languages (`Trợ lý ảo` · `Assistant` · `アシスタント`).
- **The radial menu is laid out around the two things you reach for most.** Chat sits at the top of the circle and Settings at the bottom — the two ends of the vertical axis, the easiest points to hit without looking. Appearance is grouped down the right-hand side (expressions, outfit, motion), model and reset down the left.
- **The centre of the radial menu is a button.** With nothing hovered it reads **✕ Đóng** and closes the menu; inside the Tools sub-ring it reads **↩ Menu** and steps back to the main ring. The back button used to sit on the rim, where it took up one of the slots and still had to be hunted for — the centre is already under the cursor the moment the ring opens. Hovering a rim button still shows that button's label there, and clicking it then does nothing, so brushing across the centre on the way to a button cannot close the menu by accident.
- **Motion clips are downloaded from this project's own release** (tag `vrm-motions-v1`) instead of straight from a third party's GitHub repository, with the old source kept as a mirror. The clips are CC0, so hosting them here is allowed — and a repository outside our control can be renamed, emptied or made private at any time, which would have killed all thirteen clips for everyone who had already installed the app. The pinned SHA-256 for each file is unchanged, so a mirror grants no leeway on content: any source handing over a different file is still rejected. Each clip now also falls back through its mirrors instead of giving up after one failed URL.

### Fixed

- **The side panels hug the character instead of leaving a wide gap on each side.** The character's element is 2.2× as wide as the visible figure — the surplus is transparent margin so a clip that flings the arms out is not clipped — and the two columns were anchored to the *element's* edges. At default size that left them 330px apart around a 150px figure: roughly 90px of empty space on each side. They now anchor to the figure itself and overlap it slightly, so they read as a menu wrapped around the character rather than two boxes parked nearby.
- **The character moves up beside the AI column when you open it.** It used to stay wherever you had dragged it, only being pushed left if it would have overlapped the column — so a character standing in the middle of the window simply stayed there, far from the chat you had just opened. Closing the column returns it to your position, which is never overwritten.
- **The default resting position no longer leaves a wide margin at the right edge.** The gap was measured from the edge of the character's element rather than from the figure, so for a wide model it swelled to more than twice its intended size. It is now measured from the figure and sized by what actually needs the room: the 96px motion column, and the small chat bubble that floats above the character's head.

---

## [0.4.2] — 2026-09-14

### Fixed

- **The character settings panel stays put.** It used to jump away from the centre of the screen, shrink and grow as you dragged the size slider, and turn as translucent as the character — because it was rendered *inside* the character's own element, which is scaled to fit the gap between the two columns and dimmed to sit under the text. A fixed-position child of a transformed element is positioned and scaled by that element, and no error is raised. The panel is now a sibling of the character, in two layers: a backdrop under the character and the text columns over it, so a character too large for the gap is overlaid by the text rather than pushed out of the frame. Verified by rendering the real component at three window sizes and seven zoom levels: the frame does not move by a pixel.
- **The size slider works again inside settings, and the character can be dragged all the way to the edge of the screen.** Both came from one number: for some models the measured body width fills the whole measuring frame, so the character's element ends up 2.2× as wide as it is tall while the visible figure is a fraction of that. Shrinking the character to fit that element into the gap made its on-screen height a constant — 65% and 120% looked identical — and clamping the drag by the element's edge stopped it a hand's width short of the screen edge. The character now scales by height only, the drag keeps the *centre* of the element on screen, and a saturated measurement falls back to the columns that are actually dense with pixels (with a warning in the console).
- **Switching models no longer closes the settings panel.** The loading state briefly counted as "no character", which tore down every floating panel. A small spinner now shows where the character stands while the new one loads.
- **The character stands on the panel's floor, centred in the gap.** Earlier placement used the character's *scaled* size, but a CSS transform keeps the layout box's bottom edge and horizontal centre fixed — so it sat 22px too low and, for wide models, 62px too far right.

### Changed

- **Size is capped at 120% while settings are open.** The gap between the columns is about 350px wide; at 300% the character had to be shrunk to 0.37× to fit and the slider's number no longer described what was on screen. Closing settings restores the size you chose.
- **The character dims to 55% under the settings text**, so the columns stay readable where they overlap it.
- **Resizing the window while settings are open** re-centres the panel and the character.

---

## [0.4.1] — 2026-09-14

### Added

- **The character acts out what is happening.** Thirteen CC0 motion clips — by へすい/rerofumi, sashii and JenJell — download on request from inside the app and drive the character's whole body: it stretches and drinks water while idle (two clips alternating, so it never settles into one mechanical loop), poses when you touch it, watches its phone while you read a config diff or a replication report, talks while the chat bubble is open, bows an apology when an alert fires and celebrates when everything goes green. The clips are **not in the installer** — 4 MB for a feature most people never turn on — and they are fetched from their authors' own CC0 releases rather than from the official VRoid motion pack, whose terms forbid redistributing motions in a form that can be extracted.
- **A 🎬 Motion menu** in the radial menu, laid out as two columns either side of the character so it does not cover them. Pick a clip and it loops until you stop it; clips that walk the character out of its own frame are marked, and never play on their own.

### Changed

- **Settings open as a wide two-column panel** with the character standing in the gap between the columns, sliding to the middle of the screen while it is open and back to its corner when you close it. The old 256px box meant scrolling through a list that covered the character you were adjusting.
- **The character's frame is wider**, because a clip that raises or spreads the arms needs roughly twice the width of a standing pose. Measured per clip: a phone-check needs 0.92× the resting width, a pose 1.92×, a cheer 2.16×.

### Fixed

- **Clicking the character no longer makes it disappear for a few seconds.** Most `.vrma` clips move the character through space as they play — the startle clip travels **53 cm sideways and 97 cm backwards** — which in a game is correct and here walked it straight out of a frame that hugs its body. Clips now play in place unless you deliberately pick a walk or a run.
- **Clicking *Character* in the menu while the character is already on screen** now hides it, instead of doing nothing at all.
- **The tooltip on the character is one short line.** It used to list all five gestures in a strip that ran most of the way across the screen, appeared whenever the pointer passed over, and covered the character itself. The full list moved into the settings panel, where you open it when you want it.
- **The expression and outfit columns are narrower and shorter**, and they pull away from the character when there is room on either side rather than always overlapping it by a fixed amount.
- **The settings panel no longer runs off the bottom of the screen** when the character is standing near it: the panel now opens upwards when there is more room above, caps its height and scrolls.
- **Buttons inside the character's floating panels work.** Pressing one used to start a drag of the character and swallow the click, because the guard that recognises those panels ran on click but not on mouse-down — and the radial menu and model list were not marked as panels at all.

---

## [0.4.0] — 2026-09-14

### Added

- **A 3D character stands beside your work and tells you when something breaks.** Load any `.vrm` model from your machine and it appears as a small figure next to the terminal — it follows your cursor with its eyes and head, blinks, breathes, shifts its weight, and reacts when you click it. When a monitoring threshold trips, replication falls behind or a URL check fails, it changes expression, holds a worried posture for a few seconds and says what happened in a speech bubble above its head. The app **never downloads a model on its own and keeps no copy** — it remembers the path to your file, shows the author and licence the model itself declares, and tells you plainly when a file has moved rather than failing at the moment you click it.
- **No model of your own? Download one in a click.** A CC0 character by pixiv (Sendagaya Shino) can be fetched from inside the app, checksum-verified and ready to use. It is **not bundled into the installer** — 14 MB would ship to everyone including the majority who never turn the character on — and it is served from this project's own release rather than a third-party page, because upstream links rot and a domain you do not control is a domain that can serve you something else. A file that arrives with the wrong checksum is discarded and the reason said out loud.
- **It keeps working when the app is in the tray.** Minimise to the tray and an alert still reaches you: the character appears in the corner of your desktop, in a transparent frameless window that **does not steal focus** from whatever you are typing in, says what happened, and fades away after fifteen seconds — or stays as long as your cursor is on it. Click it and the app comes back.
- **Ask the AI assistant without leaving the character.** Press and hold the character to open a chat bubble over its head, backed by the same assistant the rest of the app uses. Say "open tunnels" or "mở cài đặt" and it opens that tool for you — matched by keyword rather than sent to the model, so it works before you have configured AI at all and cannot be talked into opening the wrong thing. Vietnamese with diacritics is matched properly, which JavaScript's own word boundaries silently fail to do.
- **Right-click for a radial menu**: expressions, outfits, a ring of your pinned Dashboard tools, model switching and settings, arranged around the character rather than in a list. Outfits are combinations of visible meshes that **you** save and name, because a VRM file carries no notion of an outfit — measured on real models, there is only a pile of separate meshes, machine-generated names, or everything merged into one.
- **It teaches you its own hidden gestures.** Every way of interacting with the character is invisible — press-and-hold, right-click, Shift-drag, Ctrl-scroll — so occasionally it mentions one in its own voice, only the ones you have not discovered yet, and goes quiet once you know them all.

### Changed

- **The AI column always shows all three tabs.** Assistant, Diagnose and Codex are present whether or not they are open, and clicking a closed one opens it — previously the tab bar appeared and disappeared depending on what was running, so you could not tell the other two existed. **✕** now closes the whole column; running Codex and diagnosis sessions keep going, as they always did.
- **The Diagnose and Assistant composers match Codex.** One rounded frame, an input that grows with what you type, the target host or question type on the left and a circular send button on the right. `Enter` sends, `Shift+Enter` starts a new line, and an IME composing Vietnamese is left alone.
- **Ctrl+R asks before it reloads.** Reloading closes every open terminal — SSH sessions, running commands, no undo. The app now asks first, and leaves `Ctrl+R` alone entirely while your cursor is in a terminal, where it belongs to the remote shell's reverse search. This also fixes `Ctrl+R` silently reloading the app, which came from Electron's default menu intercepting the key before the page ever saw it.

### Fixed

- **Models with many vertices made the app stutter.** Dragging or rotating a detailed character was unusably jerky, and it looked like the model's fault. It was not: the hit test used a ray cast against every triangle of the mesh, measured at **277 ms per call** on a 921k-vertex model — a quarter of a second of frozen UI on each mouse event. It now uses a bounding box built from the skeleton, at **under a millisecond for two hundred calls**.
- **The character's arms move like arms.** Resting pose, elbows and wrists are solved with inverse kinematics against a target beside the hip rather than by stacking rotations, so the whole chain adapts to each model's proportions instead of being tuned for one skeleton. Elbows drift continuously instead of locking in one spot, arms lead and trail as the body turns, and they sway with inertia when you rotate the character. Being tugged now moves the **whole** body — hips, knees and all — instead of bending at the waist while the feet stay nailed down.

---

## [0.3.0] — 2026-09-11

### Added

- **Codex works inside the app, paid for by your ChatGPT plan — no API key.** The app runs OpenAI's `codex app-server` as a child process and talks to it over JSON-RPC, the same interface the Codex CLI, the Codex desktop app and the VS Code extension all use. Sign-in is whatever `codex login` already put in `~/.codex/auth.json`: the app **never reads that file** and never passes `OPENAI_API_KEY` to the agent, so a key sitting in your environment cannot quietly start billing you per token. Pick a working folder, describe the job, and the agent reads and edits files and runs commands in that folder — its answers, the commands it runs and their output all stream into the panel as they happen. Opens as a column beside the terminal (the terminal narrows rather than being covered) with **⛶** to expand it into a full tab when a diff gets long.
- **Sign in, switch accounts, and see what is left of your quota — all in the app.** No terminal needed: **Sign in with ChatGPT** opens the browser and the app waits for the callback, with a device-code route for machines where no browser opens. Once signed in the panel shows the account email, the plan, and how much of the quota is used with the days until it resets. **Switch account** signs in over the top rather than signing out first, so a failed sign-in does not leave you with no account at all.
- **Several accounts side by side, through profiles.** Codex keeps exactly one account per config directory, so a second account means a second directory: profiles do that. The default profile shares `~/.codex` with the `codex` you run in a terminal — sign in once, both work. A separate profile gets its own sign-in, and as a side effect does not load the MCP servers from your system config either. Removing a profile deletes its stored credentials with it.
- **Earlier sessions, resumable.** Codex writes every session's transcript under `~/.codex/sessions`, so the history is already there — the panel lists it (first message, when, which model, which folder) and reopening one continues that conversation with everything the agent already knows. The app deliberately keeps no second copy of its own: two sources of truth for one thing drift apart, and Codex's copy is the one that can actually be resumed.
- **Pick the model and the reasoning depth from the chat box.** Both sit in the composer itself — a throwaway question can run `low` and a refactor `high`, which is a per-question choice, not something to bury in Settings. The list comes from the server rather than being hard-coded, because which models and which depths exist changes with the CLI version and with your plan.
- **The app updates Codex itself.** Codex's own `codex update` refuses to run when the CLI came from the Codex desktop app (*"Could not detect the Codex installation method"*), and an outdated CLI is not a small inconvenience — its model list goes stale until **every** model fails. The **⬇ Update Codex** button fetches the current release into the app's own folder via npm, verifies it actually runs, and uses it in preference to whatever is on PATH — without touching the `codex` you use in a terminal. The button appears right where a model error is reported, and a session that is open is reopened on the new binary, because updating the file on disk does not change an already-running process.
- **Errors say what to do, not just what happened.** Three failures that all look like raw JSON from the server now come with the fix: a model that needs a newer Codex, a model the server has retired, and a model that cannot be used with a ChatGPT plan at all. The original message stays underneath — folded away, not deleted.
- **Working folder is filled in for you.** `D:\InfraCompanion-Codex` (or `C:\` when there is no D: drive), created when you press Start rather than when the panel opens, so the app leaves nothing on your machine before you use the feature. The folder you used last always wins over the default.

### Changed

- **The AI column takes tabs.** Codex joins the assistant and the troubleshooter in one column (**✨ Assistant · 🩺 Diagnose · 🤖 Codex**) instead of opening a third one. The panel you are not looking at stays alive, so a half-typed question and a running agent are both still there when you switch back.
- **Enter sends.** In the Codex composer, `Enter` sends and `Shift+Enter` starts a new line, the way every chat box works — `Ctrl+Enter` still sends too. Pressing Enter while an IME is composing (typing Vietnamese with Telex, for instance) inserts the character instead of sending a half-finished sentence.
- **The composer is one rounded box.** Input, model picker and send button share a single frame with a circular **↑** to send, rather than three stacked blocks and a wide button in the middle — in a 400px column the old label spent half a row on what the Enter key already does.

---

## [0.2.26] — 2026-09-10

### Changed

- **Both AI panels share one column with tabs, instead of opening a second column each.** Each docked column is 400px by default, so having the assistant and the troubleshooter open at once ate 800px and left the terminal a sliver — while both of them exist precisely so you can *watch the output while you ask*, which is the first thing that sliver takes away. They now sit in the same column, picked with a tab strip (**✨ Assistant** · **🩺 Diagnose**), and opening either one from the menu, the palette or `Ctrl+I` brings its tab to the front rather than appearing to do nothing because the column was already open on the other tab. The panel you are not looking at **stays alive** — a half-typed question and a diagnostic run waiting for approval are both still there when you switch back — and with only one of them open there is no tab strip at all, just the header as before. The tab strip also carries that panel's own buttons (**⛶ ⚙ ✕**), because a separate row holding three buttons is a row of a 400px column spent on nothing.
- **The chat box is pinned to the bottom of the panel.** The question box used to sit *above* the answer inside one scrolling area, so every long answer pushed it further out of sight and asking a follow-up meant scrolling back up to find where to type. Answers now flow in the scrolling part and the box stays put at the bottom, the way a chat window works. New content scrolls into view on its own **only when you are already at the bottom** — if you have scrolled up to read the output of step 2, step 4 finishing no longer yanks the view away from you.
- **The troubleshooter's *Approve & run* button no longer drifts down the page.** It used to live at the end of the step list, so each completed step pushed it further away and every approval in a long session started with a scroll. The pending command and its **Approve & run** / **Skip** buttons are now in the pinned bottom area, with the command repeated next to the buttons on purpose — it is about to run on a real machine, so it should be readable exactly where you click, not a scroll away. The step in the list above says it is waiting for approval below.
- **⛶ *Open in tab* is an icon in the AI panels.** Next to `⚙` and `✕` in a column this narrow, the bordered *⊞ Open in tab* button took the space two tab labels needed. It keeps its label everywhere else — in the wide tool modals there is no shortage of room, and an unlabelled icon there would just be a guess.

---

## [0.2.25] — 2026-09-09

### Added

- **Command history per host, searchable with `Ctrl+Shift+R`.** Every command that finishes is recorded — what you ran, on which machine, how long it took, and its exit code — and stays searchable months later, so *"how did I do that on app-02 back then?"* has an answer even when the server's own `.bash_history` was wiped, rotated, or never written because the session ended in a disconnect. The search ranks a match at the start of the command above one in the middle, a command from the machine you are standing on above the same command elsewhere, and recent above old; repeats of one command collapse into a single row that says how many times it ran and on how many machines, so twenty `nginx -t` do not push out everything else. Picking a row **inserts the command into the terminal without running it** — you read it, then press Enter yourself, which also means the dangerous-command guard still gets its say instead of being bypassed. `Ctrl+R` is left alone and still reaches the remote shell's own reverse search. Needs shell integration (the OSC 133 snippet from 0.2.24) since that is what marks where one command ends and the next begins.
- **Passwords typed on a command line are redacted before the command is stored.** `mysqldump -pSECRET`, `curl -u user:SECRET`, `--token …`, `--password=…`, `PASSWORD=`-style environment prefixes, and an `Authorization: Bearer …` header typed into `curl -H` keep their shape but lose their value — including when the value is quoted (`-p"a b"`), which is exactly how a strong password gets typed, so the history stays readable as history without becoming a password file — and `-p` on everything else (`cp -pr`, `mkdir -p`, `docker run -p80:80`, `find -print`) is deliberately left untouched, because redacting those would gut the very lines you go looking for. The same redacted text is what goes into the long-command notification, since the notification store is an unencrypted database outside the vault — redacting for one and not the other would make the vault encryption pointless. The command text itself is encrypted with the vault DEK on top of that; the metadata stays in plain columns so filtering and ranking never need to decrypt the whole table, and a row that was redacted is flagged as such so the warning survives any later change to the placeholder text.
- **The command search has a button, not just a shortcut.** It now sits in the `⋯` tools menu, on the Dashboard tool grid, in *All features* and in the Workbench Tools panel as **🔎 Command history**, alongside Snippets and Tunnels where it belongs — `Ctrl+Shift+R` still toggles it. A feature reachable only by a keyboard shortcut is one that people who did not read the release notes never discover.
- **Turning shell integration on is now one button, in the place you find out you need it.** The empty command-history search used to say *"history needs shell integration — paste the OSC 133 snippet from Settings into ~/.bashrc"*: true, but it named no snippet and sent you off to look for it, then to SSH into each machine yourself. It now shows the snippet right there with three ways to use it — **Install on the open host** appends it to `~/.bashrc` over the terminal you already have open (pressing it twice does not duplicate anything, and it says so), **Copy** for pasting by hand or into Ansible/cloud-init to roll it out fleet-wide, and **Show the snippet** to read the eleven lines before trusting them. The note underneath says the part that trips people up: installing into `~/.bashrc` takes effect from the *next* session, so paste it directly if you want it in the session you are in.
- **The history stays on this machine.** It is deliberately **not** part of vault sync: the sync merge picks the newer of two versions of one record, which means nothing for an append-only log, and syncing it would grow every snapshot by every command ever typed. Settings → Terminal has *Export to file* / *Import from file* for moving it deliberately, and the export tells you the file is plain readable text so it does not end up in a shared folder. The same section turns recording off and clears what is stored, with a confirmation because that cannot be undone.

- **The AI assistant is a docked column now, not a window that blocks everything.** It used to open as a modal with a backdrop, so asking it anything meant the terminal behind it was unreachable — while the actual loop is *ask, run, paste the error back, ask again*, and with a backdrop that loop became "close the assistant, run it, reopen, retype the question". It now sits in a column on the right, the way an editor docks its assistant panel: the column **takes real space so the terminal narrows to make room instead of being covered**, which matters because half of asking about infrastructure is reading the output. Drag its left edge to resize (280–720px, remembered), `Ctrl+I` toggles it, and it works in all three layout themes. Inserting a command no longer closes it either, since the next question usually follows the first result; the row above the button says out loud which machine the command will go into, and a suggested command wraps onto a second line rather than being cut off mid-pipe — you are about to run it on a real server. Opening Snippets or Settings mid-question no longer throws the question away, because the assistant is no longer stored in the single "which modal is open" slot. Provider and API-key settings stay a real modal — that is a fill-in-once form with a password field, and blocking the screen there is correct.

- **Either AI panel expands into a full tab.** The docked column is right for the back-and-forth, but not for a twelve-line backup script or a table — so **⊞** on the header opens the same assistant as a tab, with the question you were typing carried over since it is the same component, not a second copy. Inserting a command from the tab switches you to the terminal that received it, because otherwise you would be looking at a toast and an AI screen with no sign anything happened.
- **AI troubleshooting moves out of a blocking window too.** It runs *many* steps, each waiting for you to approve a read-only command, so a backdrop meant that for the whole session you could not look at anything — including the terminal of the machine being diagnosed. It is now a docked column like the assistant, with **⊞** for a tab when step output gets long. Closing it does not end the session: the pill still reports *waiting for your approval*, and the results of earlier steps survive.
### Fixed

- **Console logs are readable again on Windows.** Running `pnpm dev` printed lines like `d┤ng OAuth client tß╗¬` instead of the intended text, because PowerShell 5.1 decodes a child process's stdout using the ANSI code page rather than UTF-8 — the app was writing correct UTF-8 all along. Every log line from the main process is now plain ASCII English, so it survives any shell, any code page, and can be pasted into a bug report as-is. The app's own interface stays in your language; this only affects the technical log.

- **Tool icons are all distinct now.** Several tools shared an icon or, worse, used different characters that render as the same small shape — `⏰` on both schedulers, `🔄` on Sync and folder sync, magnifying glasses on Compare and Command history, and trays on Import and Export. At 16px those are indistinguishable, which is where the confusion actually happens. Eight icons changed, chosen to differ in shape and colour rather than just in code point, and the same tool now shows the same icon in the tools menu, on its tab and in its tab header — fifteen places where a tab was still drawing the old icon are fixed too.
- **Workbench: the host list can be scrolled again.** With more hosts than fit the panel, the ones at the bottom were simply unreachable — the list had no height to scroll inside, so it overflowed the panel instead of scrolling. The host column now keeps its search row and its bottom buttons pinned and scrolls the list between them, as it always did in the Infra theme.
- **Workbench: the bottom panel is findable.** Monitoring, Log and Tunnels live in a panel that starts closed, and the only way in was an unlabelled `⬒` icon at the foot of the activity bar — so unless you already knew the panel existed, you had no reason to look for it. The status bar now carries a **⬒ Panel** button in this theme, and `Ctrl+J` (with the bottom panel) finally appears in the keyboard shortcut list, which is where people go when they cannot find the way in.

---

## [0.2.24] — 2026-09-08

### Added

- **Scheduled jobs.** Run a command, a snippet, or a fleet inventory collection on a cron schedule from inside the app, without touching any server's crontab. Five-field cron or `@daily`/`@hourly`/`@weekly`/`@monthly`, with presets and a live *next run* preview; pick the hosts, a per-run timeout, and when to count the run as failed (any host, all hosts, or never). Each run is kept with per-host exit code, duration and output (head and tail, capped), the last 50 runs per job are browsable from the row, and a failure is recorded in Notifications so a nightly backup check that stops passing is not something you find out about a month later. The schedule lives outside the vault so the scheduler knows it the moment the app starts, but running needs the vault open — a run that meets a locked vault is recorded as **skipped with the reason**, never silently dropped. Pairs with close-to-tray from 0.2.22: the app keeps running with the window closed, which is what makes a schedule worth having.
- **Fleet security check.** One read-only command per host, scored into a to-do list: does sshd still accept passwords or let root log in, which listening ports are reachable from outside rather than loopback, how many failed logins are in the auth log, is fail2ban present, are there `NOPASSWD` sudo rules, accounts with empty passwords or a second UID 0, keys in root's `authorized_keys`, is a firewall active, is SELinux enforcing, is a reboot pending. Each host gets a score out of 100 and its findings sorted worst first, each finding carries a **How to** button that opens the matching runbook. The app changes nothing — no `sudo`, nothing installed — and results are **never written to disk**: they are a snapshot of "which machine is exposing what", exactly the thing that should not be sitting in a file.
- **Shell integration (OSC 133) and long-command notifications.** With a small snippet added to the host's `.bashrc` (Settings copies it for you), the terminal learns where each command starts and ends and what it exited with: the pane shows the last command's status and how long it took, and a command that ran longer than 20 seconds notifies you when it finishes **if you are looking elsewhere** — a different tab, or the window unfocused — so a long `composer install` or `mysqldump` tells you it is done instead of you checking back. Interactive programs (an editor, `top`, a pager) never notify. Both the marks and the notification can be turned off in Settings.
- **Folder diff and auto-upload.** Pair a folder on this machine with a folder on a host: the diff table compares modified time and size to say which side is newer, which files exist on only one side, and which have the same timestamp but a different size (shown as a conflict rather than guessed at). **Push changes** uploads the local-newer and local-only files in one go; **Watch** uploads a file as soon as you save it, creating remote directories as needed and reusing one SFTP session instead of reconnecting per file. Deliberately one way, machine → host: a file that is newer on the server usually means somebody edited it there directly, so it is flagged, not overwritten. A deleted local file is never deleted on the host. An ignore list (`.git`, `node_modules`, `vendor`, `.env`, `*.log`… editable per pair) keeps local-only files out, and paths that would escape the remote root are refused.

### Fixed

- **Runbooks: *Send* said "no connected terminal" even with an SSH tab open.** It only looked at the tab you were *currently* on — and when a runbook is opened as a tab, that tab is the runbook itself, so the check could never succeed. *Send* now falls back to the terminal tab you were on most recently. Deliberately "most recently used" rather than "any terminal it can find": sending an `iptables` line to the wrong machine is a real accident, so the target has to be where you were actually working, and with no connected session anywhere it still refuses instead of guessing. The same fix applies to the AI troubleshooter, which pre-selects the host you are working on and had the same blind spot when opened as a tab.

---

## [0.2.23] — 2026-09-07

### Added

- **Notification centre.** Every alert the app raises — Monitoring thresholds, replication lag, the uptime watcher going down or coming back, a tunnel falling into error, a URL check failing — is now **recorded** in one place instead of only flashing as a toast. 🔔 in the status bar shows the unread count; the *Notifications* tool (menu, palette, or as a tab) lists them grouped by day with a filter per source, *Unread only*, ✓ to acknowledge one and *Mark all read*. Events are kept 30 days in `events.db` next to the vault, unencrypted (they say "app-01 stopped responding at 10:02", not secrets).
- **Event markers on the metrics charts.** Add a marker — "Deploy v2.3", "nginx restarted" — from the notification centre or straight from a host's metrics history, for one host or the whole fleet. Markers appear as dashed vertical lines on every chart (history modal, the inline card chart in the dock), alongside the host's own alerts and recoveries, so a CPU spike can be matched to what happened just before it. Hover a line to read it; markers are kept 180 days.
- **URL checks (synthetic HTTP monitoring).** The uptime watcher only knows whether a TCP port opens; a web fleet behind a load balancer fails with a 502, a blank page or an expiring certificate while the port stays open. The new 🌐 *URL checks* tool probes URLs on a schedule from this machine, even while the vault is locked: HTTP status against an accepted set (`200-399`, `2xx`, `200,301`…), an optional keyword the page must contain, latency, and the TLS certificate's days left (under 14 counts as failing). **Pin IP** connects to a specific backend while Host and SNI still follow the URL, so each machine behind the load balancer can be checked with the certificate still verified. Alerts fire only after N consecutive failures (toast, OS notification and the Monitoring webhook), are recorded in Notifications, appear on the Dashboard's *Needs attention* strip, and clear with a recovery event. Each check shows 24h uptime, average latency, last error and a latency chart; results are kept 30 days.
- **Tail one log across many hosts.** *Watch a log* now takes several machines at once: tick them, one path, and the lines merge in arrival order with a colour-coded `[machine]` prefix per host, status chips per session, and the filter applied to the line content rather than the prefix. Built for "which app server is throwing the 500s" on a fleet behind a load balancer.
- **Import from PuTTY, MobaXterm, WinSCP and Termius.** Hosts → `⋯` → *Import from PuTTY / MobaXterm / WinSCP / Termius…* reads a PuTTY `.reg` export (or, on Windows, PuTTY's sessions **straight from the Registry**), a MobaXterm `.mxtsessions` file, `WinSCP.ini`, or a Termius CSV export (any CSV with a hostname column works). A preview lists what was found, grouped by the original folders; tick what you want and import. Duplicates already in the vault (same address, port and user) are skipped, passwords are never read from the other client, and keys only show their path so you can import them yourself.
- **Runbooks.** A built-in operations cookbook for the jobs you do every few months and research from scratch each time: whitelist or block an IP (iptables-services, firewalld, ufw, nftables, fail2ban — each as its own tab), add a cron job, restrict a path to a few IPs in nginx or Apache (with the load-balancer real-IP caveat), add an nginx or Apache virtual host, issue and renew Let's Encrypt certificates, harden SSH without locking yourself out, add a sudo user with a key, find what fills the disk, systemd basics, MySQL database and user plus dump and restore, nginx access-log analysis, swap, listening ports, time and NTP, Docker basics, and a five-minute security check. Every step carries its command with **Copy** and **Send to the current terminal**; variables like `{{ip}}` and `{{port}}` are filled once at the top and flow into every command; steps that can drop your SSH session or destroy data are flagged and ask for confirmation before copying or sending; each runbook opens with the warnings to read first. **Your own runbooks**: write them in a simple text format (`## step`, `$ command`, notes, `!!` for danger), or *Copy to edit* a built-in one and adapt it to your infrastructure; they are stored in the vault's meta table and shown when the vault is unlocked. 📖 in the `⋯` menu and the palette. Built-in content is in Vietnamese for now.
- **Fleet inventory.** A light asset register: one read-only command per host collects OS, kernel, architecture, CPU count, RAM, root disk usage, uptime, IPv4 addresses, listening ports, virtualisation, whether a reboot is pending, and the versions of PHP, nginx, Apache, MySQL/MariaDB, Node, Docker and Python. Results land in a wide table you can search across every column ("php 7.4", "ubuntu 20", ":3306", "reboot"), cells that changed since the previous collection are highlighted with the old value on hover, the last 20 snapshots per host are kept, and the table exports to CSV. Up to 4 hosts are collected in parallel; the command runs through the login script like every other diagnostic and uses no `$()`, `sudo` or heredocs.

### Changed

- The Dashboard's *Needs attention* strip now also lists URL checks that are currently alerting.
- The uptime watcher passes host labels to the main process so its down/up events read as host names rather than addresses.

---

## [0.2.22] — 2026-09-06

### Added

- **Close to the system tray.** Closing the main window now **hides** it instead of quitting: tunnels, monitoring and the uptime watcher keep running, and your terminal tabs are exactly where you left them when you come back. A **tray icon** shows how many tunnels are up in its tooltip; a left-click reopens the window and a right-click opens a menu that lists **every tunnel with a checkbox to start or stop it** without opening the app, plus *Quit*. The first time the window is hidden a notification says so, so nobody thinks the app has crashed. Settings → **Application** turns the behaviour off (✕ quits as before). If a hidden window needs your answer — a new host key, a password — it comes back on its own instead of the question timing out in silence.
- **Tunnels that start themselves.** Every tunnel row gains a ⚡ button next to the ★ pin: click it and that tunnel **starts automatically when the app opens** — right after the vault unlocks, including the remembered auto-unlock. A lit ⚡ means it is on; the same switch also sits in the tunnel editor. Together with the tray this is "the DB tunnels are simply always there". (The flag has lived in the vault since the first tunnel release; nothing read it until now.)
- **Workbench bottom panel.** The third theme gets the docked panel from its proposal: `Ctrl+J`, ⬒ on the activity bar or the palette opens a panel **under the terminal** with three tabs — 📊 **Monitoring** (the same cards as the floating dock, laid out in a grid), 🪵 **Log** (*Watch a log*) and 🔀 **Tunnels** (the full table with Start / Edit / Delete). Drag its top edge to resize (120–600 px); height, tab and open state are remembered. In this theme starting Monitoring opens the panel instead of the floating dock at the top right; the other two themes keep the dock. All three tabs stay mounted, so a running tail or a half-filled tunnel form survives switching tabs.

### Changed

- The Workbench preview thumbnail in Settings now shows the bottom panel.

---

## [0.2.21] — 2026-09-06

### Changed

- **The Navigator theme starts at Hosts.** Dashboard is **off by default** in the Navigator menu (turn it back on in *Menu layout*, below), so the theme opens on Hosts; the 🏠 button disappears from the tab bar in this theme, since every menu entry already brings you back to the main area, and the *Startup page* setting reads *Home page* there. *Infra default* and *Workbench* keep their Dashboard and their 🏠. If an earlier version remembered you on Dashboard, the app now opens on Hosts instead of a page that is not on the menu; the same goes for any entry you have hidden.
- **The Navigator menu is yours to arrange**, the way the sidebar blocks of the Infra theme already were. A ⚙ at the top of the menu opens *Menu layout*: tick which entries show and **drag to reorder** — Dashboard, SFTP, Tunnels, Snippets, SSH Keys, Workspaces, History and Tools can each be shown or hidden; Hosts stays on because it is the home page, but it can be moved. A hidden entry is still reachable from the Command Palette. *Reset to default layout* restores the original order. Stored per machine, separately from the Infra sidebar's configuration.
- **Two columns for the list pages.** Tunnels, Snippets, SSH Keys, Workspaces and History lay their rows out in **two columns** when the area they sit in is wide enough (about 770 px), and fall back to one column in a narrower window or in the Workbench side panel. This follows the list wherever it is embedded, so a Tunnels tool tab in the Infra theme gets the same treatment.

---

## [0.2.20] — 2026-09-06

### Added

- **A third theme: Workbench** (Settings → Appearance → Theme), the VS Code arrangement. A **48px activity bar** on the far left picks what the **side panel** beside it shows — Hosts (the full host column: search, quick connect, favorites, folding groups, blocks), Tunnels, Snippets and Workspaces (start / run / open right on the row, with a *Manage…* button for the full editor), SSH Keys, History and Tools — while the **main area is always your terminal tabs**. Neither existing theme lets you look up a tunnel or a snippet while a terminal stays on screen: Infra makes the column grow, Navigator sends you home. Click the lit icon again (or `Ctrl+Shift+H`) to close the panel and keep the bar; **drag the panel's edge** to resize it, and the width is remembered. 🏠 goes home and 📁 opens the SFTP page as a tab, since those are work areas rather than lists; every panel is also a palette command. The docked bottom panel from the proposal (Monitoring / Log under the terminal) is not in this release.

---

## [0.2.19] — 2026-09-05

### Added

- **SFTP is a feature of its own.** Until now SFTP only existed as a button on a host row that opened a tab for that host. It is now an entry in its own right — **📁 SFTP in the Navigator menu**, between Hosts and Tunnels; in the Infra theme through the `⋯` menu, the Dashboard grid, *All features* or the palette, where it opens as a tab. The page opens with **your local files on the left** and a *Connect to host* card on the right; **Select host** lists your SSH hosts by group (favorites first, with a search box — Enter picks the only match), and the chosen host's files appear on the right **in place**. *Change host* and *Disconnect* sit in the header; the connection survives moving to other menu entries and coming back, and the page and the tab share one session rather than opening two. Only SSH hosts are offered, since SFTP rides on SSH. The SFTP button on a host row still opens a dedicated tab, and both paths now share one set of pane, arrow and transfer-queue components.

### Changed

- The tool catalogue can now hold tools that open as a **tab** rather than a dialog; the `⋯` menu, the Dashboard grid and *All features* go through one opener, so a tool's usage is counted the same way whichever door it came in by.

---

## [0.2.18] — 2026-09-05

### Added

- **Two themes for the whole window: *Infra default* and *Navigator*** (Settings → Appearance → **Theme**). The Dark/Light switch is still there, renamed **Color mode**, because the two are independent — either theme in either color. **Infra default** is the layout you have today: the left column lists hosts by group and unfolds them in place, and the Dashboard is home. **Navigator** is the Termius-style arrangement: the left column becomes a **menu** — 🏠 Dashboard · 🖥 Hosts · 🔀 Tunnels · 📝 Snippets · 🔑 SSH Keys · 🪟 Workspaces · 🕒 History · ⊞ Tools, with Settings and Help pinned at the bottom — and **nothing unfolds inside the column**: pick an entry and its content opens in the **main area**, where the Dashboard used to be, while your terminal tabs keep working on top exactly as before (🏠 and the palette's *Dashboard* command still take you to the Dashboard). The menu shows a count next to Hosts, Tunnels, Snippets, Keys and Workspaces, and a green dot on Tunnels while one is running; every entry is also a Command Palette command. `«` (or `Ctrl+Shift+H`) narrows the menu to icons only instead of hiding it, since each entry is an icon you can still hit. Two preview thumbnails in Settings show what each theme looks like before you switch. Switching touches no data and is stored per machine; a theme JSON exported from the Custom palette now carries the layout too, and importing one without it leaves your layout alone.
- **The Hosts page** (Navigator → Hosts) is the host book laid out in the main area: **★ Favorites** first, then your **groups as folder cards** — colour band, host count, `x/y up` from the uptime watcher, default user, a PRODUCTION badge, and the same `⋯` menu as the sidebar for *open the whole group / edit / delete* — then **every host in one flat list**, sorted by name, each row carrying its group's colour and name, so the machine you can't place in a folder is still one scroll away. Click a folder to step inside: a breadcrumb back to Hosts, the group's header with *open all N panes*, *+ Host* (with that group pre-selected) and `⋯`, and every host as a wide row — status dot, label, `user@host:port`, a badge for VNC / RDP / Telnet / Serial and for jump hops, and on hover the same actions as the sidebar row (favorite, notes, split, SFTP, duplicate, edit). **Typing in the search box flattens everything** into one list grouped by group name, so a match is never hidden inside a folder, and `user@host[:port]` still offers quick connect. *+ Host*, *+ Group* and an import/export menu (ssh_config, cloud import, export) live in the page header, and a fresh vault gets an empty state with both ways in. A host whose group no longer exists is listed under *Ungrouped* instead of disappearing.
- **History page** (Navigator → History): every recent connection the vault remembers (up to 50), showing the host's name when it was a saved host and an explicit *quick connect — not saved as a host* note when it wasn't; click a row to reconnect.
- **Tunnels, Snippets, SSH Keys and Workspaces open as pages** in the Navigator theme, reusing the exact dialogs you already know in embedded form — there is no second copy of any of them to drift out of sync.

### Changed

- The Dark/Light setting is now labelled **Color mode**; **Theme** now means the layout.
- Filtering and grouping hosts moved into one shared pure function used by both the sidebar and the Hosts page; as a side effect, a host that points at a deleted group now lands in *Ungrouped* in the sidebar too, rather than vanishing from the column.

---

## [0.2.17] — 2026-09-05

### Added

- **The sidebar is a set of blocks you arrange yourself.** The left column was a fixed order — Favorites, then host groups, then Recent — which suits you only if that happens to be how you work. Now it is a list of **blocks** you can switch off and drag into any order, through the **⚙ button** next to the search box: **★ Favorites · 🗂 Host groups · 🔀 Tunnels · 📝 Snippets · 🗂 Workspaces · 🕒 Recent**. Three of those are new here, and each does its most common job **without leaving the column**: a tunnel starts and stops on its row, a snippet opens the run dialog (which still asks which panes to target — running a snippet on the wrong pane is a real accident, so that step stays), and a workspace reopens its whole tab set. Blocks that are on but empty say so rather than rendering as blank space. **The defaults are exactly the old layout** and the three new blocks start switched off, so nothing changes for anyone who never opens the panel. Settings are per-machine.
- **Groups collapse, so the list stops growing without limit.** Every group used to be expanded at once: four groups of five or six hosts already ran off the bottom of the screen, and more hosts only made it longer. Groups now fold, remember it across restarts, and a folded group shows its **host count** — the one thing that still says what is inside. **Searching expands everything** regardless, because finding a host and then hiding it inside a folded group would defeat the search exactly when it matters. A **collapse/expand-all** button sits next to the search box once you have three or more groups.
- **Each group header now has a single `⋯` menu** holding *open the whole group*, *edit* and *delete*, instead of three hover icons crowding the host count. Delete is set apart by a divider and turns red on hover — it is the only entry there that loses data (the confirmation dialog is unchanged).
- **The `⋯` tools menu is grouped and searchable.** It was a flat list a dozen entries long that covered half the host list when opened, mixing tools with contact-book actions. It now has a **search box** (typing searches the **whole** catalogue, not just the daily shortlist), entries **grouped by area** using the same categories as the *All features* tab, *Create group* and *Import ssh_config* moved into a **Manage hosts** section of their own, and *All features / Settings / Help* pinned to the bottom where they don't scroll away.
- **The Dashboard tool grid is one row that arranges itself.** It was two fixed rows in catalogue order, so everyone saw the same tiles whether or not they had ever opened them. Tiles are now ordered by **how much you actually use each tool**, scored with a 30-day half-life so a burst of use months ago no longer holds a tile forever while this week's habit never catches up. Usage is counted wherever a tool opens — the menu, the palette, a tab — not only on the grid, so a tool with no tile can still earn one. An **Arrange** button opens a panel to **pin** tools that should always keep a tile, drag them into order, and see each tool's usage count next to it, with tools that no longer fit the row dimmed rather than silently missing. Pins and counts stay on this machine.

### Changed

- **Recent connections lists only what isn't already above it.** Opening a saved host also wrote a line there, so the bottom of the sidebar was repeating the host list and pushing the real one off screen. It now shows only **quick-connect targets that were never saved as a host** — the one thing with no other way in — and four rows instead of eight.

---

## [0.2.16] — 2026-09-04

### Added

- **Two more sync channels: WebDAV and S3.** The channel system from v0.2.15 gets its next two backends, and they slot in beside the folder and Google Drive channels — enable any mix, each with its own passphrase and status card. **WebDAV** talks to Nextcloud, Seafile, Synology, or a plain Nginx `dav_module` — point it at a folder URL, give it a username and password, done. **S3** speaks Signature V4 with no SDK attached, so it works with anything S3-shaped: AWS itself, MinIO on your LAN, Cloudflare R2, Backblaze B2 — and the key only needs `GetObject` + `PutObject` + `ListBucket` on one bucket. Server credentials are stored encrypted in the vault and only after a connection has actually succeeded; the blob stays end-to-end encrypted with a passphrase of at least 12 characters, so the server operator — including AWS — sees only noise. All the anti-overwrite guards apply to both: a renamed blob or a half-synced store stops the write instead of clobbering every other machine. A 403 from S3 is explained rather than dumped, because S3's 403 famously means three different things (wrong key, missing permission, or *file not found* when the key can't list the bucket).
- **Cloud import now covers AWS EC2, Google Cloud and Azure** (*Cloud import*, the tool formerly labeled DigitalOcean). One dialog, four providers, one flow: pick the provider, add a read-only account, fetch, tick, import — every machine lands as a host with its public IP first, private IP as fallback, and its origin (instance id, region/zone, size, tags) recorded in the host's notes. Accounts are only kept **after a fetch with them has succeeded**, so mistyped credentials never become saved accounts; everything sensitive lives encrypted in the vault and never reaches the UI process. Each provider asks for the least it can: **AWS** wants an IAM key with exactly `ec2:DescribeInstances`; **GCP** takes a service-account JSON key with the *Compute Viewer* role (paste the file, the app builds the signed JWT itself); **Azure** takes an app registration with the *Reader* role — and since Azure keeps IP addresses as separate resources, the app joins VMs, network interfaces and public IPs across three read-only calls so you don't have to. Machines whose address already has a host stay locked out of selection, same as always: re-importing never duplicates the fleet.

---

## [0.2.15] — 2026-09-04

### Added

- **Sign in with Google and sync through Drive** (*Sync → Google Drive*). Until now the folder backend needed a desktop sync client (Drive for Desktop, Syncthing…) already running on every machine; now the app talks to the Drive API directly. Sign in once per machine — the system browser opens, you approve, done; the app holds a refresh token encrypted in the vault and never shows the token to the UI layer. A new machine needs exactly two things: the Google sign-in and the sync passphrase. **Signing in never replaces the passphrase** — the blob is encrypted end-to-end on your machine before upload, so neither Google nor a stolen Google account can read it; losing the account loses one unreadable file, not the fleet. The permission asked for is `drive.file`, which by Google's own rules only reaches **files this app created** — it cannot see, list or touch anything else in the Drive; the one file it makes (`infra-companion-vault.blob`) is visible in My Drive, so the borrowed-machine trick still works: download it from drive.google.com and use *Import from file*. All the anti-overwrite guards from the folder backend apply unchanged — a renamed duplicate or a half-synced Drive stops the write instead of clobbering every other machine. Because this blob lives on a cloud drive, its passphrase minimum is **12 characters** (the folder backend keeps 8). If the connection dies — token revoked, or expired while the OAuth app is still in testing — the Sync screen says so and offers the sign-in button right there, instead of failing quietly in a background cycle. What we deliberately did not build: any server of ours (the app talks straight to Google), any scope broader than `drive.file`, and any way to skip the passphrase.
- **Sync channels run side by side.** Folder sync and Google Drive sync are no longer either-or — trying Drive used to mean turning your folder sync off first. Each is now a **channel** with its own passphrase, salt and status card: enable one, the other, or both (a NAS folder for the LAN, Drive as the off-site copy), sync or turn off each without touching the other. A sync round pulls, merges and pushes every enabled channel in turn, so machines converge no matter which channel each one uses — and a channel that fails says so on its own card instead of silencing the rest. An existing single-channel setup migrates silently, sync key and all. While a Google account is connected, the **status bar shows ☁️ with its email** — one glance answers "which account is this machine syncing through", and clicking it opens Sync.

### Fixed

- **Checking for updates minutes after a release goes out no longer dumps a stack trace.** GitHub points "latest release" at the new version the moment CI creates it, while the update files are still uploading; a check in that window got a 404 wrapped in a full page of HTTP headers. It now says what is actually happening — *the release's update files haven't finished uploading, try again in a few minutes*.

---

## [0.2.14] — 2026-09-04

### Changed

- **DigitalOcean import now holds any number of accounts.** v0.2.13 stored exactly one token, which quietly assumed everyone has exactly one DigitalOcean account — pasting a second token replaced the first. There is now an **account picker**: each token is saved under a name you choose (*Company A*, *personal*), encrypted in the vault as before, and fetching reads whichever account is selected — switch the account, fetch again, import the other fleet. The token you had already saved appears as an account named *DigitalOcean*, migrated silently on first read, nothing to redo. A new token is still only saved after a fetch with it has actually succeeded, so a mistyped token can't become a saved account — and deleting an account deletes its token with it.
- **The Dashboard puts host groups right under the tools.** The group cards — the part of the page you actually click to start working — sat below the stat tiles and the favorites, which are things you read, not things you use. And the tool grid is now **exactly two rows**, ending in an **⊞ All** tile that opens the *All features* tab: the tool list only ever grows, and the choice was between every tile getting narrower, the grid slowly eating the page, or a cut-off with the full catalogue one click away.
- **The group card's two group-wide actions swapped places.** The `⊞ N` chip in the corner now does the group's main job — open all N hosts as panes in one tab — and the footer line reads **View all hosts**. The full list then opens **in place of the cards** with a **← Back** button, not as a popup: a popup covered the whole Dashboard just to answer "what's in this group", and closing it threw away where you were. The inline list stays put while you open several machines in a row. The **SFTP** button on each row now visibly reacts on hover — it used to take the exact same hover colour as the row underneath it, so pointing at it changed nothing on screen and it read as a label, even though clicking it (SFTP) and clicking the row (SSH) do different things.
- **Downloading an update now shows up where you started it.** In *Help → Check for updates*, the download button turned into nothing — progress only appeared in the banner at the top of the window, and the install step lived there too. The button itself now shows the download percentage and becomes **Restart & install** the moment the download completes.
- **The collapsed sidebar keeps a ⚙ Settings button at the bottom.** Collapsing the sidebar removed every entry point that lived in its footer; Settings is the one you notice missing.

---

## [0.2.13] — 2026-09-04

### Added

- **Import hosts from DigitalOcean** (*All features → Import from DigitalOcean*) — the first slice of cloud import. Paste an API token (**read scope is enough**, and the app only ever calls one read endpoint — there is no code path that creates, changes or deletes anything on DigitalOcean), fetch the droplet list, tick what you want, and each droplet becomes a host: public IP first, private IP as the fallback for VPC-only machines, and where it came from — droplet id, region, image, tags — recorded in the host's notes so six months later the host still says what it is. Droplets whose address already has a host in the vault are **locked out of selection**, so running the import again after adding three new droplets creates three hosts, not a second copy of the fleet; the same guard applies within a single run. Imported hosts land in a group of your choice (the default *DigitalOcean* group is reused across runs, not duplicated), with the SSH user and key left inheritable from the group if you don't set them. The token is stored **encrypted in the vault** like the AI API key — it never crosses into the UI process, which only ever learns *whether* a token is saved — and it is only saved after a fetch has actually succeeded, so a mistyped token can't overwrite a working one. Errors come back as what happened (*token rejected*, *timed out*, *not the DigitalOcean API — a proxy in between?*) rather than a generic failure.

### Changed

- **Rotate SSH keys got its own icon (♻️).** It shared 🔄 with Sync, and on the Dashboard grid the icon is how you find a tool.

---

## [0.2.12] — 2026-08-31

### Fixed

- **Opening the cron or disk dialog no longer hammers the server.** Both re-read over SSH in a tight loop for as long as the dialog was open — the translation function is rebuilt on every render, it was listed as an effect dependency, so every result triggered another fetch. On screen it looked like flickering; on the machine it was a continuous stream of `crontab -l` or `du`/`df`. Anyone on v0.2.11 should update.
- **The cron, disk and log dialogs no longer pick a machine for you.** They defaulted to the first host in the list, and the disk one *connected and scanned it immediately* — an SSH session to a machine you never chose, which on a production box is not a small thing. All three now open on *— Pick a machine —* and do nothing until you choose.
- **Settings and Help appeared twice in the `⋯` menu.**
- **Scanning for updates timed out on RHEL-family machines.** `dnf check-update` re-downloads repository metadata whenever the cache has expired, so a scan that was supposed to read a local cache went to the network instead and blew past the timeout on a machine with several repos. It now runs with `-C` (cache-only) — which is what the screen already claimed it did — and the listing step gets a much longer budget, because even reading a large cache is not instant.
- **The update scan no longer pre-ticks every machine in the fleet.** It starts with nothing selected, and *Select all* is one button away. Ticking everything by default meant one absent-minded click opened an SSH session to every host on the list.
- **RHEL-family machines reported "0 security updates" when they had plenty.** Debian and Ubuntu put the word in the repository name (`jammy-security`), so that is what the scan read. On RHEL, Rocky, Alma and CentOS the repository is just `baseos` or `appstream` and the security information lives in separate `updateinfo` metadata — so a machine with 435 pending packages, some of them `openssl` and `kernel`, came back clean on the one number people actually look at. It now asks `updateinfo list --security` as a second, cache-only step and marks the packages it names. Wrong in the direction of reassurance is the worst way for a patch screen to be wrong.
- **The scheduled-jobs screen said a machine had no crontab while it was busily running jobs.** The command was right but it only ever looked in one of the three places cron actually lives: the logged-in user's own crontab. The jobs were root's and the system's. It now has a **scope selector** — *logged-in user* (`crontab -l`), *`sudo crontab -l`* (root's, without logging in as root; it uses `sudo -n` so a machine that wants a password says so instead of hanging on a prompt there is no terminal to answer), and *system* (`/etc/crontab` + `/etc/cron.d/*`) — and a **Read** button, because with two choices to make, fetching after the first one just spends an SSH round trip to answer a question you hadn't finished asking. The system files use a **six-field format** with a USER column between the schedule and the command, so those are parsed and displayed separately — otherwise the command reads as `deploy /usr/local/cron/backup.sh`, which is wrong in a way that is easy to miss because the schedule beside it still looks right. System scope is read-only: it spans several files, and editing those through one text box is too easy to get wrong. The six-field format isn't assumed from the scope either — a root crontab written in system format is common, so the format is **detected from the content** and shown as a checkbox you can override, because a single line cannot settle it: `0 5 * * * sh /x.sh` and `0 5 * * * deploy /x.sh` are the same shape.

### Changed

- **The new tools open in a tab, not just a blocking popup.** Watch a log, scheduled jobs, rotate SSH keys, what is filling the disk, what needs patching, and trusted fingerprints all have the **⊞** button in their header that moves them into a tab — the same thing Monitoring, Tunnels, Processes and Services have had. It matters most for exactly these: a fleet-wide patch scan takes minutes, a key rotation walks machines one at a time, and following a log is *meant* to happen while you work on something else. As a popup, all of them held the whole app hostage until you closed them. Moving to a tab restarts the tool, so a log you are already following is best opened as a tab from the start. Also, the tab router now checks the list of tool-tab kinds instead of a hand-written chain of comparisons — miss a tool in that chain and its tab silently opens as a terminal instead.
- **Every dialog now has a close (×) button.** None of them did. That was survivable while every dialog also closed on a backdrop click, but the ones that deliberately don't — long forms, the security prompts, anything you'd hate to lose a half-typed value in — were left with `Esc` as the only way out, which is not a way out if you don't know it. One button in the shared dialog frame, so all of them got it at once.
- **The `⋯` menu is a shortlist again, and there's a new All features tab.** The menu had grown past twenty entries: a dropdown that long is a dropdown nobody reads, and it only ever grows. It now holds the handful of things used daily, and ends with **All features…**, which opens a tab listing every tool grouped by area with a one-line description of what it does and a search box. New tools go there, not into the menu — Local dev moved out with them. Under the hood the menu, the Dashboard tool grid and the new tab now read from **one catalogue**; adding a tool used to mean remembering two separate lists, which is how they drifted apart in the first place.
- **The disk explorer now says what to do, not just what is big.** It answered *what is taking up space* — `log`, 23.4 GB, 95.5% of `/var` — and then left you to work out the rest yourself. Above the list there is now a verdict: which filesystem this directory is on, how full it is and how much is left, what share of the used space this directory accounts for, and **one sentence on what to do next**, with a button that does it. Four situations get four different answers, because they call for different actions: **one subdirectory dominates** → go into it (and *everything else together is rounding error*, which is the part that stops you reading the other nine rows); **the space is in files sitting directly in this directory** → going deeper will never find it, since `du -d 1` only counts directories, and one enormous `catalina.out` is a common way for a disk to fill; **nothing dominates** → it is spread out, say so rather than implying there is a culprit; **this branch is tiny next to what the filesystem has used** → you are digging in the wrong place, here is the way back up. The filesystem is matched by longest mount point and **at a path boundary**, so `/bootstrap` isn't reported as living on `/boot`, and a directory under `/var/lib/docker` is measured against that mount rather than `/`. With no `df` output the verdict says only what it actually knows instead of inventing an urgency level.
- **The patch scan now tells you the situation instead of listing package names.** A machine with 435 pending updates produced 435 package names, and the screen answered none of the questions you scan for. It now opens with the fleet in one line — how many machines were scanned, how many need patching, how many are up to date — followed by the two things that decide what you do next: how many machines have **security patches** waiting, and how many will need a **reboot** before the new version actually runs (a kernel or glibc update that isn't followed by a restart leaves the machine running the old build, so it is patched on paper and not in fact). Each machine then gets a sentence rather than a list, plus counts by area — kernel, system core, web/PHP, databases, runtimes, other — with kernel and core tinted so they're found before they're read. The package names are still all there, security ones separated out and listed first, behind a **Show N package names** toggle that is closed by default.
- The Dashboard tool grid drops to three rows past 24 tools instead of squeezing everything into two — with the list only getting longer, two rows meant every new tool made every tile narrower.
- **The log viewer suggests the usual paths.** A dropdown of where nginx, Apache, Tomcat, PHP-FPM, MySQL/MariaDB, PostgreSQL, Redis, mail and the system logs normally live, so you don't have to remember them. It lists **both** distro conventions for the same software — `/var/log/apache2/error.log` and `/var/log/httpd/error_log`, `syslog` and `messages` — because the app has no idea which distro is on the other end, and guessing wrong just sends you back to typing. The field stays free-form.

---

## [0.2.11] — 2026-08-30

### Added

- **Watch a log without giving up a terminal tab** (`⋯` → *Watch a log*). Pick a host and a path and the lines arrive in a panel you can filter (plain text or `/regex/`), invert to push noise out of the way, and highlight in place — while your terminals stay free for actual work. Until now `tail -f` cost you a whole tab that then did nothing else. It runs **`tail -F`**, not `-f`: logrotate renames the file out from under you at midnight, and `-f` follows the old inode and goes silent forever while still looking alive. It keeps the last 5000 lines — this is a window, not an archive — and follow-the-bottom turns itself off the moment you scroll up, so reading something doesn't yank you back down. Behind it is the app's first general **streaming exec channel**; the same plumbing is what a "tell me when the long command finishes" feature would need.
- **Read and edit a machine's scheduled jobs** (`⋯` → *Scheduled jobs*). Shows each cron line with its schedule in words — *every 5 minutes*, *daily at 03:00* — and the raw expression for anything too complex to describe honestly, because a wrong guess about when a job runs is worse than no guess. Editing is the crontab text itself rather than a per-row form: real crontabs carry comments and environment variables (`MAILTO`, `PATH`) that do real work, and rebuilding the file from only the parts a form understands is how you delete someone else's line. Saving replaces the whole crontab, so it always asks first — and says so louder when the host is in a group you marked **PRODUCTION**.
- **Rotate an SSH key across many machines** (`⋯` → *Rotate SSH keys*). Pick the new key, optionally the old one to retire, tick the hosts. Per machine it pushes the new key, **logs in with it**, and only then removes the old one. The invariant that makes this safe to run at all: if the new key cannot log in, the old key is kept — no exceptions, on every failure path. It runs one machine at a time so you can stop the moment something looks wrong, and the old key is removed by rewriting `authorized_keys` from a filtered copy rather than a `sed` expression, because that file decides who gets into the machine.

---

## [0.2.10] — 2026-08-30

### Added

- **Find what's filling a disk, without opening a terminal** (`⋯` → *What is filling the disk*). Picks a host, shows every filesystem with how full it is and how much is left, then lets you walk down the tree one level at a time — each directory as a row with a bar sized to its share of the level. "Disk full" is the most common server emergency and answering it has always meant SSHing in and reading `du` output by eye. It goes **one level per step** (`du -d 1`) rather than scanning the whole tree, because on a production box scanning `/` takes minutes and most of the result is never read, and it **never crosses into another filesystem** — without that, `du /` wanders into `/proc`, `/sys` and network mounts and returns a number that answers no question you asked. Directories you can't read are skipped rather than failing the scan, and the screen says so, since the parent total will then exceed the rows beneath it.
- **See which machines need patching, across the fleet** (`⋯` → *What needs patching*). Tick the hosts, scan once, and get a row per machine: how many packages are waiting, how many of those are security updates, and the package names. Machines with security updates sort to the top. Asking this today means SSHing into each box in turn, which for a couple of dozen hosts means nobody asks. It reads `apt` / `dnf` / `yum` / `apk` — detected per host — and is **read-only on purpose**: it does not run `apt update` first, because that needs root and writes to the machine, turning a diagnostic into a change (results are therefore as fresh as each machine's own last cache refresh, and the screen says so). There is deliberately **no button to install anything**: patching is something you want to be present for, and a "patch the whole fleet" button only has to be misclicked once.

### Changed

- **Vault schema v18 drops the last remnants of the removed VPN feature** — a dead `vpn_profiles` table and the `hosts.vpn_profile_id` column that referenced it. Nothing has used them for many versions. The v7 migration that created them is left untouched, as it must be; the cleanup is a new migration at the end of the list.

---

## [0.2.9] — 2026-08-29

### Added

- **The dangerous-command guard now knows *where* the command is about to run.** It only ever matched patterns, so the confirmation for `rm -rf …` looked identical whether it was going to one scratch box or five production database servers — and the most-used path in this app is *open a group as N panes and turn Broadcast on*, which turns one keystroke into N machines. A group can now be marked **PRODUCTION** (inherited by every group under it, like the default user or key). The confirmation says how many machines will receive the command and names the production ones among them, and when a production machine is in scope it asks you to **retype that machine's name** rather than accepting a single click. Nothing changes for a group you haven't marked.
- **Push a public key to a host, from one button.** A host that logs in with a password now has *Push public key to host* next to its password field: pick a key from the vault, and the app appends it to `~/.ssh/authorized_keys` and then **logs in with that key to prove it worked** before reporting success — with the wrong permissions on `~/.ssh`, sshd ignores the key silently, so "pushed successfully" without that check is a claim that is very easy to believe and often wrong. It skips the write if the key is already there (comparing the key itself, not the comment, so pushing from a second machine doesn't duplicate the line), and only offers to switch the host over to key auth *after* the test login passes.
- **A list of the SSH fingerprints you've trusted** (`⋯` → *Trusted fingerprints*). The app has always remembered a host's key on first connect and warned when it changed, but there was no way to see what you had trusted or to remove an entry. After rebuilding a server, the only option was to click past a red warning every single time — and a warning you dismiss by reflex has stopped working. Forgetting an entry makes the next connection ask again as if the host were new, and the removal syncs to your other machines instead of leaving them warning forever.
- **A "Needs attention" strip at the top of the Dashboard**, listing hosts that aren't responding, tunnels that failed, and replicas with a critical diagnosis. It appears **only when something is actually wrong** — a panel that is always present is a panel you stop reading. Hosts with no check result yet are not counted as down, and it stays quiet entirely while the watcher is off, because silence there means "no data", not "all clear".

### Changed

- **A host-group card on the Dashboard is no longer one big button.** It did exactly one thing — open every host in the group as split panes — so reaching a single machine in a group meant going to the sidebar instead, and the row of anonymous status dots could tell you *a* machine was down without telling you *which*. The card now has three separate targets. **Each host is its own chip** carrying its own status dot, and clicking one connects to just that host. **The group name** (or the `⊞ N` count) opens the group's **full host list** — every host with its `user@host:port` and status, SSH or SFTP one at a time, and *open all N panes* at the bottom — which is the only place a group with more machines than fit on the card was ever visible. **The footer keeps the original behaviour**, unchanged: open the whole group as panes in one tab. Cards show up to six host chips before folding the rest into a `+N` that opens the same list, and the footer line is now anchored to the bottom of the card so the cards in a row line up instead of each ending wherever its content happened to stop.

---

## [0.2.8] — 2026-08-28

### Added

- **Read back a password you saved.** The host editor gets a *Show saved password* link next to the password field, and each key with a passphrase gets one in the Keys list. Until now the vault only took secrets in — you could store a password and never see it again, which is an odd position for a client whose pitch is that it doesn't lock your data away, and it left no way to paste that password into a database client or a web panel. **Your master password is required again every time, even while the vault is unlocked**: with *remember* turned on the vault never auto-locks and unlocks itself on startup, so without that step anyone who sits down at a running app could read every credential you own. Five wrong attempts pause it for a minute. The value is masked until you ask, hides itself again after twenty seconds, and never enters the app's shared state. There is also a **Copy directly** button that takes the secret from the vault to the clipboard without putting it on screen at all — better while sharing a screen — and the clipboard clears itself after thirty seconds, including if you quit the app first.
- **Export your hosts to a file you can actually read** — `⋯` → *Export hosts…*, as `ssh_config`, CSV, or JSON. Until now the only way data left the app was the encrypted sync blob, which nothing but this app can open: data went in and never came out, which is a strange position for a client whose whole pitch is that it doesn't lock you into a cloud. The ssh_config it writes works with plain `ssh` in any terminal — group inheritance is resolved first, so a host doesn't lose the user, key, or jump chain it inherits, and `ProxyJump` is rebuilt from the jump chain with real aliases. **The file deliberately carries no secrets**: no passwords, no key material, no notes (the app's own guide tells you to keep app passwords there), no environment variables. It is a flat file — anyone who can open it reads all of it — and the dialog says exactly what is and isn't in it, so nobody mistakes it for a backup. Keys live encrypted in the vault rather than as files on disk, so `IdentityFile` is written **commented out** with the key's name next to it: guessing a path would produce a config that looks right and fails at connect time.
- **Move the vault by file — no sync client, no shared folder.** The Sync dialog gains a *Transfer by file* section: **Export to file…** writes the same encrypted blob anywhere you point it, **Import from file…** reads one back and merges it. It exists for the case the folder backend can't serve: you're sitting at a machine that isn't yours, with nothing but a browser. Download the blob from your cloud drive's web page, import it, work. The two directions are deliberately not symmetric — import only pulls data *in*; sending changes back means exporting and uploading the file yourself, and the dialog says so, because a silent one-way sync is how work disappears.
- **Auto-sync on a timer, and a final push when you quit.** Once sync is on, a dropdown picks the interval — off / 5 / 15 / 30 / 60 minutes, default 15. Until now sync ran only when someone clicked the button, and the merge is Last-Write-Wins: edit on two machines, forget to click, and the older edit is dropped without a word. Quitting pushes once more before the vault locks, because an interval alone still leaves a gap — make a change, close the app, and it sits on one machine until something else overwrites it. A round runs only while the vault is unlocked, and it deliberately does *not* count as activity for the auto-lock timer, so leaving it on won't hold the vault open; the quit push shares the same few-second grace window the local dev stack uses, so a hung network folder can't keep the app from closing. When a round actually pulls something in, the lists reload and a toast says how much — a background sync that changes the data underneath a stale window is worse than no sync at all.

### Fixed

- **Sync no longer overwrites the shared folder when it simply can't see the blob.** `infra-companion-vault.blob` missing was read as "first time here, nothing to merge" and the app wrote its own copy over the top. That reading is wrong in the two ways it actually happens in practice: the file is *there* under a name the app doesn't match — `infra-companion-vault (1).blob`, the name a browser gives a duplicate download — or the cloud client hasn't finished downloading it yet. Either way the write replaced every other machine's data with this one's, silently and irreversibly. The app now looks at what else is in the folder, remembers whether this machine has ever read a real blob from it, and stops with an explanation naming the file it found instead of writing. Overriding is a separate, explicit button.
- **An empty vault no longer creates a blob at all.** Nothing to sync plus nothing on the other side used to still write an empty blob — accomplishing nothing except being in position to overwrite the real data arriving a moment later.

---

## [0.2.7] — 2026-08-20

### Added

- **Create the SSH key right where the host form asks for one.** The key dropdown in *Add host* now ends with *+ Add a new key…* — pick it and a small panel opens in place: either generate a fresh ed25519 pair or import an existing private key (OpenSSH / PEM / PuTTY .ppk, passphrase supported), and the new key is selected for the host the moment it exists. Until now the form could only turn you away with *"create one under Keys"* — and closing a half-filled host form to go make a key is exactly how people ended up without one.
- **Pin a tunnel to the top of the list.** A tunnel list past ten entries is a scanning exercise every time, and the two or three you start daily are buried in it. Each row now has a ☆ next to Start — pinned tunnels rise to the top, marked with a gold stripe on the left edge, and the rest keep their A→Z order below. The order is the same everywhere the tunnels appear: the Tunnels panel (modal or tab), the Dashboard list and the detached always-on-top window, and pinning in the main window reorders the detached window immediately. Pins are per-machine, like host favourites.

### Changed

- **The ★ Favorites section in the sidebar looks like its own block now** — a soft gold tint and border around the whole section instead of a heading that renders exactly like every other group's. It sits at the top of the list, and now it also reads as the thing you put there on purpose.

---

## [0.2.6] — 2026-08-13

### Added

- **A help centre** (`F1`, the version line in the status bar, the ⓘ button next to `⋯`, or `⋯` → ❓ Help). Until now the app said nothing about itself: the version was a line of dead text in the status bar, there was no way to ask whether a newer build existed, and nothing to hand someone when reporting a problem. Four tabs, one per question you actually arrive with.
  - **About** — version, build date and commit, the Electron / Chromium / Node versions underneath, your OS and architecture, the **publisher**, and links to the source, the project page, the user guide and the licence. The publisher comes from the same field the installer uses for its own *Company name*, so the app and Windows can't end up naming two different people.
  - **Check for updates now answers, in words, every time.** The button existed nowhere and the machinery behind it was silent by design: `electron-updater` fires an event when there *is* a new version and says nothing at all when there isn't, so a check that found nothing was indistinguishable from a check that broke. It now reports one of four things — *version X is available* (with a **Download** button, progress shown in the usual banner), *you're on the latest one*, *couldn't check, here is the error*, or *this is a dev build, there is no update metadata to compare against*.
  - **Shortcuts** — the cheat sheet that used to live only on the Dashboard, now reachable from anywhere including inside a terminal (`Ctrl+/` opens straight to it). The four terminal shortcuts are rendered **from your current settings** rather than printed as constants, so the table stops lying the moment you rebind one. Both screens read the same list, so there is one copy to keep true instead of two.
  - **What's new** — the changelog entry for the exact build you are running, embedded at build time so it needs no network, with a link to the full changelog.
  - **Troubleshooting** — one click each to the app data folder, the session log folder and the recordings folder, a link to Issues, and **Copy system information** formatted to paste into a bug report. That text carries the app and OS versions and **nothing about your hosts** — no addresses, no usernames, no host names. Session logs are the opposite: they hold verbatim what your terminal displayed, and the screen says so, because that is the file people attach without rereading.

### Changed

- **The Dashboard shortcut list shows your real terminal shortcuts.** It used to print `Ctrl+Shift+C / V` and `Ctrl+F` as fixed text even after you had rebound them in Settings.
- **The update banner picks up a download started elsewhere.** Starting the download from the help centre left the banner sitting on its own "Download" button while the file came down behind it; it now switches to the progress bar wherever the download was triggered from.
- **The copyright line in the installer is fixed text instead of whatever year the build machine thinks it is.** Left unset, electron-builder stamps the *current* year at build time, so a rebuild in January would quietly relabel the same release.

---

## [0.2.5] — 2026-08-11

### Added

- **Drift checks are kept now, not thrown away** (`⋯` → 🔁 Replication master/slave → **History**). Repairing drifted data is a job that spans days — find the tables today, patch the rows tomorrow, check again the day after — and until now each **Quick scan** wiped the previous result off the screen, taking with it the only thing that answers *"is there less drift than last time, and which tables are still wrong?"*. Every quick scan, exact count and CHECKSUM run is saved automatically; nothing to press.
  - A row per run: date and time, which kind of run it was, `master → slave`, and the totals — *3 tables · 1 column · 2 variables*, or *2/5 tables differ* for an exact count. Open it and you get the full list of differences as it stood at that moment, laid out exactly like the Data drift tab so two runs can be read against each other without re-learning the screen. **All clusters** puts every cluster in one list.
  - Cluster, slave and master names are **copied into the record** as it is written, so renaming a cluster later doesn't rewrite history — and **deleting a cluster leaves its history alone**, because that history is what you use to confirm the repair worked.
  - **Deleting is yours to do**: ✕ on a single row, or **Delete all**, which follows the *All clusters* tick — one cluster or the lot. The 200 most recent runs are kept and older ones drop off by themselves, so the file can't grow without limit while you scan repeatedly during an incident.
  - Only the **differences** are stored, never the tables that matched — a database with three thousand identical tables would otherwise write three thousand useless rows on every scan. When a result is long enough to be truncated, the record says so outright rather than letting a shortened list read as the whole picture; the summary counts stay the real totals.
  - Details are encrypted in the vault like everything else, since the database and table names of a production server are not public information. The summary line stays readable while the vault is locked; opening a record's details needs it unlocked, and says so.
- **Drag a pane to move it too, once you're split.** Grab a pane's **title bar** and drop it on another pane — the two **swap places**. You can drop anywhere on the target, its whole area lights up, so you're not aiming at a 20-pixel strip. Only those two panes move: inserting instead of swapping would shove every pane after it along one slot, which in a grid of running terminals means the whole screen rearranges to move one thing. In **Main left / Main top** this doubles as *promote to main* — drop a side pane onto the big one. Only the title bar is draggable, so selecting text inside a terminal still works exactly as before, and the **⋮** menu (move left/right, set as main) is unchanged.
- **Drag a tab to move it.** The tab bar was fixed in the order things happened to be opened, which stops matching how you're working about ten minutes in. Now you drag a tab along the bar and drop it where you want, with an accent line showing exactly where it will land: the left half of a tab means *before it*, the right half *after it*, and the empty space past the last tab means *to the end*. Dragging near either edge scrolls the bar, so a target that's currently off-screen is still reachable. Dropping only reorders — it doesn't switch tabs, and nothing is reconnected: every session keeps running untouched.
- **Tool names under the Dashboard icons.** The two rows of tool icons added in 0.2.4 were icons only, with the name in a tooltip you had to hover to see. Each tile now carries a short name underneath — the same labels as the `⋯` menu, shortened where the menu name was too long for a tile (*AI troubleshooter* → *Diagnose*, *Compare config* → *Compare*). The tooltip still gives the full name.

---

## [0.2.4] — 2026-08-06

### Added

- **Pick the terminal font from a list instead of typing a CSS name** (Settings → Terminal → **Font**). The old field was a raw `font-family` string, which meant you had to already know the exact family name and got no feedback when you got it wrong. Now it's a dropdown of the fonts **actually present on this machine**, read from your operating system's font folders — the app opens each font file and reads its real family name out of the file, because filenames don't tell you (`segoeui.ttf` is "Segoe UI", `CascadiaMono-Regular.ttf` is "Cascadia Mono"). A **↻** button re-scans, for when you install a font while the app is open.
  - **A live sample** under the dropdown shows `ilI1 O0 {}[]() <=> --> │├─┤` and a shell prompt in the font you're considering, so you can judge the characters that actually matter in a terminal without closing Settings.
  - **It tells you when your font isn't really being used.** A `font-family` that names a font you don't have silently falls back to something else — the app now says so outright: *"this machine doesn't have X → the terminal is rendering with a substitute"*. It also warns when the chosen font **is not monospace**, which otherwise shows up as mysteriously misaligned columns and broken box-drawing.
- **Add a font you downloaded, without installing it into the OS** (**+ Add a font file**). Pick a `.ttf` / `.otf` / `.ttc` / `.woff` / `.woff2` and the app copies it into its own data folder and registers it for the terminal — useful on a machine where you can't install fonts, or when you just don't want a one-off font in your system list. Up to 8 fonts, 2 MB each. The family name is read from the file and stays editable in case the guess is off; files are validated by their **magic bytes**, not their extension, so a renamed non-font is rejected instead of written into the app's data folder.
  - Typing a full CSS stack by hand is still available behind **Type a CSS stack**, for anyone who wants several fallbacks in a specific order.
- **Every tool is now one click away on the Dashboard** — two rows of icons across the top, spread evenly over the full width. The `⋯` menu had grown to twenty entries: a list you had to open, read and scan every time. The icons come from the same labels as the menu, so the two can't drift apart, and hovering one names it. The **uptime watcher** tile stays lit while it's running, since that one is a toggle rather than a panel. The menu keeps every entry: it's still the way in while you're on a terminal tab with no Dashboard in sight.
- **The Dashboard is much wider, and the space is actually used** (it was capped at a narrow column while the feature list kept growing). Favourites go up to five across, the monitoring history charts up to four, and the counters stretch the full width. The four lists at the bottom — recent connections, workspaces, tunnels, keyboard shortcuts — each keep the full width but **split into two columns inside one box**, so a ten-row list is five rows tall instead of ten with half the page blank. They fold back to a single column on a narrow window.
- **Quick connect moved up next to *+ New terminal***, in the header row. Both do the same job — open a session — so they belong in the same place, and it's the first thing your eye lands on rather than a field further down the page. Type `user@host[:port]`, press Enter; a confirmation drops down under the box when what you typed looks like a target.
- **Host groups are cards now, not tiny chips.** A chip only had room for a name and a number, which isn't enough to decide whether to open a group. Each card carries a **full-height band in the group's colour**, a `⊞ N` count chip, **one dot per host** (green up, red down, grey while unknown), the group's default SSH user if it has one, the first few host names, and a footer that says what clicking actually does — *open N panes in one tab*. Deliberately a different shape from the single-host cards under ★ Favorites: those open one tab, these open the whole group, and at a glance you can now tell which is which.
  - The up/down dots and the `x/y up` ratio only appear once the **📡 uptime watcher** has actually checked those hosts. A group with no results yet shows grey dots and no ratio, rather than claiming `0/5` is down.

### Changed

- Three menu icons are now distinct, because the Dashboard shows icons **without labels** and duplicates were impossible to tell apart: **Processes** is 📋 (was ⚙, same as Settings), **Snippets** is 📝 (was ⚡, same as Bulk Execution), and **SSH Keys** gained 🔑. Same features, same places.

---

## [0.2.3] — 2026-08-06

### Added

- **Choose your mouse cursor** (Settings → Terminal → **Mouse cursor**). Nineteen to pick from, in two groups: six of your operating system's own (hand, crosshair, cell, I-beam, grab) and thirteen drawn by the app — white, black and accent-colored arrows, a ring, a dot, an 8-bit pixel arrow, and for the fun of it a sword, a heart, a pine tree, a rocket, a pencil, a lightning bolt and a cat's paw. It applies to the whole app including the terminal, while text fields keep their own I-beam.
  - **Each cursor is a pair, not one picture**: a normal state and a **hover state** for when you're over something clickable. Pick the sword and you don't get a browser hand on every button — you get the sword, scaled up a touch with an accent-colored glow behind it. Both states come from the same drawing, so they can never drift apart, and the glow follows your accent color. The OS cursors get the conventional pairing instead (grab becomes grabbing, the rest become the hand). A **try-out strip** under the picker shows all three states — normal, clickable, text field — side by side so you can judge a cursor without hunting around the app for something to hover.
  - Every app-drawn cursor is outlined twice — a soft dark halo under a thin white rim — so it stays legible on the black terminal, on light panels, and on a busy background image alike. A single outline always vanishes against whatever background shares its color.
  - **Or add one you downloaded** — PNG, GIF, WebP, SVG, CUR or ICO, as many as twelve of them, each with an optional second image for its hover state (the dashed slot next to the thumbnail). Three things are worth knowing before you go shopping for cursors, because none of them announce themselves: Windows **`.ani` files cannot work** in any browser engine, so animated cursor packs are out and the app says so instead of silently doing nothing; an animated GIF keeps only its first frame; and Chromium **ignores any cursor image larger than 128×128 without raising an error**, so anything bigger is scaled down on import rather than left to quietly fail. Each cursor has an **X / Y hotspot** — which pixel is the actual pointing tip — so a ring or crosshair can be centred instead of clicking from its corner; the hover image shares that hotspot, so pick one the same size.
  - The app ships none of the well-known cursor themes on purpose: they come with their own licences. Download the one you want and add it.

### Fixed

- **Garbled text after switching between terminal tabs.** Come back to a tab you had left a few times and the text could turn into mangled shapes — fragments of the wrong letters — until you dragged a selection over it, at which point it snapped back to normal. The GPU renderer keeps only the *coordinates* of each character inside a glyph atlas on the graphics card; a tab that isn't showing is hidden outright, and the browser is free to throw that atlas away while it is. Returning to the tab usually changed neither the width nor the height, so nothing was redrawn and the stale coordinates kept pointing into an atlas that no longer held what they expected. Selecting text worked because it forced those lines to be drawn again. The tab now rebuilds its glyphs whenever it comes back into view — including panes that are visible but not focused in a split. The same repaint runs when the display scale changes, so dragging the window to a monitor at a different scaling no longer corrupts the text either.

---

## [0.2.2] — 2026-08-05

### Added

- **Master ↔ slave replication monitoring, with the fix in hand** (`⋯` → 🔁 **Replication master/slave**, Command Palette, or its own tab). The question this answers is the one you actually ask at 2 a.m.: *is the slave behind, by how much, why, and what do I type now?*
  - **One master, all its slaves, one screen.** A cluster is declared once — master plus however many slaves you have — and each cycle reads the master **once**, then compares every slave against that single snapshot. Lighter on the master than one connection per slave, and it means the differences *between* slaves are meaningful: they were all measured against the same binlog position. Each slave keeps its own connection, its own diagnosis and its own alert state, so one broken slave neither blocks nor silences the others.
  - **It measures drift three ways, because `Seconds_Behind_Master` lies.** That number reports 0 while the IO thread is dead (the slave has applied everything it managed to fetch — which is nothing), and reports hours on a deliberately delayed replica where that is entirely normal. So the panel also shows the **binlog byte gap in both directions** — how far the IO thread is behind the master, and how far the SQL thread is behind what it already fetched — and subtracts any configured `MASTER_DELAY` before deciding anything is wrong. When the two sides are on different binlog files it reports *"3 binlog files behind"* rather than inventing a byte count it cannot know.
  - **Every problem comes with a runbook you can copy.** 15 diagnosis rules, each with read-only checks first and fixes second, with the real values already filled in: error 1236 knows which binlog file went missing and says plainly that `START SLAVE` will not help; error 1062 pulls the table name out of the error message and builds the `SELECT` for both sides so you can compare the row *before* deciding; a corrupt relay log gets a `CHANGE MASTER TO` with your actual `Exec_Master_Log_Pos` already in it. Commands that can lose data are labelled and ask for confirmation before they even reach your clipboard — and the app never runs any of them itself.
  - **Two ways to reach the database, whichever your network allows.** It prefers a direct MySQL connection tunnelled through the host's existing SSH jump chain, and falls back to running `mysql` over SSH when port 3306 is closed. By default it uses the credentials already on the server (`~/.my.cnf` or unix_socket auth for your SSH user), so the app never touches a database password; if you do give it one, it's encrypted in the vault and reaches the server only through a temporary 0600 `.cnf` file — never on a command line where `ps` would show it.
  - **A different MySQL account per machine, if that's how yours are set up.** The cluster keeps one default user and password, and the master plus every slave can override it individually (⚙ on the row) — override just the user, just the password, or both; anything left blank still falls back to the cluster default. The ⚙ lights up wherever an endpoint has its own, so you can see which ones differ without opening them.
  - **Or point it at one of your saved tunnels** — pick a tunnel instead of a host for either end. This is the case where MySQL isn't on the SSH host at all but on another machine inside the network (`10.20.30.40:3306`), reachable only through the tunnel. The app starts that tunnel if it isn't running and connects to its local end, so it reuses the exact route the tunnel already worked out — including the one that has to go through `nc` on the innermost machine, which a plain `direct-tcpip` from the gate gets wrong. Tunnel mode needs a MySQL user and password (the connection starts on your machine, so the server's own credentials don't apply) and says so in the form.
  - **Background alerting that survives the vault locking.** Turn on *Watch in background* per cluster and you get toast, OS notification and webhook (Slack / Google Chat / Discord / Telegram) when replication breaks, when a slave starts accepting writes, or when lag crosses your threshold — with the same hysteresis the resource monitoring uses, so a value hovering at the threshold doesn't flap. Thresholds are set per cluster but each slave breaches and recovers on its own; alerts are labelled `<cluster> · <slave>` and the webhook payload carries the slave as its own field. Connections stay open, so alerts keep firing after the vault auto-locks at 15 minutes.
  - **Data drift, not just replication status** (the *Data drift* tab). Replication can say `Yes/Yes/0s` while the data has quietly diverged — someone wrote to the slave, an old `sql_slave_skip_counter` left a hole, or `binlog_format=STATEMENT` made `NOW()` disagree. A quick scan compares the table list, columns, indexes and the configuration variables that matter (`server_id`, `read_only`, `binlog_format`, binlog retention…), marking as *expected* the ones that are supposed to differ. Row counts there are InnoDB **estimates** and labelled as such; to conclude anything you tick the suspicious tables and run an exact `COUNT(*)` or `CHECKSUM TABLE`. Runs against one slave at a time — pick which when the cluster has several. If replication filters are in play, out-of-scope tables are dimmed: a difference there is intentional.
  - **Cheap enough to leave running.** A cycle is nothing but in-memory metadata reads: `SHOW MASTER STATUS` once for the whole cluster, `SHOW SLAVE STATUS` per slave, and a direct `SELECT @@global.read_only` — about 32 statements a minute for a master plus three slaves at the 15-second default. The expensive `SHOW GLOBAL VARIABLES` is read on connect and then only every 5 minutes, because `server_id` and `binlog_format` don't change between polls; `read_only` is kept on the fast path anyway, since a slave that starts accepting writes needs to be caught in seconds. Connections are held open (one per endpoint), and a slave measured through the CLI path shows an amber badge — that route spawns a `mysql` process per cycle, so the driver is worth preferring when the port or a tunnel is available.
  - Works with MariaDB and MySQL, including **MySQL 8.4 where `SHOW SLAVE STATUS` no longer exists**; the app detects the version and uses the right statement. Reading status needs `REPLICATION CLIENT` — the app says so up front instead of failing with a confusing permission error.

### Changed

- The breach / dead-band / recover state machine behind threshold alerts moved into a shared module, so resource monitoring and replication alerting cannot drift apart in how they decide something is wrong. Behaviour for existing monitoring alerts is unchanged.

---

## [0.2.1] — 2026-08-01

> **If you are on macOS or Linux, take this release instead of 0.2.0.** The 0.2.0 tag only produced a Windows installer: the macOS and Linux build jobs stopped at the test step because of the first item under *Fixed*, so no `.dmg` / `.AppImage` was published for it. Nothing about the Windows 0.2.0 build was affected.

### Added

- **Open the long-running tools in a tab instead of a popup** — **AI troubleshooter**, **Tunnels**, **Processes** and **Services** each have an **⊞ Open in tab** button in their popup header (and a Command Palette entry). A popup is modal: while the AI works through a diagnosis step by step, or you watch a tunnel come up, the rest of the app is blocked. In a tab you can keep working, switch away and come back — the session keeps running, because the tab and the popup are the *same* component reading the same state.
- **Tunnels in their own always-on-top window** (⧉ **Detach** in the Tunnels header, or the Command Palette) — the same idea as the detached monitoring window: a small window that stays on top and lets you see and start/stop tunnels while your DB client or browser covers the app. It shares the app's live tunnel events, so it needs no second connection of its own.
- **Tunnels are sorted by name (A→Z)** everywhere they appear — the list, the tab, the detached window and the Dashboard. Sorting is natural and case-insensitive, so `db2` comes before `db10` and `DB2` before `db11`. Previously they came back in creation order, which tells you nothing once you have a dozen of them.
- **Edit a local site — custom domain, site kind, docroot, PHP version** (✎ on any site row). Until now everything about a site was decided once, when you added it, and nothing could be corrected afterwards:
  - **Any domain you want**, not just the generated `<slug>.localhost` — `myshop.test`, `blog.local`, or a real domain. The app validates it (no spaces/newlines — those would break the nginx config), refuses a domain already used by another site or by its own database tools, and regenerates the vhost immediately. If the domain doesn't end in `.localhost` it also tells you right there that your machine won't resolve it on its own, and points at the two ways to fix that.
  - **Override the detected kind** (WordPress / PHP / static) or press **Re-detect**, which now also tells you *why* it guessed — e.g. *"Guessed WORDPRESS because of: wp-config.php"*. Detection runs on the folder contents and can legitimately be wrong (you pointed at a parent folder, or a stray `wp-*.php` sits in the repo), and a wrong guess used to be permanent.
  - `artisan` now wins over WordPress markers, so a **Laravel project that happens to contain a `wp-*.php` file is no longer labelled WordPress**, and its docroot is `public/`.
- **Serve sites without a port in the URL** — two independent ways, because port 80 isn't always available:
  - **Settings → Local dev → Use port 80** — sites become `http://my-site.localhost/`. Windows doesn't require admin rights for port 80, but it's often already held by IIS / *World Wide Web Publishing Service* / http.sys; when that happens the app **falls back to your port range and says so** in the warnings instead of failing to start.
  - **🎯 Open without a port** on any site row — opens a Chromium window whose DNS override maps the site's domain straight to `127.0.0.1:<real port>`. The URL has no port, **no hosts file entry is needed**, and it works with any custom domain even while something else owns port 80. (Same mechanism as *point a domain at a server*; it only applies to that browser window.)

### Fixed

- **The URL on a site row could point at a dead port** — it was stored when the site was added, so after changing the port range (or switching port 80 on) the link opened a port nothing was listening on. It now always reflects the port nginx is actually using.

- **Browser detection built Windows paths with the host platform's separator** — the *point a domain at a server* feature looks for Chrome/Edge/Brave/Vivaldi at their standard install paths, and joined those paths with the separator of whatever OS was running. On Windows that's correct; on macOS/Linux the same input produced `C:\Program Files/Google\Chrome\…` (a `/` spliced into the middle), so the detection unit tests failed there and took the release build with them. Those paths are Windows paths by definition, so they're now always joined the Windows way — identical output on every platform. No behaviour change for users, who run this on Windows.
- **Secret scanning no longer trips over a test fixture** — the WordPress `wp-config.php` rewrite test contains two invented database passwords so it can assert the generated file byte for byte. The generic-API-key rule flagged one of them as a leak and failed the scan; the file is now allowlisted by path in `.gitleaks.toml` (with the reasoning written next to it), the same way three PEM-header false positives already were.

---

## [0.2.0] — 2026-07-29

Two additions that take the app past "SSH client": it can now **run your PHP/WordPress sites locally** (no Laragon/XAMPP), and it can **point a domain at one specific server** so you can test a single machine in a load-balanced cluster.

### Added

- **Local dev stack — run local PHP / WordPress sites without Laragon or XAMPP** (Windows for now, **opt-in** under **Settings → Local dev**; nothing is written to disk until you enable it). The app downloads and supervises its own portable runtimes, so the installer stays the same size and you decide what lands on your machine:
  - **Runtimes it installs for you** — PHP 8.3 / 8.4 (NTS), Nginx 1.30, MariaDB 11.4 LTS, plus optional tools: **Adminer**, **phpMyAdmin**, **Composer**, **WP-CLI**, **Node.js 24 LTS + npm**, **mkcert**. Every download is checked against a **SHA-256 pinned inside the app**; where upstream publishes no checksum (nginx) the app computes one and records it in a provenance file next to the runtime, and says so in the UI. Downloads stream with progress and fall back to mirrors, each binary is smoke-tested right after install (so "missing Visual C++ Redistributable" is reported *then*, not at first start), and a **📁 install-from-file** path exists for when a corporate network or antivirus blocks the download.
  - **Service manager** — start/stop/restart Nginx, MariaDB, and a pool of `php-cgi` workers individually or all at once, with per-service state, PID, port, uptime, restart count, and the **last 20 lines of stderr when something crashes** (so you get the reason, not just "stopped"). Crashes auto-restart with backoff; shutdown is always graceful (`nginx -s quit`, `mariadb-admin shutdown` — never a hard kill on `mysqld`, which would mean InnoDB crash recovery next start). If the app itself was killed, **orphan processes left holding your ports are detected and reaped** on the next start — identified by executable path, never by PID (Windows recycles PIDs fast enough to kill an innocent process).
  - **Sites** — point at a project folder you already have; the kind (static / PHP / WordPress) is auto-detected. Every config file (nginx vhost, `php.ini`, `my.ini`) is **regenerated from the database on each apply**, and every reload is gated by `nginx -t` so one bad vhost can't take the whole stack down. Sites are served at `http://<slug>.localhost:<port>` — **no hosts-file edit and no admin rights**, because browsers resolve `*.localhost` to loopback themselves (RFC 6761). Site logs go into the app's own area, never scattered into your project folder, and **⌨ Terminal** opens a shell at the site root with PHP, `composer`, `wp`, `node` and `npm` already on `PATH`.
  - **Databases** — MariaDB listens on **3307+ (not 3306)** so an existing XAMPP/Laragon/MySQL install keeps working; the data directory lives **outside** the runtime folder, so upgrading or removing a runtime never touches your data. One click provisions a **database + user + grant per site**, `root` gets a generated password (not a blank one — a vulnerable local site would otherwise reach every other site's data), and you get **.sql export / import**, a **"write these credentials into `wp-config.php`"** action (backs the file up first, and refuses if the file doesn't actually look like `wp-config.php`), plus **Adminer** or **phpMyAdmin** to browse the data.
  - **Ports** are allocated automatically inside a range you choose, remembered per purpose (so a bookmarked URL keeps working), and Windows/Hyper-V reserved ranges are skipped.
- **Point a domain at a specific server — without touching your hosts file** (`⋯` → **🎯 Point domain at a server**, or the Command Palette). Testing one machine in a load-balanced cluster used to mean opening `C:\Windows\System32\drivers\etc\hosts` as admin and editing an IP by hand, every single time. Instead, list the domains once (`www.example.com`, or `*.example.com`) plus the IP of each server, then click a server and hit **Open**: the app launches a Chromium browser window whose **DNS override is scoped to that window only**. Three consequences worth the change:
  - **No hosts file, no admin rights** — nothing to clean up if the app dies, and no other application on the machine is affected.
  - **HTTPS still validates** — the hostname in the URL is unchanged, so SNI and the `Host` header stay real and the certificate matches (unlike browsing `https://<ip>/`).
  - **All servers at once** — *Open all N* gives you one window per server, each with its own cookie jar, so logging into LB1 doesn't clobber your session on LB2. A hosts file can only ever point at one of them.

  There's also a **Copy curl command** button (`curl --resolve`, the same trick from a terminal). Requires a Chromium browser (Chrome / Edge / Brave / Vivaldi — Firefox has no equivalent flag), and it has no effect if the machine routes through a system proxy, since the proxy resolves DNS itself.

### Known limits of the new local dev stack

Windows only for the moment (the OS-specific work is isolated behind one adapter). `.test` domains and local HTTPS are not wired up yet — mkcert installs and is on `PATH`, but issuing and trusting a certificate is still a manual `mkcert -install`. There is no WordPress downloader (point the app at a folder you already have) and no local↔server deploy or public-share link yet.

---

## [0.1.34] — 2026-07-28

### Fixed

- **Tunnels through a login-script host reach the right machine again (regression from v0.1.31)** — when the via-host's login script `ssh`-es into another machine (you land on a gate, the script runs `ssh app-06`), the destination you typed is an address **on the inner machine's network**. v0.1.31 started sending every concrete destination out as a native `direct-tcpip` channel from the **SSH endpoint** (the gate) instead: private ranges like `192.168.1.x` usually exist on both sides, so the gate either opened the connection to a completely different box or had its SYN dropped by a firewall. sshd only confirms the channel *after* its `connect()` returns, so a dropped SYN left the channel hanging with no error — the tunnel stayed green while the DB client sat waiting for a greeting that never arrived (*"Lost connection to server at 'handshake: reading initial communication packet'"*). Local forwards through a login script with a nested `ssh` now go through **`nc` on the inner machine first** (as they did up to v0.1.30), and only switch to a native forward if that path dies before the destination has said anything — so the v0.1.31 case (destination reachable only from the gate) still works, automatically. Login scripts with only `su`/`sudo`, and hosts without a login script, keep taking the native path.
- **Switching route mid-connection is invisible to the client** — anything the client already sent is replayed byte-for-byte into the new channel, so client-speaks-first protocols survive the switch too.
- **A `direct-tcpip` that never gets confirmed no longer hangs the client** — if the SSH endpoint doesn't confirm the forwarded channel within 15 s (typically a firewall silently dropping packets on the way to the destination), the connection is dropped and the tunnel shows *"no response — firewall in the way?"* instead of leaving the client to time out on its own.
- **`nc` that can't reach the destination is now reported** — the marker is printed *before* `nc` runs, so "marker seen" never meant the destination was reachable; a `nc` that fails to connect used to produce the same silent empty stream. Its stderr (or an explicit "couldn't reach *dest*") now lands in the tunnel's status detail.

---

## [0.1.33] — 2026-07-26

### Fixed

- **Terminal auto-complete no longer steals focus / locks the screen** — with the suggestion dropdown open, pressing **Tab** to insert a command also moved keyboard focus off the terminal (onto the lock-vault button), so the next **Enter** locked the app instead of running the command. The dropdown's navigation keys (Tab / Enter / ↑ / ↓ / Esc) now suppress the browser's default behaviour, so focus stays in the terminal and Enter runs the command you just inserted.
- **Compare "Columns" view fits all servers on screen (up to 5)** — comparing configs across servers in the Columns view previously forced a horizontal scroll, so you could only see one column at a time. With **5 servers or fewer**, all columns now share the width and stay visible side by side; long lines wrap and you scroll **vertically** (rows stay aligned by line number for easy comparison). With more than 5 servers it keeps a minimum column width and scrolls horizontally.

---

## [0.1.32] — 2026-07-23

### Added

- **Terminal auto-complete for your own commands** — define abbreviations (trigger → full command) under **Settings → Auto-complete**, then typing the first few characters of one in any SSH/local terminal pops up an **IDE-style suggestion dropdown** next to the cursor. **↑/↓** to pick, **Tab** (or **Enter** on a picked item) to insert the full command, **Esc** to dismiss. Perfect for long commands the shell can't Tab-complete — `docker compose …`, `kubectl …`, `systemctl …` one-liners, etc. Aliases are stored on this machine and the whole feature can be toggled off.
- **Compare config across many servers at once** — the config-compare tool now takes **any number of hosts** (not just two) and offers **three views you choose before diffing**: **Baseline** (one server as reference; every other shows how many lines differ + a side-by-side diff), **Group** (servers with identical content are grouped, and differing groups diff against the largest), and **Columns** (all servers side by side with differing lines highlighted, plus an "only differing lines" toggle). Pick hosts fast with **quick-pick chips by group or workspace**, and re-use a path from the **recent-paths history**. It can also open in its **own tab** now (**⊞ Open in tab**, or the Command Palette), not just the popup.

---

## [0.1.31] — 2026-07-22

### Fixed

- **Port-forward tunnels through a login-script host now connect (native `direct-tcpip` preferred over `nc`)** — when the tunnel's via-host had a login script (su / sudo / nested `ssh`), the app forced *every* forwarded connection through `nc <dest> <port>` running inside the shell. For a concrete destination address (e.g. a database IP), that path is both unnecessary and fragile — pushing a binary protocol like MySQL through a shell/su pipeline corrupts the stream, so clients failed at *"reading initial communication packet"* even though the tunnel showed green. A login script affects the interactive shell, **not** the SSH transport, so a native forward from the via-host works exactly like `ssh -J` / other SSH clients. The app now prefers native `direct-tcpip` whenever the destination is a concrete address, and only falls back to the `nc`-in-shell path if that native forward is refused (destinations reachable only after a nested `ssh` inside the login script). Loopback destinations (`localhost` / `127.0.0.1`) with a login script still use `nc`, since there they mean the deep host's localhost.
- **Tunnel forward failures are no longer swallowed silently** — a local-forward tunnel that couldn't reach its destination stayed green while every connection died with no explanation. The real reason (e.g. *"administratively prohibited"*, missing `nc`, destination refused) is now surfaced in the tunnel's status detail.

---

## [0.1.30] — 2026-07-22

### Added

- **Open Monitoring in its own tab** — besides the floating dock and the detached always-on-top window, you can now open the monitoring dashboard as a **full tab**, just like a server tab. Use **⊞ Open in tab** in the monitor config dialog, click **⊞** on the dock header, or run it from the Command Palette. Its **charts and text are noticeably larger** in a multi-column grid, so a wall of hosts is easy to read at a glance. Opening the tab **hides the floating right-side dock** (no more duplicate view), and the tab has a **minimize (–) button** that switches back to the dock — so you can flip between tab and dock at will. It reads the same live data in every mode.

### Changed

- **Shorter tool-menu labels** — the ⋯ tool menu dropped the parenthetical descriptions that cluttered each row: *"Uptime watcher (green/red dots)" → "Uptime watcher"*, *"Processes (top)" → "Processes"*, *"Services (systemd)" → "Services"*, *"Compare config (2 hosts)" → "Compare config"*, *"Sync (E2EE)" → "Sync"*. The feature screens themselves keep their descriptive titles.

### Fixed

- **Installed app no longer borrows the "Electron" name/icon on the taskbar** — the packaged app and the dev build shared one Windows AppUserModelID, so if you ever pinned the dev build once, Windows tied that identity to `electron.exe` and the installed app's taskbar button then showed the Electron name/icon and pinning it reopened the Electron welcome screen. The dev build now uses a separate AppUserModelID (`…​.dev`), so the installed app always keeps its own clean identity. (One-time cleanup on an already-affected machine: remove the stray *Electron* Start-menu shortcut and restart Explorer.)

---

## [0.1.29] — 2026-07-21

### Fixed

- **SSH "Key + Password" auth now actually completes the login** — the 2-factor method added in v0.1.28 presented the key but never sent the password against servers that require `publickey` **then** a password: the underlying SSH library walked its authentication methods once in a fixed order (`password` before `publickey`) and gave up right after the key's partial success, so the password was never sent a second time. The app now forces the correct order (key first, then password) and also answers a **PAM keyboard-interactive** password prompt — the usual case on RHEL / AlmaLinux — so `AuthenticationMethods publickey,password` (and `publickey,keyboard-interactive`) now logs in just like it does in PuTTY / OpenSSH.

---

## [0.1.28] — 2026-07-21

### Added

- **SSH "Key + Password" auth (2-factor)** — a new authentication method for servers that require *both* a public key **and** an account password in the same login (OpenSSH `AuthenticationMethods publickey,password`). Pick **SSH Key + Password** in the host (or group) editor, choose the key, and enter the password; the app presents the key first and answers the password prompt when the server asks for it. Leave the password blank to be prompted at connect time. No vault migration — it reuses the existing key/password fields.
- **Name your tunnels** — the tunnel editor now has an optional **Name** field, so a long list of port-forwards stays readable (e.g. *"Prod DB"*, *"Staging Grafana"*). The list shows the name on top with the actual route (`:port → host:port`) underneath, so you always see where a named tunnel points. Leave it blank and it falls back to the route description as before — no migration needed.

### Fixed

- **Paste no longer fires twice or ignores your custom shortcut** — the terminal's built-in browser paste ran *on top of* the customizable Paste shortcut, so Ctrl+Shift+V pasted twice and kept pasting even after you rebound Paste to a different key. The native paste is now suppressed and pasting goes through a single path: your bound shortcut (default Ctrl+Shift+V) or right-click. As a result, plain Ctrl+V no longer auto-pastes unless you bind Paste to it — matching standard terminal behavior.

---

## [0.1.27] — 2026-07-20

### Added

- **Customizable keyboard shortcuts** — a new **⌨ Keyboard shortcuts** tab in Settings lets you rebind the terminal shortcuts: **Copy selection**, **Paste**, **Find**, and **AI explain selection**. Click a shortcut, press the new combo (must include Ctrl/Alt/Meta, or be an F-key), and it applies immediately to open terminals — no restart. Esc cancels recording, a ⚠ flags conflicts, and one button resets all to defaults (Ctrl+Shift+C / V / E, Ctrl+F). Right-click paste keeps working regardless.

### Fixed

- **Empty groups can now be renamed and deleted** — groups with no hosts were hidden from the sidebar entirely, so once you created one you were stuck with it. Empty groups now show up (when you're not searching) with a subtle "no hosts yet" hint, and every group header gained a **trash button** for quick deletion (with confirmation). Deleting a group never deletes its hosts — they move to *Ungrouped*.

---

## [0.1.26] — 2026-07-20

### Added

- **Compare config across 2 hosts** — new **🔍 Compare config** in the ⋯ menu: pick two SSH hosts and a file path (by default the *same* path on both sides — the common case of the same config on many servers) and get a **side-by-side, line-by-line diff** with added / removed / changed lines highlighted, line numbers on each side, and a `+ / − / ~` summary. File contents are read over a **dedicated exec channel** (`cat`, capped at 1 MB, `test -f` guards against directories) — it never touches an open terminal and works through login-script hosts like Bulk/Processes.
- **Split: merge all *or* pick tabs** — the **Split** button now opens a small menu instead of always grabbing every open terminal: choose **Merge all** (old behavior) or tick **only the tabs you want** to combine into one split view. Splitting back and re-splitting no longer sweeps in servers you didn't want.
- **Reorder panes & choose the main window** — every split pane header gains a **⋮ menu** with **Set as main window** (promote any pane to the large slot in the *main-left* / *main-top* layouts — previously stuck on whichever pane happened to be first) plus **Move left/up** and **Move right/down** to rearrange panes freely.

### Notes

- No vault/schema migration in this release — these are UI/tooling additions only.

---

## [0.1.25] — 2026-07-19

### Added

- **TOTP 2FA autofill in login scripts** — hosts that ask for a Google Authenticator code on login can now log in hands-free: paste the account's **base32 TOTP secret** into the host editor (stored encrypted in the vault; it never leaves the main process), then use the **`{{totp}}`** token in a login-script *send* field (e.g. expect `Verification code:` → send `{{totp}}`). The app substitutes a **fresh 6-digit code at the moment the step is sent**, so slow multi-hop chains don't hand over an expired code. RFC 6238-compatible (verified against the RFC test vectors).
- **Group colors on tabs, panes and the sidebar** — give a group an accent color in the group editor (production red, staging yellow, …) and every host in it gets a colored stripe on its **tab**, its **split-pane header** and its **sidebar row** — one glance tells you which terminal is production before you type into it.
- **Background uptime watcher** — toggle **📡 Uptime watcher** in the sidebar ⋯ menu and the app TCP-checks every saved host once a minute **without opening any session**: a green/red dot next to each host in the sidebar shows reachability (hover for latency). Turns off cleanly; state is remembered.
- **Process viewer (top)** — **⚙ Processes** in the ⋯ menu / command palette: pick a host and get a live `top`-style table (CPU%, MEM%, RSS, runtime, command) over a dedicated exec channel — no terminal tab needed, login-script hosts work like Bulk. Sort by CPU or RAM, filter, optional 5s auto-refresh, and **kill** (TERM or force -9) with a confirmation.
- **Services manager (systemd)** — **🧰 Services** in the ⋯ menu / palette: list every systemd service on a host with its state, **start / stop / restart** with confirmation (root may be required — systemctl's own error is shown if not), and read the last 120 lines of **journalctl** for any unit right in the window.

### Notes

- The vault schema migrates automatically (v11: encrypted TOTP seed per host + group color). Synced vaults carry both fields; older app versions simply ignore them.
- `{{totp}}` substitution applies to interactive terminal sessions. Exec-channel features (Bulk/Monitoring/SFTP) don't substitute it — OTP prompts don't appear on those paths in practice.

---

## [0.1.24] — 2026-07-18

### Added

- **Pop the monitor panel out into its own window** — the dashboard monitor now has a **⧉ pop-out** button in its header. It opens a small, always-on-top window that keeps showing your hosts' live metrics **even when the main app is minimized** or hidden behind other windows. While popped out, the in-app dock hides so there's only one monitor on screen; move and resize the window freely, **⧉ Merge back** returns it to the in-app dock, and **■ Stop** ends monitoring from either place. It draws from the same monitoring session — no extra SSH connections are opened.
- **Pick hosts to monitor by workspace or group** — the **⚠ Monitoring** dialog has new **Quick select** chips: click a group or a saved 🗂 workspace to tick all of its SSH hosts in one go (click again to untick them), instead of hunting through the host list one by one.

### Changed

- **The app icon now fills its frame** — the logo mark used to sit small in the middle with a lot of empty space around it, so it looked tiny in the taskbar and title bar. It has been recropped to fill the icon and now reads clearly at every size.
- **The monitor panel is easier to resize** — a visible **◢** grip in the bottom-right corner makes it obvious you can drag the panel larger or smaller (both width and height).

---

## [0.1.23] — 2026-07-16

### Added

- **Split layouts** — when panes are split you can now arrange them five ways instead of only the automatic grid: **Auto grid**, **Side by side** (columns), **Stacked** (rows), **Main left** (one large pane on the left, the rest stacked beside it), and **Main top** (one large pane on top, the rest in a row below). Switch instantly from the **▼** next to the **Split ON** button, or set the default in **Settings → Terminal → Split layout**. Dragging the dividers to resize still works (for the *main* layouts you drag the main/secondary split).
- **Pane frame styles** — choose how each split pane's header looks in **Settings → Terminal → Pane frame**: **Compact bar** (status dot + title + ✕, the default) or **Mac style** (rounded window corners with a round red close button). 
- **Command palette button on the terminal toolbar** — the palette was previously reachable only via `Ctrl+Shift+P`, which many people never discover; there's now a **⌘ Commands** button on the toolbar that opens it. The shortcut still works exactly as before.

### Changed

- **The terminal scrollbar is now thin and unobtrusive** — it was stubbornly wide because xterm ≥6 draws its own overlay scrollbar (VS Code style, 14px, sized inline by JS), so the previous CSS never touched the element actually on screen. It's now slimmed to ~7px with a subtle theme-matched thumb that fades when idle. (Root cause of the earlier "the scrollbar won't shrink" was a global `scrollbar-width` rule that silently disabled all custom scrollbar styling in modern Chromium — removed.)
- **Split-pane headers are a touch smaller** so they take less vertical space, and the **Split ON** button now matches the height of the neighbouring toolbar buttons.

---

## [0.1.22] — 2026-07-15

### Added

- **AI troubleshooter now keeps a history** — every diagnosis session (its symptom, the read-only commands that ran with their output, and the final conclusion) is saved locally when it finishes, stops, or errors. Reopen the **🩺 AI troubleshooter** and past sessions appear under **Diagnosis history**: click one to review it read-only, or delete it. The last 50 sessions are kept; the steps and conclusion are **encrypted with your vault key** at rest (server output can be sensitive), so viewing history requires the vault to be unlocked.
- **The AI troubleshooter can be minimized** — while the AI is thinking or running a command you no longer have to sit and wait: press the **–** button to drop the window to a small pill (bottom-right) and keep using the rest of the app. The pill shows live status (analyzing / running / **needs your approval** / done) so you know when to click it back open; the session keeps running in the background the whole time.
- **AI troubleshooter added to the ⋯ menu** — it was previously reachable only from the command palette; it now has its own entry (🩺 AI troubleshooter) in the sidebar tools menu.

### Fixed

- **AI diagnosis conclusion no longer gets cut off mid-sentence** — the final conclusion (root cause + fix steps) is the longest part of a session and, in Vietnamese, consumes 2–3× more tokens than English, so the old fixed 1,500-token cap truncated it right where it mattered most. The diagnose output budget is raised to 4,096 tokens, and for Claude a continuation pass automatically resumes generation whenever a response is cut by the token limit — so conclusions come through complete no matter how long. The higher budget also applies to OpenAI/Gemini/Ollama (Ollama's `num_predict` was previously capped low enough to clip output).

---

## [0.1.21] — 2026-07-14

### Added

- **Sensitive command guard** — press Enter on a command that matches your watch-list (e.g. `rm -rf`) and a confirmation popup appears *before* it runs. Built for the classic accident: hitting ↑ to recall a command and running the wrong one — so the check reads the actual command line from the terminal (recalled commands are echoed by the server, not reconstructed from keystrokes), which means it catches history-recalled commands too. On by default with a sensible starter list (`rm -rf`, `rm -r`, `sudo rm`, `mkfs`, `dd if=`/`dd of=`, `shutdown`, `reboot`, `poweroff`, `halt`, writing straight to a disk device, the classic fork bomb); edit or clear the list in **Settings → Sensitive command guard**. Patterns match at a command position (literal, e.g. `rm -rf`) or as a regex when wrapped in `/…/`. The Cancel button is focused by default, so a reflexive second Enter cancels rather than running; the guard adds no per-keystroke latency and automatically stands down inside full-screen apps (vim, less, htop) so it never interrupts an editor.

### Changed

- **Settings is now a full screen instead of a small dialog** — the old modal had grown cramped, so Settings opens as a full-window screen with a left-hand category rail (Appearance, Background image, Terminal, Sensitive command guard) and a scrollable content pane, giving each group room to breathe. Everything it did before is unchanged (Esc still closes it); it's just laid out properly now.

---

## [0.1.20] — 2026-07-13

### Changed

- **Typing latency over SSH (especially multi-hop chains) is dramatically lower** — two fixes that together close most of the gap with native clients like Termius:
  - **TCP_NODELAY on the SSH socket** — the `ssh2` library never disables Nagle's algorithm, so each keystroke (a tiny packet) could sit in the OS buffer waiting for the previous packet's ACK before being sent; over a high-RTT gate this made typing feel rubber-bandy. Every connection now sets `TCP_NODELAY` on the first-hop socket, exactly like OpenSSH does for interactive sessions — this benefits terminals, SFTP, tunnels, Bulk, and Monitoring alike since they share the same chain builder.
  - **GPU-accelerated terminal rendering (WebGL)** — the terminal now renders on the GPU instead of the DOM renderer, making echo-to-glass and scrolling visibly smoother. The old reason for avoiding WebGL (stale "black frame" background when switching light/dark themes) is handled properly by clearing the glyph texture atlas on theme change; if the GPU context is lost (old drivers) the terminal falls back to the regular renderer automatically, and a new **Settings → Terminal → GPU acceleration** toggle lets you turn it off entirely.

---

## [0.1.19] — 2026-07-13

### Fixed

- **Pasting multiple lines no longer inserts blank lines between them** — right-click paste and Ctrl+Shift+V used to send the clipboard text raw; Windows clipboards carry `\r\n` line endings, and editors like vim/nano treat CR and LF as *two* newlines, so every pasted line gained an empty line after it. Both paths now go through xterm's `paste()`, which normalises line endings to `\r` (like pressing Enter) and honours bracketed-paste mode when the remote app has it enabled (vim stops cascading auto-indent on paste, too).
- **SFTP through a login script ending in `su`/`sudo` can now actually write files** — `su`/`sudo` steps that came *after* the last `ssh` hop (or a login script with no `ssh` hop at all, e.g. just `sudo -i`) were silently dropped when deriving the SFTP command, so the SFTP session ran as the plain ssh user and saving a file owned by the elevated user failed with *Permission denied*. The SFTP subsystem can't pass through `su`, so in that case the app now runs the `sftp-server` binary directly **under the target user** (probing the common distro locations: `/usr/libexec/openssh/`, `/usr/lib/openssh/`, `/usr/lib/ssh/`, `/usr/libexec/`), with the same keep-stdin password feeding used everywhere else. Login scripts whose `su`/`sudo` comes *before* the final `ssh` are unchanged.

---

## [0.1.18] — 2026-07-13

### Changed

- **AI Explain panel — long answers no longer clipped at the bottom** — the panel's max height is now computed from its *actual* top position (docked or dragged), so the bottom edge always stays inside the app frame and long explanations scroll instead of running off-screen (previously a panel dragged/docked lower than the default could extend past the window bottom, hiding the tail of the answer).
- **AI Explain panel — easier widening for long content** — a **⛶ maximize** button in the header grows the panel to near the full frame in one click (❐ restores the default size); the resize grip now allows widths up to almost the full window (was 85 vw) and a subtle **◢ mark** shows where the grip is (Chromium's native grip is invisible on dark themes). The drag-hint tooltip now mentions that the corner resizes both width *and* height.

### Added

- **Copy buttons on AI explanations** — every fenced code block (config snippets, commands…) rendered in the AI Explain panel — and in plugin panels, which share the same mini-markdown renderer — gets a hover **📋 copy** button with a "Copied ✓" confirmation, and the panel header gains a **📋 copy-all** button that copies the whole explanation as markdown.
- **Manual ↻ Reconnect after a session dies** — when a connection is lost and the 3 automatic retries fail (or a shell exits), the failure overlay now offers a **↻ Reconnect** button next to Close: one click opens a fresh session **into the same pane** — layout, split position, and broadcast membership are kept, and the previous scrollback is carried over so you can still see what happened before the drop. Each click is a full new attempt (with its own 3-retry cycle once connected); if reopening fails (host deleted, password prompt cancelled…) the overlay returns so you can try again.

---

## [0.1.17] — 2026-07-12

### Added

- **Port-forward tunnels through login-script gates** — a Local (L) tunnel whose **via host** is reached by a **login script** (nested `ssh` in a shell, e.g. `gate → app-01 → app-05`) now forwards by running `nc <dest> <port>` on the innermost machine over an exec channel (the same nested-command mechanism Bulk/Monitor use), instead of `-J` `forwardOut` which those hosts reject. This lets you reach, say, a **database only pingable from the deepest hop** straight from `127.0.0.1:<local port>`. Requires `nc` on the far end (and `sshpass` on intermediate hops if they authenticate by password — same caveat as Bulk/Monitor).

### Changed

- **Edit existing tunnels** — the Tunnels dashboard gains an **Edit** button on each rule (previously only Start / Delete); it reopens the form pre-filled and updates the rule in place (a running tunnel is stopped so the next Start picks up the new config).
- **Sidebar shows the full host name when idle** — the row's action buttons (split/SFTP/VNC/duplicate/edit and the **note**) are now fully hidden until you hover, instead of reserving space and truncating the name; the note icon in particular only appears on hover.
- **Clearer "can't resolve hostname" error** — the DNS-resolution failure message now explains it's a client-side lookup and points to the fixes (set a Jump host so the name resolves on the gate, add a `hosts` mapping, or use the IP) instead of the bare "Không phân giải được hostname".

### Fixed

- **Windows taskbar icon** — the app now sets the **window icon explicitly at runtime on Windows for both dev and packaged builds** (`build/icon.ico` in dev; bundled `resources/icon.ico` via `extraResources` when packaged). Previously the packaged app set no window icon, so the running app's taskbar button fell back to the per-AppUserModelID icon — which Windows had cached as the Electron atom from earlier `pnpm dev` runs, showing the wrong icon even though the exe and Start-menu shortcut had the correct one. Note: a stale taskbar icon may still need a Windows icon-cache refresh (or reboot) to clear on a machine that ran the old dev builds.

---

## [0.1.16] — 2026-07-11

### Added

- **AI troubleshooter (F48) — step-by-step diagnosis with approval** — describe a symptom ("web returns 502", "server unusually slow") and the AI proposes **one read-only diagnostic command at a time**, with its reasoning. You **approve each step**; the command runs over a **separate SSH exec channel** (your open terminal is never touched — clean output capture, jump-host / login-script aware), the output is fed back, and the AI proposes the next step until it reaches a conclusion + suggested fix. **Read-only is enforced twice**: a system prompt that only allows information-gathering commands, plus a guard in the main process that blocks anything that writes/deletes/restarts (`rm`, `systemctl restart`, `kill`, redirection to files, package installs…) — the guard is the last line, per-step approval is the real gate. Open from the command palette (*🩺 AI troubleshooter*). Reuses the existing AI provider config (Claude / OpenAI / Gemini / Ollama).
- **Remote desktop — VNC & RDP (F13)** — connect to graphical desktops that live behind your SSH jump hosts:
  - **VNC embedded in a tab** — pure-JS [noVNC](https://github.com/novnc/noVNC) rendering the remote screen right inside Infra Companion. The main process opens a local WebSocket↔TCP bridge (bound to `127.0.0.1`, one-time token) that tunnels through the host's jump chain to the target's VNC port — so a VNC box reachable only from a gate just works. Scales to fit, prompts for the VNC password in-tab, reconnect button on drop.
  - **RDP over a tunnel** — forwards the target's `3389` through SSH (jump-host aware) to a local port and launches the OS RDP client (Windows `mstsc.exe`, with the username pre-filled) pointed at it; closing the RDP window tears the tunnel down. On macOS/Linux it opens the tunnel and tells you where to point your RDP client. A small dock lists open RDP tunnels with a **Stop** button.
  - Host editor gains **VNC / RDP** protocol options (default ports 5900 / 3389) with an optional **jump-host** chain for tunneling; open from the sidebar's 🖥️ button.
  - *Known limitation:* remote-desktop tunneling supports **jump-host chains** (SSH `-J` style); a target reachable only via an interactive **login-script gate** is not yet supported (planned).

---

## [0.1.15] — 2026-07-09

### Added

- **Service uptime on monitoring cards** — each card now shows how long well-known services have been running (`⟳ httpd 30d · java 12d` — oldest process per name, covering httpd/apache2/nginx/java/node/php-fpm/mysqld/mariadbd/postgres/redis), *alongside* the server uptime, not replacing it: server uptime tells you when the machine last rebooted (kernel patches!), service uptime tells you when Tomcat/Apache last restarted. Agentless like everything else — one extra `ps` in the same poll command; hosts where `ps`/`grep` differ simply omit the line.
- **Metric explanations on hover** — every number on a monitoring card now has a plain-language tooltip: the `us / sy / wa / st / r / swap` diagnostic row (e.g. *st = CPU stolen by the hypervisor for other VPS on the same physical host; sustained ≥10 means your provider oversold the box*), the Load/CPU/RAM/Disk bars, network rate, TCP connections, inode and top-process tags. Hover any value to learn what it means and when to worry (cursor shows *help*).
- **Inline history charts on the dashboard** — clicking 📈 on a card now expands **1-hour Load / CPU / TCP-connection charts right inside the dock** (auto-refresh every minute) instead of jumping straight to a modal; a *⤢ Details & 24h* link still opens the full history window with all metrics and ranges.
- **Monitoring history on the Home dashboard** — the 🏠 Dashboard gains a **📈 Monitoring history** section listing every server that has ever been monitored (data retained 30 days in `metrics.db`), newest first, each with its **24-hour Load chart** and last-monitored time; click a card to open the full history window. Works even when monitoring isn't currently running — it reads recorded history, so you can review yesterday's incident after a restart.
- **All floating panels are now movable and resizable** — grab the header of the ✨ **AI Explain** panel, the 📊 **Monitoring dock**, or a 🧩 **Plugin output** panel to drag it anywhere (each still starts docked in its usual corner), and drag the bottom-right corner to resize it — comfortable for reading long AI answers, watching many hosts, or wide plugin tables. Position is remembered for the session and each panel is clamped to the window so it never gets stuck off-screen. (Shared `useDraggablePanel` hook — one behaviour across all three.)

### Fixed

- **Dev-run taskbar icon** — running from source (`pnpm dev`) now shows the Infra Companion logo on the Windows taskbar and title bar instead of the default Electron icon (packaged builds already used the icon embedded in the exe).

---

## [0.1.14] — 2026-07-08

### Added

- **Monitoring 2.0 — real CPU, steal, connections, and more** — the monitor now answers *why* a server is slow, not just *that* it's slow. Each 3-second poll additionally collects: **real CPU% split into user / system / iowait / steal** (computed as deltas of `/proc/stat` between polls — sustained steal ≥10% means your VPS host is overselling CPU and is highlighted in red), **run queue** (processes waiting for CPU), **swap usage**, **all real mounts** (the fullest one is shown, e.g. `Disk /var`) plus **inode%**, **network in/out rate**, **TCP connection counts** (ESTABLISHED / TIME_WAIT — the most direct "we're being scraped" signal), and the **top CPU process** — all still agentless over the same single SSH command. The Load row stays. Load thresholds are no longer capped at 100% (normalized load on busy servers legitimately runs 300-400%+; cap is now 10 000) and its chart auto-scales; **new alert thresholds for CPU steal (default 20%) and TCP connections** (default off) join Load/RAM/Disk/offline; history charts add CPU, steal and connections.
- **Monitoring alert thresholds (F04)** — set Load/RAM/Disk % thresholds (global defaults + per-host overrides) and an offline alarm right in the Monitoring modal. Alerts fire after a sustained ~9s breach (3 polls) with a dead-band hysteresis so a metric flapping at the threshold never spams; while still breached it re-alerts every 15 minutes, and recovery is announced once. Delivery: in-app toast + **Windows notification** (default on) + optional **webhook** — paste one URL and the app auto-detects **Google Chat**, Slack, Discord or Telegram (generic JSON for anything else), with a *Send test* button. Alert rules live in `monitor-settings.json` (userData), deliberately outside the vault so alerts keep firing even while the vault is auto-locked.
- **Metrics history + charts (F32)** — monitor samples are now downsampled (1-minute buckets kept 48 h, 10-minute buckets kept 30 days, auto-pruned) into a separate unencrypted `metrics.db` (SQLite via `node:sqlite` — zero new dependencies, a few MB/month). The 📈 button on each monitoring card opens **1 h / 24 h charts** for Load (per-CPU %), RAM and Disk; offline periods show as gaps. History survives app restarts; recording only happens while monitoring runs.
- **AI explain selection (F46)** — select any output in the terminal and hit the floating **✨ Explain** button (or **Ctrl+Shift+E**): the selection goes to your configured AI provider (mode *explain-error*) and the answer appears in a minimizable dock panel on the right — no modal, keep typing while you read. Selections over 6 000 chars keep the tail (errors live at the end). If AI isn't configured yet it opens the AI settings for you.

---

## [0.1.13] — 2026-07-08

### Added

- **Dashboard home screen** — the app now boots into a **Dashboard** instead of auto-spawning a local PowerShell terminal. The dashboard is the *home screen behind your tabs*, not a tab itself: the **🏠 button** at the left of the tab bar takes you there anytime (it lights up while you're home), clicking any tab takes you back, and closing the last tab lands you home instead of an empty screen. It shows quick stats (hosts, groups, connections today / last 7 days), a **Quick connect box** (`user@host[:port]` + Enter), your **★ favorite hosts** (one click to SSH), **host group chips** (open a whole group as split panes in one click), the **recent connections** list (click to reconnect), your saved **Workspaces** (restore a full tab/split layout in one click), **Tunnels with live status and Start/Stop right on the card**, and a **keyboard-shortcut cheat sheet** — plus a *＋ New terminal* shortcut so the old one-click shell is still one click away. (Monitoring stays in its dedicated dock on the right — the dashboard doesn't duplicate it.) Also reachable from the command palette (*🏠 Dashboard*). Prefer the old behavior? **Settings → Startup page → Terminal** restores boot-to-shell (`infra.startup.page`).

- **Marketplace package signing (ed25519)** — every registry entry now carries an ed25519 signature covering `id + version + file checksums`; the app verifies it against a **public key embedded in the binary** and silently drops unsigned/tampered entries before they even appear in the Marketplace tab. This closes the "compromised registry/CDN" scenario: an attacker who can rewrite `plugins.json` (and its sha256 fields) still cannot forge signatures without the maintainer's private key, which never leaves the maintainer's machine (`~/.infra-companion/registry-signing-key.pem`, generated by `scripts/registry-keygen.mjs`; `scripts/build-registry.mjs` now refuses to build an unsigned registry). A CI test re-verifies every committed registry entry against the embedded public key, so a payload-format drift or unsigned entry fails the build.
- **Access Log Analyzer v1.4.0 — top ASN / network organization** — new section *7. Top 15 ASN_ORGANIZATION*: when the log carries GeoIP enrichment (`... | ASN_NUMBER: 45899 | ASN_ORGANIZATION: VNPT Corp`), the plugin ranks which network organizations send the most traffic; logs without that field just show a skip note. Traffic concentrated in hosting/datacenter ASNs (OVH, AWS, Tencent…) is almost certainly bots and can be blocked by ASN range; residential ISPs need more care. Command title is now "7 thông số"; registry re-signed.
- **Marketplace web page** — the plugin catalog is now browsable without the app at [`/plugins.html`](https://xshiroenguyenx.github.io/infra-companion/plugins.html) on the landing site: it renders the same signed `registry/plugins.json` (same origin, no server), one card per plugin with version/author/description and install steps. The card template already handles a future `price`/`buyUrl` field (PAID badge + Buy button) — groundwork for the paid-plugin storefront.

---

## [0.1.12] — 2026-07-07

### Added

- **Plugin Marketplace (F52, v1)** — the Plugins modal now has a **🛒 Marketplace tab**: a public JSON registry (static file on GitHub Pages — zero servers) lists community plugins; one click **installs or updates** them into your plugins folder. Safety first: every file in the registry carries a **SHA-256 checksum verified before writing**, file names are strictly validated (no path traversal), the downloaded `manifest.json` must pass the same validation as local plugins, and nothing is written unless *all* files verify. Registry is regenerated from `docs/examples/` via `node scripts/build-registry.mjs`; override the registry URL with `INFRA_REGISTRY_URL` for testing. The three sample plugins (Hello World, Output Highlighter, Access Log Analyzer) are the first catalog entries.
- **Secret scanning in CI** — new `secret-scan.yml` workflow runs [gitleaks](https://github.com/gitleaks/gitleaks) on every push/PR plus a weekly full-history sweep; complements GitHub Push Protection (which only checks new pushes against known patterns). Deliberately has no `paths-ignore` so docs/markdown are scanned too.

### Fixed

- **Plugin pill no longer covers the Monitoring dock header** — the minimized plugin pill (top-right) sat exactly on the Monitoring dashboard's `–`/Stop buttons; the dashboard now shifts down (top-14 → top-24) whenever a plugin panel is open, so both stay clickable.

---

## [0.1.11] — 2026-07-06

### Added

- **Collapsible sidebar** — the left host list can now be collapsed to a thin rail so the terminal gets the full width: the `«` button next to the search box, **Ctrl+Shift+H**, or the palette command *Collapse/expand host list*. The collapsed rail keeps a `»` button to expand; the state is remembered across launches (localStorage). Terminals re-fit automatically on toggle.
- **Resizable split panes** — the borders between panes in a split tab are now **draggable**: grab the line between two panes (cursor changes) and drag to give one pane more room; the whole column/row resizes so the grid stays aligned. Panes can't shrink below ~12% (still readable), terminals re-fit live while dragging, and **double-clicking a divider resets to equal sizes**. Sizes reset when panes are added/closed.
- **Minimizable docks** — both the plugin panel (top-right) and the Monitoring dashboard (right edge) now have a `–` button that shrinks them to a small pill: the plugin pill (`🧩 title`, top-right) restores on click and **auto-restores when the plugin pushes new content** (e.g. a section re-run finishes); the monitoring pill (`📊 n hosts`, bottom-right so the two pills never overlap) carries a status dot showing the worst host state (green/amber/red) while minimized, and monitoring keeps polling in the background.

### Fixed

- **Terminal scrollbar hidden** — the xterm viewport scrollbar took horizontal space in every pane (noticeably with 4-6 splits); it's now fully hidden. Wheel / PgUp-PgDn scrolling unchanged.

---

## [0.1.10] — 2026-07-06

### Added

- **Plugin API: `api.ui.prompt({ title?, label?, placeholder?, value? })`** — a plugin can now ask the user for one line of text via a modal dialog (same prompt pipeline as the host-key/password questions). Resolves to the entered string (may be empty) or `null` on Cancel; waits up to 120s instead of the usual 8s API timeout. Declared as the `ui.prompt` permission in `manifest.json` (v1: displayed only).
- **Plugin panels: `cmd:` action buttons** — a markdown link of the form `[label](cmd:command.id?arg)` renders as a small button that invokes that command **of the panel's own plugin**, passing the text after `?` as `ctx.arg` (URI-decoded). Command handlers receive the new optional `ctx.arg: string`. This lets a plugin build interactive reports (re-run a part, drill down) without any HTML.

### Changed

- **Access Log Analyzer v1.2.0 asks for the log path when invoked** — a dialog pre-filled with the last-used path opens first; leave it **empty to use the default** (`/etc/httpd/logs/ssl_access_log`) or type e.g. `/var/log/nginx/access.log`. The last entered path is remembered (plugin storage). Input is validated (letters, digits, `. _ / -` only) so the generated one-liner can't be broken by spaces/shell metacharacters. Editing `index.js` is no longer needed to analyze a different vhost's log.
- **Access Log Analyzer handles custom log formats with a leading vhost** — logs like `www.site.com:443 1.2.3.4 - - [...] "GET … " 200 …` (vhost:port prepended, extra `| Country Code | ASN …` fields appended) shift every column by one. The plugin now **auto-detects the offset** from the first line (column 1 is an IP → standard combined; otherwise → +1) and, when a vhost is present, prints top URLs as `vhost/path` since one file aggregates many domains. Timestamp (`[`-split) and User-Agent (`"`-split) parsing were already position-independent. A `FIELD_OFFSET` constant at the top of `index.js` overrides auto-detection for more exotic formats. The empty-file error message now lands inside section 1 (previously it was dropped by the marker parser, so a wrong path showed six silently-empty sections).
- **Access Log Analyzer v1.3.0: each panel section shows its shell command and is individually editable/re-runnable** — every section now displays the exact pipeline it ran (`$ awk … | sort | …` above the output) plus two buttons: **↻ Chạy lại** re-runs just that section on the same host/log (fresh `tail` sample), and **✎ Sửa lệnh** opens a dialog pre-filled with the current command — edit it (e.g. change `head -15` to `head -50`), press OK and only that section re-runs and updates in place. Edited commands are remembered per section (plugin storage) and also used by the next full analysis; clearing the field restores the default. Edits are validated (single line, no `!` — interactive bash history expansion would kill the whole line, no `@ALOG` marker text).

---

## [0.1.9] — 2026-07-03

### Added

- **Access Log Analyzer — third sample plugin** ([docs/examples/access-log-analyzer](docs/examples/access-log-analyzer)) — one Command Palette command analyzes the web-server access log **on the host of the active SSH session**: top 15 IPs, requests per minute (last 30 marks), top URLs, top User-Agents, status-code distribution, and what the most suspicious IP is calling — results open in a panel together with a short how-to-read guide. It types a single, fully visible shell one-liner into the session (`tail` + `awk` over the last 50 000 lines), so it works on any Linux box with no agent. Log path and sample size are constants at the top of its `index.js` (default `/etc/httpd/logs/ssl_access_log`) — edit + **Reload** to adapt to nginx etc.

### Changed

- **Plugin panels no longer block the app** — a panel now docks to the **top-right corner**, translucent (fully opaque on hover), with no backdrop: you can keep typing in the terminal while reading the result. Close it with the ✕ button; Esc is deliberately left to the terminal (vim…).
- **Monitoring dashboard is now a docked panel, independent of modals** — picking hosts and pressing *Start* closes the picker and docks a compact dashboard to the right edge (one card per host, translucent, hover to focus). It keeps monitoring while you open other modals, switch tabs or run plugins, and disappears **only when you press Stop** — previously, closing the modal (or opening any other one) silently stopped monitoring. Re-opening `⋯ → Monitoring` pre-ticks the hosts being watched; *Start* replaces the watched set.

### Fixed

- **Plugin-typed commands could be killed by bash history expansion** — the analyzer's one-liner contained a `!` inside double quotes; interactive bash expands history *before executing* (`bash: !: event not found`) and discards the entire line, so nothing ran and the plugin timed out after 30s. Generated commands no longer contain `!`.

### Notes

- Renderer + sample plugin + docs only — DB schema unchanged (still **v9**), no core/main-process changes.

---

## [0.1.8] — 2026-07-02

### Fixed

- **Monitoring & Bulk exec were broken for hosts reached through a login script** (e.g. `ssh inner-host` typed on a gate). Since v0.1.3 the internal command builder returned a full SFTP command (`ssh … -s sftp`), which Monitoring/Bulk then wrapped in *another* `ssh` — producing a garbage command whose output was empty. The dashboard showed *"Không parse được metrics (không phải Linux?)"* even for perfectly normal Linux hosts (e.g. AlmaLinux behind a gate). Both features now build the correct nested command.
- **Login-script coverage for Bulk / Monitoring now matches SFTP** — `su` / `sudo` steps and password-protected `ssh` hops (via `sshpass` on the gate) are traversed correctly instead of silently stopping at the gate host.
- **Monitoring reports the real error** — when metrics can't be parsed, the host card now shows the remote stderr (e.g. `Permission denied`, `sshpass: command not found`) instead of guessing "not Linux?".

### Internal

- Login-script → exec-command building extracted into a shared module ([packages/core/src/connection/loginScript.ts](packages/core/src/connection/loginScript.ts)) used by SFTP, Bulk and Monitoring — one code path, no more drift between the three. +10 unit tests (71 total).

---

## [0.1.7] — 2026-06-22

### Added

- **Background image from a URL** — besides picking a local file, you can now paste an **image link** in **Settings → Background image** and click **Add**. Works with direct image URLs and with **Google Drive** and **Dropbox** share links (the app rewrites them to a direct-download form automatically). The image is fetched in the main process (so it isn't blocked by browser CORS), then downscaled and stored locally as before — pasting a new link or picking a new file simply replaces the old one, so nothing piles up. Per-machine preference, not synced.

### Notes

- The link is only used to fetch the bytes once; the app never keeps the remote URL — it stores a re-compressed local copy, so the wallpaper keeps working offline. Fetches are limited to http/https, time out after 20s, cap at 25 MB, and the content is validated as a real image (by magic bytes) before use. A non-public Drive link returns an HTML page and is rejected with a clear message.

---

## [0.1.6] — 2026-06-21

### Added

- **Plugin system (v1)** — extend the app with trusted JavaScript plugins, no core changes needed. Plugins live in `<userData>/plugins/<id>/` (a `manifest.json` + a CommonJS `index.js`) and run in an isolated Node `worker_thread` (a buggy plugin can't crash the app), reaching the app only through a controlled `api` — they never touch the vault or secrets. A plugin can: **add commands** (shown in the Command Palette and the Plugins menu), **observe terminal output and write to a session**, **show a markdown/text panel**, **store its own JSON data**, and **notify**. Manage them in **⋯ → 🧩 Plugins**: enable/disable, reload after editing, open the folder, view per-plugin logs/errors, and **Rescan** to pick up newly added plugins without restarting. Ships with API docs and two example plugins.
- **Theme studio** — customize the full UI palette (background, panels, modals, inputs, hover, borders, text, danger/success/warning) per base theme in **Settings → Appearance → 🎨 Custom palette**, applied live with one-click reset. **Export / import a theme as JSON** to share or back up your look.
- **Favorite hosts** — pin hosts with the ⭐ button; pinned hosts appear in a **Favorites** section at the top of the sidebar for quick access (respects the search filter). Stored per-machine.

### Notes

- Plugin usage & API are documented in the **Plugins** section of [docs/USER-GUIDE.md](docs/USER-GUIDE.md); example plugins under [docs/examples/](docs/examples/).
- Plugin code, theme palette overrides, and favorites are stored per-machine (not part of E2EE vault sync in v1).

---

## [0.1.5] — 2026-06-20

### Added

- **Mouse copy & paste in the terminal** — select text by dragging, then **left-click inside the highlighted block to copy it** (a brief *"Copied"* toast confirms). **Right-click anywhere to paste** the clipboard at the prompt. Works in every pane and respects Broadcast mode (paste reaches all panes when broadcasting), just like the existing `Ctrl+Shift+C` / `Ctrl+Shift+V` shortcuts, which still work.

---

## [0.1.4] — 2026-06-13

### Added

- **Workspaces** — save the current layout (all tabs, split panes, and broadcast state) under a name and restore it in one click. In **⋯ → Workspaces** (or the Command Palette): *Save current layout*, then *Open* / *Rename* / *Delete* saved ones. Opening adds the layout's tabs as fresh sessions. Stored per-machine (referencing host IDs, so synced hosts resolve on any machine).
- **Notes per host** — attach an encrypted Markdown note to any host (server purpose, handoff info, app passwords…). Edit it in the host editor; hosts with a note show a 📝 button in the sidebar for a quick read-only view. Encrypted at rest in the vault and synced with the host.
- **Terminal appearance** — customize the terminal font family, font size, line height, and cursor style (block / bar / underline) in **Settings → Terminal**. Applies live to all panes and persists per-machine.
- **Custom accent color** — pick your own accent (color picker in **Settings → Appearance**); applied app-wide over the dark/light theme, with a one-click reset to the theme default.
- **tmux session resume (per-host)** — opt-in toggle in the host editor: after login the app runs `tmux new-session -A -s ic-main`, so the session lives on the server. If the network drops (or you reopen the host later), it re-attaches the still-running session and you resume where you left off. Requires tmux on the server.

### Notes

- Vault schema migrated to **v9** (`hosts.notes_enc` for notes, `hosts.tmux` flag); both fields participate in E2EE sync.

---

## [0.1.3] — 2026-06-13

### Added

- **Background image** — set a wallpaper that fills the whole window behind the UI. In **Settings → Background image**: pick an image (auto-downscaled and stored locally), then tune **opacity**, **blur**, **fit** (cover / contain), and **position** (center / left / right / top / bottom). Chrome panels (sidebar, tab bar, status bar, toolbar) become translucent so the image shows full-frame, while modals and menus stay opaque for readability. Per-machine preference — not synced.
- **Open a whole group at once** — a grid button on each group header (and an *Open group* entry in the Command Palette) opens every host in that group as split panes in a single tab, ready for Broadcast. Ideal for monitoring a cluster side by side.

### Changed

- **Split button redefined** — it now **merges** all open terminal tabs into panes within one tab (so Broadcast spans them), and toggles back to separate tabs on a second click. Terminal scrollback is preserved across merge/split. *(Previously it tiled separate tabs side by side, where Broadcast couldn't reach across tabs.)*

### Dependencies

- Added `@xterm/addon-serialize` — snapshots the terminal buffer so scrollback survives when panes are re-parented during merge/split.

---

## [0.1.2] — 2026-06-12

### Added

- **Internationalization (i18n)** — full UI translation in Vietnamese 🇻🇳, English 🇬🇧, and Japanese 🇯🇵; missing keys fall back to Vietnamese automatically.
- **Settings modal** — accessible via `⚙ Settings` in the sidebar menu; lets users switch theme and language without restarting.
- **Dark / Light theme** — two built-in themes persisted to `localStorage`; applied immediately on change with no flash on reload.
- **Themed terminal colors** — dark terminal uses Tokyo Night palette; light terminal uses GitHub Light palette, both matched to app background.
- **Settings store** (`useSettingsStore`) — Zustand store that reads/writes `infra.theme` and `infra.lang` in `localStorage`; initial values applied before React mounts to avoid color flicker.

### Changed

- All UI components (30+) refactored to use the `useT()` i18n hook — every visible string now comes from the `vi/en/ja` dictionary.
- Terminal theme now tracks the global theme setting in real time (hot-switch dark ↔ light without reconnecting).
- `electron.vite.config.ts` minor cleanup.

---

## [0.1.1] — 2026-06-07

### Added

- Official Infra Companion logo as app icon (replaces Electron default).

### Fixed

- CI race condition: GitHub Actions now creates the release before parallel build jobs start, so all artifacts attach to the same release.
- `executableName` added to `electron-builder` config — avoids `@` character in Linux/macOS output paths.
- `pnpm/action-setup` no longer pins `pnpm` version in CI (conflicted with `packageManager` in `package.json`).
- Added `contents: write` permission to the release workflow so artifacts can be uploaded.

---

## [0.1.0] — 2026-06-05

### Added

Initial public release of **Infra Companion** — a modern SSH client desktop app (Electron + React).

**Core features:**
- Encrypted vault (AES-256-GCM, master password, optional Windows DPAPI auto-unlock).
- SSH connections with password, SSH key, SSH agent, or secret-manager references (1Password `op://`, Bitwarden `bw://`).
- Serial / COM port connections.
- Multi-tab terminal with split panes and broadcast mode (type once → all panes).
- Jump host chains (multi-hop SSH).
- Group inheritance (default username / auth / env per group).
- SFTP file manager with upload, download, rename, chmod, inline editor (auto-upload on save).
- Port-forwarding tunnels (Local, Remote, Dynamic/SOCKS5).
- Bulk execution — run a command across N hosts in parallel, group results by diff.
- Monitoring dashboard — CPU / memory / disk via SSH (no agent required, Linux only).
- Network Toolbox — ping, DNS lookup, common-port scan.
- Snippets with variable interpolation (`{{var}}`).
- Session recording (asciicast) and log-to-file.
- E2EE sync via shared folder (Syncthing, Google Drive, Dropbox, OneDrive…).
- AI assistant (Anthropic Claude API, bring-your-own key).
- Command palette (Ctrl+Shift+P).
- Import from `~/.ssh/config`.
- Auto-update (electron-updater).
