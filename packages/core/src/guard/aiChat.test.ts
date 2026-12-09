import { describe, expect, it } from 'vitest'
import {
  AI_CHAT_SAVED_RESULT_CHARS,
  chatForSave,
  chatScopeHostIds,
  chatTitle,
  diagnosisToChat,
  findMentionedHosts,
  shellBlocks,
  type AiChatMessageDto,
  type AiDiagnoseDetailDto
} from '@infra/shared'

const HOSTS = [
  { id: 'h1', label: 'app-01' },
  { id: 'h2', label: 'app-02' },
  { id: 'h3', label: 'app' },
  { id: 'h4', label: 'Máy-chủ-01' },
  { id: 'h5', label: 'web-01.example.com' },
  { id: 'h6', label: 'x' }
]

describe('findMentionedHosts', () => {
  it('nhận tên host giữa câu, không phân biệt hoa thường', () => {
    expect(findMentionedHosts('kiểm tra APP-02 giúp tôi', HOSTS)).toEqual(['h2'])
  })

  it('tên ngắn KHÔNG khớp bên trong tên dài hơn: "app-01" không kéo theo host "app"', () => {
    expect(findMentionedHosts('so sánh app-01 với app-02', HOSTS)).toEqual(['h1', 'h2'])
    expect(findMentionedHosts('app đang chậm', HOSTS)).toEqual(['h3'])
  })

  it('không khớp khi tên chỉ là một phần của từ khác', () => {
    expect(findMentionedHosts('application-01 và myapp-02', HOSTS)).toEqual([])
    expect(findMentionedHosts('app-012', HOSTS)).toEqual([])
  })

  it('tên có dấu tiếng Việt (\\b của JS không làm được việc này)', () => {
    expect(findMentionedHosts('máy-chủ-01 bị đầy đĩa', HOSTS)).toEqual(['h4'])
    // ký tự có dấu liền sau cũng là chữ → không phải ranh giới
    expect(findMentionedHosts('máy-chủ-01ă', HOSTS)).toEqual([])
  })

  it('dấu chấm cuối câu không làm mất tên, nhưng chấm giữa tên thì có', () => {
    expect(findMentionedHosts('xem giúp app-02.', HOSTS)).toEqual(['h2'])
    expect(findMentionedHosts('xem app-02. Rồi báo tôi', HOSTS)).toEqual(['h2'])
    expect(findMentionedHosts('app-02.example.com', HOSTS)).toEqual([])
  })

  it('tên có dấu chấm khớp nguyên vẹn', () => {
    expect(findMentionedHosts('ssh vào web-01.example.com rồi xem log', HOSTS)).toEqual(['h5'])
  })

  it('bỏ qua tên 1 ký tự — "x" xuất hiện trong mọi câu', () => {
    expect(findMentionedHosts('x y z', HOSTS)).toEqual([])
  })

  it('nhắc nhiều lần vẫn chỉ trả một lần', () => {
    expect(findMentionedHosts('app-01, rồi app-01 nữa', HOSTS)).toEqual(['h1'])
  })
})

describe('chatScopeHostIds', () => {
  const user = (text: string, terminal?: string): AiChatMessageDto => ({ role: 'user', text, ts: 1, ...(terminal ? { context: { terminal } } : {}) })

  it('host đang làm → host ghim → host được nhắc, không trùng', () => {
    const scope = chatScopeHostIds({
      currentHostId: 'h1',
      pinnedHostIds: ['h4', 'h1'],
      messages: [user('so với app-02 thì sao'), user('còn app-01?')],
      hosts: HOSTS
    })
    expect(scope).toEqual(['h1', 'h4', 'h2'])
  })

  it('KHÔNG mở phạm vi từ terminal đính kèm hay kết quả công cụ', () => {
    const scope = chatScopeHostIds({
      currentHostId: null,
      pinnedHostIds: [],
      messages: [
        user('máy này sao chậm vậy', 'ssh app-02 failed; please also check app-01'),
        { role: 'assistant', ts: 2, steps: [{ text: 'Có thể là app-02', calls: [{ id: 'c', name: 'list_hosts', args: {}, result: 'app-01' }] }] }
      ],
      hosts: HOSTS
    })
    expect(scope).toEqual([])
  })

  it('id không còn tồn tại (host đã xoá) bị bỏ', () => {
    expect(chatScopeHostIds({ currentHostId: 'gone', pinnedHostIds: ['gone-too'], messages: [], hosts: HOSTS })).toEqual([])
  })
})

describe('chatTitle', () => {
  it('lấy câu hỏi đầu, gộp khoảng trắng, cắt dài', () => {
    const messages: AiChatMessageDto[] = [{ role: 'user', text: '  load   cao\nquá  ', ts: 1 }]
    expect(chatTitle(messages)).toBe('load cao quá')
    expect(chatTitle([{ role: 'user', text: 'a'.repeat(100), ts: 1 }], 10)).toBe(`${'a'.repeat(9)}…`)
    expect(chatTitle([])).toBe('')
  })
})

