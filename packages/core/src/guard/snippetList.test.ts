import { describe, expect, test } from 'vitest'
import {
  SNIPPET_FILE_KIND,
  buildSnippetFile,
  filterSnippets,
  groupSnippets,
  planSnippetImport,
  snippetCategory,
  snippetCategoryCounts,
  snippetIcon,
  snippetVariables,
  type SnippetDto
} from '@infra/shared'

const sn = (id: string, label: string, script: string): SnippetDto => ({ id, label, script })

const list: SnippetDto[] = [
  sn('disk', 'Dung lượng đĩa', 'df -h'),
  sn('nginx', 'Restart nginx', 'sudo systemctl restart nginx'),
  sn('redis', 'Restart Redis', 'sudo -u deploy systemctl restart redis-server'),
  sn('ports', 'Cổng đang nghe', 'ss -tlnp'),
  sn('applog', 'Log ứng dụng', 'tail -n 200 {{file}}'),
  sn('dps', 'Container đang chạy', 'docker ps --format "{{.Names}}"'),
  sn('misc', 'Phiên bản OS', 'cat /etc/os-release')
]

describe('snippetCategory', () => {
  test('the first command it recognises decides the group', () => {
    expect(snippetCategory('df -h')).toBe('system')
    expect(snippetCategory('crontab -l')).toBe('system')
    expect(snippetCategory('sudo systemctl restart nginx')).toBe('service')
    expect(snippetCategory('ss -tlnp')).toBe('network')
    expect(snippetCategory('hostnamectl')).toBe('network')
    expect(snippetCategory('journalctl -u nginx -n 100')).toBe('logs')
    expect(snippetCategory('docker ps')).toBe('container')
    expect(snippetCategory('sudo apt-get update')).toBe('package')
  })

  test('prefixes, flags, env assignments and paths are skipped to reach the command', () => {
    expect(snippetCategory('sudo -u deploy systemctl status app')).toBe('service')
    expect(snippetCategory('LANG=C nohup /usr/bin/docker compose up -d')).toBe('container')
    expect(snippetCategory('timeout 5 ping -c 3 example.com')).toBe('network')
  })

  test('order across a pipeline or a chain follows the script', () => {
    expect(snippetCategory('docker logs app | tail -n 50')).toBe('container')
    expect(snippetCategory('cd /srv/app && systemctl restart app; tail -f app.log')).toBe('service')
  })

  test('an unknown command touching a log file is a log snippet, anything else is other', () => {
    expect(snippetCategory('cat /var/log/syslog')).toBe('logs')
    expect(snippetCategory('grep ERROR app.log')).toBe('logs')
    expect(snippetCategory('cat /etc/os-release')).toBe('other')
    expect(snippetCategory('')).toBe('other')
  })
})

describe('snippetIcon', () => {
  test('database and web services get their own icon, the rest follow the group', () => {
    expect(snippetIcon('sudo systemctl restart redis-server')).toBe('db')
    expect(snippetIcon('systemctl restart postgresql')).toBe('db')
    expect(snippetIcon('sudo systemctl reload nginx')).toBe('web')
    expect(snippetIcon('df -h')).toBe('system')
    expect(snippetIcon('ss -tlnp')).toBe('network')
  })
})

describe('snippetVariables', () => {
  test('lists each {{name}} once, in order', () => {
    expect(snippetVariables('tail -n {{lines}} {{file}} | grep {{file}}')).toEqual(['lines', 'file'])
  })

  test('uses the same rule as the run dialog: no spaces, no dots', () => {
    expect(snippetVariables('docker ps --format "{{.Names}}"')).toEqual([])
    expect(snippetVariables('echo {{ name }}')).toEqual([])
  })
})

