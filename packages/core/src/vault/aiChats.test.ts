import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest'
import type { AiChatMessageDto } from '@infra/shared'
import type { VaultService as VaultServiceType } from './VaultService'

/**
 * Lịch sử cuộc trò chuyện của Trợ lý AI (vault v20). Cần `node:sqlite` → chạy bằng Electron từ
 * `packages/core` (xem CLAUDE.md). MỘT vault dùng chung cả file: `setup()` / `unlock()` là
 * argon2id ≈ 1 giây mỗi lần.
 */
let VaultService: typeof VaultServiceType | null = null
let DatabaseSync: typeof import('node:sqlite').DatabaseSync | null = null
try {
  DatabaseSync = (await import('node:sqlite')).DatabaseSync
  VaultService = (await import('./VaultService')).VaultService
} catch {
  // node:sqlite không có trên runtime này
}

const PASSWORD = 'master-aichat-12345678'
const tmpRoots: string[] = []
let shared: { vault: VaultServiceType; dbPath: string } | null = null

afterAll(() => {
  shared?.vault.close()
  for (const dir of tmpRoots) rmSync(dir, { recursive: true, force: true })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function sharedVault(): { vault: VaultServiceType; dbPath: string } {
  if (shared) return shared
  const dir = mkdtempSync(join(tmpdir(), 'infra-aichat-'))
  tmpRoots.push(dir)
  const dbPath = join(dir, 'vault.db')
  const vault = new VaultService!(dbPath)
  vault.setup(PASSWORD)
  shared = { vault, dbPath }
  return shared
}

function clear(vault: VaultServiceType): void {
  for (const chat of vault.listAiChats(1000)) vault.deleteAiChat(chat.id)
}

const MESSAGES: AiChatMessageDto[] = [
  { role: 'user', text: 'load app-01 cao, mật khẩu db là hunter2', ts: 1 },
  {
    role: 'assistant',
    ts: 2,
    steps: [{ text: 'Xem', calls: [{ id: 'c1', name: 'run_command', args: { command: 'uptime' }, result: 'load 9', outcome: 'ok' }] }]
  }
]

const suite = VaultService ? describe : describe.skip

suite('Trợ lý AI — ai_chats trong vault', () => {
  test('lưu rồi đọc lại; tiêu đề và nội dung KHÔNG nằm trần trong file DB', () => {
    const { vault, dbPath } = sharedVault()
    clear(vault)
    vault.saveAiChat({ id: 'chat-1', title: 'load app-01 cao, mật khẩu db là hunter2', hostLabels: ['app-01'], messages: MESSAGES })

    const detail = vault.getAiChat('chat-1')
    expect(detail).toMatchObject({ id: 'chat-1', title: 'load app-01 cao, mật khẩu db là hunter2', hostLabels: ['app-01'], messages: MESSAGES })
    expect(vault.listAiChats()).toEqual([
      { id: 'chat-1', title: 'load app-01 cao, mật khẩu db là hunter2', hostLabels: ['app-01'], messageCount: 2, updatedAt: detail!.updatedAt }
    ])

    // Đọc thẳng file DB như một kẻ có file mà không có master password
    const raw = new DatabaseSync!(dbPath, { readOnly: true })
    try {
      const row = raw.prepare('SELECT title_enc, data_enc FROM ai_chats WHERE id = ?').get('chat-1') as { title_enc: string; data_enc: string }
      expect(row.title_enc).not.toContain('hunter2')
      expect(row.data_enc).not.toContain('hunter2')
      expect(row.data_enc).not.toContain('load 9')
    } finally {
      raw.close()
    }
  })

  test('lưu lại cùng id = cập nhật: giữ createdAt, đổi updatedAt, đưa lên đầu danh sách', () => {
    const { vault } = sharedVault()
    clear(vault)
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1000)
    vault.saveAiChat({ id: 'a', title: 'A', hostLabels: [], messages: MESSAGES.slice(0, 1) })
    now.mockReturnValue(2000)
    vault.saveAiChat({ id: 'b', title: 'B', hostLabels: [], messages: MESSAGES.slice(0, 1) })
    expect(vault.listAiChats().map((c) => c.id)).toEqual(['b', 'a'])

    now.mockReturnValue(3000)
    vault.saveAiChat({ id: 'a', title: 'A2', hostLabels: ['app-02'], messages: MESSAGES })
    expect(vault.listAiChats().map((c) => c.id)).toEqual(['a', 'b'])
    expect(vault.getAiChat('a')).toMatchObject({ title: 'A2', hostLabels: ['app-02'], createdAt: 1000, updatedAt: 3000 })
    expect(vault.listAiChats()[0]!.messageCount).toBe(2)
  })

  test(`giữ tối đa ${50} cuộc mới nhất`, () => {
    const { vault } = sharedVault()
    clear(vault)
    const now = vi.spyOn(Date, 'now')
    for (let i = 0; i < 52; i++) {
      now.mockReturnValue(10_000 + i)
      vault.saveAiChat({ id: `c${i}`, title: `t${i}`, hostLabels: [], messages: [] })
    }
    const ids = vault.listAiChats(1000).map((c) => c.id)
    expect(ids).toHaveLength(VaultService!.AI_CHAT_CAP)
    expect(ids).not.toContain('c0')
    expect(ids).not.toContain('c1')
    expect(ids[0]).toBe('c51')
  })

  test('xoá; id lạ trả null; id rỗng bị từ chối', () => {
    const { vault } = sharedVault()
    clear(vault)
    vault.saveAiChat({ id: 'x', title: 'X', hostLabels: [], messages: [] })
    vault.deleteAiChat('x')
    expect(vault.getAiChat('x')).toBeNull()
    expect(vault.listAiChats()).toEqual([])
    expect(() => vault.saveAiChat({ id: '  ', title: 'X', hostLabels: [], messages: [] })).toThrow()
  })

  test('vault khoá → không đọc / ghi được', () => {
    const { vault } = sharedVault()
    clear(vault)
    vault.saveAiChat({ id: 'k', title: 'K', hostLabels: [], messages: [] })
    vault.lock()
    try {
      expect(() => vault.listAiChats()).toThrow()
      expect(() => vault.getAiChat('k')).toThrow()
      expect(() => vault.saveAiChat({ id: 'k2', title: 'K', hostLabels: [], messages: [] })).toThrow()
    } finally {
      expect(vault.unlock(PASSWORD)).toBe(true)
    }
    expect(vault.getAiChat('k')?.title).toBe('K')
  })
})
