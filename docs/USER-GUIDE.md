# Infra Companion — User Guide

> A next-generation desktop SSH client: everything Termius does, plus a lot more (local-first, self-hosted E2EE sync, bulk exec, monitoring, multi-provider AI…).
> This guide covers how to use — and how to test — the features of the **current release**. For upcoming features see [../ROADMAP.md](../ROADMAP.md).

---

## 0. Running the app

From the repo root `infra-companion`:

```bash
pnpm dev      # DEV — hot reload, code changes apply live (recommended while developing)
pnpm start    # Run the built version (run "pnpm build" first if you changed code)
pnpm build    # Production build into out/
pnpm dist     # Package an installer into release/
pnpm test     # Core tests: crypto / sync merge / ssh_config parser (the SQLite suites need Node >= 22.5; Node 20 auto-skips them, CI uses Node 24)
```

> ⚠️ Don't run `npx electron .` from the repo root — the app lives in `apps/desktop`. Use `pnpm dev`/`pnpm start`, or `npx electron apps/desktop`.

---

## 1. Vault (encrypted store) — the first screen

**What it is**: every host / password / SSH key is encrypted with a **master password** (argon2id → AES‑256‑GCM). No master password = the data can't be read. Local-first, no cloud account required.

**Use**:
- First time: set a master password (≥ 8 chars). Tick **"Remember on this machine"** to auto-unlock via Windows DPAPI / macOS Keychain (no re-typing).
- Lock now: the **🔒 Lock vault** button in the bottom status bar. Auto-locks after 15 minutes idle (unless "remember" is on).

**Test**: create a vault → add a host → quit the app → reopen. If you did **not** tick remember, the app asks for the master password; a wrong one is rejected.

### Marking a group PRODUCTION (and what the guard does about it)

In the group editor, tick **This group is PRODUCTION**. Every group beneath it inherits the mark, the same way the default user and key are inherited.

It changes one thing, and it changes it where it matters: the confirmation for a dangerous command. That dialog used to look identical no matter where the command was going. Now it tells you **how many machines will receive it** — the most-used path in this app is *open a group as N panes and turn Broadcast on*, which makes one keystroke into N machines — and names the **production** ones among them. When a production machine is in scope, the dialog asks you to **retype that machine's name**; a single click is too easy to give by reflex. Groups you haven't marked behave exactly as before.

To mark a **single host** instead of a whole group, give it the **Production** label (§2, *Labels*). It has the same effect.

### Pushing a public key to a host — the host editor, next to the password

For a host that logs in with a password, **🔑 Push public key to host** picks a key from your vault, appends it to the host's `~/.ssh/authorized_keys`, and then **logs in with that key** before telling you it worked.

