/**
 * Giao thức MCP phía server — phần THUẦN: nhận một message JSON-RPC đã parse + vài header, trả
 * mã HTTP và body. Không đụng socket, nên test được từng nhánh mà không cần mở cổng.
 *
 * Phục vụ CẢ HAI thế hệ giao thức, vì không biết client của người dùng đang ở đời nào:
 *  · **cũ** (2024-11-05 … 2025-11-25): client mở đầu bằng `initialize`, rồi `tools/list`, `tools/call`;
 *  · **mới** (2026-07-28): không có bắt tay — mỗi request tự mang phiên bản trong `params._meta`,
 *    và client hỏi năng lực qua `server/discover`.
 * Client chọn đời bằng cách nó mở lời; server chỉ trả lời đúng kiểu đó.
 */

export const MCP_LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
export const MCP_MODERN_VERSIONS = ['2026-07-28'] as const

const META_VERSION = 'io.modelcontextprotocol/protocolVersion'
const META_CLIENT = 'io.modelcontextprotocol/clientInfo'
const META_SERVER = 'io.modelcontextprotocol/serverInfo'

/** Mã lỗi JSON-RPC dùng ở đây. -3202x là của bản giao thức mới. */
const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022
} as const

export interface McpToolDef {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

export interface McpToolResult {
  text: string
  isError?: boolean
}

export interface McpServerDeps {
  serverInfo: { name: string; title?: string; version: string }
  instructions: string
  tools: readonly McpToolDef[]
  /** Chỉ được gọi với `name` có trong `tools`. Ném lỗi → trả về client như một tool lỗi. */
  callTool(name: string, args: Record<string, unknown>, ctx: { client: string }): Promise<McpToolResult>
}

export interface McpRequestContext {
  /** Giá trị các header `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` (nếu client gửi). */
  protocolVersion?: string
  method?: string
  name?: string
  /** Tên client đã biết từ trước (phiên `initialize`, hoặc User-Agent) — dùng khi message không tự khai. */
  client?: string
}

export interface McpReply {
  status: number
  /** `undefined` = không có body (202 cho notification). */
  body?: unknown
  /** Có khi request là `initialize`: tên client tự khai, để tầng HTTP nhớ theo phiên. */
  initializedClient?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function failure(status: number, id: unknown, code: number, message: string, data?: unknown): McpReply {
  return {
    status,
    body: { jsonrpc: '2.0', id: id ?? null, error: data === undefined ? { code, message } : { code, message, data } }
  }
}

function clientName(info: unknown): string | undefined {
  if (!isRecord(info) || typeof info.name !== 'string' || !info.name.trim()) return undefined
  const version = typeof info.version === 'string' && info.version ? ` ${info.version}` : ''
  // Tên do client tự khai, sẽ hiện trong hộp duyệt lệnh → cắt ngắn, bỏ ký tự điều khiển
  return `${info.name}${version}`.replaceAll(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80)
}

function toolPayload(tool: McpToolDef): Record<string, unknown> {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.annotations ? { annotations: tool.annotations } : {})
  }
}

