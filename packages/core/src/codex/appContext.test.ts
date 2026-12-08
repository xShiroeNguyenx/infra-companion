import { describe, expect, it } from 'vitest'
import { MCP_TOKEN_ENV, mcpClientSnippets, mcpUrl } from '@infra/shared'
import {
  CODEX_APP_MCP_SERVER,
  CODEX_APP_MCP_TOKEN_ENV,
  codexAppThreadConfig,
  codexDeveloperInstructions,
  declineServerRequest,
} from './appContext'
import { MCP_TOOLS } from '../mcp/tools'

const URL = mcpUrl(47821)

describe('codexAppThreadConfig', () => {
  it('MCP server cua app chay → khai dung server, token qua bien moi truong, Codex khong tu xin duyet', () => {
    expect(codexAppThreadConfig({ kind: 'ready', url: URL })).toEqual({
      mcp_servers: {
        [CODEX_APP_MCP_SERVER]: {
          url: URL,
          bearer_token_env_var: CODEX_APP_MCP_TOKEN_ENV,
          default_tools_approval_mode: 'approve',
        },
      },
    })
  })

  it('MCP server tat → khong khai gi (khai server khong ai nghe chi ra loi noi)', () => {
    expect(codexAppThreadConfig({ kind: 'off' })).toBeUndefined()
  })

  it('cau hinh KHONG co cho nao chua token (bearer_token, http_headers…), chi co TEN bien moi truong', () => {
    const cfg = codexAppThreadConfig({ kind: 'ready', url: URL }) as { mcp_servers: Record<string, Record<string, unknown>> }
    expect(Object.keys(cfg.mcp_servers[CODEX_APP_MCP_SERVER]!).sort()).toEqual(['bearer_token_env_var', 'default_tools_approval_mode', 'url'])
  })

  it('cung ten server voi doan cau hinh Codex o trang MCP → ghi de muc user da dan, khong thanh hai server', () => {
    const snippet = mcpClientSnippets(47821, '').find((s) => s.id === 'codex')!
    expect(snippet.text).toContain(`[mcp_servers.${CODEX_APP_MCP_SERVER}]`)
  })

  it('bien token rieng, khac ten goi y cho user tu dat', () => {
    expect(CODEX_APP_MCP_TOKEN_ENV).not.toBe(MCP_TOKEN_ENV)
  })
})

describe('codexDeveloperInstructions', () => {
  const ready = codexDeveloperInstructions({ kind: 'ready', url: URL }, 'win32')
  const off = codexDeveloperInstructions({ kind: 'off' }, 'win32')

  it('noi ro host la host luu trong app, khong phai may dang chay app', () => {
    for (const text of [ready, off]) {
      expect(text).toContain('Infra Companion')
      expect(text).toMatch(/never this computer/)
      expect(text).toMatch(/Do not inspect this computer/)
      expect(text).toContain('(Windows)')
    }
  })

  it('MCP chay → chi duong toi host la tool cua app, bat dau bang list_hosts', () => {
    expect(ready).toContain(`\`${CODEX_APP_MCP_SERVER}\` MCP server`)
    expect(ready).toMatch(/Start with list_hosts/)
    expect(ready).toMatch(/waiting for approval/)
  })

  it('moi tool nhac toi deu co that tren MCP server cua app', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name))
    const mentioned = ['list_hosts', 'get_monitoring', 'list_events', 'run_command']
    for (const name of mentioned) {
      expect(ready).toContain(name)
      expect(names.has(name)).toBe(true)
    }
  })

  it('MCP tat → noi khong toi duoc host, chi cach bat, khong nhac tool khong co', () => {
    expect(off).toMatch(/cannot reach the user's servers/)
    expect(off).toMatch(/All features → MCP server/)
    expect(off).not.toContain('run_command')
    expect(off).not.toContain('list_hosts')
  })

  it('dan tra loi theo ngon ngu cua user', () => {
    expect(ready).toMatch(/Reply in the language the user writes in/)
  })

  it('ten he dieu hanh theo nen tang', () => {
    expect(codexDeveloperInstructions({ kind: 'off' }, 'darwin')).toContain('(macOS)')
    expect(codexDeveloperInstructions({ kind: 'off' }, 'linux')).toContain('(Linux)')
  })
})

describe('declineServerRequest', () => {
  it('elicitation cua MCP server can `action`, khong phai `decision`', () => {
    expect(declineServerRequest('mcpServer/elicitation/request')).toEqual({ action: 'decline' })
  })

  it('duyet lenh / patch van la `decision`', () => {
    expect(declineServerRequest('item/commandExecution/requestApproval')).toEqual({ decision: 'decline' })
    expect(declineServerRequest('item/fileChange/requestApproval')).toEqual({ decision: 'decline' })
  })
})