That last step is the point. With the wrong permissions on `~/.ssh` or the file, sshd ignores the key and says nothing — the write succeeds, the command exits 0, and you find out only when the password prompt comes back. The app sets `700`/`600` on the way in and then proves the result by connecting. If the key is already on the host it skips the write (it compares the key itself, not the trailing comment, so pushing again from a second machine doesn't add a duplicate line). Only after the test login passes does it offer to switch the host over to key auth — and even then it just changes the form, so you still review and save.

### Reading a saved secret back

You can look at a password you stored. Edit the host → **👁 Show saved password** beside the password field; for a key's passphrase, open **Keys** and use **👁 Xem pass** on the row.

- **Your master password is asked for again every time, even while the vault is unlocked.** That is deliberate, not friction for its own sake: with *Remember on this machine* enabled the vault never auto-locks and unlocks itself at startup, so without this step anyone who sits down at your running app could read every credential you own. Five wrong attempts pause reveals for a minute.
- The value is **masked until you ask for it and hides again after 20 seconds**, and it is never kept in the app's shared state.
- **⧉ Copy directly** is the safer button: it moves the secret from the vault straight to the clipboard **without ever putting it on screen** — use it while sharing a screen. The clipboard clears itself after 30 seconds (and on quit), unless you copied something else in the meantime.

> TOTP seeds are deliberately not readable this way — they never leave the main process.

---

## 1B. Dashboard (home screen)

**What it is**: after unlocking, the app lands on a **Dashboard** — the home screen that lives *behind* your tabs. The **🏠 button** at the left of the tab bar returns to it anytime (it lights up while you're home); clicking any tab goes back to that tab, and closing the last tab drops you home instead of an empty screen.

**What's on it**:
- **Tools** — **one row of ten icons** across the top, plus **⊞ All** at the end, which opens the *All features* tab (full list, descriptions, search). That page groups the tools by area. Each group folds away with the arrow on its heading, and the app remembers this on this computer. `Ctrl+K` jumps to its search box and `Esc` clears it. The row **orders itself by how much you use each tool**: every time a tool opens — from the grid, the `⋯` menu, the palette or a tab — it scores a point, and points fade with a 30-day half-life, so a fortnight of heavy use months ago no longer holds a tile that this week's habit can never win back. Before you've used anything the order is simply the catalogue order. **✎ Arrange** (top right of the section) opens a panel to **pin** the tools that should always keep a tile — pinned ones come first, drag them into the order you want — with every tool listed underneath, its usage count beside it, and the ones that no longer fit the row dimmed so you can see what got cut. Plugins that are on and have a page are in the row and in the panel too, with their own icon (since v0.15.3): pin one and it keeps a tile; open it often and it earns one. Nothing disappears: whatever misses the row is one click away under ⊞ All. Hover an icon for its name. Pins and counts are per-machine.
- **The infra office sits directly under the tools** — a compact version of the 🏢 *Infra office* tab (15S): the counters (groups, servers, online, your sessions, agents calling, tunnels & transfers, alerts), the island map as a low strip with this computer on the left and one island per host group beside it (five per row), and the recent-activity column. **Open in full →** opens the office tab with the agent, tunnels & transfers and resource cards, the card for every server and Replay.
- **The header** at the top of the page: the title and today's date, a **status label**, then quick connect and **+ New terminal**. The label only says what the app knows:
  - *Needs attention (n)* in red when something is on the *Needs attention* strip right below it (a server not answering, a failed tunnel, a replication or URL check alerting).
  - *Systems stable* in green when nothing is wrong **and** the server connection check (11B) is on, so the app knows every server answers.
  - *No alerts* in grey when nothing is wrong but the server connection check is off, so the app cannot know whether a server stopped answering. Hover it for the explanation.
- **Quick connect** — in the **header next to *+ New terminal***: type `user@host[:port]` and press Enter. A confirmation drops down under the box once what you typed looks like a target.
- **★ Favorites** — one card per favourite host with its `user@host`, coloured like its group; one click opens an SSH tab. While the server connection check runs, a dot on the right says whether the host answers (hover for the latency).
- **Finding a tool**: the sidebar **`⋯` menu** has a **search box** at the top — type two or three letters and it searches the **whole** catalogue, not just the daily shortlist it shows when idle. Entries are **grouped by area** (same groupings as the *All features* tab), *Create group* and *Import ssh_config* sit in their own **Manage hosts** section because they change your data rather than open a tool, and **⊞ All features… / Settings / Help** are pinned at the bottom so they never scroll away. It's the way in while you're on a terminal tab and the Dashboard isn't showing. Every dialog has a **×** in its header (and `Esc` still works).
- **Anything long-running belongs in a tab.** A dialog blocks the whole app while it's open, so the tools that take time — *Scheduled jobs*, *Rotate SSH keys*, *What is filling the disk*, *What needs patching*, *Trusted fingerprints*, alongside Monitoring, Tunnels, Processes and Services — carry a **⊞** button in their header that moves them into a tab. Moving restarts the tool, so a long scan is best opened as a tab from the start.
- **A "Needs attention" strip** at the very top — hosts that aren't responding, tunnels that failed, and replicas with a critical diagnosis. It shows up **only when there is something wrong**; a panel that is always there is a panel you stop reading. A host with no check result yet is not counted as down, and while the watcher is off the strip stays quiet entirely, because silence there means "no data", not "all clear".
- **Working with a group from the map** (the office replaced the host-group cards that used to be here):
  - **Click an island** to open that group's **full host list** right under the map, with a **← Back** button, instead of a popup that covers the Dashboard. Every host with its `user@host:port` and status dot, connect over SSH or SFTP one at a time, and **open all N panes** (the whole group as split panes in one tab, ready to broadcast) in the list's header. Click the same island again to close it. The list stays put while you open several machines in a row. Servers that belong to no group have their own island and open the same way.
  - **Click a block** to see in the right column who is on that server and what they are doing, with a button to open a terminal to it.
  - Status dots in the list: green = up, red = not answering, **grey = not checked yet** (from the server connection check, 11B). Servers that do not answer also show in the *Needs attention* strip.
- **Monitoring history** — one card per server you have monitored: the latest Load as a big number (blue, amber from 70 %, red from 90 %), when it was last recorded, and a 24-hour area chart. The time axis is the same 24 hours on every card; stretches where monitoring was off stay empty instead of being joined up. Click a card for the full history.
- **Recent connections** — click to reconnect (ad-hoc targets reconnect via Quick Connect). Pick a **range** (24 hours, 7 days, 30 days, all; remembered) and the header counts the hosts you connected to in it. Times from today show a clock, older ones a date. The ✓ means the connection succeeded: history only records successful connections, so there is no failure count.
- **Workspaces** — cards that restore a saved tab/split layout in one click, with how many tabs, panes and SFTP tabs each holds (*Manage →* opens the full modal).
- **Tunnels** — the icon's colour is the rule's state (green running, amber starting, red failed, grey stopped), with **▶ Start / ■ Stop** right on the row and a terminal button that opens an SSH tab to the host the tunnel goes through. The **▸** arrow opens the details: the route (`:5601 → 127.0.0.1:5601`, or the SOCKS port), the host, and the error when it failed.
- **Keyboard shortcuts** — a cheat sheet of every global shortcut

On a wide window the Recent connections, Tunnels and Keyboard shortcuts lists each **split into two columns inside their own box** (read down the left column, then the right), so a ten-row list is only five rows tall. They go back to a single column when the window is narrow.

**Prefer the old boot-to-shell?** Settings → **Startup page** → *Terminal* auto-opens a local shell on launch instead (the dashboard stays reachable via 🏠).

**Test**: unlock → dashboard shows and 🏠 is highlighted; open a host → tab activates and 🏠 dims; press 🏠 → dashboard returns with the SSH tab still alive; close all tabs → you land on the dashboard.

---

## 1C. The sidebar — arrange it your way

**What it is**: the left column is a stack of **blocks**, and you decide which ones are there and in what order. The **⚙ button** beside the search box opens the layout panel.

**The blocks**:

| Block | On by default | Clicking a row |
|---|---|---|
| **★ Favorites** | yes | connects to the host |
| **🗂 Host groups** | yes | your groups and their hosts (see below) |
| **🔀 Tunnels** | no | **Start/Stop** right on the row, live status dot |
| **📝 Snippets** | no | opens the run dialog (variables + which panes to send to) |
| **🗂 Workspaces** | no | reopens that whole tab/split layout |
| **🕒 Recent** | yes | reconnects |

In the ⚙ panel: **tick** to show or hide a block, **drag the ⠿ handle** to reorder. Every block is in one list whether it's on or off — turn one off and back on and it returns to the same place, rather than jumping to the end. **Reset to default layout** puts it back. It's all stored **on this machine** (not synced), and the defaults are exactly the old layout, so if you never open the panel nothing changes.

Why the three new blocks exist: they do their most common job **without leaving the column** — flipping a tunnel on, running a snippet, restoring a workspace — instead of opening a dialog for a one-second action. The full editors still live in their own tools; a 240px column is no place for a form. A block that's on but has nothing in it says so rather than leaving a blank gap.

### Groups fold

Every group used to be open at once, so four groups of five or six hosts already ran past the bottom of the screen. Now:

- **Click a group's name** to fold or unfold it; it's remembered across restarts. A folded group shows its **host count**, which is the only thing left saying what's inside.
- **Searching opens everything** regardless of what's folded — a search that hides its own result would be useless exactly when you need it.
- With **three or more groups**, a **collapse/expand-all** button appears next to the search box.
- **★ Favorites folds too.** A pinned host deliberately appears twice — there and in its own group — so if you prefer finding it in the group, fold the Favorites block and you lose nothing.

### The group `⋯` menu

Each group header carries a single **`⋯`** button holding three things: **open the whole group** (every host as split panes in one tab), **edit group**, and **delete group**. Delete sits below a divider and turns red on hover — it's the only one there that loses data, and it still asks for confirmation. (These were three separate hover icons before, crowded against the host count.)

### Filters, sorting and group cards (since v0.15.6)

Under the search box there is a row of chips and a sort menu, for when the list is long:

- **All n** shows how many machines you have. It is lit while no filter is on, and clicking it turns every filter off.
- **★** lists only the machines you starred. The number next to it counts the starred machines that also match the search box and the labels you picked. While it is on, the ★ Favorites block is hidden, because the list below already is your favourites.
- **Labels ▾** (called *Tags* in v0.15.6 and v0.15.7) opens a menu of the labels in use (§2), each with the number of machines that carry it, and a box to search them. Tick one or more: a machine must have **every** label you ticked, so *Production* plus *db* gives the production databases, not everything that is one or the other. A machine in a PRODUCTION group counts as *Production*. **Clear** at the bottom unticks them all. The chip only appears once at least one label is in use.
- **The sort menu** orders the machines **inside each group**: *Name (A → Z)*, *Name (Z → A)* or *Recently connected*. The order of the groups themselves stays yours. The sort is remembered on this computer; the filters are not, so the app always starts with the full list.

While a filter is on, every group opens and groups with no match are hidden, the same as when you search. If nothing matches, the list says so and offers **Clear filters**.

Each group is now a **card** with its colour on the left edge and behind its name. A group you marked PRODUCTION (§1) carries a red **PROD** badge next to its name, so you see it before you type a command.

**Test**: open ⚙ → tick **Tunnels** on and drag it above **Host groups** → the tunnels block appears at the top with working Start/Stop; restart the app → the layout is still yours; type in the search box → every group opens; clear it → your folded groups come back folded. Star two machines and click **★** → only those two are listed and the ★ Favorites block is gone; click **All** → the full list is back. Label one machine *Staging*, open **Labels ▾** and tick it → only that machine shows; tick a second label it does not have → *No machine matches the filter*, then **Clear filters**. Pick *Recently connected* in the sort menu → the machine you opened last moves to the top of its group, and the choice survives a restart.

---

## 1D. UI layouts — Infra default vs Navigator (Termius-style)

**What it is**: Settings → **Appearance** → **UI layout** switches the *arrangement* of the whole window. (Dark/Light/Neon is a separate setting just below it, called **Theme** — any layout works with any theme.) Two thumbnails show what you're picking; the change applies instantly and is stored on this machine.

- **Infra default** — everything described in 1B and 1C: the left column *is* the host list, groups fold and unfold in place, the Dashboard is home.
- **Navigator** — the Termius-style layout. The left column becomes a **menu** with a line icon per entry (the same icons as the Workbench icon bar): Hosts · SFTP · Tunnels · Snippets · SSH Keys · Workspaces · History · Tools, with Settings and Help pinned at the bottom. **Dashboard is off by default in this theme** — it starts at Hosts, and there is no 🏠 in the tab bar because any menu entry brings you back to the main area (the *Startup page* setting reads *Home page* here). **Nothing unfolds inside the column.** Click an entry and its content opens in the **main area** while your terminal tabs keep working exactly as before above it. Counts sit next to Hosts / Tunnels / Snippets / Keys / Workspaces, and Tunnels gets a green dot while one is running. **The menu is yours to arrange**: the ⚙ at the top of the column opens *Menu layout* — tick which entries show (🏠 Dashboard is in the list, unticked) and drag to reorder, exactly like the sidebar blocks of the Infra theme; Hosts stays on (it is home) but can be moved, a hidden entry is still reachable from the Command Palette, and *Reset to default layout* restores the original order. At launch the app opens on the entry you left, or on Hosts if that entry is hidden. `«` (or `Ctrl+Shift+H`) narrows the menu to icons only rather than hiding it. Every entry is also a Command Palette command.
- **Workbench** — the VS Code layout. A **48px activity bar** on the far left picks what the **side panel** next to it shows: 🖥 Hosts (the full host column from the Infra theme — search, quick connect, favorites, folding groups, blocks, the + Host / Keys / ⋯ row), 🔀 Tunnels and 📝 Snippets (each has its own panel with search, filters and favourites, see §9 and §8), 🪟 Workspaces (open on the row, *Manage…* at the bottom opens the full editor), 🔑 SSH Keys (copy a public key on hover), 🕒 History and ⊞ Tools (the catalogue in one column). The **main area never changes** — your terminal tabs, or the Dashboard when none is open — so you can look something up without leaving the session. **Click the lit icon again** (or `Ctrl+Shift+H`) to close the panel; the bar stays. **Drag the panel's right edge** to resize it (200–520 px, remembered). 🏠 goes home and 📁 opens the SFTP page as a tab. **The bottom panel** (`Ctrl+J`, the ⬒ icon at the bottom of the activity bar, or the palette) docks under the terminal with three tabs: 📊 **Monitoring** (the same cards as the floating dock, in a grid — in this theme starting Monitoring opens the panel instead of the dock), 🔌 **AI (MCP)** (each command an outside AI runs on your servers through the MCP server, with on/off and a count of commands waiting for your approval; see §14E) and 🔀 **Tunnels** (every tunnel in a two-column list, with Start/Stop, Edit, Details and Delete on each row). Drag its top edge to resize (120–600 px); height, tab and whether it is open are remembered. The tabs stay mounted, so a half-filled tunnel form survives switching between them.

**The Hosts page** (Navigator → Hosts) is the host book in the main area:
- **★ Favorites** first, as wide rows with the group's name on the right.
- **Groups as folder cards** — colour band, host count, `x/y up` from the server connection check, default user, a PRODUCTION badge, and the same **`⋯` menu** as the sidebar (*open the whole group · edit · delete*). **Click a card to step inside**: a `← Hosts` breadcrumb, the group header with **⊞ open all N panes**, **+ Host** (that group pre-selected) and `⋯`, and every host as a row.
- **All hosts** come last as one flat list sorted by name, each row naming its group — for when you don't remember which folder a machine lives in. (Hosts with no group appear here too; a search still lists them under *Ungrouped*.)
- A **host row** shows the status dot, label, `user@host:port`, a badge for VNC / RDP / Telnet / Serial and for jump hops (`⛓1`); hover it for the same actions as the sidebar row — favorite, notes, split, SFTP, duplicate, edit. Click the row to connect.
- **Search** in the page header flattens everything into one list grouped by group name, so a match never hides inside a folder; type `user@host[:port]` and a *Connect to …* button appears, exactly like the sidebar's quick connect. Enter with exactly one match opens it.
- **+ Host**, **+ Group** and a **`⋯` import/export menu** (ssh_config, cloud import, export) sit in the header. A host whose group was deleted is listed under *Ungrouped* rather than disappearing.

**Other pages**: **SFTP** is the file manager with the host chosen *afterwards* — see section 4. **History** lists every recent connection the vault remembers (up to 50), naming the host when it was a saved one and marking quick-connect targets as *not saved as a host* — click to reconnect. **Tunnels / Snippets / SSH Keys / Workspaces** are the dialogs you already know, embedded as pages; together with History they lay their rows out in **two columns** when the main area is wide enough (about 770 px) and fall back to one column in a narrower window. **Tools** is the *All features* catalogue.

**Test**: Settings → Appearance → pick *Navigator* → the left column turns into the menu with *Hosts* selected, no Dashboard entry and no 🏠 in the tab bar; click ⚙ at the top of the menu → *Menu layout* lists nine entries with Hosts locked and Dashboard unticked, tick *Dashboard* → it appears at the top of the menu, untick *Snippets* → it leaves the menu, drag *Tunnels* above *SFTP* → the order changes and survives a restart, *Reset to default layout* → back to the original; click *Tunnels* in a wide window → two columns of tunnel rows, narrow the window below ~980 px → one column; click a group card → its hosts appear with a `← Hosts` breadcrumb; open one → the terminal tab opens and 🏠 dims; click *Hosts* in the menu → you are back on the same group; type part of a host name → a flat list; press `«` → icons only; switch back to *Infra default* → the old sidebar returns with your groups still folded the way you left them. Pick *Workbench* → a narrow icon bar plus a panel showing the host column; click 🔀 → the panel switches to tunnels with Start/Stop on each row; click the lit 🔀 again → the panel closes and the bar stays; drag the panel's right edge → it resizes, and the width survives a restart.

---

## 2. Managing Hosts / Groups / Keys

### Host
- Left sidebar → **+ Host**. Fill in name, hostname/IP, port, username, auth method.
- **Test connection** (next to Cancel in the Add / Edit host dialog) connects with what is typed in the form, then disconnects. Use it before saving. Nothing is saved and no command runs on the server; a password left empty uses the saved one, and a missing one is asked for.
  - **SSH**: a real login, through the jump hosts. Success shows the time it took and the jump hosts used. Failure names the machine that failed and the reason, for example *gate-01: The server did not accept this username, password or key*. The first time, the app shows the host key and asks you to accept it, as in a normal connection.
  - **Telnet, VNC, RDP**: only checks that the port is open. **Serial**: only checks that this computer has the COM port. The result says that login was not tested.
  - A **login script** is not run, and the result says how many steps were left out. Open a terminal to check it.
- **Labels** say what a host is for. Five are ready to use (**Production, Staging, Development, Test, Local**), and you can type your own, up to 24 characters each and 8 per host.
  - **Add them** in the Add / Edit host dialog: click a label to turn it on or off, or type a new one and press Enter. On the Hosts page you can also use the `⋯` menu of a row → **Labels…**. To label many hosts, tick them and click **Label**. The menu stays open, so you can add several; a dash in the box means only some of the selected hosts have that label.
  - **Where they show**: the Hosts page, the sidebar, the server pickers and the top of each terminal pane. Narrow places use a short form (PROD, STG, DEV) and `+2` for the rest; hover to read them all.
  - **Find hosts by label**: on the Hosts page, click a label under the groups to list only its hosts and click it again to clear. The search boxes of the app also match label names.
  - **Production is more than a colour**: the host is treated like one in a PRODUCTION group (§1), so a dangerous command asks you to retype its name. A host in such a group shows Production with a dashed border; to remove it, change the group. The other labels change nothing in how the app behaves, and a *Staging* label does not relax the checks of a PRODUCTION group.
  - Short forms are understood: `prod` or `prd` becomes Production, `stg` becomes Staging, `dev` becomes Development. Labels are part of the host, so Sync carries them to your other computers.
- Click a host to connect; hover to reveal **⭐ pin**, **split** (⊟), **SFTP** (📁), **edit** (✏).
- **Notes**: the host editor has a **Notes** field (Markdown, **encrypted** in the vault) — record the server's purpose, handoff info, app passwords… Hosts with a note show a **📝** button in the sidebar for a quick read-only view; synced with the host.
- **Favorite hosts**: hover a host → click **⭐** to pin it. Pinned hosts appear in the **★ Favorites** block of the sidebar (top by default — you can move or hide that block, see §1C) for quick access, still filtered by the search box. Click ⭐ again to unpin. Stored **on this machine** (not synced). *Test: pin a host → it shows under ★ Favorites; it persists across app restarts.*

### Authentication — 7 methods
| Method | When to use |
|--------|-------------|
| **Password** | Type a password; leave empty = prompt on every connect |
| **SSH Key** | Pick a key imported/generated in the Keys panel |
| **SSH Key + Password** | 2-factor login — the server requires *both* a key **and** an account password (`AuthenticationMethods publickey,password`). Pick a key and enter the password (leave it blank to be prompted at connect). Reuses the group's key when inherited. |
| **SSH Agent (OS)** | Use the Windows/OpenSSH agent or Pageant (incl. FIDO2 sk-keys) |
| **Secret manager** | Fetch the password from 1Password/Bitwarden/Vault at connect time (see §14B) |
| **No authentication** | Server lets you straight in (auth none / empty password) |
| **(inherit from group)** | Use the group's default configuration |

### Keys (the **Keys** button)
- **Generate a new key**: creates an ed25519 pair; the private key is encrypted in the vault. Click **Copy pub** to paste into `~/.ssh/authorized_keys` on the server.
- **Import a key**: paste a private key (OpenSSH/PEM/PuTTY), enter a passphrase if any.

### Groups + inheritance
- Menu `⋯` → **Manage hosts** → **Create group**. Set defaults: username / auth method / key / env / startup snippet. (To edit or delete one later: the group's **`⋯`** button in the sidebar — see §1C.)
- Hosts in the group that leave those fields empty **inherit** from the group.
- **Test inheritance**: create a group "Production" with default username `deploy` → create a host with username left blank → connect and it uses `deploy`.

---

## 3. Advanced SSH connections

### Quick Connect
Type `user@host` or `user@host:port` directly into the sidebar search → Enter to connect immediately (no need to save a host). The 50 most recent connections appear under **Recent**.

### Jump host (multi-hop ProxyJump)
- Edit host → **Advanced** → add jump hosts in order. Equivalent to `ssh -J hop1,hop2 target`.
- Each hop verifies the host key and prompts for its own password if needed.
- **Note**: this kind of jump authenticates **from your machine** through a tunnel. If the target only accepts a key already present **on the gate** (and won't accept your credentials from outside) → use **Login script** below instead.

### Login script (su → ssh, or nested ssh) — not in Termius
- Edit host → **Advanced** → **Login script** → the **"Template: su → ssh"** button, or add steps yourself.
- Each step: **wait for a string** (e.g. `assword`, `$`) → **send a command**. Tick 🔒 if it's a password (encrypted in the vault).
- Real example (web-01 via a gate):
  - Host `web-01`: hostname = `gate.example.com` (gate), auth = the gate's.
  - One-step login script: wait for `$` → send `ssh deploy@web-01`.
  - On connect → the app SSHes into the gate then types `ssh web-01` → you land directly. Re-runs on auto-reconnect too.

### TOTP 2FA autofill (`{{totp}}`) — hands-free verification codes
- Host asks for a **Google Authenticator code** on login? Edit host → **Advanced** → **TOTP 2FA** → paste the account's **base32 secret** (the string behind the QR code; encrypted in the vault, never sent to the UI).
- In the login script, add a step: wait for `Verification code:` (or whatever the prompt says) → send **`{{totp}}`**. The app replaces the token with a **fresh 6-digit code at the exact moment the step is sent** — safe even on slow multi-hop chains.
- RFC 6238 compatible (Google Authenticator / FreeOTP / server-side `google-authenticator` PAM). Applies to interactive terminal sessions; Bulk/Monitoring/SFTP exec paths leave the token untouched.

### tmux — auto-resume the session on network drops (per-host)
- Edit host → **Advanced** → tick **"tmux — auto-resume session on drop"**. After login the app runs `tmux new-session -A -s ic-main`.
- Network drops → the app reconnects → **re-attaches** the still-running tmux session on the server (running commands/server-side scrollback intact). Even if the app gave up after 3 retries, **reopening the host** re-attaches it.
- **Requires**: `tmux` installed on the server. Note: the startup snippet runs in the shell **outside** tmux; opening the same host in 2 tabs "mirrors" (same tmux session).

### Other
- **Agent forwarding** (`ssh -A`), **env vars** (sent after login), **startup snippet** (auto-runs after login) — all under Advanced.
- **known_hosts (TOFU)**: the fingerprint is shown for verification on first connect; if the host key changes → a red alert (anti-MITM).
- **Auto-reconnect**: on a drop, it retries 3 times (yellow status in the terminal).

---

## 4. SFTP (file transfer)

**Two ways in.** (1) **From a host**: the 📁 button on a host row (sidebar or Hosts page) opens an SFTP tab already connected to that host. (2) **From SFTP itself** — new: 📁 **SFTP** in the Navigator menu, or in the Infra theme via `⋯` → SFTP, the Dashboard grid, *All features* or the palette (opens as a tab). The page starts with **your local files on the left** and a *Connect to host* card on the right. The header shows whether a host is open (*Not connected*, *Connecting…* or `user@host` in green). **Select host** lists your SSH hosts by group, favorites first, with a search box (Enter picks the only match); the **▾** next to it lists up to six favourite or recently used SSH hosts for one-click access. The chosen host's files then appear on the right, in place. **Change host** / **Disconnect** are in the header. The *Sync* card on the right opens the *Folder sync* tool. In the Navigator theme the connection survives switching to other menu entries and back. Only SSH hosts are listed, because SFTP runs over SSH.

**Open**: hover a host in the sidebar → click the 📁 icon.

- Two panes: **Local** and **Remote**, each with one toolbar:
  - the **path box** (type a path, Enter to go there, Esc to undo the typing) with a **☆** that bookmarks the open folder;
  - **← →** go back and forward through the folders you visited, **↑** goes to the parent;
  - **⟳** refreshes, the folder-with-plus button makes a new folder;
  - **Upload** (Local pane) or **Download** (Remote pane);
  - the **filter** button, which shows or hides the column on the left. A dot on it means a view or filter is on.

  When a pane is narrow, the path box moves to a row of its own.
- **The left column** appears by itself when the pane is wide enough (about 680 px):
  - *All*, *Folders*, *Files*, *Recent* (changed in the last 7 days, newest first) and *Bookmarks*;
  - filters by file type: Code, Config, Document, Archive, Image, Other, each with a count. Ticking several shows files of any ticked type. Folders always stay visible under *All*, so you can keep moving around. *Clear filters* turns them all off.
  - *Bookmarks* lists the folders you starred. Click one to open it. Bookmarks are kept on this computer: one list for the local disk and one per host, up to 30 each.
- **The file list**: double-click a folder (or select it and press **Enter**) to enter it, **Backspace** goes to the parent. Click a column header to sort by it, click again to reverse. *Modified* and *Type* columns appear when there is room.
- **Selecting several files**: click a row to select it, **Ctrl+click** to add or remove one, **Shift+click** for a range, the checkbox in the header or **Ctrl+A** for everything shown, **Esc** to clear. The bar under the list shows how many items there are and how many are selected.
- **Upload** sends what is selected on the Local pane into the folder open on the Remote pane; **Download** does the reverse (recursive for folders). Without a host, *Upload* is greyed out. Transfers go into a **queue** shown at the bottom: two files run at a time per host and the rest wait, so you can keep browsing and queue more while it works.
  - The header line shows how many files are running, waiting and done, the **current speed** and the **time left**.
  - A transfer that fails for a passing reason is **retried automatically** up to two more times (after 2 s, then 8 s); the row shows the countdown. A missing file, no permission, a full disk or a closed connection is not retried, because it would fail the same way.
  - On a failed row, **↻** retries it; **↻ Retry failed** retries all of them. **✕** removes a row that is waiting or finished, and **Clear finished** tidies the list.
  - Queuing the same file to the same destination again while it is still pending is ignored.
  - A file that is already being transferred cannot be paused or cancelled yet. Closing the SFTP tab or disconnecting stops everything still queued for that host.
- **Rename** and **Delete** sit in the bar under each pane. Delete is recursive, works on the whole selection and asks once before deleting. The **⋯** next to them has *Select all*, *Clear selection* and *Copy paths* (the selected items' full paths, one per line, or the open folder when nothing is selected).
- On the Remote pane the **⋯** menu also has **chmod** (octal) and **Edit in local editor**. Edit opens the remote file in your default editor, and **saving auto-uploads** it.
- **Compress** / **Extract** (also in the Remote pane's ⋯ menu) run on the server itself, so nothing is downloaded to pack it.
  - **Compress** turns the selected file or folder into `<name>.tar.gz` next to it.
  - **Extract** unpacks the selected `.tar`, `.tar.gz`/`.tgz`, `.tar.bz2`/`.tbz2`, `.tar.xz`/`.txz` or `.zip` into a **new folder** named after the archive.
  - Neither ever overwrites: if the name is taken you get `site-2.tar.gz` or `site-2/`, and the message tells you the name that was created.
  - On a host reached through a login script (`ssh` / `su` / `sudo`), the command runs on the inner host as the same user the pane is browsing as.
  - The server needs `tar` (and `unzip` for zip files); if one is missing, the message names it. The app waits up to 30 minutes; a single `.gz` file that is not a tar is not handled. If extracting fails part-way, the partly filled new folder is left for you to inspect or delete.

### SFTP over an inner host (nested-ssh) — a standout
For a host reached via the login script `ssh deploy@web-01`, SFTP **enters web-01 itself** (doesn't stop at the gate) by running `ssh deploy@web-01 -s sftp` on the gate. No extra configuration.

**Test**: open SFTP for `web-01` → the Remote pane should be `/home/deploy` **on web-01**, not the gate's.

---

## 5. Terminal & Multi-pane

| Feature | How |
|---------|-----|
| **New tab** (local) | `Ctrl+Shift+T`, or the `+` button (chevron to pick a shell: PowerShell/cmd/Git Bash/WSL) |
| **Add a pane to a tab** | `Ctrl+Shift+D` adds a local pane; the **⊟** icon on a sidebar host opens it into a new pane of the current tab |
| **Merge tabs ⇄ split** (the **⊞ Split** button) | Click **⊞ Split** in the toolbar: merge **ALL open terminal tabs** into panes within one tab (so Broadcast spans them); click again to split back into separate tabs. Scrollback is preserved across merge/split |
| **Open a whole group** | The **grid** button on a group header in the sidebar (or the **Open group** command in the Command Palette): opens every host in the group as pre-split panes in one tab — ready for Broadcast |
| **Split layout** | The **▼** next to **⊞ Split ON**: pick **Auto grid** / **Side by side** / **Stacked** / **Main left** / **Main top**. Also in **Settings → Terminal → Split layout** (global default) |
| **Pane frame** | **Settings → Terminal → Pane frame**: **Compact bar** (status dot + title + ✕) or **Mac style** (rounded corners + a round red close button) |
| **Command palette** | `Ctrl+Shift+P`, or the **Commands** button at the right of the tab toolbar (the ⚙ button next to it opens Settings) |
| **Rearrange panes** | **Drag a pane's title bar** onto another pane: the two **swap places**. Drop anywhere on the target — its whole area lights up, not just the title bar. Only those two move, everything else stays where it is; in **Main left / Main top** that means dropping a pane onto the big one promotes it to main. Only the title bar is draggable, so selecting text inside a terminal still works. The **⋮** menu (move left/right, set as main) is unchanged |
| **Resize panes** | **Drag the divider** between panes (whole column/row resizes); **double-click** a divider to reset to equal sizes. For **Main left/top** you drag the main/secondary split |
| **Broadcast** | The **📡 Broadcast** button or `Ctrl+Shift+B`: type in one pane → it's sent to **ALL panes** in the tab |
| **Switch tabs** | `Ctrl+Tab` / `Ctrl+Shift+Tab` |
| **Reorder tabs** | **Drag a tab** along the bar and drop it where you want. An accent line shows where it will land — left half of a tab means *before it*, right half means *after it*, and the empty space past the last tab means *to the end*. Dragging near either edge scrolls the bar, so a target that's off-screen is still reachable. Dropping does **not** switch tabs, and nothing is reconnected — the sessions keep running exactly as they were |
| **Close tab/pane** | `Ctrl+Shift+W`, or `✕` on the tab/pane, or middle-click the tab |
| **Find in terminal** | `Ctrl+F` |
| **Jump between prompts** | `Ctrl+↑` / `Ctrl+↓` — scroll straight to where each command started instead of hunting through its output. The first `Ctrl+↑` lands on the command you just ran, or on the start of the one still running. The prompt flashes so you can see where you are even when it is already on screen. Needs shell integration (§15P); without it the keys reach the terminal as before and a one-time hint says why nothing jumped. Rebind in **Settings → ⌨ Keyboard shortcuts** |
| **Colour errors and warnings** | Automatic — see §5E |
| **Copy / Paste** | `Ctrl+Shift+C` / `Ctrl+Shift+V` — **rebind in Settings → ⌨ Keyboard shortcuts**. Pasting goes through the bound combo or right-click only; plain `Ctrl+V` no longer auto-pastes (standard terminal behavior) |
| **Copy with the mouse** | Select text → **left-click inside the highlight** = copy (a *"Copied"* toast confirms) |
| **Paste with the mouse** | **Right-click** anywhere in the terminal = paste the clipboard at the cursor (respects Broadcast) |
| **Wheel prints `65;53;18M…` garbage?** | A remote program left xterm **mouse reporting** on (or an escape sequence sneaked in while `cat`/`tail`-ing a log). Type `reset` in that shell to clear it; holding **Shift** while scrolling always bypasses mouse reporting |

### Test Broadcast (the "type once, run on many servers" feature)
1. Open SSH to web-01. 2. Hover web-02 in the sidebar → click **⊟ split** → two panes side by side.
3. Click **📡 Broadcast ON**. 4. Type `uptime` → both panes run it.

> Faster: put web-01 + web-02 in the same group → click the **grid** button on the group header → both open as panes → turn **Broadcast ON**. Or, if you already have several separate tabs, click **⊞ Split** to merge them all into panes in one tab.

---

## 5B. Appearance & background — `⋯` → Settings

Settings opens as a **full-screen page** with a category rail on the left — **Appearance**, **Background image**, **Terminal**, and **Sensitive command guard** — and a scrollable pane on the right. Press **Esc** or the **✕** in the header to close it.

- **UI layout**: *Infra default* / *Navigator* — see **1D**. **Theme**: Dark / Light / **Neon** (night blue-violet with glowing card borders, applied across the whole app: the host column and the Navigator menu, the Dashboard and the infra office, *All features*, Settings, the terminal frame, every dialog, menu, button and notification, and the tools down to their tables and text boxes). While you use Dark or Light, a **✨ New Neon theme** button sits at the right end of the tab bar. It pulses until you first open it, and opens a preview with **Try Neon** / **Later** / **Don't show again**. *Try Neon* switches the app at once and offers **Keep Neon** or **Back to** your previous mode. After you have tried it or dismissed it, the button is gone for good, and this setting is the place to switch. **Language**: Tiếng Việt / English / 日本語. Changes apply instantly and persist across launches. You do not have to open Settings for it: since v0.15.7 a **🌐** button showing the current language code (`VI`, `EN`, `JA`) sits at the right end of the tab bar in every layout, and on the unlock screen next to the app name, so you can pick a language before you sign in. Each language is listed in its own script, so you can find your way back even after picking one you cannot read. The Command Palette (`Ctrl+K`) also has one entry for each other language, such as *🌐 Ngôn ngữ · Language · 言語: English*; type `language` to find them.
- **Background image**: set a wallpaper that shows faintly behind the **whole window** (behind both the sidebar and the terminal); chrome (sidebar/tabs/status) becomes translucent to reveal it, while modals/menus stay opaque for readability. Three ways to set it:
  - **Built-in images** — click one of the nine pictures to use it right away. The first five are dark and suit the dark and Neon themes; **Blossom room**, **Sunny desk**, **Wisteria lab** and **Crystal lab** are bright and suit the light theme. An image of your own is kept and shows up as the first tile, **Your image**, so you can switch back.
  - **Choose image…** — pick a local file.
  - **Paste an image link** in the box and click **Add** — works with direct image URLs (e.g. ending in `.jpg`/`.png`) and with **Google Drive** / **Dropbox** share links (the app rewrites those to a direct-download form for you). For Google Drive, set the file's sharing to **"Anyone with the link"** first — a private link returns a login page and is rejected. The link is fetched once in the background; only a local compressed copy is kept (so the wallpaper still works offline).

  Then adjust:
  - **Fit**: *Cover* (fills, may crop) / *Contain* (shows the whole image, no crop).
  - **Position**: Center / Left / Right / Top / Bottom.
  - **Opacity** (5–100%) and **Blur** (0–24px) — lower opacity or raise blur if text is hard to read over a bright image.
  - **Remove** to clear the background. With a built-in image on, this keeps your own image; with your own image on, it deletes the stored copy.
- The image is auto-compressed and stored **on this machine** (not synced) — everyone picks their own. Switching to a different image or link replaces the previous one (nothing accumulates).
- **Themes from plugins** (since v0.15.0): themes that come with installed plugins appear under **Theme**, with a preview. See §16B-G.
- **Accent color**: a color picker sets your own accent (primary buttons, selection borders…) on top of the dark/light theme; a Reset button restores the default.
- **🎨 Custom palette (Theme studio)**: a collapsible section in Settings → Appearance to customize **11 UI colors** (Background, Sidebar/bars, Modals, Inputs, Hover, Borders, Text, Muted text, Danger, Success, Warning). Click a swatch to change it → **applied live**. Overrides are stored **separately per colour mode** (dark, light and neon), so switching between them stays correct. The **✕** next to a color clears that override; **Reset to default** clears them all.
  - **Export / Import theme**: click **Export / Import theme** → a JSON box shows the current theme (accent + palette). **Copy** to share/back up; paste another JSON and **Apply** to load it. (Stored on this machine, not synced.)
- **Terminal**: adjust **font size**, **line height**, **cursor style** (block/bar/underline), **GPU acceleration (WebGL)**, **Split layout** (default arrangement for split panes), and **Pane frame** (Compact bar / Mac style). Applies instantly to all panes.
- **Font**: a dropdown of the fonts **actually installed on this machine**, grouped as *Fonts on this machine* and *Fonts you added*. The app reads the real family name out of each font file (filenames don't tell you — `segoeui.ttf` is "Segoe UI"), so what you see is what CSS will accept. **↻** re-scans, for when you install a font while the app is running; **↺** restores the default.
  - The **sample line** below the dropdown renders `ilI1 O0 {}[]() <=> --> │├─┤` and a shell prompt in the font you're considering — the characters that actually matter in a terminal.
  - Two warnings worth paying attention to. *"This machine doesn't have X"* means your `font-family` names a font you don't have, so the terminal has been quietly rendering with something else — worth knowing, since the default stack starts with `Cascadia Mono`, which is not present on every Windows install. *"X is not monospace"* means columns won't line up and box-drawing characters will break.
  - **+ Add a font file** — pick a `.ttf` / `.otf` / `.ttc` / `.woff` / `.woff2` you downloaded and it becomes usable in the terminal **without installing it into the operating system**. Handy on a locked-down machine, or when you don't want a one-off font cluttering your system list. The file is copied into the app's data folder (up to 8 fonts, 2 MB each) and stays on this machine — it isn't synced. If the family name the app read from the file looks wrong, edit it in the row.
  - **Type a CSS stack** reveals the old free-text field, for when you want several fallbacks in a specific order rather than one family.
- **Mouse cursor**: pick the pointer for the whole app, terminal included. Two groups: **six of your operating system's own** (hand, crosshair, cell, I-beam, grab) and **thirteen drawn by the app** — white / black / accent-colored arrow, ring, dot, 8-bit pixel, plus sword, heart, pine tree, rocket, pencil, lightning and cat's paw. Text fields keep their own I-beam. The app-drawn ones carry a dark halo under a white rim so they stay visible on the black terminal, on light panels and on a busy background image.
  - **Each cursor has two states**: normal, and a **hover state** used whenever you're over something clickable — a button, a link, a checkbox. Choose the sword and buttons show the sword too, scaled up slightly with a glow in your accent color, instead of the browser's hand. Both states are generated from the same drawing, so they always match. The OS cursors pair up the conventional way (grab → grabbing, the others → the hand).
  - **Hover a tile** to preview its normal state, and use the **try-out strip** below the picker to see all three at once: *Normal*, *Clickable*, *Text field*.
  - **Add your own** with **+ Add from an image file** — PNG, GIF, WebP, SVG, CUR or ICO. Worth knowing before you go looking for cursors to download: **Windows `.ani` files cannot work here** (no browser engine can animate a cursor), and an animated GIF only ever shows its first frame — so download the static image, not the animated cursor pack. Images larger than **128×128** are scaled down automatically, because Chromium ignores anything bigger *without reporting an error* — the cursor would simply never change.
  - The **dashed slot** next to each of your own cursors is its hover image — optional. Leave it empty and hovering a button falls back to the normal hand; fill it and your cursor behaves like the built-in ones.
  - **X / Y** on each row is the **hotspot**: which pixel of the image is the actual pointing tip. Leave it at `0, 0` for an arrow; for a ring or crosshair set it to the middle of the image, otherwise your clicks land offset from where the cursor appears to be. The hover image **shares this hotspot**, so choose one the same size as the normal image.
  - Cursors are stored **on this machine** (not synced), and the app deliberately ships none of the well-known third-party cursor themes — they carry their own licences. Download the one you like and add it here.

---

## 5C. Workspaces (save & restore a layout) — `⋯` → Workspaces

**What it is**: save your current layout (all tabs + split panes + Broadcast state) as a named workspace and restore it in one click. Great for repeating familiar layouts (e.g. "Monitor cluster" = web-01+02 pre-split + Broadcast).

**Use**:
- Open the tabs/splits you want → `⋯` → **Workspaces** → name it → **Save**.
- Restore: pick a workspace → **Open** (adds to your current tabs). **✏** renames, **✕** deletes.

> A workspace saves **terminal and SFTP tabs**. Tool tabs (Monitoring, Compare, Local dev, Tunnels, Processes, Services, AI Assistant) are **not** part of it — they hold no session, so reopening one from the `⋯` menu or the palette is a single click.

**Notes**:
- Opening a workspace creates **fresh SSH sessions** (re-login, no old scrollback).
- Opening **adds** tabs (doesn't close current ones) — opening twice doubles the tabs.
- Stored **on this machine** (not yet synced); it only references hosts by ID, so any host synced to another machine can be opened there. A deleted host's pane is skipped (a soft error), without blocking the other panes.

**Test**: open web-01, split in web-02, turn on Broadcast → Save as "ST monitor" → close all tabs → Workspaces → Open "ST monitor" → both panes reopen side by side with Broadcast already on.

---

## 5D. Sensitive command guard — `⋯` → Settings → Sensitive command guard

**What it is**: a safety net for destructive commands. When you press **Enter** on a command that matches your watch-list, a confirmation popup appears **before** the command runs. It's aimed at the classic accident — pressing **↑** to recall a command and running the wrong one.

**Why it catches ↑-recalled commands**: it reads the **actual command line from the terminal buffer**, not your keystrokes. When you recall a command with ↑, the client only sends `↑`; the command text is echoed back by the server. Reading the buffer is the only way to know what's really on the line — so history-recalled commands are guarded just like typed ones.

**Defaults** (on out of the box): `rm -rf`, `rm -fr`, `rm -r`, `sudo rm`, `mkfs`, `dd if=`, `dd of=`, `shutdown`, `reboot`, `poweroff`, `halt`, writing straight to a disk device (`… > /dev/sda`), and the classic fork bomb.

**Configure**: Settings → **Sensitive command guard**.
- Toggle the whole feature on/off.
- Edit the list — **one pattern per line**. A plain pattern matches when the command **starts with** it at a command position (e.g. `rm -rf` matches `rm -rf build` and `cd /tmp && rm -rf build`, but not `warm -rf`). Wrap a pattern in `/…/` to use a **regex** (e.g. `/>\s*\/dev\/sd/`).
- **Restore defaults** brings back the starter list.

**Behavior**:
- The **Cancel** button is focused by default, so a reflexive second **Enter** cancels — you have to deliberately choose **Run anyway** to proceed. Cancel leaves the command sitting at the prompt so you can edit it.
- It adds **no per-keystroke latency** (the check runs only on Enter) and automatically **stands down inside full-screen apps** (vim, less, htop…) so it never interrupts an editor.
- It matches by text, not by parsing the shell, so it errs toward asking (e.g. `grep reboot` triggers the `reboot` rule) — a false prompt is safer than a missed `rm -rf`. Trim the list if a pattern is too eager.

**Test**: type `rm -rf /tmp/nothing-here` → press Enter → the confirmation popup appears. Press **↑** to recall it and Enter again → it's still caught. Open `vim` and type `rm -rf` on a line → Enter does **not** trigger it.

---

## 5E. Highlight & alerts — `⋯` → Settings → 🖍 Highlight & alerts

**What it is**: the terminal colours the words that matter as output arrives. Out of the box, `error`, `fatal`, `failed`, `exception`… are red, and `warn`, `deprecated` are yellow. Any pattern can also **alert** you, which is meant for a log you `tail -F` in one tab while you work in another.

**Patterns**:
- Plain text is case-insensitive: `Out of memory`. Wrap a pattern in `/…/` for a regex: `/\bOOM\b/` is case-sensitive, and `/\bOOM\b/i` is not.
- **Colour**: red, yellow, green, blue or purple. The swatches show the real colours for your current light/dark theme.
- **Matched text only** colours just the match, with its own background and text colour. **Whole line** gives the line a soft background and keeps its original text colours.
- **Order matters**: where two patterns overlap, the higher one wins. Use ▲ ▼ to reorder.
- A pattern that could freeze the terminal (nested repetition such as `(a+)+`) is refused with an explanation. So is one that matches an empty string, which would match everywhere.
- **Try it**: paste a real log line into the box at the bottom. You see exactly how it will be coloured and whether it would raise an alert.
- **Restore default patterns** brings back the starter set.

**Alerts**: tick **Alert** on a pattern. When a **new** line matches while that pane is out of sight (another tab is active, or the app window is not focused):
- a notification pops up with the line;
- it is recorded in the **notification center** under the **🖍 Terminal** filter;
- the character reacts, as it does to a monitoring alert. When the app is in the tray, this includes the desktop character.

**Rules that keep alerts useful**:
- **At most one alert per minute, per pattern, per pane.** The next one says how many matching lines were folded in, so a burst of 500 identical errors is one alert.
- While you are looking at the pane, there is no alert. The colour is enough.
- Output that was already there is coloured but never alerts. This covers reopening a pane after merging or splitting tabs.
- **The notification center keeps the pane name and the pattern, not the log line.** A log line can contain a token or a password, and the notification store on disk is not encrypted. The full line is in the pop-up and in the terminal.

**What is never coloured**:
- Lines you typed yourself. `grep -i error app.log` does not colour, or alert on, your own command.
- Full-screen programs (vim, less, htop).
- In a single huge burst (`cat` of a 200,000-line file), only the last 3,000 lines are scanned.

The colours follow the text when the screen is redrawn. After `clear` or `Ctrl+L`, old colours do not stick to new text. When a multi-line progress display (`docker pull`, `apt`) rewrites a line in place, the colour follows the new content.

**Test**:
1. Open an SSH tab. Run `echo "2026 [error] upstream timed out"` → `error` turns red, while the `echo` line you typed stays plain.
2. Add a pattern `OOM` and tick **Alert**.
3. In that tab run `sleep 5; echo OOM`, then switch to another tab within 5 seconds. A notification appears, and the bell's **🖍 Terminal** filter has the entry. Run the same command and stay on the tab: the line turns red, but there is no notification.

---

## 6. Telnet & Serial

- Edit/Add host → **Protocol**: **Telnet** (host + port 23) or **Serial (COM/USB)**.
- Serial: a dropdown **auto-lists connected COM ports** + pick a **baud rate** (9600…230400). For switch/router consoles over a USB-serial cable.
- **Test Serial**: plug in a USB-serial cable → add a Serial host → pick the port → connect → press Enter to see the device prompt.

---

## 7. Session logging

- On the tab toolbar: the **Log** button → writes the selected pane's entire output to `…/logs/<timestamp>_<name>.log` (ANSI codes stripped).
- **While a pane is still connecting**, its connecting screen has its own **Log** and **Record** buttons, plus **Cancel**. Turning them on there captures the session from the first byte, including the server's greeting at login, which you would miss by turning them on after the shell appears. The connecting screen shows the target (`user@host:port`), the saved host name and a moving bar. The bar does not show a percentage because SSH does not report how far along it is. After a few seconds it also shows how long you have been waiting. When the pane is small, for example one of four split panes, the screen keeps only the target, the bar and the buttons.
- Command Palette → **📂 Open session log folder** to view files.
- **Test**: turn on **Log** → type a few commands → open the log folder → check the contents.

---

## 7B. Session Recording & Replay — `⋯` → Recordings

**What it is**: record a terminal session as **asciicast v2** (the asciinema standard) — raw + timing — to **replay like a video**. Different from logging (plain text for grep).

**Record**: tab toolbar → the **Record** button (next to **Log**). Turn on → records to a `.cast` file.
**Replay**: `⋯` → **⏯ Recordings** → pick one → **▶ Replay** → a player with **play/pause (⏸/▶)**, **restart (↺)**, a **seek bar**, and **1x/2x/4x/8x speed**.
**Export**: 📂 Open folder → the `.cast` file opens with `asciinema play` or the web asciinema-player.

**Test**: open a terminal → **Record** → type `ls`, `top` then `q` → stop recording → Recordings → Replay → try the seek bar + 4x.

---

## 8. Snippets (saved commands)

- Menu `⋯` → **Snippets**. Create a snippet with `{{variable}}` placeholders.
- Run: the **⚡** button on the tab toolbar → pick a snippet → fill in variables → tick target panes → **Run** (multi-session).
- **Test**: snippet `sudo systemctl restart {{service}}` → run with `service=nginx` across several sessions.

### The Snippets panel (Workbench theme)

Click 📝 on the activity bar. The panel lists every snippet, grouped by what the command does:

- **Groups come from the command itself.** The app reads the command from the start, skips `sudo`, `env`, `VAR=value` and flags, and files the snippet by the first command it knows: *System* (`df`, `ps`, `free`, `reboot`…), *Service* (`systemctl`, `service`, `supervisorctl`, `pm2`…), *Network / Connections* (`ss`, `curl`, `ping`, `dig`…), *Logs* (`tail`, `journalctl`, `dmesg`…), *Containers* (`docker`, `kubectl`…), *Packages* (`apt`, `yum`, `dnf`, `npm`…) or *Other*. A command the app does not know that mentions `/var/log/` or a `.log` file also goes under *Logs*. You cannot pick the group by hand: change the command and the snippet moves.
- Each group folds with a click on its header, and stays folded across restarts. While you search, every group opens.
- **Search** matches the name and the command, ignoring case and Vietnamese accents. The chips under it show *All*, one chip per group that has snippets, and *Favourites*. In a narrow panel the chips scroll sideways (mouse wheel works) and fade out on the right when there are more.
- **A row** shows an icon, the name and the first line of the command. `+2` means two more lines, and `{1}` means one `{{variable}}` to fill in. Then come **☆** to pin it as a favourite, **▶** to run it (the run dialog asks for variables and which panes to send to), a copy button, and **⋯** with *Run…*, *Copy command*, *Edit*, *Favourite* and *Delete…*. Double-clicking the name also runs it. In a narrow panel the ☆ and copy buttons go into **⋯** to leave room for the name, and a pinned snippet shows a small ★ instead.
- The filter button next to the search box turns grouping off (one flat list), shows only snippets with variables, and folds or opens every group at once.
- At the bottom: **+ New snippet** opens the editor straight on an empty form. **Import** and **Export** read and write a JSON file. Export writes every snippet. **The file is plain text that anyone can read, so keep passwords out of your commands.** Import skips a snippet whose name and command both match one you already have, and skips broken rows, then says how many it added and skipped.

**Test**: Workbench theme → 📝 → `df -h` sits under *System* and `sudo systemctl restart {{service}}` under *Service* with `{1}`; type `restart` → only matching rows remain, every group open; press ▶ → the run dialog asks for `service`; **Export** → save the file → **Import** the same file → *Imported 0 snippets, skipped N duplicates*; drag the panel down to 200 px → names stay readable and ☆/copy move into ⋯.

---

## 9. Tunnels (port forwarding) — `⋯` → Tunnels

| Type | Meaning |
|------|---------|
| **L (Local)** | A port on your machine → through SSH → destination (e.g. reach a remote DB as if local) |
| **R (Remote)** | A port on the server → back to your machine |
| **D (Dynamic)** | A local SOCKS5 proxy — browse the web through the server |

**Where the panel lives** — the popup is modal, so it blocks the app while you watch a tunnel come up. Two ways out, both in the Tunnels header (and in the Command Palette):

- **⊞ Open in tab** — the same panel as a tab; keep working, switch away and back.
- **⧉ Detach** — a small **always-on-top window** (like the detached monitoring window). Ideal while your DB client or browser covers the app: you still see each tunnel's status dot and can start/stop it. It shares the app's live tunnel events, so nothing reconnects. Close it (⧉ *Merge back*) to return.

**Order** — the list is sorted **by name, A→Z**, in the popup, the tab, the detached window and the Dashboard alike. Sorting is natural and case-insensitive: `db2` comes before `db10`, `DB2` before `db11`.

**Name your tunnels**: the tunnel editor has an optional **Name** field — give each rule a friendly label (e.g. *"Prod DB"*, *"Staging Grafana"*) so a long list stays readable. The list shows the name on top and the actual route (`:port → host:port`) underneath, so you always see where a named tunnel goes. Leave the name blank and it falls back to the route as before.

**Test SOCKS5**: + Tunnel → host `gate-01`, type **Dynamic**, bind `1080` → **Start** (green dot) → set SOCKS5 `127.0.0.1:1080` in your browser → traffic goes through the gate.
**Test Local**: type L, bind `13306`, dest `127.0.0.1:3306` → connect MySQL to `127.0.0.1:13306`.

**Local tunnel through a login-script chain (reach a DB behind nested SSH)**: if the **via host** is one you reach by a **login script** (e.g. `gate → app-01 → app-05`, where each hop is `ssh` typed inside the shell and won't accept a jump host), a **Local** tunnel forwards by running `nc <dest> <port>` on the innermost machine over the login-script chain (like Bulk/Monitor) — so you can reach a database only pingable from the deepest hop straight from your laptop.
- **Via host** = that login-script host · **Type** = L · **Bind** = e.g. `13306` · **Destination** = `<db-host-as-seen-from-the-innermost-hop>:3306` → **Start** → point your DB client at `127.0.0.1:13306`.
- Requires **`nc`** on the innermost machine. `ssh` hops can use a key or a **password**; nothing has to be installed on the intermediate machines.

### The Tunnels panel (Workbench theme)

Click 🔀 on the activity bar. The header shows how many tunnels are running, **+** to add one (the editor opens straight on an empty form), and **⋯** with *Open the tunnel manager*, *Open in tab*, *Detach*, *Start favourite tunnels*, *Stop all* and *Close panel*.

- **Search** matches the name, the route, the host and the ports, ignoring case and Vietnamese accents. The chips under it are *All*, *Running* and *Favourites*, plus *Errors* while a tunnel has failed. The filter button narrows the list by type (L, R, D) and, when your tunnels go through more than one host, by host. A dot on it means a filter is on.
- **A row** is coloured by its state: green running, amber starting, red failed, plain stopped. It shows **★** when it is a favourite, or a state dot that turns into ☆ on hover so you can pin it. Next come an icon for the kind of tunnel (database, web, SOCKS, remote or other, guessed from the port), the name, and the host and route underneath (or the error, in red). A running tunnel in a wide panel shows a small moving line, which only says it is running and does not measure traffic.
- **The state pill is the Start/Stop button.** Hover it and it says *Start* or *Stop*. On a failed tunnel its tooltip repeats the error, and a click tries again. In a narrow panel it shrinks to an icon.
- Click the name to open the details: the full route (with the bind address when it is not `127.0.0.1`), the host it goes through, the type, whether it starts with the app, the error, and buttons to copy the local address and edit. **⋮** has *Start/Stop*, *Copy address* (Local and Dynamic only), *Edit*, *Favourite*, *Start automatically when the app opens* and *Delete…*.
- At the bottom: how many tunnels there are, how many run and how many are stopped.

**Test**: Workbench theme → 🔀 → hover a stopped tunnel's pill → *Start*, click it → the row turns amber with *Opening…*, then green with *Running*; the header count goes up; type the port number in the search box → only that tunnel; click ★ on its row → it shows under *Favourites*; ⋯ → *Stop all* → every tunnel stops.

---

### Tunnels that start themselves, and the system tray

Click the ⚡ next to the ★ pin on a tunnel row (or tick ⚡ **Start automatically when the app opens** in its editor) and it comes up right after the vault unlocks — including the remembered auto-unlock, so on a machine with *Remember on this machine* the tunnel is simply there when the app is. A lit ⚡ means it is on; click again to turn it off. The flag is honoured once per app run: locking and unlocking the vault again does not restart a tunnel you stopped on purpose.

**Closing the window no longer quits the app.** ✕ hides the window into the **system tray**; tunnels, Monitoring and the server connection check keep running, and your tabs are untouched when you come back. The tray icon's tooltip says how many tunnels are up. **Left-click** the icon to reopen the window; **right-click** for the tunnel menu (on macOS a click opens the menu); **Quit** exits for real. The first time the window is hidden, a small card in the bottom-right corner tells you so, with the app icon and your theme colours. It closes by itself after a few seconds (it waits while the pointer is over it); the pin keeps it open, and clicking it brings the window back. If a hidden window needs your answer (a new host key, a password), it reappears by itself instead of the question timing out. To make ✕ quit as before: Settings → **Application** → turn *Closing the window keeps the app in the system tray* off.

**The tray menu shows the tunnels you starred**, not all of them — with a dozen or more saved, the full list ran taller than the screen. Since v0.15.6, on Windows and macOS, it is a panel the app draws itself, in your theme (Dark, Light or Neon) and language, instead of the system menu:

- **Open Infra Companion** at the top, and **Quit** at the bottom.
- **Tunnels**, with a count such as *2/14 running*, then the tunnels you starred ⭐. Each row has a dot for its state: green running, amber while connecting, red failed (the reason is written under the name), grey stopped. **Click a row to start or stop that tunnel**, without opening the app. Starred nothing yet? The panel shows whatever is currently *running* (the tunnels worth switching off) and says so.
- **The ⭐ at the end of a row** pins that tunnel to the tray or unpins it. It is the same star as in the tunnels list, so a change in one place shows in the other.
- **All tunnels** opens a list of every tunnel beside the panel, with a **search box** that matches the name or the port. Enter starts or stops the first match. Nothing becomes unreachable because it is not starred.
- **Start all** starts every tunnel that is not running, including the ones that failed. **Stop all** is for the moment before you close the laptop or change networks. **Restart all** stops and starts again the tunnels that are running or failed; a tunnel you stopped stays stopped. A button is greyed out when it has nothing to do.
- The panel updates while it is open, so you see a tunnel go from amber to green. Click outside it or press `Esc` to close it.

When the vault is locked the panel cannot list your tunnels. It shows a **clickable** line that brings the window up with the master password field focused, and **Stop all** if something is still running. While a theme from a plugin is on, it also shows **Use the default theme** (§16B-G).

**On Linux** the system menu stays, because the tray there does not report right-clicks: starred tunnels at the top level with a checkbox (tick to start, untick to stop), the rest under an **All tunnels** submenu, a line that reads *2/14 running*, and **Stop all tunnels (n)** whenever something is up. Windows and macOS fall back to the same menu if the panel cannot be drawn, so **Quit** is always within reach.

**Test**: click ⚡ on a tunnel row → it lights up; quit the app (tray → Quit) and start it again → after the vault unlocks the tunnel is running. Close the window with ✕ → the card appears in the corner, the tray icon stays, your DB client still connects through the tunnel; right-click the icon → the panel opens in your theme and the tunnel has a green dot, click it → it stops; hover **All tunnels** → the full list opens, type a port in the search box → only that tunnel, click its ⭐ → it joins the starred rows; **Start all** → every dot turns amber, then green; left-click the icon → the window is back with the same tabs. Settings → Application → turn the option off → ✕ quits.

## 9B. Remote Desktop — VNC & RDP (new)

Connect to a **graphical desktop**, tunneling through your SSH jump hosts when needed.

**Add the host**: + host → **Protocol = VNC** (default port 5900) or **RDP** (default port 3389) → hostname/IP of the target. Optionally add **Jump hosts** (the same picker as SSH) so the app SSHes through a gate and bridges to the target's VNC/RDP port. RDP also has an optional **username** field (pre-filled into the connection).

**Open it**: click the host row, or the **🖥️** button that appears on hover.

- **VNC** opens **inside a tab** — the remote screen renders via noVNC. Enter the VNC password when prompted; the view scales to the tab; if the connection drops there's a **Reconnect** button. Behind the scenes the app opens a local WebSocket↔TCP bridge on `127.0.0.1` (one-time token) that forwards through the jump chain to port 5900 — nothing is exposed on your LAN.
- **RDP** does **not** embed a window — the app forwards the target's `3389` to a local port and launches your OS RDP client (**Windows**: `mstsc.exe`; macOS/Linux: it opens the tunnel and tells you the `127.0.0.1:<port>` to point your client at). A small **🖥 RDP open** dock (bottom-left) lists active tunnels with a **Stop** button; closing the RDP window also tears the tunnel down.

**Requirements**: a real **VNC server** must be running on the target (e.g. x11vnc/TigerVNC on Linux, TightVNC/UltraVNC on Windows), or **Remote Desktop enabled** for RDP. The target must be **reachable** — same LAN, or through the jump chain. Note: Chrome Remote Desktop / TeamViewer are **not** VNC/RDP servers and cannot be used here.

**Limitation**: tunneling supports **jump-host chains** (SSH `-J` style). A target reachable only via an interactive **login-script gate** is not yet supported.

---

## 10. Bulk Execution (run a command across hosts) — `⋯` → Bulk Execution

**What it is**: run one command across N hosts **in parallel** (up to 8 at once), grouping output to spot divergent machines.

**Use**: it opens in a tab. Every SSH host is a tile, grouped the same way as in your address book — click tiles to select them (or a group header to take the whole group) → type a command (`uptime`, `df -h /`…) → **⚡ Run**. Each tile changes colour as its host finishes. Hosts that return identical output share a letter and a host whose output differs from the rest is outlined, so the odd one out is visible without reading every result; click a tile to read that host's output. While running there's a **Cancel** button (closes connections, stops queued hosts); closing the tab mid-run also cancels. Because it is a tab, you can keep working elsewhere while a long command runs.

**Runs through login scripts**: for a host reached via `ssh deploy@web-01`, the command runs **on web-01 itself** (the app does `ssh deploy@web-01 '<cmd>'`), not the gate.

**Test**: tick all 3 hosts → type `hostname; uptime` → each machine returns **its own** hostname (web-01/02 differ from the gate).

> Since v0.1.8 this matches SFTP: `su` / `sudo` steps and password-protected `ssh` hops are traversed too. Since v0.23.1 password hops no longer need `sshpass` on the gate. The app writes a small helper without the password to a private folder in the home directory, `/tmp` or `/var/tmp` of the gate and removes it afterwards, so one of those must be writable and not mounted `noexec`.

---

## 11. Monitoring Dashboard — `⋯` → Monitoring

**What it is**: real-time host health, **no agent required** (one SSH command reading `/proc` + `df` every 3s). Linux only. Designed to answer not just *"is it slow?"* but ***"why is it slow?"***.

**Use**: pick hosts → **Start monitoring** → the picker closes and a compact dashboard **docks to the top-right corner** — one card per host. The dock is translucent (hover to focus) and doesn't block anything: keep working in the terminal, open other modals, switch tabs — monitoring continues until you press **Stop** on the dock. Press **–** to minimize it to a `📊` pill at the bottom-right (polling continues; the pill's dot shows the worst host state). Re-opening `⋯ → Monitoring` pre-ticks the hosts being watched; **Start** replaces the watched set.

**Reading a card**: a coloured band down the left edge says how the connection is — green when the numbers are arriving, amber while it is still connecting, red when it failed (the error is printed in the card). Under the server name is how long the server has been up. **Load** comes first with its percentage in large type (normalised per CPU, so it can go past 100% on a busy server), a thick bar and the last minute of load drawn faintly underneath; then **CPU**, **RAM** and **Disk**, each with a bar that turns amber above 70% and red above 90%. Below them: the CPU breakdown (us / sy / wa / st), network ↓ in · ↑ out, open TCP connections, the busiest process, and one chip per service with how long it has been running. Hover any number for what it means. A card that is still connecting shows a server in a ring instead of empty space. The same card is used in the dock, the Monitoring tab, the Workbench bottom panel and the detached window. In the Workbench bottom panel it is a shorter version that fits the panel: Load is a bar row like the others, the extra figures sit on single lines that end in "…" when they do not fit (hover for all of it), and service chips use one row.

**Start monitoring when the app opens (⚡)**: while hosts are being watched, press **⚡ Start when the app opens** next to **■ Stop** (in the dock it is just the ⚡ icon; it is also in the Monitoring tab and in the Workbench bottom panel). The hosts you are watching **right now** are remembered, and the next time you open the app they are watched again as soon as the vault unlocks, including the remembered auto-unlock. It is the same ⚡ as a tunnel's *Start automatically when the app opens*. The button has three looks: grey = off; orange with a filled ⚡ = on for exactly these hosts (press to turn it off); orange dashed *Update auto-start* = on, but for a **different** set (you started again with other hosts), press to switch it to the hosts on screen. **■ Stop** only stops this session and keeps the setting. Locking and unlocking the vault never restarts monitoring you stopped. If a remembered host has since been deleted or is no longer SSH, the app says so when it opens and drops it from the list. The setting is per computer (stored with your host favorites, not in the vault).

**Picking hosts**: the picker shows hosts as cards (or a compact list: the two buttons at the top right switch, and the choice is remembered). Each card has a checkbox, the group, a 24-hour Load sparkline when the host has monitoring history, and a status: *Monitoring*, *Connecting* or *Collection failed* for hosts already being watched. *Online* / *Offline* only appear while the **server connection check** (11B) runs; without it the app does not know, so it shows nothing rather than guess.
- **The column on the left** narrows the cards to **all hosts**, one **group**, hosts **without a group**, or one saved 🗂 **workspace** (its SSH hosts). Each entry shows how many of its hosts are ticked (`2/4`). This replaces the old *Quick select* chips.
- **Select all / Clear** at the top tick or untick **the hosts shown**, so *pick a group in the column → Select all* ticks that whole group.
- **Search** matches host and group names. The first drop-down shows all hosts, only the ticked ones or only the unticked ones; the second filters by status (Online / Offline need the server connection check, and say so).
- The footer stays put while the dialog scrolls: how many hosts are ticked with the current Load / RAM / Disk thresholds, **Save thresholds**, **Open in tab** and **Start monitoring (n)**.

**Resize the dock**: drag the **◢** grip in the dock's bottom-right corner to make it wider/taller (drag the header to move it).

**Pop it out into its own window (📌 always-on-top)**: press **⧉** in the dock header to detach the monitor into a **separate, always-on-top window** that stays visible **even when you minimize or hide the main app** — handy on a second monitor or while you work in another program. It shows the same live metrics (no extra SSH connections), and the in-app dock hides while it's open so there's only one monitor on screen. Drag its header to move it, drag edges to resize; **⧉ Merge back** brings the in-app dock back and **■ Stop** ends monitoring. Closing the main app (not minimizing) also closes the pop-out.

**Reading a card** (top to bottom):
- **Load** — classic load average (1/5/15 min) with a bar normalized per CPU (uncapped: 300-400% is real on busy servers).
- **CPU** — *real* CPU busy % (computed from `/proc/stat` deltas between polls; appears from the 2nd poll).
- **RAM / Disk** — RAM via MemAvailable; Disk shows the **fullest real mount** (e.g. `Disk /var`), not just `/`.
- **Diagnostic line** `us · sy · wa · st`: `us` = application code, `sy` = kernel, `wa` = **waiting on disk** (≥20% turns yellow — I/O bottleneck, more CPU won't help), `st` = **CPU stolen by the hypervisor** (≥10% turns red — your VPS is oversold; complain to the provider, no server config fixes this). Plus `r N` (processes queued for CPU, shown when > core count) and `swap` (shown when in use).
- **Bottom line**: network `↓/↑` rate, **TCP connection count** (the most direct "we're being scraped" signal), `inode %` (shown at ≥70% — full inodes with free space is a classic silent killer), and the top-CPU process name.
- **Service uptime** `⟳ httpd 30d · java 12h`: how long well-known services (httpd/apache2/nginx/java/node/php-fpm/mysqld/mariadbd/postgres/redis) have been running — *alongside* the server uptime top-right, not replacing it: server uptime = last reboot (kernel patches!), service uptime = last Tomcat/Apache restart. Up to eight services are listed, and a server with a large Apache or PHP-FPM worker pool no longer crowds the others out of the line. Hosts running none of these simply omit the line.
- **Don't know what a number means? Hover it.** Every value on a card — the bars, `us/sy/wa/st/r/swap`, net rate, conn, inode, top process, service uptime — has a plain-language tooltip explaining what it is and when to worry.

**Alert thresholds** (in the Monitoring modal, under the host picker): Load %/CPU (uncapped — set to *your* baseline, e.g. 500), RAM %, Disk %, **Steal %** (default 20), **Conn** (absolute count, default off), and an offline alarm (the *Alert when offline* switch). Each field has ▲▼ buttons and takes the arrow keys; an empty field reads *Off*, and ▲ on it starts from a suggested value. Global defaults + per-host overrides (empty field = inherit; they fold away under their own heading once hosts are ticked). Alerts need a **sustained ~9s breach** (3 polls) and won't flap around the threshold; while still breached they repeat every 15 min; recovery is announced once. Delivery: in-app toast + **Windows notification** + optional **webhook** — paste one URL (Google Chat / Slack / Discord / Telegram auto-detected, anything else gets generic JSON) and press **Send test**. Alerts keep working while the vault is auto-locked.

**Alert when a service dies** (same modal → **Services that must be running**): thresholds only catch a machine that becomes unreachable, but an Apache or Tomcat that stops leaves the host up — and the load average even looks *better* afterwards. Tick the services that must be running: Apache, Nginx, Tomcat/JVM, PHP-FPM, MySQL/MariaDB, PostgreSQL, Redis, Node. **Nothing is ticked until you choose** — "must be running" is your call, not a guess. Apache matches `httpd` *or* `apache2` and MySQL matches `mysqld` *or* `mariadbd`, so a fleet mixing both distribution families doesn't report false failures.

The list is shared by every monitored host, which is safe because **an alert only fires when a service goes from running to absent on that host**. A database server that never ran Tomcat stays silent forever; you don't need a separate list per machine. The trade-off is deliberate: a service already dead before you started monitoring isn't counted as missing, and stays quiet until it runs at least once. Alerts need ~9s of continuous absence, so restarts and deploys don't trigger them, and they name the service — *🔴 [web-01] Apache (httpd / apache2) has STOPPED* — through the same four channels as any other alert, at the same severity as an unreachable host.

Need something not on the list? The box below it takes any **process name as the server sees it** — not the systemd unit name. Type `gunicorn`, `pm2`, `dotnet`, `memcached`, `haproxy`… Find the exact spelling with `ps -eo comm= | sort -u` on the server; letters, digits and `._-` only, up to 15 characters (a Linux limit). A custom name takes effect the next time monitoring starts for that host, because the name goes into the SSH command built when monitoring begins.

**Metrics history**: samples are downsampled into a local `metrics.db` (minute buckets kept 48 h, 10-minute buckets 30 days, auto-pruned — a few MB/month). Press the **chart button** at the top right of a card (in the dock, the Monitoring tab, the Workbench bottom panel or the detached window) to open the **history window**. History survives restarts; recording only happens while monitoring runs.
- **Range**: **1 hour**, **6 hours**, **24 hours**, **7 days**, or **Custom** with a start and an end date and time (at least 10 minutes, within the last 30 days). Ranges of up to 6 hours within the last 2 days show one point per minute; longer or older ranges show 10-minute averages, and the line under the charts says which. The window refreshes itself every minute.
- **Six cards** at the top give the latest Load, CPU, CPU steal, RAM, Disk and TCP connections, each with its peak in the range, in the same colour as its chart.
- **Charts** have a time axis and a value axis; offline periods show as gaps. Your 📌 markers (blue) and the host's alerts (red / orange) and recoveries (green) are dashed vertical lines — hover one to read it — and the events of the range are listed under the charts, where ✕ removes a marker.
- **Mark now** at the bottom adds a marker at the current time for this host.
- **Export CSV** saves the range to a file of your choice: one row per point with the local time, the timestamp, Load per CPU, CPU, steal, RAM, Disk, connections and the share of samples that came through. **Expand** makes the window and its charts larger; **Refresh** reloads at once. The **🏠 Home dashboard** also has a **📈 Monitoring history** section listing every server ever monitored (newest first, 24-hour Load chart each) — click a card there to open its full history, even when monitoring isn't currently running.

**Runs through login scripts**: like Bulk — web-01/02 measure the inner machine, not the gate.

**Troubleshooting**: if a card says metrics can't be parsed, the message includes the remote error (e.g. `Permission denied`, or which `ssh` step did not accept its password) — that tells you which hop failed. CPU/net/steal need a second poll (~6s) before they appear.

**Test**: pick web-01 + web-02 → Start → see each machine's own numbers; set RAM threshold to 5 → red toast + Windows notification within ~9s; press 📈 after a few minutes for charts.

---

## 11B. Server connection check · Processes · Services

> **Processes** and **Services** both have **⊞ Open in tab** in their header (and a palette entry) — the table gets the full window and stops blocking the app while auto-refresh runs.

**Server connection check** (called *Uptime watcher* before 0.12.3): a switch in Settings → **Application**, also in the `⋮` menu of the Hosts page. It is off until you turn it on, and the choice is remembered. While it is on, the app **tries to open the connection port of every saved host once a minute, without logging in or opening a session**. Serial hosts are skipped.

- A dot next to each host shows the result: green = it answered (hover for the latency), red = no connection. The Dashboard, the Hosts page, the Monitoring host picker and the Infra office use the same result.
- When a host stops answering or comes back, the Notification centre records it (source *Connection*).
- A host behind a login-script gate is checked at its **gate address**, so green means "the gate is alive". A host you reach only through a jump host is tried directly from your computer, so it can show red while it works normally.
- It is a port check, not a ping and not a login. Each try can leave a line in the server's SSH log, and a server with a strict fail2ban setup may block your address. Leave it off if your servers ban addresses that connect without logging in.

**Test**: Settings → Application → turn *Server connection check* on → within a few seconds the dots next to the hosts turn green or red. Turn it off → the dots go grey.

**⚙ Processes** (`⋯` → *Processes*, or the command palette): pick a host → a live `top`-style table (PID, user, CPU%, MEM%, RSS, runtime, command) fetched over a **dedicated exec channel** — your open terminals are never touched, and login-script hosts work like Bulk. Sort by **CPU/RAM**, filter by command/user/PID, tick **auto-refresh 5s**, and hover a row to **kill** (✕ = TERM; `-9` = force KILL) with a confirmation. Killing another user's process requires matching privileges on the server. Linux only.

The app reads **every process on the machine** (up to 5,000; it says so if the list was cut). The list shows the 100 heaviest with a **Show all** link, and the *CPU by user* bar above it adds up over the whole machine, not over the rows you see.

**List | Tree** — *Tree* arranges the same processes by parent and child. A row with children has ▾/▸ to close or open its branch, and the **BRANCH** column gives the total for that process and everything under it (for the column you sort by, CPU or RAM) and how many processes that is. Brothers are ordered by branch total, so the heaviest branch is at the top even when each of its processes is small — a pool of twenty workers at 5% each shows as one 100% branch. Kernel threads (`kthreadd`) start closed. Filtering in tree mode keeps the parents of every match, so you still see where it hangs. Summed RAM counts memory that forked processes share more than once; read it as an upper bound.

**🧰 Services** (`⋯` → *Services*): pick a host → every systemd service with its state (green = running, red = failed). Hover a row for **▶ start / ⏹ stop / ↻ restart** (each confirms first — these usually need root; without it systemctl's own error is shown verbatim) and **📜 logs** which opens the unit's last 120 `journalctl` lines right in the window. Servers without systemd aren't supported.

**Group colors** (bonus for busy fleets): edit a group → **Accent color** → pick a swatch (production red, staging yellow…). Every host in the group gets a color stripe on its **sidebar row**, its **tab** and its **split-pane header** — so you always know which terminal is production before you type.

---

## 11D. URL checks — *All features* → 🌐 URL checks

**What it is**: synthetic HTTP monitoring from your machine. The server connection check (11B) only knows whether a TCP port opens; a web fleet behind a load balancer fails with a 502, a blank page or an expiring certificate while the port stays open. A URL check asks the real questions on a schedule, **even while the vault is locked** (URLs are not secrets; the configuration lives in `http-checks.json` next to the vault, results in `checks.db`).

- **+ New URL**: the URL (http or https), an optional name, GET or HEAD, the **accepted status** set (`200-399` default; `200`, `2xx`, `200,301` also work — redirects are not followed, so a 301 is a status of its own), an optional **keyword** the page must contain (GET only, first 64 KB), interval (30 s – 24 h), timeout, **consecutive failures before alerting** (default 2, so one blip is not an alert), and an optional linked host so the alert lands on that host's charts.
- **Pin IP**: connect to this IP while Host and SNI still follow the URL — the same trick as *Point a domain at a server* (16D). One check per backend behind the load balancer tells you *which* machine is failing while the LB still answers 200 from the others, and the HTTPS certificate is still verified against the real name.
- **TLS**: a certificate with **under 14 days** left counts as a failure even if the page loads; the reason says how many days are left (or how long ago it expired).
- **Alerts** go to a toast, an OS notification and the Monitoring webhook (same settings as 11), are recorded in **Notifications** (11E), and appear on the Dashboard's *Needs attention* strip while the check is alerting. The first successful probe afterwards records a recovery.
- Each row shows the last result (time, status, latency, error), 24h uptime %, average latency, certificate days left; click a row for the **24h latency chart** (red dots at the bottom are failures). *Check now* probes immediately; results are kept 30 days.

**Test**: add `https://example.com/` → within a few seconds the row turns green with a latency; edit the accepted status to `500` → after two probes the row turns red, a toast and a Notifications entry appear and the Dashboard strip lists *URL failing: example.com*; set it back → a recovery is recorded. Add a second check for the same URL with **Pin IP** set to one backend's address → the certificate still verifies and the row shows `→ <ip>`.

## 11E. Notifications & event markers — 🔔 in the status bar

**What it is**: one place where every alert the app raises is **kept**, instead of only flashing as a toast that is gone by the morning. Sources: Monitoring thresholds, replication lag/thread alerts, a server that stops answering the connection check or comes back, a tunnel falling into error (and recovering), URL checks, and what a paired phone does (§14F, source *Phone*). The bell in the status bar shows the **unread** count in orange.

- **The list** is grouped by day (*Today*, *Yesterday*, dates), newest first, with a coloured dot (red critical, orange warning, green recovery, blue marker), the source icon, the host, the detail and the time. Filter by source, tick *Unread only*, ✓ acknowledges one entry, **Mark all read** clears the count, ✕ deletes. Also available as a tab (⊞) or from the palette. Alerts are kept 30 days.
- **Event markers**: the row at the top adds a 📌 marker — "Deploy v2.3", "Restarted nginx" — for the **whole fleet** or a chosen host. Markers appear as **dashed vertical lines on every metrics chart** (a host's 📈 history and the inline chart on its Monitoring card), together with that host's own alerts (red/orange) and recoveries (green), so a CPU or RAM spike can be matched to what happened just before it. Hover a line to read it. You can also add a marker straight from a host's history window (*＋ Mark now*) and see the events of the range listed under the charts; markers are kept 180 days.

**Test**: stop a host the watcher is checking → the bell shows 1 and the entry reads *not responding* with the address in the detail; start it again → a green recovery entry; ✓ the alert → the count drops. Add a marker "test deploy" for a monitored host → open its 📈 history → a blue dashed line at the current time on every chart, and the marker in the *Events in range* list; ✕ removes it.

## 11C. MySQL/MariaDB replication — `⋯` → 🔁 Replication master/slave

Answers the 2 a.m. question: **is the slave behind, by how much, why, and what do I type now?** It opens as a tab. The cluster picker sits at the top left, the **Status**, **Data drift** and **History** tabs at the top right, and in the header a large **Measure now** button (it pulses until the cluster has been read once) next to **Actions** (add, edit, test connection, alert thresholds, delete).

### Setting up a pair

A **cluster** is one master and however many slaves it feeds. **+ Add pair** → name it, point at the master, then add a row per slave.

For each end — the master and every slave — answer the same question: *where is that MySQL*. The dropdown offers two kinds of answer:

- **An SSH host** — MySQL runs on that machine. The app bridges to `127.0.0.1:<port>` through the host's existing jump chain, or runs `mysql` there over SSH.
- **A saved tunnel** — MySQL is **not** on the SSH host but on another machine inside the network (`10.20.30.40:3306`), reachable only through a tunnel. Pick the tunnel and the app starts it if needed, then connects to its local end.

Slaves can mix the two freely — one behind a tunnel, another straight on its host.

**Credentials.** The cluster has one **default** MySQL user and password, used by every endpoint that doesn't declare its own. Where a machine uses a different account — the master on one, each slave on another — click **⚙** on that row and give it its own. Whatever you leave blank there still falls back to the cluster, so you can override just the user, or just the password. The ⚙ lights up on any endpoint that has its own credentials, so you can see at a glance which ones differ.

The master end is optional — leave it as *None* if you only have access to the slaves; you still get lag and thread state per slave, you just lose the binlog position comparison against the master.

> **Why a cluster rather than one pair per slave.** The master is read **once** per cycle and that single snapshot is compared against every slave. That's lighter on the master than one connection per slave, and it's what makes the numbers comparable: all slaves are measured against the *same* binlog position, so "slave-02 is 40 MB further behind than slave-01" actually means something. Each slave still keeps its own connection, its own diagnosis and its own alert state — one broken slave neither blocks the poll nor mutes the others.

> **Why tunnel mode exists and when you need it.** Bridging straight from a host uses SSH `direct-tcpip`, which always originates at the **gate**. When the target is a private address like `10.20.30.40`, that range often exists on *both* networks, so the gate can open a connection to the wrong machine — or a firewall silently drops the SYN and the channel just hangs, because sshd only confirms it *after* `connect()` returns. Your tunnels already solve this (they go through `nc` on the innermost machine first). Tunnel mode reuses that exact route instead of re-deriving it, so it cannot regress differently from your working tunnels. If the dropdown shows no tunnels, create one under `⋯` → **Tunnels** first.

Leave *MySQL user* and *password* empty — both at cluster level and per endpoint — and the app uses whatever is already on the server: `~/.my.cnf`, or unix_socket auth for your SSH user. That's the simplest and safest setup and the app never handles a database password. Any password you do supply is encrypted in the vault; in CLI mode it reaches the server only through a temporary 0600 `.cnf` file, **never on a command line** where `ps` would expose it to every user on the box.

**Tunnel mode is the exception:** the connection starts on *your* machine, so the server's own credentials cannot apply — that endpoint needs a MySQL user and password (its own, or inherited from the cluster), and only the driver path works (there is no CLI path when you're at the local end of a tunnel). The form checks this per endpoint and says which one is short.

**How it reads status.** *Automatic* tries a direct MySQL connection first — tunnelled through the host's existing SSH jump chain, so a database behind a bastion works with no extra setup — and falls back to running `mysql` over SSH if port 3306 is closed. **Test connection** tells you which route actually worked, naming the tunnel's local address when it went that way.

> The monitoring user needs **`REPLICATION CLIENT`** (MariaDB / MySQL 5.7) or `REPLICATION CLIENT` + `REPLICATION_SLAVE_ADMIN` (MySQL 8). A SELECT-only user cannot read `SHOW SLAVE STATUS`. MySQL 8.4 removed that statement entirely — the app detects the version and uses `SHOW REPLICA STATUS` there.

### Reading the Status tab

From top to bottom:

- **Six totals**: replicas, how many run both threads, the worst lag, how fast the master writes its binlog, bytes fetched but not yet applied, and the overall health.
- **The replication diagram**: the master on the left, each replica on the right, its lag written on the line. Green is in sync, amber is past your lag threshold, red is broken. Click a replica to jump to its row. Beside it, a summary of the IO and SQL threads, reading the master and background watch, and the latest data drift run.
- **The master strip**: host, server ID, current binlog position, binlog format, GTID, version and read_only, read once per cycle for the whole cluster.
- **Two charts** of the readings taken since the app started: lag per replica (the five that lag most, with your threshold drawn as a line) and the master's **binlog write rate**. That rate is worked out from the binlog position between two readings, so it shows how much the master writes, not network speed, and the line breaks when the master moves to a new binlog file.
- **The replica list**, with In sync / Warning / Error filters and a search. Each row shows both threads, lag, both binlog gaps and the fetched and applied positions; click it to expand that slave's own diagnoses and runbook. A replica with an error opens by itself, and one that hasn't reported yet says so instead of pretending to be healthy.

Amber, the threshold line and "warning at Ns" all use the **lag threshold from Alert thresholds** (the cluster's own value if it has one), so the page and the notifications agree. With the lag alert turned off, the page falls back to 60 seconds.

`Seconds_Behind_Master` **lies**, in both directions, so the panel never shows it alone:

- It reports **0 while the IO thread is dead** — the slave has applied everything it managed to fetch, which is nothing.
- It reports **hours on a deliberately delayed replica** (`MASTER_DELAY`), where that is exactly the point.

So alongside lag you get the **binlog byte gap in both directions** — *Not fetched* (how far the IO thread trails the master) and *Not applied* (how far the SQL thread trails what's already on disk). Those two split the problem immediately: a large *Not fetched* is a network or master-throughput problem; a large *Not applied* is the slave's own write speed, and the binlog is already sitting on its disk. When the two sides are on different binlog files the app says **"3 binlog files behind"** instead of inventing a byte count it cannot know. Any configured `MASTER_DELAY` is subtracted before anything is called late.

### What this costs your servers

Everything in a poll cycle is an **in-memory metadata read** — no table scans, no disk, nothing that grows with your data:

| Where | Statement | How often |
|---|---|---|
| Master | `SHOW MASTER STATUS` | once per cycle, shared by every slave |
| Each slave | `SHOW SLAVE STATUS` | once per cycle |
| Both | `SELECT @@global.read_only, @@global.super_read_only` | once per cycle |
| Both | `SHOW GLOBAL VARIABLES` (the config set) | on connect, then every **5 minutes** |
| Both | `SELECT VERSION()` | **once per session** |

A cluster of one master and three slaves is 8 statements per cycle — about 32 a minute at the 15-second default. That is far below the noise floor of a production MySQL, and 15s is the same ballpark other monitoring tools use.

The config variables (`server_id`, `log_bin`, `binlog_format`, binlog retention…) are read on a 5-minute cycle rather than every poll: `SHOW GLOBAL VARIABLES` materialises the whole ~500-variable list before filtering, while those values change perhaps once a month. `read_only` is deliberately *not* in that group — it's read every cycle with a cheap direct lookup, because a slave that starts accepting writes is a split-brain risk you want to hear about in seconds, not minutes.

Two things worth knowing:

- **Connections stay open** — one per endpoint, so 1 + N per watched cluster. Each idle MySQL connection costs a slot against `max_connections` and a little memory; if a server already runs close to its connection limit, count these in.
- **CLI mode is materially heavier than the driver.** Every cycle opens an SSH exec channel and spawns a `mysql` process on the server — nested `ssh` + `su` for login-script hosts. The badge on a slave card turns amber when it's on that path, with the reason in its tooltip. If the MySQL port is reachable or a tunnel exists, prefer the driver.

The genuinely expensive operations — `COUNT(*)` and `CHECKSUM TABLE` — are never part of the cycle. They only run when you ask, and are capped at 50 tables per run.

### The runbook

Every problem found is listed worst-first, and each one expands into **checks (read-only, run these first)** and **fixes** — with your real values already substituted:

- **Error 1236** — the app names the binlog file the slave still needs, says plainly that `START SLAVE` will not help because the data is gone, and lays out the full re-seed (`mysqldump --master-data=2` → read the position → `CHANGE MASTER TO`), plus how to stop it happening again (binlog retention).
- **Error 1062 / 1032** — the table name is pulled out of the error message and the `SELECT` for **both** sides is built for you, because whether skipping the event is harmless depends entirely on whether the two rows are identical. Only then is `sql_slave_skip_counter` offered — marked destructive, spelling out that you are accepting a permanent difference.
- **Corrupt relay log (1594)** — a `CHANGE MASTER TO` with your actual `Exec_Master_Log_Pos` already filled in, and the reassurance that nothing is lost (relay logs are re-fetchable).
- **Lag with both threads running** — the query that finds tables **without a PRIMARY KEY**, which is the single most common cause with row-based binlog, plus the right parallel-apply settings for your flavour (MariaDB's `slave_parallel_threads` vs MySQL 8's `replica_parallel_workers`).

**The app never runs any of these.** Buttons copy to your clipboard; anything destructive asks for confirmation before it even does that.

### Background alerts

Tick **Watch in background** per cluster. **Actions → Alert thresholds** sets the thresholds (shared by every watched cluster): lag in seconds, not-applied bytes, and on/off switches for *threads stopped*, *error code*, *slave accepts writes*, *cannot read status*. An alert fires after **2 consecutive polls** past the threshold and repeats every 15 minutes while it lasts, with a dead-band so a value hovering at the line doesn't flap. Delivery is toast + OS notification + webhook (Slack / Google Chat / Discord / Telegram — same field as monitoring).

Thresholds are set per cluster but the **state machine is per slave**, so each one breaches and recovers on its own. Alerts are labelled `<cluster> · <slave>`, and the webhook payload carries `replicaId` / `replica` as separate fields so downstream automation doesn't have to parse the label.

Thresholds live **outside the vault**, and connections stay open once watching starts, so alerts keep firing after the vault auto-locks at 15 minutes. The lag threshold also drives the diagnosis panel, so the panel and the notifications never contradict each other.

### Data drift (the *Data drift* tab)

Replication can report `Yes / Yes / 0s` while the data has quietly diverged — someone wrote directly to the slave, an old skipped event left a hole, or `binlog_format=STATEMENT` made `NOW()`/`RAND()` produce different values on each side. Two deliberate steps:

Data drift runs against **one slave at a time** — pick which one at the top when the cluster has several. Six totals sum up the scan (tables, matching, worth counting, only on one side, structure differs, scan time). The table list shows only the tables that differ until you untick **Only tables that differ**. Column and index differences sit side by side and name what differs: missing on one side, type, length, NULL, default, attribute, unique, or the columns in an index. Click ☰ on a table to see only its differences.

1. **Quick scan** — **runs by itself when you open the tab** (and again when you switch cluster or slave; the button re-runs it on demand). It reads `information_schema` on both sides: missing tables, engine/collation differences, column and index differences, and the configuration variables that matter (`server_id`, `read_only`, `binlog_format`, `log_bin`, binlog retention, version). Variables that are *supposed* to differ (`server_id` must, `read_only` should) are marked **expected** so they don't look like faults. Takes seconds, and reads no table data.
2. **Tick the suspicious tables → Exact count / CHECKSUM tables** — `COUNT(*)` compares row counts exactly; `CHECKSUM TABLE` compares the contents too, which is the only thing that catches "right number of rows, wrong values". Both scan the full table **on both servers**, so this is a deliberate action and never automatic, capped at 50 tables per run. The results are followed by a line spelling this step out, and both buttons explain on hover what they run — while nothing is ticked, they say a table has to be selected first.

> Row counts in the quick scan are InnoDB **estimates** — several percent off is normal. Use them to narrow down, never to conclude. A table is only called **Match** when its structure and estimated row count are both identical. A large difference (30% and at least 100 rows) says **Worth counting**; a smaller one says **Small difference**, which can be statistical noise or a real gap. **Tick tables that differ** selects every table with a difference (up to 50), ready for **Exact count**. If the pair has replication filters, out-of-scope tables are dimmed: a difference there is intentional.

### Drift history (the *History* tab)

Every quick scan, exact count and CHECKSUM run is **saved automatically** — you don't press anything. Repairing drifted data takes days (find the tables today, patch rows tomorrow, re-check the day after), and without a record the next scan wipes the previous result off the screen, which is exactly what you need to answer *"is there less drift than last time, and which tables are still wrong?"*.

Each row shows the date and time, which run it was (quick scan / count / CHECKSUM), `master → slave`, and the totals — *3 tables · 1 column · 2 variables*, or *2/5 tables differ* for an exact run. Open a row to get the full list of differences exactly as it looked when it ran, laid out the same way as the Data drift tab so two runs can be read side by side. Tick **All clusters** to see every cluster's history in one list.

The cluster, slave and master names are **copied into the record** when it runs, so renaming or deleting a cluster later doesn't make old records lie — and **deleting a cluster does not delete its history**, since that history is what you use to verify the repair. Clean up with the **✕** on a row, or **Delete all** (which respects the *All clusters* tick: it clears either the selected cluster or everything). The most recent **200** records are kept; older ones drop off on their own. Details are encrypted in the vault with everything else — database and table names of a production server aren't public information — so the summary is readable while the vault is locked, but opening a record's details needs it unlocked.

**Not covered yet:** GTID gap comparison (position-based only), PostgreSQL streaming replication, and semi-sync specifics.

---

## 12. Network Toolbox — `⋯` → Network Toolbox

Purely local, no SSH. Enter a host/IP then:
- **Ping** (latency), **DNS lookup** (A/AAAA/PTR), **Common-port scan** (16 ports: SSH/HTTP/MySQL/RDP/Redis…).
- **Test**: ping `1.1.1.1`; scan `gate.example.com` to see whether port 22 is open.

---

## 13. E2EE Sync (multi-machine) — `⋯` → Sync

**What it is**: encrypt the whole vault into a single blob and push it to a **shared folder you already use** (Google Drive / Dropbox / OneDrive / Syncthing / network share). The backend **only ever sees an encrypted blob** (zero-knowledge). Termius forces you onto their cloud — this is self-hosted.

Sync runs over **channels** — folder, Google Drive, **WebDAV** and **S3** — and you can enable any mix: each has its own passphrase, salt and status card, and turning one off never touches the other. Typical split: a shared folder for the LAN, a cloud channel as the off-site copy. Every sync round pulls, merges and pushes each enabled channel in turn, so machines converge no matter which channel each one uses.

**Channel *Folder*:**
1. Pick a sync folder → set a **sync passphrase** (≥8 chars, **the same on every machine**, can differ from the master password) → enable sync.
2. On another machine: same folder + same passphrase → data converges (Last-Write-Wins merge + tombstones for deletes).

**Channel *Google Drive*** — no desktop sync client needed; the app talks to the Drive API directly:
1. Pick **Google Drive** → **Sign in with Google…** — the system browser opens, you approve, come back. The app asks for the `drive.file` permission, which only reaches **files this app created**: it cannot see or list anything else in your Drive.
2. Set the sync passphrase (**≥12 chars** for this backend — the blob lives on a cloud drive) → enable.
3. On a new machine: install the app, set a master password, **sign in to the same Google account + enter the same passphrase** — that's the whole setup.

> **Signing in to Google never replaces the passphrase.** The blob is encrypted end-to-end *before* upload; Google cannot read it, and someone who takes over your Google account gets one unreadable file — not your servers. That is why the passphrase prompt stays.

The blob is a normal file in My Drive (`infra-companion-vault.blob`), so the borrowed-machine trick below still works: download it from drive.google.com and *Import from file*. **Disconnect** revokes the app's access token; you can also revoke it any time from your Google account's *Security → Third-party access* page. If the connection dies (token revoked or expired), the Sync screen says so and offers the sign-in button right there.

**Channel *WebDAV*** — Nextcloud, Seafile, Synology, plain Nginx `dav_module`: give it the **folder URL** (for Nextcloud that's `…/remote.php/dav/files/<user>/<folder>`), a username and a password (an *app password* is the right thing to paste for Nextcloud). The password is stored encrypted in the vault, only after the connection has actually worked.

**Channel *S3*** — anything that speaks S3: AWS itself, MinIO on your LAN, Cloudflare R2, Backblaze B2. Endpoint + region + bucket (+ optional key prefix) + an access key that has **`GetObject` + `PutObject` + `ListBucket` on that one bucket** — `ListBucket` is not optional: without it S3 answers "403" even for *file doesn't exist*, and the app can no longer tell an empty bucket from a broken one. No AWS SDK is involved; the app signs requests itself (SigV4), which is also why any S3-compatible endpoint works.

> Remote channels (Google Drive / WebDAV / S3) require a passphrase of **at least 12 characters** — that blob lives off-machine, and the passphrase is the only thing protecting it.

**Auto-sync**: once sync is on, a dropdown sets how often it runs on its own — **off / 5 / 15 / 30 / 60 minutes**, default 15 — plus one last push when you quit the app, so a change made just before closing doesn't sit on one machine until another overwrites it. It only runs while the vault is unlocked, and it never resets the auto-lock timer, so leaving it on doesn't keep the vault open. Setting it to *off* also turns off the quit push — off means you're driving. When a round pulls something in, a toast says so and the lists reload — otherwise the window would sit on stale data.

**Transfer by file** (*Transfer by file* inside the Sync dialog): **Export to file…** writes the same encrypted blob wherever you choose, and **Import from file…** reads one back and merges it. No sync client, no shared folder — the case this is for is *"I'm on someone else's machine, I only have a browser"*: download the blob from Drive's web UI, import it, work. Import is **one-way** — it pulls data in, it does not push anything back; to send changes the other way, export and upload the file yourself.

**Quick single-machine test**: point at `D:\sync-test` → enable sync → open the `infra-companion-vault.blob` file there: it's all encrypted bytes, no readable host/password = zero-knowledge confirmed.

> ⚠️ Forgetting the sync passphrase = the data in that folder is lost (unrecoverable).

> ⚠️ **The passphrase is the only thing protecting the blob, and the blob holds your private keys and host passwords in the clear once opened.** Storage that other people can reach (a cloud drive, a shared folder, a file you emailed yourself) makes that passphrase the whole of your security — make it long and unique. On a machine that isn't yours, when you're done: **Disable sync (this machine)**, delete the file you downloaded, and remove the app's data folder.

**When the app refuses to sync**: if it can't find `infra-companion-vault.blob` but something says the file *should* be there — the folder holds a near-miss name like `infra-companion-vault (1).blob` (a browser renaming a duplicate download), or this machine has synced with that folder successfully before — it stops and says so instead of writing. That write would replace every other machine's data with this one's. Fix the cause (rename the file, wait for the cloud client to finish downloading) and sync again; the ⚠ **Overwrite with this machine anyway** button is there for when you genuinely mean it.

---

## 14. AI Assistant — `Ctrl+I` or `⋯` → AI Assistant

**What it is**: a chat about your servers that can **look at them by itself**. Ask *"app-01 is slow, why?"* and it checks the monitoring, the load history and the recent alerts, runs a few read-only commands, and then answers with what it found and what to do about it. **4 providers**: Claude / OpenAI / Gemini / **Ollama (local — 100% private)**.

It replaces both the old assistant and the old **AI troubleshooter** (🩺 Diagnose). The troubleshooter's saved sessions are still there: see *History* below.

**Where it opens**: a docked column on the right of the work area, not a window that blocks the app. The column **takes real space, so the terminal narrows** rather than being covered, because half of asking about a server is reading its output. **Drag its left edge** to resize (280–720 px, remembered across restarts). `Ctrl+I` toggles it and **✕** closes it. It works in all three layout themes. The column has two tabs, **✨ Assistant** and **🤖 Codex** (§14D). The one you are not looking at stays alive. **⛶** opens the same conversation as a tab, which helps when an answer is long.

**Which hosts it may use** — shown on the row above the question box:
- the host of **the terminal you are working in**;
- any **saved host you name** in the conversation (*"compare with web-01"*);
- hosts you pin with **＋** (remove one with its ✕).

It never sees other hosts. This scope is separate from the hosts you share on the MCP page (§14E), which only applies to outside AI clients.

**What it can do on those hosts** — the same tools the MCP server gives an outside AI, plus the history:

| Tool | What it reads |
|------|---------------|
| Hosts | the hosts in this conversation |
| Current metrics | the latest monitoring sample |
| Monitoring history | load and CPU over the last hours or days (§11) |
| Recent alerts | the events and alerts of the host |
| Inventory | OS, packages, services |
| Run | a command over a separate SSH exec channel — your terminal is not touched |

Each call appears in the answer as a row: what it ran, on which host, and how it ended (✓ done, ⛔ blocked, not run, error). Click a row to see what came back.

**Commands — what runs, what asks, what is refused.** The rules are those of the MCP server:
- **Familiar read-only commands run straight away**: `ps`, `df`, `free`, `journalctl`, `tail` of a log…
- **An unusual command opens the approval dialog** with the command, the host and the reason it asks. It is denied by itself after about 2 minutes. Commands that can run any code (`python3 -c …`) always ask.
- **A command that changes the server is refused**, whatever the AI says: `systemctl restart`, `rm`, `kill`, redirects into files, package installs…
- **■ Stop** ends the answer at once. A command already running is reported as *stopped before the result came back* (it may have run).

**Fixes are yours to run.** When the answer suggests a change, it writes it as a command block with **↵ Insert into terminal**. That types the command into the terminal named under the question box, **without pressing Enter**. Read it, then run it yourself.

**Attach terminal** (checkbox, on by default) sends the last 60 lines of the terminal you are in with your question, so *"what does this error mean?"* needs no copy-paste. Passwords, keys and host addresses are masked before anything leaves the app.

**It remembers the conversation.** Follow-up questions build on the answers before them. **＋** starts a new conversation.

**History** (**⟲**): earlier conversations, newest first. The last 50 are kept, encrypted in the vault, and they are not synced to other computers. Below them, **Earlier diagnoses** lists the sessions of the old troubleshooter: open one to continue it as a chat. 🗑 deletes one.

**How an answer looks**: each answer starts with the model that wrote it. A command it ran is a card with the command, its host and a copy button, then the result with its status (done, blocked, not run…). A long output shows its first 12 lines and **Show all**. When the assistant used tools, its final answer is in a **Conclusion** card. Under each answer: **Copy answer** and **Ask again** (sends the same question again, so the assistant looks afresh).

**As a tab** (⛶), when the window is wide enough, a left column shows your **conversations**, **templates** and the **commands it ran** in this conversation. A template only fills in the question box, so you can name the service or adjust the question first. Clicking a command inserts it into the terminal named under the question box, without Enter. The question box shows **Working on: host** and the model; click the model to open the AI settings.

**Answers** can contain tables, numbered lists and headings. A wide table scrolls sideways inside the answer instead of widening the column.

**Configure** (⚙): pick a provider → model → API key (encrypted in the vault; Ollama and Codex CLI need no key). The model must support **tool calls** (function calling).

| Provider | Default model | Notes |
|----------|---------------|-------|
| Claude | `claude-opus-4-8` | key `sk-ant-…` |
| OpenAI | `gpt-4o-mini` | key `sk-…`; OpenAI retires this model on 14 January 2027 |
| Gemini | `gemini-flash-latest` | key `AIza…`; Google keeps this name pointing at its current Flash model |
| Ollama | `llama3.1` | local, needs `ollama serve`; `qwen2.5` also works |
| Codex CLI | chosen by your account | no key: uses the account signed in on the Codex panel and counts toward its usage limits. Usually 10–15 seconds per step. Codex runs nothing itself; the assistant still uses the app's own tools and approval prompts |

**Load list**, next to the model field, asks the provider which models your key can use and offers them in a list. For OpenAI it also shows the date a model will be retired, when OpenAI gives one. If you have changed the provider or the base URL, type the API key again first: the saved key is only sent to the saved setup.

**When the model is the problem** — a wrong name, or a model the provider has retired — the answer says so and offers **Open AI settings**. Settings saved by an older version with the old Gemini default (`gemini-2.0-flash`, shut down by Google in June 2026) now use `gemini-flash-latest` by themselves.

**Explain selection (no copy-paste needed)**: select any output directly in the terminal → a floating **✨ Explain** button appears (or press **Ctrl+Shift+E**) → the answer opens in a translucent dock panel on the right (minimizable to a ✨ pill; close with ✕; Esc stays with the terminal). The panel is **movable and resizable**: drag its header to put it anywhere, drag the bottom-right corner to enlarge it for long answers — position is remembered for the session. Selections longer than ~6 000 chars keep the tail — errors live at the end. If AI isn't configured yet, the settings form opens automatically.

**Test**: configure Gemini → open a terminal on a host → `Ctrl+I` → ask *"is the disk getting full?"*. You should see a *Current metrics* row and a `df` row before the answer. Then ask *"restart nginx"*: the answer gives you the command to insert, and does not run it.

---

## 14B. Secrets Manager (fetch passwords from 1Password/Bitwarden/Vault)

**What it is**: don't store passwords in the app — store only a **reference**, and the app calls the secret manager's CLI to fetch the password **right at connect time**.

**Use**: Edit host → Auth = **Secret manager** → enter a reference:
| Syntax | Secret manager | CLI called |
|--------|----------------|-----------|
| `op://Vault/web-01/password` | 1Password | `op read "op://…"` |
| `bw://<item-id-or-name>` | Bitwarden | `bw get password <item>` (needs `BW_SESSION`) |
| `vault://secret/web-01#password` | HashiCorp Vault | `vault kv get -field=password secret/web-01` |

**Requires**: the matching CLI (`op`/`bw`/`vault`) **installed + logged in** on your machine and on PATH. Bitwarden needs to be unlocked with `BW_SESSION` in the environment; Vault needs `VAULT_ADDR`/token.

**Test**: install + sign in to `op` → create a host with auth = Secret manager, ref `op://Personal/test/password` → connect → the app fetches the password. If the CLI isn't installed/signed in → a clear error (no hang).

---

## 14D. Codex agent — `⋯` → 🤖 Codex

**What it is**: OpenAI's coding agent running **inside the app**, paid for by your **ChatGPT plan — no API key**. It looks at your servers through the app (see *Your servers* below), and reads and edits files and runs commands in a folder you pick on this computer, streaming its answers, the commands it runs and their output into the panel.

**How the authentication works** (worth understanding, because it is the point): the app starts `codex app-server` as a child process and talks JSON-RPC to it — the same interface the Codex CLI, the Codex desktop app and the VS Code extension all use. Sign-in is whatever `codex login` already stored. The app **never reads `~/.codex/auth.json`** and **never passes `OPENAI_API_KEY`** to the agent, so a key sitting in your environment cannot quietly switch you from plan to per-token billing.

**Requires** the Codex CLI on this machine. If it is missing, or too old, press **Update Codex** — the app fetches the current release into its own folder via npm (needs Node.js/npm) and uses that in preference to whatever is on PATH, **without touching the `codex` you run in a terminal**. Codex's own `codex update` cannot do this when the CLI came from the Codex desktop app; it exits with *"Could not detect the Codex installation method"*.

**The start screen** is a column of cards, the same in the side column and in a full tab: the CLI version and whether it is ready (with **Update Codex** and **Check again**), then **Account** (sign-in, plan, quota, where the sign-in is read from, which profile is in use), then **Working folder** with **Start session**, then **Earlier sessions**.

**Sign in / switch account — in the app**: **Sign in with ChatGPT** opens your browser and the app waits for the callback; **Use a device code** is there for machines where no browser opens. Once signed in the card shows the account, the plan, and how much of the quota is used with days until it resets. **Switch account** signs in over the top rather than signing out first, so a failed sign-in never leaves you with no account.

**Several accounts**: Codex keeps exactly one account per config directory, so a second account means a second directory — that is what **profiles** are. The **default** profile shares `~/.codex` with the `codex` in your terminal (sign in once, both work) and loads the MCP servers from your config; a **separate** profile has its own sign-in and does not. Removing a profile deletes its stored sign-in with it.

**Your servers**: a session reaches your hosts through the app's own **MCP server** (§14E) — the same five tools, the same per-host sharing levels, the same read-only filter and approval dialog as any outside AI. The panel connects each new session to it by itself with a key that exists only while the app runs, so nothing has to be added to Codex's `config.toml`; the server just has to be **on**, with the hosts you want shared. Codex is also told that a host you name is one saved in the app and never this computer, and how to check one (look the host up, read its monitoring and alerts, then run a few read-only commands). The start screen says before you begin whether Codex will reach your servers and how many hosts are shared; when the MCP server is off or nothing is shared it says so, with **Open MCP server**. Changes there apply to the next session — and to sessions reopened from *Earlier sessions*. The calls show in the MCP page's *Recent activity* like any other client's.

**Working folder**: filled in for you — `D:\InfraCompanion-Codex`, or `C:\…` when there is no D: drive — and created when you press **Start**, not when the panel opens. The folder you used last always wins. Press **Choose…** for anything else. The agent works only inside that folder, and changing it needs a new session.

**Model and reasoning depth** sit in the chat box, not in Settings: a throwaway question can run `low` and a refactor `high`, which is a per-question choice. The list comes from the server — which models and which depths exist changes with the CLI version and with your plan.

**Earlier sessions**: Codex writes every session's transcript under `~/.codex/sessions`, so **Earlier sessions** on the start screen lists them (first message, folder, when, model) and opening one continues that conversation with everything the agent already knows. The app keeps no copy of its own — two sources of truth for one thing drift apart, and Codex's is the one that can be resumed. One limitation to expect: the old messages are **not redrawn** in the panel, so the view starts empty even though the agent remembers; a line in the panel says so.

**Typing**: `Enter` sends, `Shift+Enter` starts a new line (`Ctrl+Enter` still sends). Pressing Enter while an IME is composing inserts the character instead of sending half a sentence.

**Where it opens**: a column beside the terminal, sharing the AI column with the assistant (**✨ Assistant · 🤖 Codex**) so the terminal narrows rather than being covered. **⛶** expands it into a full tab, which is what you want once a diff gets long.

⚠️ **Not built yet**: Codex's own permission requests — a command or file change on **this computer** that its sandbox does not already allow — have no approval UI, so they are **declined**; the agent reports back and works around it rather than running unreviewed commands. Commands on **your servers** are a different path: they go through the MCP server, and the ones that need you open its approval dialog (see *Your servers*).

---

## 14E. MCP server — *All features* → 🔌 MCP server

**What it is**: a way for an AI that runs **outside** the app — Claude Code, Codex, Claude Desktop — to look at your servers through Infra Companion. The app opens one port on `127.0.0.1`; the AI connects to it with a token and gets five tools. It never receives an address, a user name, a port or a password: it only knows each host by the **label** you gave it and an ID, and the app makes the SSH connection itself (jump hosts and login scripts included).

**Set it up**

1. Open the MCP tab (the vault must be unlocked to change anything here). The diagram at the top shows how it works: AI clients on the left, this computer in the middle, the hosts you share on the right. **The computer is the switch** — click it to turn the server on or off; its screen lights up while the server runs and turns red, with the reason, if it is enabled but could not start. A host's line lights up for a moment whenever an AI calls it. Recent activity is listed under the diagram and the hosts to share are in the right-hand column.
2. **Create token** → copy it now. Only a hash is stored, so it cannot be shown again; *Create new token* replaces it and the old one stops working at once.
3. Tick **Enable MCP server**. The line next to it says whether the port is really open — if another program holds the port, it says so and you can pick another one.
4. Under **Hosts shared with the AI**, choose a level for each host you want the AI to see. Everything else stays invisible.
5. Paste the snippet for your client:
   - **Claude Code** — one `claude mcp add …` command.
   - **Codex** — a block for `~/.codex/config.toml`; the token goes in the `INFRA_COMPANION_MCP_TOKEN` environment variable.
   - **Claude Desktop** — it cannot reach a local port by itself, so the snippet runs the `mcp-remote` bridge through `npx` (Node.js required).

**Sharing levels**

| Level | The AI can |
|---|---|
| Hidden (default) | nothing — it cannot tell the host exists |
| Data only | see the host in the list with its group and labels, its monitoring sample, its alerts and its inventory facts |
| Read-only commands — always ask | the above, plus run read-only commands, each one approved by you |
| Read-only commands — run automatically | the above, with well-known read commands running without a prompt |

**What runs, what asks, what is refused**

- **Refused, always**: commands that write, delete, restart, install or redirect output into a file.
- **Runs on its own** (only on hosts set to *run automatically*): plain read commands such as `cat`, `tail`, `grep`, `ls`, `df`, `free`, `ps`, `ss`, `journalctl`, `systemctl status`, `docker ps` / `logs`, `kubectl get`, `nginx -t`, including pipelines of them.
- **Asks you first**, on every host: shells and interpreters (`bash -c`, `python`, `awk`, `sed`), database clients, `curl`, anything using `$VAR`, `$(…)` or backticks, wildcards outside `/var/log`, `grep -r` outside `/var/log`, and anything touching files that may hold secrets (`.env`, `~/.ssh`, `*.key`, `/etc/shadow`, `wp-config.php`, shell history…). The prompt shows the client name, the host, the exact command in its own box (with a copy button) and why it is asking, in the app's language — for example *the command touches SSH keys* or *`python3` can run any code or command*. Three cards under it spell out what *Allow* means: valid for five minutes, used once, for this exact command on this host. A countdown shows how long is left before it denies by itself, and **Deny** has the focus, so a stray Enter never runs the command. The prompt always opens in the main window; if you are working in another program, the main window is restored when minimised and its taskbar button flashes until you answer. Closing it, pressing Esc or not answering for two minutes is a refusal; after two minutes the prompt closes and a notice says it was treated as a no. An AI client does not wait that long for one call: after about 20 seconds it is told the command is *waiting for approval* and calls again with the same command. You are asked only once — your answer is kept for five minutes for that exact command on that host and used a single time, so approving one run does not approve the next.

Commands are limited to 2000 characters, 50 seconds and three at a time. Output is capped, and values that look like secrets are masked before the AI sees them — treat that as a safety net, not a guarantee: a log file can contain anything.

**Recent activity** shows each call with its time, client, tool, host, command and outcome (OK / ERROR / BLOCKED / DENIED / WAITING).

**Watching it while you work (Workbench theme)**: the bottom panel (`Ctrl+J`) has a 🔌 **AI (MCP)** tab with the same calls, one line each, newest first, so you can see what an AI is running without leaving your terminal. The line at the top says whether the server runs (or why it does not) and how many hosts you share, and has **Turn on / Turn off** and **Settings…**, which opens this MCP tab. Click a line to read the whole command, the reason it was blocked or failed, and the full date. In a narrow panel the reason is only shown when you open the line. When commands are waiting for your approval, the tab title shows how many in amber. You still answer them in the approval prompt.

**Work items in the Daily report**: the app sees which commands ran on which server, not what they were for or whether the problem is fixed. The assistant does, so it can add one line per finished piece of work to your *Daily report* with the `log_work` tool: the topic, a status (investigated, fix proposed, fixed, checked) and a short outcome.

- The report then lists pieces of work instead of servers, and its **Short version** is ready to paste into a timesheet without using AI: `- Investigate and fix table locks on db-01.`
- Change the status, edit, add or remove items in the report; the short version follows. An item you removed is not added again by the assistant.
- When you tell the assistant that something is fixed, it updates the same item, even after today's report was created.
- The gear on the Daily report page has the switch (**Let AI assistants (MCP) add work items**, on by default) and the **Report language**. After changing either, reconnect MCP in the assistant.
- This tool writes only to the report, which is encrypted in the vault. It never touches a server.

**AI skills for outside AI**: tick **Let outside AI read and propose skills** in the *AI skills* card of the MCP page (off by default), then reconnect MCP in your AI tool. It gets three more tools: `list_skills`, `skill_view` and `propose_skill`.

- Ask it, for example, "save what we just did as a skill" or "update the Apache skill with this step". The proposal appears on the **AI skills** page under *Awaiting review*, marked with the tool that sent it. Accept it, edit then accept, or reject it. Nothing is saved before that.
- The AI must read the current version of a skill before proposing a change. Locked and archived skills cannot be changed.
- At most 10 proposals from outside AI can wait at a time.
- IP addresses and saved host addresses in a skill are shown to the AI as `[address-1]`, and put back when it sends an update. A skill can still mention the **name** of a server you have not shared, so check your skills before turning this on.
- Embedded Codex sessions use the same switch. The in-app AI assistant does not: it always has your skills.

**Good to know**: the monitoring tool only has data for hosts being monitored in the app, and the inventory tool returns what *Fleet inventory* last collected — neither connects to a server. While the vault is locked every tool answers with an error. The server only runs while the app is open.

**Test**: create a token, enable, set one test host to *always ask* → add the server to Claude Code with the snippet → ask it to "list my hosts and show the uptime of *label*" → the approval prompt appears in the app → allow → the answer comes back and the call is in *Recent activity*. Then ask it to restart a service: it is refused without a prompt.

---

## 14F. Phone remote — *All features* → 📱 Phone remote

**What it is**: a web page on your phone that shows the hosts you choose, opens a terminal to them, starts and stops their tunnels and lists their alarms — from anywhere, not only on the same Wi-Fi. It is **off until you turn it on**, and every host is hidden from the phone until you give it a level. Also in the command palette (*Phone remote*).

**How it reaches the phone**: the app listens on this computer only (`127.0.0.1`, port 47822 by default) and opens a **Cloudflare tunnel** with `cloudflared`, which connects *out* to Cloudflare, so you open no port on your router. The phone never receives a password or a key: every SSH connection still runs on this computer, exactly as if you had opened it here. While the vault is locked, the phone can do nothing, and it cannot unlock the vault.

**Turn it on**

1. Open *Phone remote*. The left column shows the status, the phone sessions, pairing and the paired devices; the right column has the tunnel settings and the hosts the phone can see.
2. Pick the tunnel mode in the right column:
   - **Quick** (default) needs no account. The address is a random `*.trycloudflare.com` that **changes every time the tunnel restarts**, and a phone has to pair again after each change. Cloudflare offers this mode for testing only.
   - **Fixed**: create a tunnel in Cloudflare Zero Trust, point a public hostname at `http://127.0.0.1:<the port shown here>`, then paste the address (`https://remote.example.com`) and the tunnel token here and **Save**. The token is kept encrypted in the vault. A phone paired once keeps working across restarts. Your domain must be fully on Cloudflare. *This mode has not been tried with a real Cloudflare account yet.*
3. Press **Turn on**. The first time, the app downloads `cloudflared` (about 40–60 MB) from Cloudflare's release page on GitHub, shows the progress, and checks the file against a hash pinned in the app before running it — and again every time it starts. If this computer cannot reach GitHub, enter the path of a `cloudflared` you installed yourself (the app does not check the hash of a file you choose).
4. Wait for **Ready**. The app says *Ready* only after a test request has gone through the tunnel and come back to this computer. If it cannot start, the status says why — the port is used by another program, the download failed or did not match its hash, Cloudflare is limiting how often quick tunnels can be created (wait a few minutes), the test request did not come back (often a network that blocks Cloudflare, or DNS that has not caught up) — with **Retry** and the last lines of the log under **Details**.

While it is on, the computer does not go to sleep on its own. Saving tunnel changes while it is on restarts the tunnel and closes the phone sessions. **Turn off** stops `cloudflared`, closes the port and ends every session.

**Choose what the phone can see** (right column, *Hosts the phone can see*): each host has four levels.

| Level | The phone can |
|---|---|
| Hidden (default) | nothing — the host is not listed |
| View only | see the host and its monitoring numbers, but not open a terminal |
| Control, confirm | open a terminal; each command typed in the command box needs a tap to confirm |
| Control, auto-run | the same, except that read-only commands run straight away |

Only SSH hosts can be controlled. *Open hosts only* and the filter box help on a long list. A host you hide while a phone has a terminal open to it is closed at once.

**Pair a phone** (once per address)

1. Press **Create QR code** (*Pair a phone*). The code works **once** and expires after **2 minutes** — do not share a photo of it.
2. Scan it with the phone's camera and open the link. Give the phone a name (it is shown on the computer) and press **Pair**.
3. The computer asks *A phone wants to pair*, with a **6-digit code**. Compare it with the code on the phone and press **Codes match, approve** only if they are the same. This stops someone who saw the QR code from pairing before you. **Deny** has the focus; if nobody answers, the request is denied.
4. The phone asks for a **PIN** of 6–12 digits, twice. The **computer** checks it, not the phone: 5 wrong tries lock the phone for 15 minutes, and 10 revoke it.

The phone shows the computer's **fingerprint**; it must be the same as the one on the Phone remote page. If the phone ever says *the computer that answered is not the paired one*, do not enter the PIN.

A session ends after **15 minutes** without use and after **12 hours** at most; then the phone asks for the PIN again. In Quick mode the address changes when the tunnel restarts; the paired device then shows *Paired at an old address, pair again*.

**On the phone** — four tabs, in the phone's language (Vietnamese, English or Japanese):
- **Hosts**: the hosts you shared, with their access level, a *production* label for hosts labelled Production or in a production group, and Load / CPU / RAM / Disk when this computer is monitoring them. **Terminal** opens a session.
- **Terminal**: the session runs on this computer and shows on the phone. Type a command in the box at the bottom and press **Run**. It runs at once only when it is read-only and the host is set to *auto-run*. Otherwise the phone shows the command and **why it needs confirmation**, and waits for **Run command**; on a host in a production group you also type the host name exactly. Commands are one line each.
  - **Direct typing** sends every key straight to the terminal, for `vim`, `top` or `less`. Turn it on for one session at a time; a red label says *DIRECT TYPING* while it is on. Keys typed this way are not checked one by one.
  - A phone can keep up to **6** terminals open. Leaving the page does not close a session: open the page again, enter the PIN, and you are back where you were, with recent output. **Close session** ends it.
  - The phone never asks for a password. A host whose password (or login-script secret) is not saved, or whose host key this computer has not trusted yet, says so: connect to it once on the computer first. A host key that has **changed** is refused.
- **Tunnels**: start and stop the tunnels of the hosts you shared.
- **Alarms**: the alarms and recoveries of those hosts, with a badge for new ones.

The `⋯` menu on the phone has **Log out** and **Forget this device** (also revoke it on the computer).

**What you see on the computer**
- The status bar shows *📱 name is in control* while a phone is connected, with **Disconnect now** (also on the Phone remote page, under *Connected*). Disconnecting keeps the phone paired.
- A terminal opened from the phone appears as a tab with a 📱 badge showing the phone's name and size. It keeps the phone's screen size instead of filling the window, so the phone's display stays right. If the phone closes it, the tab says so.
- Pairing, connecting, opening a terminal, every command run, direct typing on or off, and tunnels started or stopped are recorded in **Notifications** (11E) under the *Phone* source. Values that look like secrets are masked in the commands.
- *Paired devices* lists each phone with the dates it was paired and last used, and whether it is locked after wrong PINs. **Revoke** closes its sessions at once; using it again means pairing from scratch.

**Worth knowing**: traffic between the phone and this computer is end-to-end encrypted, so Cloudflare cannot read it. But the page the phone opens also comes through Cloudflare, so in theory whoever controls that path could change the page's code. Turn the feature on only when you need it, and revoke phones you no longer use.

**Test**: set one test host to *Control, confirm* → **Turn on** → wait for *Ready* → **Create QR code** → scan it → compare the 6-digit codes and approve → set a PIN → open the host → **Terminal** → `uptime` asks for confirmation → **Run command** → the output shows on the phone, and a 📱 tab with the same session appears on the computer → the command is in Notifications under *Phone* → **Revoke** the phone → the phone says it was revoked.

---

## 15. Import from ssh_config — `⋯` → Import

Pick your `~/.ssh/config` → it creates hosts, **preserves multi-hop ProxyJump**, imports IdentityFile (dedupes keys), and warns if needed. The group is named `ssh_config (date)`.

### 15I. Cloud import — *All features* → Cloud import

One dialog imports machines from **DigitalOcean, AWS EC2, Google Cloud and Azure**: pick the provider, add a **read-only** account, **Fetch machine list**, tick what you want, **Create N hosts**. The app only ever calls read endpoints — there is no code path that creates, changes or deletes anything on the cloud side.

What each provider needs (least privilege on purpose):

| Provider | Credentials | Minimum access |
|---|---|---|
| DigitalOcean | API token (control panel → API → Tokens) | Read scope |
| AWS EC2 | IAM access key + secret, region | just `ec2:DescribeInstances` |
| Google Cloud | service-account **JSON key, pasted whole** | *Compute Viewer* role |
| Azure | app registration: tenant + client id + secret + subscription | *Reader* role on the subscription |

Each machine becomes a host at its **public IP**, falling back to the private IP for machines that only live inside a VPC/VNet (those are marked — you'll need a VPN or jump host to actually reach them). Where the host came from — instance id, region/zone, size, tags — is written into its **notes**, so six months later the host still says what it is. Azure keeps IP addresses as separate resources; the app joins VMs, network interfaces and public IPs for you.

- **Re-importing is safe.** A machine whose address already has a host in the vault is shown as *already here* and locked out of selection; the same guard applies within a single run. Add three machines next month, run the import again, get three new hosts — not a second copy of the fleet.
- **The group is reused.** Imported hosts go into a group you pick, or into a per-provider default (*DigitalOcean*, *AWS*, *GCP*, *Azure*) — found again on the next run, not created twice. Leave the SSH user or key empty to inherit them from the group, which is the practical way to set auth once for the whole batch (default users differ: DO/GCP images tend to use `root`, AWS `ec2-user`/`ubuntu`, Azure `azureuser`).
- **Accounts are kept only after they work.** Every account is saved under a name you choose, its credentials **encrypted in the vault** (same treatment as the AI API key), never entering the UI process — and only after a fetch with it has actually succeeded, so mistyped credentials can't become a saved account. *Delete this account* forgets its credentials with it.

### 15J. Import from another SSH client — Hosts `⋯` → *Import from PuTTY / MobaXterm / WinSCP / Termius…*

**What it is**: the first thing you need when moving from another client. **Choose file…** reads a PuTTY `.reg` export (Regedit → export `HKCU\Software\SimonTatham\PuTTY\Sessions`; UTF-16 files are fine), a MobaXterm `.mxtsessions` export, `WinSCP.ini` (Tools → Export/Backup) or a Termius CSV export — any CSV with a hostname column is accepted, headers like `Label`, `Hostname/IP`, `Port`, `Username`, `Groups` are recognised. On Windows, **Read PuTTY from the Registry** skips the export step. A **preview** lists every host found, grouped by the folders of the original client; tick what you want and press **Import**. Nothing is written before that. Folders become groups (reused if a group of that name exists), **duplicates** already in the vault (same address, port and user) are skipped, **passwords are never read** from the other client (they use their own encryption), and keys only show their path (🔑) so you can import them yourself — a `.ppk` must be converted to OpenSSH with PuTTYgen first. Telnet, RDP and VNC sessions keep their protocol; FTP/WebDAV/S3 entries are skipped with a warning.

**Test**: export a couple of PuTTY sessions to a `.reg` file → Choose file → the preview lists them with `user@host:port`; untick one → Import → the ticked hosts appear in a new group named after the source and the date; run the import again → the toast says they were skipped as duplicates.

### 15G. Scheduled jobs — `⋯` → Scheduled jobs

Pick the machine **and** the scope, then press **Read**. Nothing is fetched until you do — there are two choices to make here, and running after the first one would mean an SSH round trip and an "no crontab" answer every single time before you'd even chosen where to look.

**The scope matters.** Cron lives in three places and looking in the wrong one shows an empty screen on a machine that is running jobs every night:

- **Logged-in user** — `crontab -l` for the account you connect as. System jobs are usually *not* here.
- **`sudo crontab -l`** — root's crontab. You do **not** log in as root; it just puts `sudo` in front the way you would by hand. It uses `sudo -n` because this channel has no terminal: without it, `sudo` would sit waiting for a password nobody can type until it timed out. With it, a machine that requires a sudo password says so immediately instead of pretending there is no crontab.
- **System** — `/etc/crontab` and `/etc/cron.d/*`. Read-only, because the scope spans several files and editing them through one text box is too easy to get wrong.

**The six-field format.** System files put a USER column between the schedule and the command. So do many root crontabs, even though `crontab -l` is nominally five fields. The app **detects it from the content** rather than assuming it from the scope, and shows the result as a checkbox you can flip — one line alone cannot settle it, since `0 5 * * * sh /x.sh` and `0 5 * * * deploy /x.sh` have exactly the same shape. Get it wrong and the command reads as `deploy /usr/local/cron/backup.sh`, which is easy to miss because the schedule next to it still looks right.

Shows the machine's crontab: each job's schedule in words (*every 5 minutes*, *daily at 03:00*) next to its command. Anything too complex to describe honestly — `0 2,14 * * 1-5` — is shown as the raw expression instead, because guessing wrong about when a job runs is worse than not guessing.

You edit the crontab **as text**, not through a per-row form. Real crontabs carry comments and environment variables (`MAILTO`, `PATH`) that do real work, and rebuilding the file from only the parts a form understands is exactly how a colleague's line disappears.

> Saving **replaces the entire crontab** of the logged-in user, so it always confirms first — and says so more loudly when the host is labelled Production or belongs to a group you marked PRODUCTION (§1). Success is verified by a marker the command prints, not by an exit code, which the cleanup step would otherwise hide.

### 15H. Rotate SSH keys — `⋯` → Rotate SSH keys

Pick the new key, optionally the old key to retire, tick the machines. For each one, in order: push the new key → **log in using it** → and only then remove the old one.

> The property that makes this safe to run on machines you care about: **if the new key cannot log in, the old key is kept.** On every failure path. The row then reads *not verified — old key kept*, and you still have your way in.

It runs one machine at a time so you can stop as soon as something looks wrong. The old key is removed by reading `authorized_keys`, filtering the line out, and writing the file back — not with a `sed` expression on the server, because that file decides who gets into the machine and a slightly wrong pattern there cuts someone else's access. Permissions are set back to `600` afterwards; leave them wrong and sshd ignores the whole file, which would mean removing the old key *and* breaking the new one.

Still: try it on an unimportant machine first, and keep a session open to it while you do.

### 15D. Disk Analyzer — `⋯` → What is filling the disk

It opens as a tab (since v0.16.0 there is no popup first). Press **Choose a server**, or the server box at the top left; the scan starts at `/` as soon as you pick one. Only SSH hosts can be picked.

- **Top left:** a ring with how full the filesystem holding the current directory is, plus its total, used and free space. **Top right:** every real filesystem as a card, fullest first, with the one you are in highlighted; click one to scan it. `tmpfs` and other virtual filesystems are folded behind *+N virtual filesystems*.
- **Quick analysis:** the verdict described below, with a button for the next step. When the next step is a command, it appears under **Suggested command** with a **Copy** button.
- **Directory map** (tile area = size) and **Directory details** (one row per child, with a bar). Click a tile or a row to go down, **↑** to go back up, **↻** or **Rescan** to read the same directory again. You can also type a path in the path box and press Enter.
- **Large files** tab: see *Largest files* below.

**Long scans.** `du` stops **on the server** after the time set under **Settings** (90 seconds by default, or 5 or 15 minutes), so a slow scan never ends in an empty timeout. When it stops early you see the subdirectories it finished, a note that the files sitting directly in the directory and the directories not reached yet are missing (so percentages only compare the rows shown), and **Measure again, up to 5 / 15 minutes**. A directory with millions of files on a cold cache is the usual case; the second run is often much faster because the cache is warm. Machines without the `timeout` command still work, but without the server-side limit.

**Test:** open the tab with no server chosen (you should see the empty page with the three cards), choose a staging server and check the ring matches `df -h /`. Set **Settings → 90 seconds**, open a large directory such as `/usr` on a slow server, and check that you get partial rows and the *Measure again* buttons instead of an error.

The rest of this section describes what the verdict and the lists mean.

**The verdict, above the list.** A row of numbers tells you what is big; it doesn't tell you what to do. So the scan is summarised into which filesystem this directory sits on, how full that is, what share of the used space this directory accounts for, and **one sentence on the next move** — with a button that makes it:

| What the numbers say | What you get told |
|---|---|
| The filesystem is **out of inodes** (90%+) | Checked before anything else: new files fail with "No space left on device" while there is still room, and `du` (which counts bytes) can't explain it. You get a copyable `du --inodes` command that counts files per directory. |
| This filesystem has room, but one **mounted below** this directory is 90%+ full | *Go straight there* — with a button. `du -x` never counts another filesystem, so that disk would otherwise look like an empty 4 KB folder. |
| At the **root of a filesystem**, `df` reports far more used than `du` can count (≥ 1 GB and ≥ 10%) | Usually files deleted while a process still holds them open; the space only returns when that process closes them or restarts. You get a copyable `sudo lsof +L1` command for that filesystem. Data hidden under a mount point, or a user who can't read everything, cause the same gap. |
| One subdirectory holds 60%+ | *Go into `log` — it holds 95.5% here, and everything else together is rounding error.* Plus a button that opens it. |
| Most of the space is in **files sitting directly here** | Going deeper won't find it — `du -d 1` counts directories, so a single enormous `catalina.out` never shows up as a row. Plus a button that lists the largest files. |
| Nothing dominates | *The space is spread out* — said plainly, rather than implying there's a culprit to chase. |
| This branch is tiny next to what the filesystem has used | You're digging in the wrong place; here's the way back up. |

The commands are **only shown, never run** by the app: they need `sudo`, and what to restart is the decision of whoever is on call.

**Filesystems mounted below.** When other disks are mounted somewhere under the current directory, the row that contains them in *Directory details* is tagged *+1 filesystem · 495 GB* under its name, red when one of them is nearly full; the disks themselves are cards in *Filesystems*, and clicking one scans it. `tmpfs`, Docker `overlay` mounts and snap loop devices (always 100%) count as virtual and are folded away. Inode usage appears on a filesystem once it reaches 75%.

**Largest files.** *Find largest files* lists the 20 biggest files of 50 MB or more anywhere under the current directory, on the same filesystem only (`find -xdev`). Each shows when it was last modified — a big file touched minutes ago is usually the one still growing. Click a row to copy its full path. It only runs when you press it, because `find` over a large disk can take a while. BusyBox `find` has no `-printf`, so on those systems the list comes back empty.

> The filesystem is matched by **longest mount point, at a path boundary** — so `/bootstrap` isn't reported as living on `/boot`, and a directory under `/var/lib/docker` is measured against that mount instead of `/`. If `df` gave nothing back, the verdict says only what it actually knows rather than inventing an urgency level.

It walks **one level per step** (`du -d 1`) rather than scanning the whole tree, because scanning `/` on a production box takes minutes and most of the output is never read. It uses `-x`, so it never wanders into another filesystem — without that, `du /` disappears into `/proc`, `/sys` and network mounts and comes back with a number that answers nothing.

> Directories you don't have permission to read are skipped instead of failing the whole scan. When that happens the parent's total is larger than the rows listed beneath it — that gap *is* the unreadable part.

### 15E. What needs patching — `⋯` → What needs patching

Nothing is selected when you open it — tick the machines you want (or press **Select all**) and scan once. It detects `apt` / `dnf` / `yum` / `apk` per host, and scans in small batches rather than opening every connection at once, which through a single gate is a reliable way to get throttled.

The result reads top-down, widest first:

- **The fleet in one line** — how many machines were scanned, how many need patching, how many are already current, and how many couldn't be scanned at all. A machine that failed to scan is counted separately and never as "up to date".
- **The two lines that decide what you do next** — how many machines have **security patches** waiting, and how many will need a **reboot** afterwards. The second one matters more than it looks: a kernel or `glibc` update that isn't followed by a restart leaves the machine running the old build, so it's patched on paper and not in fact.
- **A sentence per machine**, not a list — *Patch soon: 12 security patches waiting*, or *Ordinary updates only*. Machines with security patches sort to the top.
- **Counts by area** — kernel, system core, web/PHP, databases, runtimes, other — so you can see what the batch actually touches without reading names. Kernel and system core are tinted, because those are the ones that decide whether you need a maintenance window.
- **The package names**, all of them, behind a **Show N package names** toggle that starts closed. Security packages are pulled out and listed first, since that's the list you'd copy out.

- **Severity and CVE ids** (since v0.15.3, on `dnf` / `yum` machines). Each security package carries the distribution's rating — **Critical**, **Important**, **Moderate**, **Low** — and the CVE ids it fixes, read from the same `updateinfo` data (still cache-only). Machines with a Critical patch sort to the very top and get their own line in the fleet summary, and each card shows counts per rating and how many different CVEs the batch fixes. Opening the package names lists security packages by rating, one per line with their CVE ids (hover a name for its advisory, such as `RHSA-2024:1234`). `apt` cannot tell severity or CVE ids offline, so Debian/Ubuntu machines say so instead of guessing.
- **Layout** (since v0.15.3). The top band shows how many machines were scanned, the CVE count, security packages and the time of the last scan. Below it, **Needs patching** gives the package total, and **Risk summary** counts vulnerabilities per rating. On `dnf` / `yum` machines each CVE counts once, even when it is on several machines; on `apt` machines it counts security packages instead. Each machine card shows its operating system (from `/etc/os-release`) and **Core packages to patch**, such as kernel, glibc and OpenSSL, as *installed version → fixed version* (the installed version is the vulnerable one). On `dnf` / `yum` machines, the card also has a **Security vulnerabilities** table: one row per CVE with its rating, affected package, installed version, fixed version and a short description. Click a CVE id to open its NVD page in your browser. The table shows five rows; **View all** shows the rest. Descriptions come from the machine's own `updateinfo` cache (`updateinfo info`, read-only). They load automatically when you scan one machine. When you scan several, click **Load descriptions** on the card you care about, so a fleet scan does not pull megabytes of advisory text from every machine. When you scan a single machine, the grid of machine tiles is hidden because it would only repeat the card.

- **History, compare and export** (since v0.15.4). Every finished scan is saved (the latest 60, encrypted in the vault) and **History** in the bottom bar lists them with their date, machines, packages and CVEs per rating; the arrow shows whether Critical went up or down since the scan before. Open one to read it again — the yellow banner reminds you it is old, and **Scan again** rescans those machines with current data. **Compare with previous** lists the CVEs that appeared, the ones fixed and how many stayed; only machines that scanned fine both times are compared, so a machine that failed is never counted as fixed. **HTML report** and **Markdown report** (since v0.15.5) make a finished report you can send on as it is: header with machine, OS, scan time and a report ID, an executive summary, recommendations, a risk summary by CVE, packages by severity, the core packages to patch (current → target), the top vulnerabilities with descriptions and next actions. The HTML is a single page with no scripts or external links. CVE descriptions are read from the machines when you export (up to 8 machines, at most 90 seconds); if that fails the report is still produced without that column. **Download CSV** gives the raw rows for your team. The machine picker shows each machine's last scan, and the tool opens as a tab, not a dialog.

> **What this is not: a CVE scanner.** It lists vulnerabilities that **already have a fix in an operating-system package** on that machine. Application libraries (Composer `vendor/`, `node_modules`, `.jar` files, pip packages), software built from source, container images and vulnerabilities with no fix yet are outside what the package manager knows. A machine on an end-of-life release receives no new advisories, so it can look clean when it is not. For those, use a dedicated scanner such as Trivy, Grype or OSV-Scanner.

> **Why "0 security updates" used to be wrong on RHEL.** Debian and Ubuntu put the word in the repository name (`jammy-security`). RHEL, Rocky, Alma and CentOS don't — the repository is just `baseos` or `appstream`, and the security information sits in separate `updateinfo` metadata. The scan asks for that separately now (still cache-only). If it can't be read, you get the package list without the security labels rather than no list at all.

> **Read-only and offline, deliberately.** It never refreshes package metadata — that needs root and writes to the machine, which turns a diagnostic into a change. So the results are exactly as fresh as each machine's own last cache refresh. And there is **no button to install anything**: patching is something you want to be watching, and a "patch the whole fleet" button only has to be misclicked once.

> On RHEL-family machines this needs `dnf -C` explicitly: a plain `dnf check-update` quietly re-downloads repository metadata when the cache has expired, which turns an offline read into a network round trip and can take minutes on a box with several repos.

### 15L. Runbooks — `⋯` → 📖 Runbooks

**What it is**: the steps for jobs you do every few months and re-research every time, kept inside the app. Built-in runbooks cover: whitelist or block an IP (**iptables-services**, **firewalld**, **ufw**, **nftables**, **fail2ban** — pick your system in the tabs), add a cron job, restrict a path to a few IPs in **nginx** or **Apache** (including the real-IP caveat behind a load balancer), add an nginx or Apache **virtual host**, issue and renew **Let's Encrypt** certificates, **harden SSH** without locking yourself out, add a **sudo user** with a key, **disk full**, **systemd** basics, **MySQL** database/user plus dump and restore, nginx **access-log** analysis, **swap**, **listening ports**, time and **NTP**, **Docker** basics, and a five-minute **security check**.

- Each runbook opens with **Read before you start** (red box) — e.g. keep a second SSH session open, add the live `iptables -I` rule before touching the file, never `ufw enable` before allowing SSH.
- **Variables**: commands use `{{ip}}`, `{{port}}`, `{{domain}}`, `{{user}}`…; fill them once at the top and every command in the runbook updates. Empty ones stay as `{{…}}` so you see what still needs a value.
- Every command has **Copy** and **Send** — Send types the command into the connected terminal of the tab you are on, or, when the runbook itself is the open tab, into the terminal tab you used most recently (it refuses while a variable is still empty, and refuses outright when no session is connected anywhere rather than guessing a machine). Steps that can drop your SSH connection or destroy data are marked **⚠ Dangerous** and ask for confirmation before copying or sending.
- **My runbooks**: *+ New runbook* opens an editor with title, category, tags, summary, warnings and the steps in a small text format — `## Step title`, lines starting with `$ ` are the command (consecutive `$` lines form one block), other lines are notes, `!!` at the top of a step marks it dangerous, variables are written `{{ip}}`. *Copy to edit* on a built-in runbook (for the system tab you are viewing) is the quickest way to start one adapted to your infrastructure. Your runbooks are stored in the vault's meta table (not encrypted; do not put passwords in them) and appear while the vault is unlocked. Built-in content is in Vietnamese for now.

**Test**: open *Whitelist một IP qua firewall* → the **firewalld** tab → type an IP in `{{ip}}` → every command now shows it → *Copy* on step 2 puts the filled command on the clipboard; on the **iptables-services** tab the last step (`systemctl restart iptables`) is red and asks for confirmation. Open an SSH tab, come back, *Send* on `iptables -L INPUT -n --line-numbers` → the command runs in that pane. *+ New runbook* → paste two `##` steps → the counter shows *2 steps* → Save → it appears under *My runbooks* with 📌; lock the vault → the section shows the locked note.

### 15M. Scheduled jobs — *All features* → ⏰ Scheduled jobs

**What it is**: a cron schedule that lives inside the app, for the checks you want run without adding anything to a server's crontab. Three kinds of job: a **command**, a **snippet** you already have, or a **fleet inventory collection**.

- **Schedule**: five-field cron (`15 3 * * *`) or `@daily`/`@hourly`/`@weekly`/`@monthly`. Six presets are one click away, and the line under the field always shows the **next run** in your machine's time — an invalid expression says so instead of saving quietly.
- **Hosts**: tick the machines (an inventory job with nothing ticked collects **every SSH host**). Up to 4 run in parallel, each with the timeout you set.
- **Counting a failure**: *any host fails*, *all hosts fail*, or *never* (for a job whose exit code you do not care about). A failed run is recorded in **Notifications**, so a nightly backup check that stops passing surfaces the next morning rather than a month later.
- **History**: every run keeps the start time, duration, status and — per host — the exit code, how long it took and the output (head and tail, capped so one chatty command cannot fill the database). Expand *History* on the row for the last 50 runs, worst host first. **Run now** tries a job without waiting for the schedule.
- **The app must be running.** Combine with *Settings → Application → close to tray* (0.2.22) and the schedule survives closing the window. The schedule itself is stored in `jobs.json` next to the vault, so the scheduler knows it the moment the app starts; but running a job needs credentials, so a run that meets a **locked vault** is recorded as *skipped* with that reason and an info event — it is never silently dropped. A machine that was asleep past a scheduled time runs the job **once** on waking, not once per missed slot.

**Test**: *+ New job* → *Command* → `uptime` → preset *Every 15 minutes* → tick two hosts → Save → the row shows the next run. **Run now** → the dot turns amber then green and the row reads *2/2 hosts OK*; expand *History* to see both outputs. Change the command to `exit 1` and run again → the row goes red, and 🔔 in the status bar gains an unread alert. Pause the job → the dot greys out and no next run is shown.

#### Plugin checks (since v0.21.0)

The second tab, **Plugin checks**, lets a plugin look at a server or a MySQL connection by itself and tell you **only when something changed**. Plugins that support it declare which checks they offer; installing one never turns anything on.

- **Turn one on**: click **Schedule check** on the plugin's card (*Market → Installed*), or *+ Add check* on this tab → choose the check, tick the hosts (or pick a MySQL connection), choose how often → *Turn on*. The form lists the **only scripts** a run may use, the same ones you read when you allowed the plugin.
- **When it notifies**: a **new** problem, one that got **worse**, one that is **over**, or three runs in a row that **could not check**. A problem that stays open is reported once, not on every run. Minor ones (amber) must show up twice in a row first. A problem counts as over once it has been gone for two runs and at least an hour. The first run only gives a one-line summary of what was already there.
- **Where**: *Notifications* (🔔) and the Dashboard's *Needs attention* strip. **Critical** problems (red) also go to an OS notification and to the Monitoring webhook, if you turned those on; amber ones stay in the app.
- **Each row** shows the open problems, when each was first seen, how many of the last 24 hours' runs happened, and why a run did not. *History* lists past runs; *Check now* does not wait for the schedule.
- **Nothing pops up while you are away.** A run never asks a question: an unknown host key, a missing password or a two-factor prompt ends it as "could not check", with the reason. Connect to that server once yourself to settle it.
- **The app must be running** (the tray is fine) **and the vault open.** The vault locks itself after 15 minutes without use, so to have checks run overnight, unlock with *Remember on this machine* ticked. Runs missed because of the lock are counted on the row and reported once.
- Two checks run at a time at most, and one per server. After the computer was asleep, each check runs once, not once per missed slot.
- Results are kept for 90 days, encrypted in the vault. Deleting the host, the MySQL connection or the plugin deletes its checks and their history.

**Test**: turn on the sample plugin `disk-check` (in `packages/plugin-sdk/examples`; copy the folder into the plugins folder, then *Rescan*) → **Schedule check** on its card → tick a host → *Turn on* → *Check now* → the row says when it was checked and lists any file system above 85 %. Press *Check now* again → no second notification.

### 15N. Fleet security check — *All features* → 🛡️ Fleet security check

**What it is**: one **read-only** command per host (no install, no `sudo`, up to 4 in parallel, through the login script like every other diagnostic), turned into a score out of 100 and a list of things to fix. What it looks at: whether sshd still accepts **passwords** or lets **root** log in, which ports listen **beyond loopback** (a MySQL on `127.0.0.1` is not a finding; the same port on `0.0.0.0` is), how many **failed logins** are in the auth log, whether **fail2ban** is present, `NOPASSWD` **sudo** rules, accounts with an **empty password** or a **second UID 0**, keys in root's `authorized_keys`, whether a **firewall** is active, whether **SELinux** is enforcing, and whether a **reboot is pending**.

- Findings are sorted worst first (high → medium → low → informational; *Hide informational* is on by default), and each one carries **How to**, which opens the matching runbook (§15L) instead of leaving you to search.
- **The app changes nothing.** It runs no fix, and it writes **no results to disk**: a scan is a snapshot of "which machine is exposing what", which is exactly the sort of file that should not be sitting around. Close the tool and the results are gone; scan again when you want them.
- A host that cannot be reached shows the connection error on its own row rather than scoring 0 silently.

**Test**: open the tool → hosts are ticked by default → **Scan** → each machine gets a score and its findings; a machine with `PasswordAuthentication yes` shows that first in red. Click **How to** on it → Runbooks opens at *Harden SSH*. Untick *Hide informational* → the "firewall active" style entries appear too.

### 15O. Folder diff & push — *All features* → 🔄 Folder diff & push

**What it is**: for the loop where you edit code on your machine — a WordPress theme, a PHP app — and have to get it onto the server. Pair a **local folder** with a **folder on a host**, and the app tells you which files differ and pushes the ones you changed.

- **Compare** uses **modified time and size**, not checksums: hashing a whole tree on a production machine is a long, CPU-hungry command, while time and size answer the real question ("which file did I change and not upload yet"). A 2-second tolerance covers filesystems that store seconds and clocks that are not perfectly in step.
- The table says, per file: *local is newer* / *host is newer* / *local only* / *host only* / *identical*, plus **same time, different size** — shown as a **conflict** rather than guessed at. Identical files are hidden until you ask for them.
- **Push changes** uploads the *local is newer* and *local only* files, creating remote directories as needed. A conflict is **never** pushed automatically.
- **Watch** uploads a file as soon as you save it (writes are grouped for ~0.6 s so one save in an editor is one upload), reusing a single SFTP session instead of reconnecting per file. The watcher runs in the main process, so it keeps working while you are on another tab.
- **One way only, machine → host.** A file that is newer on the server is flagged, not pulled down: it almost always means somebody edited it there directly, and overwriting would lose that edit. A file you delete locally is **not** deleted on the host — do that yourself, so one slip cannot wipe data.
- The **ignore list** (`.git`, `node_modules`, `vendor`, `.env`, `*.log`… editable per pair) matches per path segment and supports only `*` and `?`. Keep `.env` on it so your local configuration never lands on the server. Paths that would escape the remote root are refused outright.

**Test**: *+ New folder pair* → **Browse** for a local folder → pick a host → type the remote path (`/var/www/example.com`) → Save → **Compare**. Edit a file locally and compare again → it shows as *local is newer* in green; **Push changes** uploads it and the row becomes *identical*. Turn **Watch** on, save another file in your editor → *Just happened* under the table shows the upload within a second or two. Touch a file on the server → it shows *host is newer* in amber and stays that way.

### 15P. Command history — `Ctrl+Shift+R`, or 🔎 Command history in the tools menu

**Where to open it**: `Ctrl+Shift+R` toggles it; it is also **🔎 Command history** in the `⋯` tools menu, on the Dashboard tool grid, in the *All features* tab, and in the Workbench theme's Tools panel — plus the Command Palette. (A feature reachable only by a keyboard shortcut is a feature that people who did not read the changelog never find out exists.)

**What it is**: every command that finishes on a host is recorded — the command, the machine, how long it took, its exit code — and stays searchable months later. It answers *"how did I do that on app-02 back then?"* even when the server's own `.bash_history` was wiped, rotated, or never written because the session ended in a disconnect, and it finds commands you typed on a **different** machine, which is usually what you are actually looking for.

- **Needs shell integration**: the OSC 133 snippet is what tells the app where one command ends and the next begins. No snippet on that host, no history from it — and the search says so, with the snippet right there: **⚡ Install on the open host** appends it to `~/.bashrc` through the terminal you already have open (idempotent — press it twice and it tells you it is already there), **⧉ Copy** for pasting by hand or into Ansible/cloud-init for the whole fleet, **▸ Show the snippet** to read it first. Installing into `~/.bashrc` takes effect from the **next** session; to enable it in the session you are in, copy and paste it straight into the terminal. It is also in **Settings → Terminal → Shell integration**.
- **The ranking** puts a match at the start of the command above one in the middle, the machine you are standing on above the same command elsewhere, and recent above old. Repeats collapse into one row that says how many times the command ran and on how many machines, so twenty `nginx -t` do not push out everything else. **All machines** is the default; the button switches to the current host only.
- **Enter inserts the command into the terminal — it does not run it.** You read it and press Enter yourself. That is deliberate twice over: an old command may point at the wrong host or path, and the dangerous-command guard only gets its say when *you* press Enter.
- **`Ctrl+R` is left alone.** In a terminal that is the remote shell's own reverse search, and taking it away would cost you a key you have used for years. The two run side by side.
- **Passwords typed on the command line are redacted before storing.** `mysqldump -pSECRET`, `curl -u user:SECRET`, `--token …`, `--password=…`, `PASSWORD=`-style prefixes and an `Authorization: Bearer …` header in `curl -H` keep their shape but lose their value — quoted values (`-p"a b"`) included. Such a row is marked 🔒 and warns you when inserted, since it will not run as-is. Redaction works from patterns, so a form nobody thought of can still slip through: **✕ on a row removes that one command** without wiping the whole history. `-p` on anything else (`cp -pr`, `mkdir -p`, `docker run -p80:80`) is left untouched on purpose. The command text is encrypted with the vault key on top of that.
- **It stays on this machine** — deliberately not part of vault sync (the sync merge picks the newer of two versions of one record, which means nothing for a log that only ever grows). **Settings → Terminal** has *Export to file* / *Import from file* for moving it deliberately; the exported JSON is **plain readable text**, so keep it out of shared folders. The same place turns recording off and clears what is stored.
- The last **5000** commands are kept. Trivial ones (`ls`, `cd`, `pwd`, `clear`) are not recorded — retyping them is faster than finding them.

**Test**: paste the OSC 133 snippet into `~/.bashrc` on a host, reconnect, run `systemctl status nginx`, then press `Ctrl+Shift+R` → the command is at the top with a green dot, its duration and the host name. Type `nginx` → it stays, unrelated commands go. Press Enter → the command appears at your prompt **without running**; press Enter yourself to run it. Run `mysql -pSECRET -e "select 1"` and search again → the row reads `-p<đã che>` and inserting it warns you to edit it first.

### 15K. Fleet inventory — *All features* → 📇 Fleet inventory

**What it is**: a light asset register. **Collect** runs **one read-only command** on each ticked host (no install, no `sudo`, up to 4 machines in parallel, through the login script like every other diagnostic) and fills a wide table: OS (`/etc/os-release`), kernel, architecture, CPU count, RAM, root disk usage (coloured from 75 %), uptime, IPv4 addresses, virtualisation, whether a **reboot is pending**, the versions of PHP, nginx, Apache, MySQL/MariaDB, Node, Docker and Python, and the **listening TCP ports**. The **search box** matches every column with all words required — `php 7.4` finds machines still on PHP 7.4, `ubuntu 20` the ones due for an upgrade, `:3306` anything listening on MySQL, `reboot` whatever needs a restart. Cells that **changed since the previous collection** are highlighted; hover to see the old value (a patch run that moved the kernel and PHP shows up immediately). The last 20 snapshots per host are kept in `inventory.db`; ▶ on a row re-collects that host, ✕ forgets it, **Export CSV** saves the table. Linux hosts only (the command relies on `/proc`, `df`, `ss`/`netstat`).

**Choosing the machines** (since v0.15.6). Nothing is ticked when the page opens, and **Collect** stays off until you pick at least one machine. Before, every SSH machine was ticked, so one click could scan the whole fleet. The **Choose machines ▾** button opens a picker with a **search box** (machine or group name), the machines listed under their group, and a checkbox on each group that ticks all of it (a dash means only part of the group is ticked, and each group shows `ticked/total`). The bottom line counts what you picked, with **Select all** (**Select shown** while you search, which ticks only the machines the search left) and **Select none**. The picker stays inside the window and scrolls, however many machines you have. Once you have picked, the button reads the number of machines. The card view shows **15 machines per page** (12 before), three rows of five on a wide window.

**Test**: **Choose machines ▾** → the button says so and Collect is off; type part of a group name → only that group, **Select shown** → the button reads its number of machines; **Select none**, then tick two hosts → Collect → progress `1/2`, `2/2` → both rows appear; type `php` → only hosts with PHP remain; upgrade a package on one host and collect again → the changed version cell turns yellow and the tooltip shows `old → new`; Export CSV → a file with one row per host.

### 15T. Infrastructure map — *All features* → 🗺️ Infrastructure map (since v0.16.0)

**What it is**: your servers drawn as a diagram, with a line for every service one server uses on another, and an answer to *what breaks if this one fails*. It opens as a tab (also in `Ctrl+K`).

**Where the lines come from.** Before any scan, the map already holds what the app knows: hosts and groups, SSH jump paths, tunnels, replication clusters and URL checks. **Scan N hosts** then reads the open TCP connections on each SSH host over its usual path, jump host and login script included, with `hostname -I` and `ss` (or `netstat` where `ss` is missing). The command only reads, needs no root and installs nothing; it also looks for `ss` in `/usr/sbin` and `/sbin`, because a plain SSH command on CentOS 7 does not have those folders on its PATH. Up to 4 hosts are scanned at a time; **Stop** skips the hosts not reached yet. Each line is named after the service and the number of connections, such as `MySQL ×24`. Visitors from the internet are folded into one **Internet** node, outside services are grouped by service, and SSH itself is left out.

**Three views**, switched above the map:

- **Matrix** (the default): servers that do the same job are grouped into clusters, Production and Staging kept apart. Rows call, columns are called, each cell counts the connections and gets darker with more. ▲ = stuck connections, ✕ = lost connection or a server that is down, ⇄ = a link between environments, such as staging using the production database. Click a cell for the server-to-server links behind it. With few clusters it shows as a **List** of cards instead; the List / Table switch keeps your choice.
- **Clusters**: the same clusters in fixed columns (entry → apps → data → external), one line per pair. Expand a cluster to see its servers; click one to open it in *Every host*.
- **Every host**: every server and connection. Drag nodes to arrange them (positions are kept on this computer, not synced), zoom with the wheel, pick a **Group** and switch line types on or off when it gets busy.

**Fix the clusters.** Open a cluster to rename it, set its environment or column, move a server to another cluster or into a new one, or merge two. **Back to the suggestion** drops your changes. Only your changes are stored, so clusters still follow new scans.

**What breaks.** A server that stops answering Monitoring outlines in orange everything that depends on it, directly or through other servers, and a banner counts them. **What if this fails** on any node, and **What if this whole cluster fails** on a cluster, show the same without anything being down; **Undo simulation** ends it. **Focus on this node** shows only one server and its neighbours one or two steps away; the impact is still worked out on the whole map.

**What it warns about.**

- Orange line: connection attempts nobody answers (`SYN-SENT`), or 20+ connections the other side closed that this server never finished closing (`CLOSE-WAIT`, usually a connection leak).
- Red dashed line: a connection the server kept open scan after scan is missing from the last two scans. Connections that come and go, such as a nightly job, are never reported.
- Dashed node in the suggestions list: a private address your servers talk to that is not in your host list. **Add as host** opens the host editor pre-filled from the server that saw it (group, jump path, user, key; never a password). A port that started listening in the last 24 hours is marked **NEW**.
- A lost-connection alert in Notifications says **Recovered at** with the time, **Not recovered**, or **Recovery unknown** (nothing seen for more than 24 hours, when the map stops tracking it). Turn on **Not recovered** to list only the open ones.
- Each of these becomes an event under the **Map** source in 🔔 Notifications, and a tray notification if OS notifications are on. Many at once are grouped into one notification.

**Keeping it fresh.** **Auto rescan** reads the hosts that scanned fine every 2 minutes while the tab is visible. **Watch in background** keeps doing it while the tab is closed, but only for hosts that have Monitoring on, answer it and were scanned for the map before, two at a time, and only while the vault is unlocked. A host that needs a typed password or has an unknown host key is skipped rather than prompting you.

**Traffic and sudo.** From the second scan, lines also show the data rate (`MySQL ×24 · 1.3 MB/s`), averaged between the last two scans from the byte counters of `ss`; click a line for each direction. If a machine's `ss` has no byte counters, its details panel says so. **Scan with sudo** in a host's details uses `sudo -n` to see the process names of every user. It never asks for a password: if sudo wants one, the normal scan runs and the panel tells you. Each sudo scan may add a line to the server's authentication log.

**Draw what the app cannot see.** **+ Node** adds a load balancer, CDN, firewall or outside API; drag from the dot under one node to another to say *this calls that*. Drawn lines count when working out what breaks. Select a drawn line and press `Delete` to remove it.

**Export SVG** saves the current view as an image: the whole host map as you arranged it, including what is off screen, or the cluster matrix / columns.

**For AI and MCP.** The AI assistant and MCP clients get two read-only tools, `get_infra_map` and `impact_of`. They see only the hosts you shared and never an address: an unknown machine is `unknown-1`, an outside service `external-443`.

**Test**: open the tab → the intro says the map is drawn from what the app knows, and your hosts, jump paths and tunnels are there → **Scan** two hosts where one uses the other's database → progress `1/2`, `2/2`, then a line `MySQL ×N` between them, and both land in clusters in **Matrix** → click the cell → the host-to-host link is listed → **What if this fails** on the database → the app server is outlined orange and the banner counts it → **Undo simulation** → scan the app server again a minute later → the line shows a data rate → **Export SVG** → a file that opens in a browser. On a CentOS 7 host the data rate should appear too, not *not supported*.

### 15C. Trusted fingerprints — `⋯` → Trusted fingerprints

Every host key you've accepted, newest-seen first, with the full SHA-256 fingerprint (not truncated — comparing it against `ssh-keygen -lf` on the server is the only thing you'd want it for), the key type, when you first trusted it and when it was last seen. Filter by host or fingerprint.

**Forget** removes an entry: the next connection to that host asks again as if it were new, instead of raising a host-key-changed alarm. Use it when you know why the key changed — a rebuilt server, a replaced machine. The alternative is clicking past a red warning every time, and a warning you dismiss by reflex has stopped being a warning. If you *don't* know why it changed, that alarm is doing its job; leave it. Forgetting also propagates to your other machines through sync, so they don't keep warning about a host you've already dealt with.

### 15B. Export hosts — `⋯` → Export hosts…

The other direction: write your host list to a file you can read, as **ssh_config**, **CSV**, or **JSON**.

- **ssh_config** — paste it into `~/.ssh/config` and `ssh <name>` works in any terminal. Group inheritance is resolved first, so a host that inherits its user, key, or jump chain from its group doesn't come out missing them, and `ProxyJump` is rebuilt from the jump chain. Non-SSH hosts (VNC/RDP/serial) are left out and **counted** in a comment at the top rather than vanishing quietly. Aliases are sanitised (`* ? ! #` removed — a label like `web *` would otherwise become a pattern matching *every* host) and de-duplicated with a `-2` suffix.
- **CSV** — one row per host, RFC 4180 quoting, so a comma inside a label doesn't break the columns. The last column, `tags`, holds the host's labels.
- **JSON** — same fields, plus the sanitised alias and resolved jump chain.

> ⚠️ **The export carries no secrets, by design**: no passwords, no private keys, no notes, no environment variables. It's a plain file — anyone who can open it reads all of it. Treat it as a readable inventory, **not a backup**; the backup is the encrypted blob under Sync (§13).

Because keys live encrypted in the vault rather than as files on disk, the `IdentityFile` line is written **commented out** with the key's name beside it. Pointing it at a guessed path would produce a config that looks correct and then fails at connect time — export the key to `~/.ssh/` yourself, then uncomment the line.

---

### 15S. Infra office — *All features* → 🏢 Infra office

A compact version — counters, island map and recent activity — is also on the Dashboard (1B).

**What it is**: an office that shows what is happening on your fleet right now. Each host group is a **row of desks**, and each server in the group is a **screen with a chair**. Whoever is working on a server sits at its desk. The furniture is decoration; every person, label and lit screen is something that is really going on.

**What the figures mean** — in the room, a person in a teal jacket is you, a girl with cat ears is an AI agent, and a **Job** label is a scheduled job. When you and an AI are on the same server the AI has the chair and both labels show. The Dashboard version, the lists and the cards use these small figures:

| Figure | Stands for | Stays until |
|--------|-----------|-------------|
| Round head (accent colour) | One of your sessions on that server: a terminal pane, an SFTP tab or a VNC tab. Faded while the session is still connecting | You close the session |
| Round head **carrying a box** | An SFTP session that is transferring files right now | The transfer queue is empty |
| Round head with a **lightning mark** | A bulk command running on that server — one figure for every server of the run. Faded while the server waits its turn, red where the command failed | A few seconds after the command finishes on that server |
| Square head with an antenna (violet) | An AI that called a tool for that server through the MCP server. Faded while a command waits for your approval; a red dot when the call was blocked, refused or failed | About 20 seconds after the call (a call waiting for approval stays until it is answered) |
| Clock head (teal) | A scheduled job that is running on that server | The run finishes |

**The desks**

- A screen is **dark** when nothing is happening on that server and lit in the **colour of whoever is there** (you cyan, AI magenta, job teal). It turns **red** (critical) or **amber** (warning) when the server has an alert that has not been acknowledged; red also marks something that failed there. A **✕** on the screen means the server did not answer the connection check.
- The sign above a row gives the group's name and how many servers it has. A red dot means the group is marked PRODUCTION; a red or amber border means a server in it has an alert.
- **A row draws at most five servers.** In a larger group the sign says how many are drawn (*5/12*), and the servers with an alert or with something running are chosen first.
- **Click a row, its sign, or the group in the list on the left** to see all its servers and its recent activity on the right, and only its cards below; click again, or ✕, to clear. **Click a desk** to open that server on the right.
- The group list can be searched by group or server name. A green dot means someone is working there, a red or amber dot means an alert. The list is hidden when the window is narrow.
- **−** and **+** under the room zoom from 100% to 200%. The button next to them widens the room and hides the side columns; clicking a desk brings them back.
- Only desks with activity or an alert move. Movement stops about 10 seconds after you switch to another app, and nothing moves at all if your system is set to reduce motion.
- An AI that calls a tool that is not about one server — listing hosts, reading the inventory — is shown by a label above the sofa.

**The counters** at the top: groups, servers, **online**, your sessions, agents calling, tunnels & transfers running, and alerts. *Online* is what the server connection check last saw (11B); when the check is off the counter shows a dash instead of a guess.

**Recent activity** (right of the room) lists AI calls, finished job runs, alerts and recoveries, newest first. Click a line that names a server to open it.

**Click a server** — a desk or a card — and the right column shows who is there and what each one is doing (for an AI, the tool and the command it ran), a link to the tab that holds your session, and a button to open a terminal to that machine. ✕ returns to recent activity.

**Agents in the last 10 minutes** — one card per AI client that called through MCP in the last 10 minutes, with a character portrait (the same client always gets the same portrait): the servers it touched, its last command, and a badge.

- While the agent is at a server — about 20 seconds after a call, or as long as a command waits for your approval — the badge says *just called*, *awaiting approval* (the portrait fades) or *blocked or failed*.
- After that the card stays, dimmed, and the badge says how long ago the last call was. A red dot and *blocked or failed* stay only if that last call failed; an earlier failure followed by a successful call is not shown again. A command whose approval request expired counts as failed, because it never ran.
- Ten minutes after its last call the card goes away. The figure on the island and the *agents calling* counter at the top still show only what is happening now.

The app cannot see an agent's own CPU, memory or progress, so none is shown.

**Tunnels & transfers running** — what keeps running in the background. Each **file transfer** in an SFTP tab shows the server, how many files are left, a progress bar, the speed and the time left; click it to go to that SFTP tab. Each **open tunnel** shows its name, server and `type :port → destination` (green when open, amber while it is still opening); click it to open Tunnels. A tunnel that failed or was stopped is not listed. Jobs from **Scheduled jobs** that are running right now are listed last: each running job with the number of servers, how long it has been running, and a bar. **The bar is an estimate**: jobs do not report progress, so the app compares the time so far with how long the job took last time and says so. Without an earlier run there is no bar; when the job runs longer than last time the bar stops short of the end.

**Resources** — average CPU and memory, the disk of the **fullest** server, and total network traffic, over the servers that **Monitoring** is watching. The card says how many servers that is. When Monitoring is not running the card is empty and offers a button to open it; this screen never connects to a server to measure it.

**The server cards** at the bottom show every server: its name, the figures on it, and one line of status. Servers that Monitoring is watching also show CPU, memory and a load line. The chips filter by *Online* (server connection check on), *Has a job*, *Has your session*, *Through MCP* and *Alerts*; the box on the right searches by name.

**What it cannot see**: only things that go through this app. Someone who logs in to a server with another SSH client does not appear, and the app does not ask servers who is logged in. Quick connections that are not saved hosts have no card.

**Replay** — the **Live | Replay** switch at the top turns the screen into a view of the past.

- Choose a range: **1 hour, 6 hours, 24 hours or 7 days**. The timeline splits it into 48 slots; each bar is how much happened in that slot, coloured by who did it (you, an AI, a job). A red dot above a bar means something in that slot ended in an error.
- **Click a bar**, or step with ◀ ▶. The islands, the counters and the agent and job cards then show that slot, and which servers had an alert at that time.
- The right column lists everything in the slot, newest first, with ✓ or ✗. **Click a server** to read only what happened on that machine: the commands you ran, your connections, each AI call with the command it ran, and job runs.
- ↻ reads the history again up to the present. *Online* and *Resources* are live figures and are not shown in replay.

Replay is built from what the app already keeps: command history, connection history, job runs (the last 50 per job), the last 300 MCP calls, and notifications. **SFTP and VNC sessions and bulk runs are not recorded, so they are not in replay.** Command history can only be read while the vault is unlocked. Something that ran across several slots is counted in each of them.

### 15R. Docker — *All features* → 🐳 Docker

**What it is**: the containers on your servers, without typing `docker ps`. The app runs `docker ps` and `docker stats` over the host's normal SSH route, so a host behind jump hosts or a login script works the same as any other. Nothing is installed on the server.

**One host** — choose a host and you get:

- **Four counters** — *Needs a look*, *Running*, *Paused*, *Stopped*. Click one to show only those containers.
- **The containers, grouped by Compose project**; containers started on their own are in the last group. Columns: name, image, status as Docker words it, published ports, CPU %, memory % and memory used. CPU can go above 100% on a multi-core machine.
- **Buttons on each row**: ▶ start or ⏹ stop, ↻ restart, 📜 logs, and `>_` shell (running containers only).

*Needs a look* means the container keeps restarting, is `unhealthy` or `dead`, or exited with an error code. Exit code 143 is what a normal `docker stop` leaves behind, so it is not counted. Exit code 137 **is** counted: it is also what a container killed for running out of memory looks like, and the list alone cannot tell the two apart.

**Start / stop / restart** always ask first, and the question says so when the host is labelled Production or belongs to a group marked PRODUCTION. The app sends only the container name and the action; it never sends a free-form command.

**Logs** shows the last 200 lines with timestamps under the list; ↻ on the log header reloads them. **Follow live** keeps the log open like `docker logs -f`: new lines appear as the container writes them and the view stays at the bottom unless you scroll up. It stops when you click **Stop**, close the log, choose another host, switch view or toggle sudo — the app does not leave a follow running in the background. Only the newest 2,000 lines are kept on screen.

**Shell** copies `docker exec -it <container> sh` to the clipboard and opens a terminal tab to the host. Paste it when you are logged in. The app does not type it for you: on a host reached through a login script the tab can report *connected* while you are still on the gate, and a command typed too early would run on the wrong machine.

**Disk usage** — the **Containers | Disk usage** switch next to the host picker. The app runs `docker system df` and `docker images` and shows:

- **How much Docker uses on this host** and **how much is reclaimable**, with one bar split into images, containers, volumes and build cache.
- **A card for each of the four**: its size, how many are in use, and how much of it nothing is using.
- **The images, largest first**, with tag, ID, age and size; images without a name are marked *untagged*. An image's size includes layers it shares with other images, so the rows add up to more than the images total.

On a host with many large volumes `docker system df` can take tens of seconds.

**Clean-up commands** — the 📋 buttons on the cards copy a `docker … prune` command. **The app never runs it.** It first shows the exact command and what it deletes, and only copies after you confirm; you paste it into a terminal on the host, where Docker states the scope and asks again.

| Button | Command | What it deletes |
|--------|---------|-----------------|
| Remove untagged images | `docker image prune` | Images with no name left, usually old layers from a build or a newer pull. The least risky |
| Remove all unused images | `docker image prune -a` | Every image no container uses, named ones included. An image built locally and never pushed is gone for good |
| Remove stopped containers | `docker container prune` | Every stopped container, including ones you stopped only for a while, with anything written inside them |
| Remove build cache | `docker builder prune` | The build cache. No application data, but the next build starts from scratch |
| Remove unused volumes | `docker volume prune` | Volumes no container is attached to. **Volumes hold data and this cannot be undone** — have a backup |

**Whole fleet** — click **Scan N hosts**. Each SSH host becomes a tile: how many containers run out of how many exist, and how many need a look. Hosts with a container in trouble come first; hosts without Docker, or where it could not be read, are listed last with the reason. Click a tile to open that host. The scan opens one SSH connection per host, four at a time, and you can stop it.

**If the list does not load**, the app tells you which of these it is:

| Message | What to do |
|---------|------------|
| No `docker` command | Docker is not installed, or not on the SSH user's `PATH` |
| The SSH user is not allowed to use Docker | Add the user to the `docker` group on the server, or click **Try again with sudo** |
| The Docker daemon is not running | Start it on the server (`systemctl start docker`) |
| sudo asks for a password | The app only uses `sudo -n`, which never prompts. Allow passwordless sudo for `docker`, or use the `docker` group instead |

The `sudo` switch is remembered per host.

**Not included**: Kubernetes, networks, and removing containers, images or volumes from the app (it only gives you the command).

---

## 15Q. Diagrams and charts in the tools

Most tools draw their data as well as listing it. The drawing is always built from the same data as the list below it, and the buttons you already know are unchanged. Where a tool has both a pop-up and a tab, the larger drawings need the room of the tab; the pop-up keeps the plain list.

| Tool | What is drawn | What you can click |
|------|---------------|--------------------|
| **Tunnels** (tab) | This machine → the hosts tunnels go through → each tunnel. Green moving line = running, amber = starting, red = failed, with the reason | Start / Stop / Edit / Delete on each tunnel |
| **Tunnels** (Workbench bottom panel) | No map — the panel is wide but short. One list split into two columns (one column when the panel is narrow), one line per tunnel with the host it goes through in small grey text after the name | A round **▶ Start / ■ Stop** button whose ring shows the state (green running, amber spinning while starting, red failed, no ring when stopped), then hexagon buttons: **Edit**, **Details** (opens a line under the tunnel with the route, the host and the error) and **Delete** |
| **Replication** | Master on the left, replicas on the right, lag written on the line. Green in sync, amber lagging, red broken | A replica, to open its details |
| **Bulk Execution** | A tile per host, coloured by result, with a letter per distinct output | A tile, to read its output |
| **URL checks** | A 24-hour strip per URL in half-hour steps, plus the uptime percentage | — |
| **What is filling the disk** | A space map: each subdirectory is a tile sized by what it holds. The striped tile is files directly in this directory; the grey one merges directories too small to draw | A tile, to go into it |
| **Crontab** | A 24-hour timeline on the server's clock, one row per job. Runs that share a quarter-hour with another job are amber | — |
| **What needs patching** | A tile per machine: red = security fixes waiting, amber = reboot needed, green = up to date | A tile, to jump to that machine |
| **Fleet security check** | A score ring per machine, weakest first. A machine that could not be scanned is a broken ring, not a zero | A ring, to open its findings |
| **Rotate SSH keys** | Three steps per host — push, test, remove the old key — green when done, red where it stopped | — |
| **Processes** | CPU (or RAM, whichever column you sort by) split between users, and a small bar in each row. It covers every process on the machine, not only the rows shown. In *Tree* mode each branch also has a total | A user, to filter; a ▾/▸ to close or open a branch |
| **Services** | A count of failed / running / finished-or-waiting / stopped. Failed services are listed first | A count, to filter |
| **Scheduled jobs** | The last 30 runs of each job, oldest on the left: green success, red failure, amber skipped, taller = took longer | The strip, to open the run list |
| **Notifications** | 14 days of alerts, recoveries and markers; a 24-hour strip per day; the hosts with the most alerts. Counted from the notifications currently loaded | A day, to jump to it; a host, to filter |
| **Folder diff & push** | Files split by status, then one bar per top-level folder that has differences | A status or a folder, to filter |
| **SSH Keys** (Navigator page) | Each key with a line to every host that logs in with it; a key no host uses is marked. Deleting a key warns how many hosts still use it | The usual key buttons |
| **Sync** | This computer and each sync destination, with a dot: green once synced, amber when Google Drive needs you to sign in again | — |

---

## 16. Command Palette — `Ctrl+Shift+P`

Type to reach any action (keyboard-first): SSH/SFTP/Split to any host, open a local terminal, toggle broadcast, open Bulk/Monitor/AI/Sync/Tunnels/Snippets/Keys/**Plugins**, open the log folder, lock the vault. ↑↓ to choose, Enter to run. Commands registered by **plugins** also appear here (hinted `plugin`).

---

## 16B. Plugins (extend the app) — the **Market** button

**What it is**: add tools to the app without touching its core. There are two kinds of plugin:
- **Sandboxed plugins** (since v0.13.0): a small web page that runs in its own process, cut off from the app, your files, the network and other plugins. It can open its own tabs, add Command Palette commands, run commands on the hosts you pick for it and use your AI, always through the app and within the permissions you approved. This is the kind to write and install from now on.
- **Older plugins (v1)**: JavaScript that runs in Node with full access to your computer, marked **Not isolated**. They still work; see §16B-F.

### A. Market

The **Market** (called *Plugin Center* before v0.15.2) opens as a tab from:
- the **Market** button on the right of the tab bar (Infra layout);
- the shop icon above ⚙ in the left column (Navigator and Workbench layouts);
- `⋯` → **🛍️ Market**, or *Market* in the Command Palette.

The button and the shop icon open the **Browse** page directly. When plugins you installed have a newer version, they show a **number** (since v0.15.3), and clicking them opens **Updates** instead. The app checks your sources 20 seconds after it starts and then every six hours; nothing updates until you click **Update**. The Market has these pages:
- **Overview**: counts, plugins by category, recent activity (installed, updated, enabled, disabled, allowed, removed), and a card for each plugin with its permissions, a ⭐ to keep it on top, a **⋯** menu (open its folder, remove) and an on/off switch. Filter by state or category, search, and switch between grid and list.
- **Installed**: every plugin on this computer, including one whose manifest has errors (the errors are listed, so a plugin author can see why it did not load).
- **Browse** (called *Marketplace* before v0.15.2): the free plugins of the official **Infra Companion** source (since v0.14.0: Hello World, Output Highlighter, Access Log Analyzer), the sources it suggests (marked **Suggested**, since v0.15.2), plugins from the sources you have added (§16B-C), and the older v1 list at the bottom. If you still have a v1 copy of one of the free plugins, remove it before installing the new one.
- **Updates**: newer versions from your sources, one click each.
- **SDK & development**: five steps to write a plugin (folder layout, `manifest.json`, the API, testing, publishing), with code to copy and buttons that open and rescan the plugins folder.
- **Install from folder**: the steps for a plugin you have as a folder (§16B-E).

Plugins that are on and have a page also appear as cards in a **Plugins** group at the end of **All features** (since v0.14.0).

A plugin that needs attention says so on its card: *permissions changed* after an update, *vault locked*, *needs a newer app*, or why a restricted plugin is locked.

### B. Sandboxed plugins: what they can and cannot do

- **You see what a plugin asks for before it runs.** Turning it on for the first time opens **Allow plugin…**, which lists its permissions and the full text of every script it may run on a server. Click a script to read it. An update that adds a permission or changes a script turns the plugin off until you allow it again, with the new items marked.
- **Servers only when you pick them** (`hosts.exec`). The plugin sees only the hosts you choose in the app's host picker (the same picker as the app's own tools: All / Recent / Favourites, search, groups; only SSH hosts, with the host the plugin suggests already selected), with their label and environment tag, and never their address, user or key. Commands it sends follow the AI assistant's rules: familiar read-only commands run, others wait in the approval dialog under the name *&lt;plugin&gt; (plugin)*, and commands that change a server are refused. Its bundled scripts are run exactly as you read them: the plugin passes only the script name and its values, and the app builds the command.
- **AI** (`ai`): the plugin can ask the AI you configured, with the same masking of secrets as everywhere else (this costs whatever your AI provider charges), and open the AI assistant with its findings attached as a chip.
- **Terminal** (`terminal.read`, `terminal.insert`): reading terminal output comes with a red warning, because output can contain secrets. Inserting text never presses Enter: you read the line and run it yourself.
- **Without asking**, a plugin can keep its own data (encrypted in your vault), show notifications, copy to the clipboard **while you are working in it**, and save a file through the system **Save** dialog.
- It **cannot** load anything from the network, read your files, see the app's windows or other plugins, or open new windows.
- Plugin tabs follow the app's theme and language. Plugin commands appear in the Command Palette, hinted `plugin`.

### C. Installing from a source

A **source** is a signed list of plugins that a publisher puts online. The app checks the signature against the key in the source link, refuses a tampered list or an older one served in its place, and checks each package before installing it. There is no account and no server of ours in between.
1. Get a **source link** (it starts with `IPS1.`) from the publisher.
2. **Market → Browse → 🔑 Enter code / add source** → paste it. The source appears as a card with its plugins.
3. Click **Install** on a plugin, read **Allow plugin…**, then **Allow**.

**Suggested sources** (since v0.15.2). The official source can suggest other publishers' sources, and the app adds them to **Browse** by itself with a **Suggested** badge, so you can see their plugins, prices and **Buy** / **Get a code** buttons without asking for a link first. They are signed and checked like any other source, and nothing is installed until you click **Install**. **Hide source** removes a suggested source and the app does not add it back; adding it yourself later with its link or a code makes it an ordinary source again.

**Reload catalogs** checks all sources now; the app also checks them in the background every six hours. **Remove source** deletes the source with its activation codes and GitHub sign-in from this computer. Plugins installed from it stay, but restricted ones stop working.

### D. Restricted plugins: activation code or GitHub

A publisher can limit a plugin to the people they choose. Its package stays **encrypted**, also on your disk, and is decrypted only while the app is serving it. You unlock it in one of two ways, depending on what the publisher offers:
- **Activation code for this computer.** Open **🔑 Enter code / add source**, copy **This computer's code** (it holds nothing personal or secret) and send it to the publisher. Paste the code they send back (`IPL1.…`) into the same dialog, then **Install**. The code works on this computer only: after a new computer or a reinstall of the OS, ask for a new code. You do not need the source link, because the code carries it.
- **Sign in with GitHub**, on the source card, if the publisher lets the members of a GitHub repository use the plugin. The app shows a short code to enter at github.com, then checks your access to that repository every twelve hours. Without a connection it keeps working for thirty days from the last good check. If your sign-in expires, sign in again: the plugin does not need reinstalling.

**Buying, or asking for a code** (since v0.15.0). If the publisher has put a contact page in their catalog, a locked plugin shows its price (when there is one) and a **🛒 Buy** button, or **📩 Get a code** when there is no price. **🔑 Enter code / add source** also has a contact button for each such source, under *No code yet?*. The button opens a dialog with three steps and the exact link it will open:
1. **Open page** opens the publisher's page in your browser, or a new message in your e-mail app.
2. This computer's code is copied to the clipboard at that moment (and is often already filled into the link): paste it into their form or message if it is not there yet.
3. When the publisher sends you an activation code (`IPL1.…`), paste it into **🔑 Enter code / add source**, then **Install**.

Payment and sending the code are entirely between you and the publisher: the app only opens the link shown, which can carry this computer's code and the plugin's id, name and version, nothing else (never your activation codes). Links that are not `https` or `mailto` are never opened. Without a contact page in the catalog there is no button: ask the publisher the way you found them, and send them the code from **🔑 Enter code / add source**.

Codes, sign-in tokens and decryption keys are kept in the encrypted vault, so a restricted plugin stops while the vault is locked and starts again when you unlock it. If the publisher withdraws your code, or you lose access to the repository, the plugin locks the next time the app checks.

> **What this protects, and what not**: a restricted plugin cannot be used by someone who only has the package, a source link or a code made for another computer. It is not copy-proof: someone who **has** been given access and knows how can still extract the plugin on their own computer. Publishers should only grant access to people they trust.

### E. Installing from a folder, and writing plugins

For plugin authors, or a plugin you received as a folder: **Install from folder** in the Market lists the steps (open the plugins folder, copy the folder that holds `manifest.json`, **Rescan**, then enable it and allow its permissions). A plugin installed this way is marked **Unsigned**, so only do this with plugins you trust.

Writing a sandboxed plugin, packing it, signing a catalog and issuing activation codes are covered in the SDK guide: [packages/plugin-sdk/README.md](../packages/plugin-sdk/README.md), with a starter template and three sample plugins next to it.

### F. Older plugins (v1)

> **Trust model**: a v1 plugin is JS that runs with the app's trust. Each plugin runs in a shared Node `worker_thread` — **fault-isolated**, so a crashing plugin can't take down the app — and **only reaches the app through the `api`** object; a plugin **cannot** read the vault or secrets. The sandbox does not defend against deliberately malicious code → only install plugins you trust. The Market marks them **Not isolated**.

#### Marketplace (v1)

The bottom of the **Browse** page lists v1 plugins from a public registry (a static JSON on GitHub Pages — no account, no server) and installs or updates them with one click. Safety measures: every catalog entry is **signed with ed25519** and verified against a public key **embedded in the app** (unsigned or tampered entries are dropped before they're even shown — a compromised registry/CDN can't forge them), every file has a **SHA-256 checksum verified before anything is written**, file names are strictly validated, and the plugin's `manifest.json` must pass the same validation as a locally installed plugin. Installed plugins land in the same `<userData>/plugins/` folder and behave exactly like manually copied ones (the trust model above still applies — the current catalog contains only the maintainer's sample plugins).

#### Install & manage (manual)

Each plugin is a folder under `<userData>/plugins/<plugin-id>/`:
```
<userData>/plugins/<plugin-id>/
  manifest.json     # required — metadata + contributions
  index.js          # required — CommonJS (module.exports.activate)
  data.json         # created automatically when you use api.storage
```
`<userData>`: Windows `%APPDATA%\<app name>\plugins` · macOS `~/Library/Application Support/<app name>/plugins` · Linux `~/.config/<app name>/plugins`.

**Quick install of the 3 sample plugins** (in the repo at `docs/examples/`):
1. **Market** → **📂 Open plugins folder** (opens the exact folder — don't guess the path).
2. Copy `docs/examples/hello-world`, `docs/examples/output-highlighter` and `docs/examples/access-log-analyzer` into it.
3. Click **↻ Rescan** — **no app restart needed**. (The sandboxed versions of the same three samples are in `packages/plugin-sdk/examples/`.)

**In the Market**, each v1 plugin has a status badge (**Active** / Disabled / Failed / Crashed / Loading), plus:
- **Enable / Disable** — disabling removes the plugin's commands from the Palette; remembered across launches (`state.json`).
- **↻ Rescan** — detect newly copied-in plugins (opening the Market rescans too).
- **Reload** — reload the **code** after you edit a file (no restart).
- **📂 Open plugins folder**.
- The **▼** arrow expands to view the plugin's latest **Error** + **logs**.

#### Using v1 plugins

- **Commands**: `Ctrl+Shift+P` → type a plugin command name (hinted `plugin`) → Enter. E.g. the sample *Hello World*: the **"Hello: Say hi"** command opens a markdown **panel**.
- **Panel**: markdown/text content a plugin produces (reports, tables…) — docks to the **top-right corner**, translucent (hover to focus), and doesn't block the terminal: keep typing while reading. Close with **✕**, or minimize with **–** to a small `🧩` pill (click to restore; it also restores automatically when the plugin pushes new content). Esc is left to the terminal.
- **Toast**: a plugin can raise a short notification (e.g. *Output Highlighter* warns when it sees "error" in the terminal).
- **Light automation**: a plugin can listen to terminal output and write a command into the open session (e.g. the "Highlighter: send echo to active session" command).
- **Real-world sample — *Access Log Analyzer***: SSH into a web server (root helps for reading the log), then run **"Access log: Phân tích 7 thông số"** from the Palette. It types one visible shell one-liner into the session and opens a panel with 7 stats: top 15 IPs, requests/minute, top URLs, top User-Agents, status codes, what the most suspicious IP is calling, and — when the log carries GeoIP enrichment (`… | ASN_NUMBER: 45899 | ASN_ORGANIZATION: VNPT Corp`) — the **top 15 network organizations (ASN)** behind the traffic (logs without that field just show a skip note) — plus a short how-to-read guide. When invoked it first asks for the **log path** in a small dialog — leave it empty to use the default (`/etc/httpd/logs/ssl_access_log`), or type e.g. `/var/log/nginx/access.log`; the last entered path is remembered for next time. It handles both the standard combined format and custom formats with a **leading vhost** (`www.site.com:443 1.2.3.4 - - [...]`) — the column offset is auto-detected from the first line, and with a vhost present the top-URL sections print `vhost/path` (one file often aggregates many domains). Each panel section shows the exact shell pipeline it ran and has **↻ re-run** / **✎ edit-command** buttons: edit opens a dialog pre-filled with the current command (clear it to restore the default), and only that section re-runs and updates in place; edited commands persist and are reused by the next full analysis. The default path, sample size (50 000 lines) and a `FIELD_OFFSET` override live at the top of its `index.js` — edit + **Reload** for exotic formats.

#### Writing a v1 plugin

`index.js` (CommonJS) exports `activate(api)` (required) and `deactivate()` (optional):
```js
module.exports.activate = (api) => {
  // register commands, subscribe to output… (sync or async both fine)
}
module.exports.deactivate = () => {
  // clean up on disable/reload (unsubscribe…)
}
```
- `activate(api)` runs when the plugin is enabled; it has a **10s timeout** (hanging longer → **Failed** status).
- Errors in `activate`/handlers/`onData` are caught and logged, and **don't** affect other plugins.

**manifest.json**:
```jsonc
{
  "id": "my-plugin",            // REQUIRED: kebab-case, MUST equal the folder name
  "name": "My Plugin",          // REQUIRED: display name
  "version": "1.0.0",           // REQUIRED: semver
  "description": "…",           // optional
  "main": "index.js",           // optional (default index.js); must stay inside the plugin folder, .js
  "permissions": ["terminal.observe","terminal.write","ui.panel","ui.notify","storage"], // v1: declared/displayed only
  "contributes": { "commands": [ { "id": "my.hello", "title": "My: Say hi" } ] }  // id is "group.name"
}
```
An invalid manifest → the plugin shows a **Failed** status (with the message when you expand ▼), and **doesn't** crash the app.

**The `api` object** passed to `activate(api)`:
| API | Kind | Description |
|-----|------|-------------|
| `api.id` | `string` | the plugin id |
| `api.commands.register(id, title, handler)` | sync | Register a command; `handler(ctx)` runs when invoked from the Palette or a panel `cmd:` button. `ctx.activeSessionId?: string`, `ctx.arg?: string` (the part after `?` in a `cmd:` link). |
| `api.terminal.onData(cb)` | sync → `() => void` | Listen to output of all sessions: `cb({ sessionId, data })`. Returns an unsubscribe fn. **Observe-only.** |
| `api.terminal.write(sessionId, data)` | async | Send text/a command into a session (as if typed). |
| `api.terminal.getActiveSessionId()` | async → `string \| null` | The currently active terminal session. |
| `api.ui.showPanel({ title, markdown?, text? })` | async | Open a panel showing `markdown` (safe subset) or plain `text`. |
| `api.ui.notify(message)` | async | Show a short toast. |
| `api.ui.prompt({ title?, label?, placeholder?, value? })` | async → `string \| null` | Ask the user for one line of text via a modal. Returns the entered string (may be empty), or `null` if the user cancelled. Waits up to 120s (not the usual 8s). |
| `api.storage.get(key)` / `api.storage.set(key, value)` | async | Read/write JSON private to the plugin (`data.json`). |
| `api.log(...args)` | sync | Write to the log (view in Plugins → ▼). |

> **async** functions return a `Promise` (round-tripped through main, 8s timeout; `ui.prompt` waits 120s) — remember to `await`. `register`/`onData`/`log` are sync. `showPanel` markdown supports: `#`/`##`/`###`, `**bold**`, `*italic*`, `` `code` ``, code blocks, `- ` lists, `http(s)` links, and **action buttons** `[label](cmd:command.id?arg)` that invoke a command of the same plugin with `ctx.arg` set to the (URI-decoded) text after `?`; **no** raw HTML.

**Example** — observe output → notify + send a command:
```js
let off = null
module.exports.activate = (api) => {
  off = api.terminal.onData(({ data }) => {
    if (/error|fail/i.test(data)) void api.ui.notify('⚠ Saw "error" in the terminal')
  })
  api.commands.register('hl.echo', 'Send echo to active session', async () => {
    const id = await api.terminal.getActiveSessionId()
    if (id) await api.terminal.write(id, 'echo hi\n')
  })
}
module.exports.deactivate = () => { if (off) off() }
```

**Constraints & tips when writing**:
- No direct access to the vault/secrets/hosts — only through `api`.
- Use `__dirname`/`__filename` (point to the plugin folder); **don't** rely on `process.cwd()` (it's the app's cwd).
- Need external libraries? The plugin must **bundle its own `node_modules`**.
- Output is only forwarded to a plugin while one is subscribed (nobody listening → zero cost).

### G. Themes from plugins (since v0.15.0)

A sandboxed plugin can bring up to four **themes** that restyle the whole app: colors, fonts, paper or ink textures, corner art, the terminal's colors. The layout and every feature stay the same.
1. Install the plugin. **Allow plugin…** lists its themes with the full text of their CSS and the fonts and images that come with them, under a red warning (below). The permission is called **Restyle the app**.
2. Pick the theme in **Settings → Appearance**, under **Themes from plugins**, or click **Use this theme** on the plugin's card in the Market.
3. To go back, pick **Dark**, **Light** or **Neon** under **Theme** in Settings → Appearance. If the theme makes the app hard to use, the tray icon → **Use the default theme** and **Theme: back to default** in the Command Palette do the same without opening Settings.

While a plugin theme is on, your own **accent color** and **custom palette** are kept but not applied; they come back when you return to a built-in theme.

**Why the red warning**: theme CSS is unrestricted. Besides colors and pictures, it can move, hide or show any button, including in the command approval dialog. Only allow themes from people you trust, and read the CSS. What a theme **cannot** do: run code, read your data, or load anything from the network. The app only serves the files listed in the theme's folder and checks them against what you allowed.

**When a theme turns itself off**: if its plugin is turned off, removed, locked (a restricted plugin without a valid code, or the vault is locked), or an update changes the theme's files, the app switches to a built-in theme and says why in Settings → Appearance. It switches back by itself once the theme is usable again; after an update, allow the plugin again first. If the theme's CSS fails to load, the app returns to the built-in theme and shows a notification.

Writing a theme (the `contributes.themes` field, the hooks on the page and the decoration layers) is covered in the SDK guide.

### H. Not supported yet
Network access for sandboxed plugins · installing a sandboxed plugin from a downloaded package file (only through a source, or from a folder) · new connection protocols (pluggable SessionKind) · transforming the terminal output stream (plugins can only read it).

---

## 16C. Local dev stack (replaces Laragon / XAMPP) — `Settings → Local dev`, then `⋯` → 🧱 Local dev

**What it is**: run your local PHP / WordPress sites **inside this app**. It downloads and supervises its own portable PHP, Nginx and MariaDB — you don't install Laragon or XAMPP, and the app's installer doesn't get bigger.

**Windows only for now.** The feature is **off by default**; nothing is written to disk until you turn it on in **Settings → Local dev**, where you also pick the **folder** everything lives in (put it on a roomy drive — moving it later is painful), the **HTTP port range**, and how many **`php-cgi` workers** to run.

### A. Install what you need — the **Runtimes** tab

Two groups: **Stack** (required to serve sites) and **Tools** (optional).

| | What | Size |
|---|---|---|
| Stack | PHP 8.3 / 8.4 (NTS) · Nginx 1.30 · MariaDB 11.4 LTS | ~34 / ~3 / ~95 MB |
| Tools | **Adminer** (light DB browser, 1 file) · **phpMyAdmin** · **Composer** · **WP-CLI** · **Node 24 LTS + npm** · **mkcert** | 0.2–37 MB |

- **Install** downloads from the official site and checks the file against a **SHA-256 pinned inside the app**. Nginx publishes no checksum (only a PGP signature), so there the app computes one and writes it into a provenance file next to the runtime — the card says so explicitly.
- **📁** next to it installs from a file **you** downloaded — the escape hatch when a corporate network or antivirus blocks the download. The checksum is still verified.
- Every binary is **smoke-tested right after install**, so a missing *Visual C++ Redistributable* is reported there and then instead of at first start.
- PHP needs **Visual C++ Redistributable 2015–2022 (x64)** on the machine. **phpMyAdmin 5.2 doesn't support PHP 8.4** — install PHP 8.3 as well and the app automatically serves phpMyAdmin with 8.3.

### B. Start / stop — the **Services** tab

**▶ Start stack** starts MariaDB → the `php-cgi` pool → Nginx (in that order; Nginx first would 502 on the first request). Each service shows state, PID, port, uptime, restart count, and — when something dies — **the last 20 lines of its stderr**, so you get the reason rather than just "stopped".

- Crashes are restarted automatically with a backoff; repeated failures stop and stay visible instead of looping.
- Stopping is always **graceful** (`nginx -s quit`, `mariadb-admin shutdown`). A hard kill of `mysqld` is the equivalent of pulling the plug mid-transaction, so the app never does it.
- If the app itself was killed, leftover `nginx`/`mysqld` processes **holding your ports** are detected and reaped the next time you start — recognised by their executable path, never by PID (Windows reuses PIDs fast enough to kill an innocent process).
- **Stop all local services** is in the Command Palette as an escape hatch.

### C. Add a site — the **Sites** tab

Point at a project folder you already have; the type (**static / PHP / WordPress**) is auto-detected. The site is served at **`http://<slug>.localhost:<port>`** — **no hosts-file edit and no admin rights**, because browsers resolve `*.localhost` to loopback themselves (RFC 6761).

- Config (`nginx` vhost, `php.ini`, `my.ini`) is **regenerated from the database every time you apply**, and each reload is gated by `nginx -t` — a broken vhost shows a red message instead of taking the whole stack down with it.
- Site logs live in the app's own area, **never scattered into your project folder** (it might be a git repo).
- **⌨ Terminal** opens a shell at the site root with `php`, `composer`, `wp`, `node` and `npm` already on `PATH`.
- Note for `curl` / WordPress cron: Windows' own resolver does **not** resolve `*.localhost` — only browsers do. Loopback calls from PHP need `127.0.0.1` (or a hosts entry).

**✎ Edit a site** (hover a row): change its **name**, **domain**, **kind**, **docroot** and **PHP version**.

- **Domain** — anything you like, not just the generated `<slug>.localhost`: `myshop.test`, `blog.local`, even a real domain. Spaces/newlines are rejected (they'd corrupt the nginx config), and a domain already used by another site — or by the app's own `db.localhost` / `pma.localhost` — is refused with a reason. Change it and the vhost is rewritten immediately.
- **Kind** — the detected value (WordPress / PHP / static) is a *guess* from the folder contents. **Re-detect** re-runs it and shows **what it matched on** (e.g. *"Guessed WORDPRESS because of: wp-config.php"*), so you can see whether the guess makes sense; if it doesn't, pick the kind by hand. A Laravel project wins on `artisan` even if a stray `wp-*.php` file is lying around, and its docroot defaults to `public/`.
- **Docroot** — the folder nginx actually serves; useful when the framework layout isn't detected (`public/`, `web/`, `htdocs/`…).

### C2. Getting rid of `:8080` in the URL

Two independent options — use whichever fits, they don't conflict:

| | How | Trade-off |
|---|---|---|
| **Use port 80** | Settings → Local dev → *Use port 80* | Works in every browser and tool. Windows needs no admin for port 80, but it's often taken by **IIS / "World Wide Web Publishing Service" / http.sys** — then the app falls back to your port range and says so in the warnings (the stack still starts). Free it with `net stop W3SVC` (as admin) or by disabling that Windows service. |
| **🎯 Open without a port** | The 🎯 button on a site row | Nothing to configure, works even while something else owns port 80, and covers **custom domains without a hosts entry**. Only applies to the Chromium window the app opens (same mechanism as §16D). |

### D. Databases

MariaDB listens on **3307 and up, never 3306**, so an existing XAMPP/Laragon/MySQL keeps working. The data directory lives **outside** the runtime folder, so upgrading or removing a runtime never touches your data.

- **Provision database** creates a database + user + grant for that site. `root` gets a **generated password** (kept in `conf/mariadb/root.cnf`), not a blank one: your local sites run on loopback too, so a vulnerable site would otherwise reach every other site's data.
- **Export / Import `.sql`** — dumps from phpMyAdmin, `mysqldump` or XAMPP all work.
- **Write into `wp-config.php`** puts the credentials into a WordPress site (the old file is backed up first, and the action refuses if the file doesn't actually look like `wp-config.php`).
- **Adminer** and **phpMyAdmin** buttons open the DB in your browser (`db.localhost` / `pma.localhost`); phpMyAdmin logs itself in as root.

### E. Not there yet

`.test` domains and local HTTPS (mkcert is installed and on `PATH`, but `mkcert -install` + issuing a certificate is still manual) · a WordPress downloader (point it at a folder you already have) · deploy between local and a server · public share links.

---

## 16D. Point a domain at a specific server (no hosts file) — `⋯` → 🎯

**The problem**: you have a domain served by 5 load-balanced machines and you want to see what **one** of them returns. The usual answer is opening `C:\Windows\System32\drivers\etc\hosts` as administrator and editing an IP by hand — every time you switch machine, and every time you forget to undo it you spend an afternoon debugging your own hosts file.

**What this does instead**: you list the domains once plus the IP of each server, then click a server and press **Open**. The app launches a Chromium browser window whose **DNS override applies to that window only**.

1. Create a group (e.g. *Production*) and put the domains in, one per line — a one-level wildcard works: `*.example.com` covers every subdomain.
2. Add the servers: a label (*LB1*), its IP and, if you like, a short note. **From a saved server…** pulls the IP straight out of a host you already have in the app.
3. Click a server card to select it → **Open browser**. To switch machine, click another card and open again.

Each card shows the server's **status and latency**. When the dialog opens, the app connects to each server on the port the browser will use (443, 80, or the port written in the group's URL), times the connection and closes it without sending anything. **Online** means the server accepts connections on that port. **Connection refused** means nothing listens there. **No response** means nothing answered within 3 seconds, often a firewall. **Check again** repeats the test. **Table** shows the same servers as rows, with their notes. Below the cards, **About** shows the selected server's IP, the URL that will open, its status, latency and note. A server's **note** is optional, for example *main LB* or *under maintenance*.

Why it beats a hosts file:

- **No admin rights and nothing to clean up** — the hosts file is never touched, so a crash can't leave a stale entry behind, and no other application on the machine is affected.
- **HTTPS still validates** — the hostname in the URL doesn't change, so SNI and the `Host` header stay real and the certificate matches (unlike browsing `https://<ip>/`).
- **All servers at once** — *Open all N* opens one window per server, each with its **own cookie jar**, so logging into LB1 doesn't clobber your LB2 session. A hosts file can only point at one IP at a time.
- **Copy curl command** gives you the same trick for a terminal (`curl --resolve`).

Limits: needs a **Chromium** browser (Chrome / Edge / Brave / Vivaldi — Firefox has no equivalent flag), and it has **no effect behind a system proxy**, because then the proxy resolves DNS. Non-browser clients (Postman, MySQL clients) aren't covered — use a tunnel (§9) or the curl command. Each server keeps a separate browser profile, so the first visit is a fresh browser (no extensions, no existing logins); the footer shows how much disk the profiles use and lets you clear them.

---

## 16E. Help centre — `F1`, the version line in the status bar, or `⋯` → ❓ Help

Four tabs, one for each question you actually arrive with.

**About** — the version you're running, when it was built and from which commit, the Electron / Chromium / Node versions underneath, and your OS. **Check for updates** answers in words every time: *a new version is available*, *you're on the latest one*, *couldn't check, here's why*, or *this is a dev build, there's nothing to compare against*. When there is a new version, a **Download** button appears. The progress then shows as a bar in the update message on this tab, and in the usual banner at the top of the window. When the download is done, **Restart & Install** takes its place.

**Shortcuts** — the same list as the Dashboard, reachable from anywhere including inside a terminal (`Ctrl+/` opens straight to it). The four terminal shortcuts are shown **as you have them set**, not as they ship, so the table can't drift from Settings → ⌨ Keyboard shortcuts.

**What's new** — the changelog entry for the exact build you're running, embedded at build time so it works offline. A link goes to the full changelog on GitHub. The same notes open by themselves **once** after an update, the first time you unlock the vault on the new version; a fresh install does not show them.

**Troubleshooting** — buttons that open the app data folder, the session log folder and the recordings folder in your file manager, a link to GitHub Issues, and **Copy system information**: app version, build date and commit, Electron/Chromium/Node, OS and architecture — formatted to paste into an issue. It deliberately contains **nothing about your hosts**: no addresses, no usernames, no host names. Session logs are a different matter — they hold verbatim what your terminal displayed, so read one before attaching it to anything.

---

## 16F. 3D assistant — `⋯` → 🧑‍🎤 Assistant

A small figure stands beside your work. It follows your cursor, blinks, breathes and shifts its weight — and when something in your fleet breaks, it changes expression and tells you what happened.

**Getting a model.** The app reads `.vrm` files, the format VRoid Studio and VRoid Hub export. Four sample characters made for Infra Companion are on offer: Violet Scholar, Pink Pastel, Lavender Cat and Lilac Bloom, 5–7 MB each. None of them is in the installer: each one downloads only when you press its button, and its checksum is checked before it is used, so nobody who leaves the assistant off carries the extra weight. Their licence allows use inside Infra Companion only.

Your own model works too: drop a `.vrm` on **Thêm nhân vật từ file VRM** in the settings, or click it to pick one. The app **keeps no copy**. It remembers the path to your file, so if you move or delete the file the app says so plainly instead of failing when you click.

**What it does on its own.** Eyes and head follow the cursor. It blinks at irregular intervals, breathes, shifts its weight from one leg to the other, and every couple of minutes turns a slow full circle (focus mode, below, stops the turn). None of this comes from the model — VRM files carry no animation, so every bit of motion is generated by the app.

**The motion pack.** Until you fetch it, the settings show *Chưa tải bộ chuyển động* with a **Tải về** button. The pack is a set of short clips the app downloads once and checks before use: idle poses, a nod or a bow when you open the chat, a walk, and gestures for alerts. Without it the character still follows the cursor, blinks and breathes, but it does not stroll or gesture. The app decides which clip plays when; there is no clip list to manage.

**Peeking out to wave.** Every two or three minutes the character sinks out of sight, appears somewhere else in the window, waves, and returns to its place, about seven seconds in all. It can rise from the bottom edge of a panel, come up through a ring of light in the middle of a large one, or lean out from behind a side edge.

- **When it happens**: only after you have not typed, clicked or scrolled for eight seconds. Moving the mouse does not count, so you can point at it while it waves.
- **When it goes back early**: as soon as you type, click, scroll or resize the window, or when an alert arrives.
- **When it does not start**: while you are chatting with it, while a dialog or its own menu or settings are open, while a motion clip is playing, or when the window is too small to have a free spot.
- **To turn it off**: switch off *Thỉnh thoảng ló ra chào* in the assistant's settings, under *Hiển thị*. It never runs when your system is set to reduce motion.

**When something breaks.** A monitoring threshold, replication falling behind, a tunnel error or a failed URL check makes it react: a fitting expression, a worried posture held for a few seconds, and the alert's title in a speech bubble above its head. Since v0.15.6 the bubble is a drawn frame that stretches to fit the text, with its point over the character and a small icon for the kind of message: information, warning, critical or fixed. Since v0.19.3 the point lands on the character wherever it stands: near the left or right edge of the window the bubble switches to a frame with its tail on that side, and when there is no room above the character it opens below it, tail pointing up. During a storm of alerts it always shows the newest rather than queueing them — a queue means watching old news scroll past while you wait to see the current state.

**Buttons on the alert bubble.** An alert bubble carries a button that opens the tool it is about: *Mở Monitoring* for a monitoring alert, and the URL checks, Replication or Tunnels page for theirs. A button only opens the tool; it runs nothing. A bubble with buttons stays twelve seconds instead of six, and does not disappear while your cursor is on it.

**When it is fixed.** When a monitoring threshold, replication, a URL check, a tunnel or a server connection comes back to normal, the bubble turns green and starts with ✅, the character celebrates and confetti falls around it. The celebration move needs the motion pack; the green bubble and the confetti do not.

**Dozing.** Leave the app alone for five minutes, or ninety seconds between 23:00 and 05:00, and the character gets drowsy: its eyes droop, its head sinks forward and jerks back up, and a few Z's float away. Moving the mouse, a key, a scroll, an alert or opening its chat wakes it at once. While it dozes it does not stroll, peek out or make suggestions.

**Focus mode** (*Chế độ tập trung*) is one switch, in the right-click menu (🎯) or at the bottom of the settings. It turns off everything the character does to catch your eye: peeking out, strolling, the slow full turn, idle clips, the little show when you open a tool, hearts, confetti and Z's, and its tips and tool introductions. Alerts still get an expression, the bubble and its buttons.

**Bubble mode** (*Dạng bong bóng*) shrinks the character to a round glass frame with just its head and shoulders, for when the full figure takes too much room. A soft glow breathes behind it, a ring of light circles its shoulders and a few sparkles twinkle around the rim; all of them take the alert's colour when something breaks, and focus mode holds them still. Switch to it with 🔵 in the right-click menu or the **Bong bóng** size button in the settings; 🧍 *Hiện toàn thân* in the same menu brings the whole body back.

- **Moving it**: drag the bubble, no key needed. It stays inside the window, keeps its place between sessions, and steps aside when the AI column opens over it. `Ctrl` + scroll changes its size (96 to 240 pixels).
- **Collapsing it**: the **–** that appears on the rim when you point at it, or ➖ in the right-click menu, folds the bubble into a small dot. Click the dot to open it again; you can drag the dot too.
- **Alerts still come through**: the rim turns red, amber or green to match the alert, and the speech bubble and its buttons work as usual. A collapsed dot stays collapsed and keeps a coloured mark until you open it.
- **What it does not do**: stroll, peek out to wave or turn full circle. The settings open with the full figure, so you can see what you are changing, and go back to the bubble when you close them.
- **Lighter on the graphics card**: the app draws far fewer pixels. Measured on one machine, graphics use went from about 7% at the default size to under 3% in the bubble (under 2% with focus mode on, which stops its effects), and to zero when collapsed, because a collapsed character is not drawn at all.

**When the app is in the tray.** Minimise it and alerts still reach you: the character appears in the corner of your desktop in a transparent frameless window. It **does not take focus** from whatever you are typing in, fades after fifteen seconds, and stays as long as your cursor rests on it. Click it and the app comes back. Turn this off in the assistant's settings.

**When you are not using the app.** If the window stays on screen while you work in another app, the character stops after ten seconds and holds its last pose, so it uses no processor or graphics time. Point at the window, switch back to the app, or let an alert arrive, and it moves again at once; an alert still gets its expression, its bubble and its buttons. It never stops in the middle of something, such as peeking out, strolling or showing a bubble. If the app is minimised or in the tray for a minute, the character is taken off the graphics card completely and comes back when you open the app.

**Interacting with it** — all of it is invisible, so the character occasionally mentions one of these in its own voice, and only the ones you have not used yet:

| Gesture | What happens |
|---|---|
| Click | It reacts — a glance, a small turn, a change of expression |
| **Press and hold** | Opens a chat bubble over its head |
| **Drag** | Tugs the character; let go and it springs back |
| **Ctrl + drag** | Moves it somewhere else (the position is remembered). In bubble mode a plain drag does this |
| **Shift + drag** | Turns it around |
| **Ctrl + scroll** | Bigger or smaller |
| **Right-click** | Radial menu: chat at the top, settings at the bottom, expressions, character switching and the photo down the right |

**Tools you have not opened yet.** Between those tips, the character now and then introduces a tool you have never opened (Monitoring, URL checks, Tunnels, Snippets and a few more) with a **Mở thử** button. Each tool comes up once at most; introductions are at least 45 minutes apart, at most two a day and six in all, and then they stop for good. Opening the tool any other way also counts, so it never introduces something you already use.

**The chat bubble** is the same assistant as the rest of the app, so it uses the provider and key you already configured. Ask it to open something — *"open tunnels"*, *"mở cài đặt"* — and it opens that tool instead of answering. That match is made by keyword, not sent to the model: opening a panel is either right or wrong, and going through a language model only adds latency and a chance to be wrong. **⛶** moves the conversation into the full AI column; **💬** on that column sends it back to the bubble. **`Ctrl+Shift+I`** opens or closes the bubble from anywhere in the app; if the character is off, it appears first and the bubble opens as soon as it is standing.

**The radial menu** has ten items. The two you reach for most sit at the ends of its vertical axis: *Hỏi trợ lý AI* at the top, *Cài đặt* at the bottom. *Biểu cảm*, *Đổi trợ lý ảo*, *Chụp ảnh (PNG)* and *Dạng bong bóng* run down the right; *Công cụ*, *Về cỡ & góc mặc định*, *Thu gọn* and *Chế độ tập trung* down the left.

**Chụp ảnh (PNG)** saves the character as a PNG with a transparent background, cropped close to the figure and up to 2048 pixels on its long side, ready to use as an avatar or a sticker. It smiles first; you choose where the file goes, and the app tells you where it was saved. Its **centre is a button** — **✕ Đóng** closes the menu, and inside the Tools sub-ring it becomes **↩ Menu** and steps back to the main ring.

**The first time you open it**, with no model loaded yet, you get just the ways to get one: the sample characters to download, and a place to drop or pick a `.vrm` already on your disk. The ✕ in the corner closes it again if you would rather not.

**Settings** (the ⚙ at the bottom of the radial menu) come in four groups:

- *Hiển thị*: size (or bubble mode), whether it appears when the app starts, the ring of light under its feet, peeking out to wave, and the frame cap (30 saves battery, 60 is smoother).
- *Thông báo*: reacting to alerts, and appearing on the desktop while the app is in the tray.
- *Nhân vật*: the character in use, adding one from a `.vrm` file, and removing one from the list. Removing never deletes the `.vrm` file on your disk; add the file again to bring it back. **Chi tiết** shows what the file declares about its author and licence. The app does not police licences, but staying silent would leave you unaware that a model forbids commercial use.
- *Thao tác*: *Click xuyên qua*, which lets clicks, scrolling and dragging on the character pass through to the app behind it. While it is on, the character turns see-through under the pointer so you can see what you are clicking; since v0.15.6 this also works over a plugin tab. To reach its menu, hold `Ctrl` and right-click it.

The bar along the bottom holds *Khôi phục mặc định* and the *Chế độ tập trung* switch.

Hair and skirt physics, cursor following and strolling have no switch: they are always on.

---

## 17. Keyboard shortcuts

| Key | Action |
|-----|--------|
| `F1` | Help centre |
| `Ctrl+/` | Shortcut list |
| `Ctrl+Shift+P` | Command Palette |
| `Ctrl+I` | AI Assistant |
| `Ctrl+Shift+I` | Chat with the 3D assistant (shows it first if it is off) |
| `Ctrl+Shift+T` | New local terminal tab |
| `Ctrl+Shift+W` | Close current tab |
| `Ctrl+Shift+D` | Split an extra local pane |
| `Ctrl+Shift+B` | Toggle Broadcast |
| `Ctrl+Shift+H` | Collapse/expand the host sidebar (more room for the terminal) |
| `Ctrl+Shift+R` | Search the commands you have run (see §15P) — `Ctrl+R` still reaches the remote shell |
| `Ctrl+K` | On the *All features* page: jump to the search box |
| `Ctrl+J` | Bottom panel — Monitoring / AI (MCP) / Tunnels (Workbench theme only) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch tabs |
| `Ctrl+F` | Find in terminal |
| `Ctrl+↑` / `Ctrl+↓` | Jump to the previous / next prompt (needs shell integration; customizable) |
| `Ctrl+Shift+E` | AI-explain the selected terminal output |
| `Ctrl+Shift+C` / `Ctrl+Shift+V` | Copy / Paste (customizable in **Settings → ⌨ Keyboard shortcuts**) |
| Left-click inside a selection | Copy the highlighted text |
| Right-click in the terminal | Paste the clipboard at the cursor |
| `Esc` | Close the open modal |

> Every delete action (host/key/snippet/tunnel/recording/file in SFTP) asks for confirmation before deleting permanently.

---

## 18. Known limitations of the current release

- **Bulk / Monitor / SFTP / Local-forward tunnels over a login script** rebuild the path non-interactively: `ssh` hops (key or password) and `su`/`sudo` steps are supported; setups that force a TTY password prompt may still fail. Login-script tunnels additionally need `nc` on the innermost hop.
- **Sync** currently has only the **folder** backend (Google Drive/Dropbox/Syncthing/network share); WebDAV, S3, Git are planned.
- **Secrets manager** supports 1Password, Bitwarden, HashiCorp Vault via CLI; KeePassXC is planned.
- **Plugins**: sandboxed plugins have no network access yet and install only through a source or from a folder; a restricted plugin is not copy-proof for someone who has been given access; a plugin theme can restyle every part of the app, the approval dialog included — see §16B-D, §16B-G and §16B-H.
- **Phone remote** (§14F) has not yet been tried with a real Cloudflare account in *Fixed* mode. In *Quick* mode the address changes whenever the tunnel restarts, so phones must pair again, and Cloudflare offers that mode for testing only. The phone cannot run snippets, transfer files or receive push notifications. On the phone, the reason shown for a command that changes something (`systemctl restart`…) is in Vietnamese only,.
- **Remote desktop (VNC/RDP)** tunnels through **jump-host chains** only; a target reachable solely via an interactive **login-script gate** is not yet supported. **RDP** launches the OS client through a tunnel (not embedded); embedded FreeRDP isn't planned. VNC requires a real VNC server on the target and network reachability (LAN or SSH tunnel).
- **AI Assistant** runs **read-only** commands only: commands that change a server are refused, unusual ones ask you first. To apply a fix you insert it into the terminal and run it yourself. The model must support tool calls.
- **Local dev stack** is **Windows-only** for now; `.test` domains and local HTTPS aren't wired up yet, there's no WordPress downloader, and no local↔server deploy or share link — see §16C-E. phpMyAdmin 5.2 needs PHP ≤ 8.3 (install 8.3 alongside 8.4 and the app picks it automatically).
- **Point a domain at a server** needs a **Chromium** browser and does nothing behind a system proxy; it covers browsers only, not Postman or database clients — see §16D.
- **Replication monitoring** covers **MySQL/MariaDB position-based replication**. GTID sets aren't compared yet (only binlog file/position), PostgreSQL streaming replication isn't supported, and the lag chart only covers readings since the app started (nothing is stored), with no detached window yet. Per-pair alert thresholds exist in the backend but the UI only exposes the global defaults. Tunnel mode needs a **local-forward (L)** tunnel — SOCKS (D) and remote (R) tunnels have no local end to attach to — and requires a MySQL user/password. See §11C.
- **Tool tabs aren't saved in a workspace** (Monitoring, Compare, Local dev, Tunnels, Processes, Services, AI Assistant, Replication) — they carry no session, so they're one click to reopen; only terminal and SFTP tabs are restored. The **detached** Monitoring/Tunnels windows also don't remember their size and position between runs yet.
- **URL checks** do not follow redirects, send no cookies or authentication, and read at most 64 KB of the body for the keyword; they probe from this machine only.
- **Fleet inventory** is Linux-only (it reads `/proc`, `df`, `ss`/`netstat`) and version columns only cover PHP, nginx, Apache, MySQL/MariaDB, Node, Docker and Python.
- **Import from other clients** never reads their stored passwords or key files; PuTTY `.ppk` keys must be converted to OpenSSH before importing in *Keys*. SecureCRT is not supported yet.
- **Scheduled jobs** need the app running (pair them with close-to-tray) and the vault open; a run that meets a locked vault is recorded as *skipped*. Timing is checked every 30 seconds, so a job can start up to half a minute late, and the schedule is your machine's local time — including its daylight-saving jumps.
- **Plugin checks** share those limits: app running, vault open. A check looks at one server or one MySQL connection at a time, runs at most every 5 minutes, and has 3 minutes to finish. MySQL behind a login script cannot be checked, for the same reason plugins cannot query it.
- **Fleet security check** is Linux-only, needs no `sudo` and therefore cannot read `/etc/shadow`, a root-only `sshd_config` include, or anything else that requires privilege — it reports what an ordinary account can see. Results are not stored, so there is no history to compare.
- **Terminal highlighting** colours only lines that are complete, so a progress line still being rewritten is coloured when it ends. A single huge burst of output is scanned only for its last 3,000 lines. Alerts depend on the app window's timers: when it is minimised to the tray, Chromium slows them, so an alert can arrive somewhat after the line itself.
- **Shell integration** requires the snippet in the host's `.bashrc`; bash only for now (zsh and fish are not covered), and it applies to shells started after the snippet is added. A machine you have not set up simply shows nothing extra.
- **3D character** needs a `.vrm` file — `.glb`/`.fbx` and VRoid's own `.vroid` project files cannot be loaded, and neither can motion clips of your own. Models carry no animation of their own, so every movement comes from the app and its motion pack; a model whose skeleton departs from the VRM humanoid standard may pose oddly. Rendering costs a WebGL context and a few percent of a core, which is why the frame cap defaults to 30. The desktop overlay appears on the **primary** monitor only, and the first alert after minimising waits a few seconds while the model loads. Expressions come from what the model declares — a model with none shows an empty list.
- **Folder diff** compares modified time and size, so a file edited in place with the same length and a preserved timestamp reads as identical (this is why *same time, different size* is shown as a conflict rather than resolved). Watching uploads only; deletions and renames are never mirrored to the host, and a tree over 20 000 files is truncated with a warning. On Linux, per-directory watchers are registered because recursive `fs.watch` is not available there — a directory created while watching is picked up only after you toggle Watch off and on.
- Not yet available: a self-hosted **team server**, a **Docker/K8s browser** — see [../ROADMAP.md](../ROADMAP.md).