/** Xử lý MỘT message JSON-RPC. Không bao giờ ném. */
export async function handleMcpMessage(message: unknown, ctx: McpRequestContext, deps: McpServerDeps): Promise<McpReply> {
  if (Array.isArray(message)) return failure(400, null, ERR.invalidRequest, 'Batch requests are not supported')
  if (!isRecord(message) || message.jsonrpc !== '2.0') return failure(400, null, ERR.invalidRequest, 'Not a JSON-RPC 2.0 message')

  // Response của client (không có method) và notification (không có id): nhận, không trả lời
  if (typeof message.method !== 'string') return { status: 202 }
  const method = message.method
  const id = message.id
  if (id === undefined || id === null) return { status: 202 }
  if (typeof id !== 'string' && typeof id !== 'number') return failure(400, null, ERR.invalidRequest, 'Invalid request id')

  const params = isRecord(message.params) ? message.params : {}
  const meta = isRecord(params._meta) ? params._meta : {}
  const metaVersion = typeof meta[META_VERSION] === 'string' ? (meta[META_VERSION] as string) : undefined
  const modern = metaVersion !== undefined || method === 'server/discover'

  if (modern) {
    const version = metaVersion ?? ctx.protocolVersion
    if (version !== undefined && !(MCP_MODERN_VERSIONS as readonly string[]).includes(version)) {
      return failure(400, id, ERR.unsupportedVersion, `Unsupported protocol version: ${version}`, {
        supported: [...MCP_MODERN_VERSIONS],
        requested: version
      })
    }
    // Header có mặt thì PHẢI khớp body (proxy định tuyến theo header, server làm theo body —
    // lệch nhau là chỗ để lách kiểm soát). Header vắng thì bỏ qua: không phải client nào cũng gửi.
    if (ctx.protocolVersion !== undefined && metaVersion !== undefined && ctx.protocolVersion !== metaVersion) {
      return failure(400, id, ERR.headerMismatch, 'MCP-Protocol-Version header does not match the request body')
    }
    if (ctx.method !== undefined && ctx.method !== method) {
      return failure(400, id, ERR.headerMismatch, 'Mcp-Method header does not match the request body')
    }
    if (method === 'tools/call' && ctx.name !== undefined && ctx.name !== params.name) {
      return failure(400, id, ERR.headerMismatch, 'Mcp-Name header does not match the request body')
    }
  } else if (ctx.protocolVersion !== undefined && !(MCP_LEGACY_VERSIONS as readonly string[]).includes(ctx.protocolVersion)) {
    return failure(400, id, ERR.invalidRequest, `Unsupported MCP-Protocol-Version: ${ctx.protocolVersion}`)
  }

  const ok = (result: Record<string, unknown>, extra?: Partial<McpReply>): McpReply => ({
    status: 200,
    body: { jsonrpc: '2.0', id, result: modern ? { resultType: 'complete', ...result } : result },
    ...extra
  })

  switch (method) {
    case 'server/discover':
      return ok({
        supportedVersions: [...MCP_MODERN_VERSIONS],
        capabilities: { tools: {} },
        instructions: deps.instructions,
        ttlMs: 300_000,
        cacheScope: 'private',
        _meta: { [META_SERVER]: deps.serverInfo }
      })

    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      // Phiên bản lạ → đề nghị bản mới nhất mình hiểu; client quyết có đi tiếp hay không
      const protocolVersion = (MCP_LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_LEGACY_VERSIONS[0]
      return ok(
        {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: deps.serverInfo,
          instructions: deps.instructions
        },
        { initializedClient: clientName(params.clientInfo) ?? 'unknown client' }
      )
    }

    case 'ping':
      return ok({})

    case 'tools/list':
      return ok({
        tools: deps.tools.map(toolPayload),
        ...(modern ? { ttlMs: 300_000, cacheScope: 'private' } : {})
      })

    case 'tools/call': {
      const name = params.name
      if (typeof name !== 'string' || !deps.tools.some((tool) => tool.name === name)) {
        return failure(200, id, ERR.invalidParams, `Unknown tool: ${typeof name === 'string' ? name.slice(0, 80) : ''}`)
      }
      if (params.arguments !== undefined && !isRecord(params.arguments)) {
        return failure(200, id, ERR.invalidParams, 'Tool arguments must be an object')
      }
      const client = clientName(meta[META_CLIENT]) ?? ctx.client ?? 'unknown client'
      let result: McpToolResult
      try {
        result = await deps.callTool(name, (params.arguments as Record<string, unknown> | undefined) ?? {}, { client })
      } catch (error) {
        // Lỗi khi CHẠY tool là kết quả của tool (isError), không phải lỗi giao thức — AI đọc được và tự sửa
        result = { text: `Tool failed: ${error instanceof Error ? error.message : String(error)}`, isError: true }
      }
      return ok({ content: [{ type: 'text', text: result.text }], isError: result.isError === true })
    }

    default:
      return failure(modern ? 404 : 200, id, ERR.methodNotFound, `Method not found: ${method.slice(0, 80)}`)
  }
}

/** Body cho lỗi parse JSON — tầng HTTP dùng khi chưa có message nào để đưa vào `handleMcpMessage`. */
export function mcpParseError(): McpReply {
  return failure(400, null, ERR.parse, 'Parse error: request body is not valid JSON')
}