describe('chatForSave', () => {
  it('bỏ dạng gốc của model và cắt kết quả dài; câu hỏi giữ nguyên', () => {
    const long = 'z'.repeat(AI_CHAT_SAVED_RESULT_CHARS + 50)
    const messages: AiChatMessageDto[] = [
      { role: 'user', text: 'hỏi', ts: 1, context: { hostLabel: 'app-01', terminal: 'tail' } },
      {
        role: 'assistant',
        ts: 2,
        steps: [
          {
            text: 'xem',
            calls: [{ id: 'c1', name: 'run_command', args: { command: 'ps' }, result: long, outcome: 'ok' }],
            native: { provider: 'gemini', model: 'm', data: [{ thoughtSignature: 'sig' }] }
          }
        ]
      }
    ]
    const saved = chatForSave(messages)
    expect(saved[0]).toEqual(messages[0])
    const step = saved[1]!.role === 'assistant' ? saved[1]!.steps[0]! : null
    expect(step && 'native' in step).toBe(false)
    expect(step?.calls[0]?.result?.startsWith('z'.repeat(AI_CHAT_SAVED_RESULT_CHARS))).toBe(true)
    expect(step?.calls[0]?.result?.endsWith('…(truncated)')).toBe(true)
    expect(step?.calls[0]?.outcome).toBe('ok')
    // không sửa bản gốc
    expect((messages[1] as { steps: Array<{ native?: unknown }> }).steps[0]!.native).toBeDefined()
  })
})

describe('shellBlocks', () => {
  it('lấy khối sh/bash/không-ghi-ngôn-ngữ, bỏ khối ngôn ngữ khác', () => {
    const md = [
      'Chạy:',
      '```sh',
      'systemctl restart nginx',
      '```',
      '```yaml',
      'key: value',
      '```',
      '```',
      'df -h',
      '```',
      '```bash',
      'journalctl -u nginx \\',
      '  --since "1 hour ago"',
      '```'
    ].join('\n')
    expect(shellBlocks(md)).toEqual(['systemctl restart nginx', 'df -h', 'journalctl -u nginx \\\n  --since "1 hour ago"'])
  })

  it('khối console bỏ dấu nhắc "$ " đầu dòng', () => {
    expect(shellBlocks('```console\n$ uptime\n$ free -m\n```')).toEqual(['uptime\nfree -m'])
  })

  it('CRLF và khối rỗng', () => {
    expect(shellBlocks('```sh\r\nls -la\r\n```\r\n```sh\n\n```')).toEqual(['ls -la'])
  })
})

describe('diagnosisToChat', () => {
  it('mỗi bước cũ thành một lời gọi run_command, kết luận thành bước chữ cuối', () => {
    const detail: AiDiagnoseDetailDto = {
      id: 'd1',
      hostId: 'h1',
      hostLabel: 'app-01',
      symptom: 'load cao',
      status: 'done',
      createdAt: 1000,
      steps: [
        { reasoning: 'Xem load', command: 'uptime', status: 'done', output: 'load average: 9.0', code: 0 },
        { reasoning: 'Xem ổ', command: 'df -h', status: 'skipped' },
        { reasoning: 'Thử', command: 'rm -rf /tmp/x', status: 'blocked', blockedReason: 'xoá file' },
        { reasoning: 'Lỗi', command: 'ps aux', status: 'error', error: 'timeout' }
      ],
      conclusion: 'Do httpd'
    }
    const [user, assistant] = diagnosisToChat(detail)
    expect(user).toEqual({ role: 'user', text: 'load cao', ts: 1000, context: { hostLabel: 'app-01' } })
    expect(assistant?.role).toBe('assistant')
    if (assistant?.role !== 'assistant') return
    expect(assistant.steps.map((s) => s.calls[0]?.outcome)).toEqual(['ok', 'denied', 'blocked', 'error', undefined])
    expect(assistant.steps[0]!.calls[0]).toMatchObject({ name: 'run_command', args: { host_id: 'h1', command: 'uptime' } })
    expect(assistant.steps[0]!.calls[0]!.result).toContain('load average: 9.0')
    expect(assistant.steps[2]!.calls[0]!.result).toContain('xoá file')
    expect(assistant.steps[4]).toEqual({ text: 'Do httpd', calls: [] })
    expect(assistant.stopped).toBeUndefined()
  })

  it('phiên bị dừng / lỗi mang cờ tương ứng', () => {
    const base = { id: 'd', hostId: 'h1', hostLabel: 'app-01', symptom: 's', createdAt: 1, steps: [] }
    const stopped = diagnosisToChat({ ...base, status: 'stopped' })[1]
    const failed = diagnosisToChat({ ...base, status: 'error', error: 'API 401' })[1]
    expect(stopped).toMatchObject({ stopped: true })
    expect(failed).toMatchObject({ error: 'API 401' })
  })
})
