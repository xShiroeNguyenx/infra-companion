import { describe, expect, test } from 'vitest'
import {
  SNIPPET_FILE_KIND,
  SNIPPET_TAG_MAX,
  buildSnippetFile,
  effectiveSnippetCategory,
  normalizeSnippetTags,
  pagerItems,
  pushRecentSnippet,
  quickRunList,
  parseStoredSnippetTags,
  snippetPage,
  snippetTagCounts,
  sortSnippets,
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
/** Một dòng `toAdd` của file không có danh mục / thẻ / mô tả. */
const added = (label: string, script: string) => ({ label, script, category: null, tags: [], description: '' })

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
    expect(plan).toEqual({ ok: true, toAdd: [added('Dung lượng đĩa', 'df -h'), added('Restart nginx', 'sudo systemctl restart nginx')], duplicates: 0, invalid: 0 })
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
    expect(plan).toEqual({ ok: true, toAdd: [added('ok', 'uptime')], duplicates: 0, invalid: 5 })
  })

  test('not JSON, or JSON of another kind, is refused', () => {
    expect(planSnippetImport('not json', [])).toEqual({ ok: false, reason: 'json' })
    expect(planSnippetImport(JSON.stringify({ kind: 'infra-companion/command-history', entries: [] }), [])).toEqual({ ok: false, reason: 'kind' })
    expect(planSnippetImport('[]', [])).toEqual({ ok: false, reason: 'kind' })
    expect(planSnippetImport('null', [])).toEqual({ ok: false, reason: 'kind' })
  })
})

