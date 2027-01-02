/// <reference path="./infra-plugin.d.ts" />
// Compile-only: `pnpm typecheck` fails here when infra-plugin.d.ts stops describing the API the way
// the README and the examples use it. Never executed.

async function typesCheck(): Promise<void> {
  const info: InfraAppInfo = await infra.app.info()
  const v: string = info.appVersion

  const t = infra.i18n({ en: { hi: 'Hi {name}' }, vi: { hi: 'Chào {name}' } })
  const greeting: string = t('hi', { name: v })

  const offTheme = infra.on('theme.changed', (theme) => {
    const accent: string = theme.colors.accent
    const scheme: 'dark' | 'light' = theme.scheme
    void accent
    void scheme
  })
  offTheme()
  infra.on('locale.changed', ({ lang }) => void lang)
  infra.commands.on('my-plugin.run', (id) => void id)

  const host = await infra.hosts.pick({ title: greeting })
  if (host) {
    const ctrl = new AbortController()
    const res = await infra.hosts.exec(host.id, 'uptime', { timeoutMs: 10_000, signal: ctrl.signal, onData: (lines, stream) => void [lines, stream] })
    const code: number | null = res.exitCode
    const out: string[] = res.stdout
    void [code, out]
    const scripted = await infra.hosts.runScript(host.id, 'du-top', { vars: { depth: '2' }, args: ['/var'], collect: false })
    void scripted.cancelled
  }
  const hosts: InfraHost[] = await infra.hosts.list()
  void hosts

  const proposal: InfraHostProposal = await infra.hosts.proposeAdd([{ hostname: 'app-01.example.com', tags: ['production'] }], { note: 'from inventory' })
  const later = await infra.hosts.proposal(proposal.id)
  const kind: 'add' | 'remove' = later.kind
  const mine = await infra.hosts.owned()
  if (mine.length > 0) await infra.hosts.proposeRemove(mine.map((h) => h.id))
  void kind

  const db = await infra.db.pick({ title: 'Which server?' })
  if (db) {
    const run: InfraDbRun = await infra.db.runScript(db.id, 'health', { timeoutMs: 60_000, signal: new AbortController().signal })
    if (run.connected) for (const r of run.results) if (r.status === 'ok') void r.rows[0]?.name
  }

  await infra.checks.run(async (run) => {
    const res = await infra.hosts.runScript(run.target.id, 'disk')
    if (res.error || res.exitCode !== 0) throw new Error('df failed')
    const signals: InfraCheckSignal[] = [{ key: 'disk_low', level: 'danger', title: 'Disk 96% full', detail: null }]
    return signals
  })

  const watched = (await infra.checks.schedules()).some((s: InfraCheckSchedule) => s.enabled && s.ready && s.target.id === 'h1')
  if (!watched) void ((await infra.checks.setup('h1')) satisfies boolean)

  const answer = await infra.ai.ask({ system: 'Be brief.', input: 'Explain load average.' })
  const text: string = answer.text
  void text
  await infra.ai.openChat({ title: 'Report', brief: 'data', hostIds: [] })

  const n = await infra.storage.get<number>('count')
  await infra.storage.set('count', (n ?? 0) + 1)
  const keys: string[] = await infra.storage.keys('prefix:')
  void keys

  const saved = await infra.files.save({ suggestedName: 'report', format: 'md', content: '# hi' })
  void saved.canceled
  await infra.ui.notify('done', 'success')
  await infra.ui.copy('text')

  const off = await infra.terminal.subscribe(({ sessionId, data }) => void [sessionId, data])
  off()
  await infra.terminal.insert('ls -la')

  try {
    await infra.ui.copy('x')
  } catch (e) {
    if (e instanceof InfraPluginError && e.code === 'needs-focus') void e.message
  }
  const ctx: InfraTabContext = infra.context
  void ctx.suggestedHostId
  await infra.ready
}

void typesCheck