describe('filterSnippets and groupSnippets', () => {
  const opts = { filter: 'all' as const, query: '', favIds: ['ports'] }

  test('a category chip keeps only that group', () => {
    expect(filterSnippets(list, { ...opts, filter: 'service' }).map((s) => s.id)).toEqual(['nginx', 'redis'])
  })

  test('favourites chip', () => {
    expect(filterSnippets(list, { ...opts, filter: 'favorites' }).map((s) => s.id)).toEqual(['ports'])
  })

  test('search matches the name or the command, without diacritics', () => {
    expect(filterSnippets(list, { ...opts, query: 'cong dang' }).map((s) => s.id)).toEqual(['ports'])
    expect(filterSnippets(list, { ...opts, query: 'restart' }).map((s) => s.id)).toEqual(['nginx', 'redis'])
    expect(filterSnippets(list, { ...opts, query: 'restart redis' }).map((s) => s.id)).toEqual(['redis'])
  })

  test('only snippets with variables', () => {
    expect(filterSnippets(list, { ...opts, withVariables: true }).map((s) => s.id)).toEqual(['applog'])
  })

  test('groups follow the fixed category order and keep the input order inside', () => {
    expect(groupSnippets(list).map((g) => [g.category, g.items.map((s) => s.id)])).toEqual([
      ['system', ['disk']],
      ['service', ['nginx', 'redis']],
      ['network', ['ports']],
      ['logs', ['applog']],
      ['container', ['dps']],
      ['other', ['misc']]
    ])
  })

  test('counts per category', () => {
    const counts = snippetCategoryCounts(list)
    expect(counts.service).toBe(2)
    expect(counts.package).toBe(0)
  })
})

describe('snippet file', () => {
  test('export drops ids and round-trips through import', () => {
    const raw = buildSnippetFile(list.slice(0, 2), 1_700_000_000_000)
    const parsed = JSON.parse(raw) as { kind: string; snippets: Array<Record<string, unknown>> }
    expect(parsed.kind).toBe(SNIPPET_FILE_KIND)
    expect(parsed.snippets[0]).toEqual({ label: 'Dung lượng đĩa', script: 'df -h' })
    const plan = planSnippetImport(raw, [])
    expect(plan).toEqual({ ok: true, toAdd: [{ label: 'Dung lượng đĩa', script: 'df -h' }, { label: 'Restart nginx', script: 'sudo systemctl restart nginx' }], duplicates: 0, invalid: 0 })
  })

  test('importing the same file twice adds nothing the second time', () => {
    const raw = buildSnippetFile(list, 0)
    const plan = planSnippetImport(raw, list)
    expect(plan.ok && plan.toAdd.length).toBe(0)
    expect(plan.ok && plan.duplicates).toBe(list.length)
  })

  test('same name with a different command is not a duplicate', () => {
    const raw = buildSnippetFile([sn('x', 'Restart nginx', 'sudo systemctl reload nginx')], 0)
    const plan = planSnippetImport(raw, list)
    expect(plan.ok && plan.toAdd.length).toBe(1)
  })

  test('duplicates inside one file are added once', () => {
    const raw = JSON.stringify({ kind: SNIPPET_FILE_KIND, version: 1, snippets: [{ label: 'a', script: 'uptime' }, { label: 'a', script: 'uptime' }] })
    const plan = planSnippetImport(raw, [])
    expect(plan.ok && plan.toAdd.length).toBe(1)
    expect(plan.ok && plan.duplicates).toBe(1)
  })

  test('broken rows are skipped one by one instead of failing the file', () => {
    const raw = JSON.stringify({
      kind: SNIPPET_FILE_KIND,
      version: 1,
      snippets: [{ label: 'ok', script: 'uptime' }, { label: '', script: 'x' }, { label: 'no script' }, null, 'text', { label: 'y', script: 42 }]
    })
    const plan = planSnippetImport(raw, [])
    expect(plan).toEqual({ ok: true, toAdd: [{ label: 'ok', script: 'uptime' }], duplicates: 0, invalid: 5 })
  })

  test('not JSON, or JSON of another kind, is refused', () => {
    expect(planSnippetImport('not json', [])).toEqual({ ok: false, reason: 'json' })
    expect(planSnippetImport(JSON.stringify({ kind: 'infra-companion/command-history', entries: [] }), [])).toEqual({ ok: false, reason: 'kind' })
    expect(planSnippetImport('[]', [])).toEqual({ ok: false, reason: 'kind' })
    expect(planSnippetImport('null', [])).toEqual({ ok: false, reason: 'kind' })
  })
})