describe('chosen category, tags and description', () => {
  test('a chosen category wins over the one read from the command; unknown values are ignored', () => {
    expect(effectiveSnippetCategory({ script: 'df -h', category: 'network' })).toBe('network')
    expect(effectiveSnippetCategory({ script: 'df -h', category: null })).toBe('system')
    expect(effectiveSnippetCategory({ script: 'df -h' })).toBe('system')
    expect(effectiveSnippetCategory({ script: 'df -h', category: 'deploy' })).toBe('system')
    expect(snippetIcon('df -h', 'container')).toBe('container')
  })

  test('filter and counts follow the chosen category', () => {
    const moved = [...list.slice(0, 2), { ...sn('x', 'Disk again', 'df -i'), category: 'logs' }]
    expect(filterSnippets(moved, { filter: 'logs', query: '', favIds: [] }).map((s) => s.id)).toEqual(['x'])
    expect(snippetCategoryCounts(moved).system).toBe(1)
    expect(groupSnippets(moved).map((g) => g.category)).toEqual(['system', 'service', 'logs'])
  })

  test('tags are trimmed, de-duplicated without case, stripped of #, spaces become dashes, capped', () => {
    expect(normalizeSnippetTags([' web ', 'Web', '#cache', 'two words', '', 42, null, 'x'.repeat(33)])).toEqual(['web', 'cache', 'two-words'])
    expect(normalizeSnippetTags('web')).toEqual([])
    expect(normalizeSnippetTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(SNIPPET_TAG_MAX)
  })

  test('stored tags: broken JSON or NULL is an empty list, never a throw', () => {
    expect(parseStoredSnippetTags('["a","A","b"]')).toEqual(['a', 'b'])
    expect(parseStoredSnippetTags('{oops')).toEqual([])
    expect(parseStoredSnippetTags(null)).toEqual([])
    expect(parseStoredSnippetTags('{"a":1}')).toEqual([])
  })

  test('tag counts: most used first, then by name, case folded together', () => {
    const tagged: SnippetDto[] = [
      { ...sn('a', 'a', 'uptime'), tags: ['web', 'cache'] },
      { ...sn('b', 'b', 'uptime'), tags: ['Web'] },
      { ...sn('c', 'c', 'uptime'), tags: ['api'] }
    ]
    expect(snippetTagCounts(tagged)).toEqual([
      { tag: 'web', count: 2 },
      { tag: 'api', count: 1 },
      { tag: 'cache', count: 1 }
    ])
  })

  test('search also looks at description and tags; tag filter ignores case', () => {
    const tagged: SnippetDto[] = [
      { ...sn('a', 'Clean', 'docker system prune -f'), tags: ['docker'], description: 'Dọn image cũ' },
      { ...sn('b', 'Ping', 'ping -c 4 203.0.113.10'), tags: ['net'] }
    ]
    expect(filterSnippets(tagged, { filter: 'all', query: 'don image', favIds: [] }).map((s) => s.id)).toEqual(['a'])
    expect(filterSnippets(tagged, { filter: 'all', query: 'net', favIds: [] }).map((s) => s.id)).toEqual(['b'])
    expect(filterSnippets(tagged, { filter: 'all', query: '', favIds: [], tag: 'DOCKER' }).map((s) => s.id)).toEqual(['a'])
  })

  test('the file carries category, tags and description, and a file without them still imports', () => {
    const rich: SnippetDto = { ...sn('r', 'Restart app', 'sudo systemctl restart app'), category: 'other', tags: ['deploy'], description: 'Sau khi deploy' }
    const raw = buildSnippetFile([rich, list[0]!], 0)
    const parsed = JSON.parse(raw) as { snippets: Array<Record<string, unknown>> }
    expect(parsed.snippets[0]).toEqual({ label: 'Restart app', script: 'sudo systemctl restart app', category: 'other', tags: ['deploy'], description: 'Sau khi deploy' })
    expect(parsed.snippets[1]).toEqual({ label: 'Dung lượng đĩa', script: 'df -h' })
    const plan = planSnippetImport(raw, [])
    expect(plan.ok && plan.toAdd[0]).toEqual({ label: 'Restart app', script: 'sudo systemctl restart app', category: 'other', tags: ['deploy'], description: 'Sau khi deploy' })
    const odd = JSON.stringify({ kind: SNIPPET_FILE_KIND, version: 1, snippets: [{ label: 'a', script: 'uptime', category: 'deploy', tags: 'x', description: 5 }] })
    expect(planSnippetImport(odd, [])).toEqual({ ok: true, toAdd: [added('a', 'uptime')], duplicates: 0, invalid: 0 })
  })
})

describe('sorting and pages', () => {
  test('sort by name, numbers in natural order, without touching the input', () => {
    const input = [sn('1', 'app-10', 'x'), sn('2', 'App-2', 'x'), sn('3', 'web', 'x')]
    expect(sortSnippets(input, 'az').map((s) => s.id)).toEqual(['2', '1', '3'])
    expect(sortSnippets(input, 'za').map((s) => s.id)).toEqual(['3', '1', '2'])
    expect(input.map((s) => s.id)).toEqual(['1', '2', '3'])
  })

  test('page is clamped so deleting the last rows never shows an empty page', () => {
    expect(snippetPage(12, 2, 8)).toEqual({ page: 2, pages: 2, start: 8, end: 12 })
    expect(snippetPage(5, 3, 8)).toEqual({ page: 1, pages: 1, start: 0, end: 5 })
    expect(snippetPage(0, 1, 8)).toEqual({ page: 1, pages: 1, start: 0, end: 0 })
    expect(snippetPage(10, 0, 0)).toEqual({ page: 1, pages: 10, start: 0, end: 1 })
  })

  test('pager shows at most 7 items with gaps around the current page', () => {
    expect(pagerItems(1, 1)).toEqual([1])
    expect(pagerItems(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(pagerItems(2, 20)).toEqual([1, 2, 3, 4, 5, null, 20])
    expect(pagerItems(10, 20)).toEqual([1, null, 9, 10, 11, null, 20])
    expect(pagerItems(19, 20)).toEqual([1, null, 16, 17, 18, 19, 20])
  })
})

describe('pushRecentSnippet', () => {
  test('moves the id to the front without duplicates and keeps the cap', () => {
    expect(pushRecentSnippet([], 'a')).toEqual(['a'])
    expect(pushRecentSnippet(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
    expect(pushRecentSnippet(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b'])
    const before = ['a', 'b']
    pushRecentSnippet(before, 'b')
    expect(before).toEqual(['a', 'b'])
  })
})

describe('quickRunList', () => {
  const base = { category: 'all' as const, query: '', mode: 'all' as const, favIds: [], recentIds: [] }

  test('groups by category, A to Z inside a group, and flat follows the screen order', () => {
    const { groups, flat } = quickRunList(list, base)
    const service = groups!.find((g) => g.category === 'service')!
    expect(service.items.map((s) => s.id)).toEqual(['nginx', 'redis'])
    expect(flat.map((s) => s.id)).toEqual(groups!.flatMap((g) => g.items.map((s) => s.id)))
    expect(flat).toHaveLength(list.length)
  })

  test('category chip and search narrow the list', () => {
    expect(quickRunList(list, { ...base, category: 'service' }).flat.map((s) => s.id)).toEqual(['nginx', 'redis'])
    expect(quickRunList(list, { ...base, query: 'redis' }).flat.map((s) => s.id)).toEqual(['redis'])
  })

  test('favorites mode keeps only favorites and still honours the category chip', () => {
    const favIds = ['dps', 'nginx']
    expect(quickRunList(list, { ...base, mode: 'favorites', favIds }).flat.map((s) => s.id).sort()).toEqual(['dps', 'nginx'])
    expect(quickRunList(list, { ...base, mode: 'favorites', favIds, category: 'container' }).flat.map((s) => s.id)).toEqual(['dps'])
  })

  test('recent mode is flat, newest first, and skips deleted snippets', () => {
    const r = quickRunList(list, { ...base, mode: 'recent', recentIds: ['ports', 'gone', 'disk'] })
    expect(r.groups).toBeNull()
    expect(r.flat.map((s) => s.id)).toEqual(['ports', 'disk'])
    expect(quickRunList(list, { ...base, mode: 'recent', recentIds: ['ports', 'disk'], query: 'df' }).flat.map((s) => s.id)).toEqual(['disk'])
  })
})
