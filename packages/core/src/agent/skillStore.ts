import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  SKILL_CAP,
  SKILL_PROPOSAL_CAP,
  SKILL_VERSION_CAP,
  isSkillCategory,
  type AgentSkillDetailDto,
  type AgentSkillDto,
  type AgentSkillOrigin,
  type AgentSkillProposalDto,
  type AgentSkillStatus,
  type AgentSkillVersionDto,
  type SkillDraft,
  type SkillFinding
} from '@infra/shared'
import { decryptField, encryptField } from '../vault/crypto'

/**
 * Kho kỹ năng AI trong vault (bảng của v28). Tên / mô tả / thân skill mã hoá bằng DEK; cột thường
 * chỉ có số và cờ.
 *
 * Kho chỉ giữ BẤT BIẾN của dữ liệu: tên không trùng, trần số lượng, không ghi đè phiên bản người
 * khác vừa lưu, AI không đề xuất sửa skill bị khoá. Kiểm tra nội dung (bí mật, lệnh, hình thức) là việc của
 * `scanSkillDraft` ở tầng gọi — kho không biết bộ phân loại lệnh.
 *
 * Lỗi ném ra có mã `AGENT_SKILL_<MÃ>` trong message: lỗi đi qua IPC mất lớp, còn chữ thì không,
 * renderer đọc mã đó để nói bằng ngôn ngữ của user.
 */

export type AgentSkillErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'NAME_TAKEN' | 'CAP' | 'LOCKED' | 'INVALID'

export class AgentSkillError extends Error {
  constructor(readonly code: AgentSkillErrorCode) {
    super(`AGENT_SKILL_${code}`)
    this.name = 'AgentSkillError'
  }
}

interface SkillRow {
  id: string
  data_enc: string
  version: number
  status: string
  pinned: number
  locked: number
  origin: string
  use_count: number
  last_used_at: number | null
  created_at: number
  updated_at: number
}

const SKILL_COLS = 'id, data_enc, version, status, pinned, locked, origin, use_count, last_used_at, created_at, updated_at'

const asOrigin = (v: unknown): AgentSkillOrigin => (v === 'agent' ? 'agent' : 'user')
const asStatus = (v: unknown): AgentSkillStatus => (v === 'archived' ? 'archived' : 'active')

function parseDraft(raw: string | null): SkillDraft | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    if (typeof o.name !== 'string' || typeof o.description !== 'string' || typeof o.body !== 'string') return null
    return { name: o.name, description: o.description, category: isSkillCategory(o.category) ? o.category : 'other', body: o.body }
  } catch {
    return null
  }
}

const draftJson = (d: SkillDraft, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ name: d.name, description: d.description, category: d.category, body: d.body, ...extra })

export interface SaveSkillInput {
  id?: string
  draft: SkillDraft
  origin: AgentSkillOrigin
  note?: string | null
  expectedVersion?: number
  now?: number
}

export class AgentSkillStore {
  constructor(
    private readonly db: () => DatabaseSync,
    private readonly dek: () => Buffer
  ) {}

  private toDetail(row: SkillRow, dek: Buffer): AgentSkillDetailDto | null {
    const draft = parseDraft(decryptField(dek, row.data_enc))
    if (!draft) return null
    return {
      id: row.id,
      ...draft,
      version: row.version,
      status: asStatus(row.status),
      pinned: row.pinned === 1,
      locked: row.locked === 1,
      origin: asOrigin(row.origin),
      useCount: row.use_count,
      lastUsedAt: row.last_used_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }
  }

  private rows(): SkillRow[] {
    return this.db().prepare(`SELECT ${SKILL_COLS} FROM agent_skills ORDER BY updated_at DESC`).all() as unknown as SkillRow[]
  }

  /** Mọi skill kèm thân (≤ 200 — giải mã hết vẫn rẻ, và kiểm tên trùng cần đọc tên). */
  listDetails(): AgentSkillDetailDto[] {
    const dek = this.dek()
    return this.rows()
      .map((r) => this.toDetail(r, dek))
      .filter((s): s is AgentSkillDetailDto => s !== null)
  }

  list(): AgentSkillDto[] {
    return this.listDetails().map(({ body: _body, ...rest }) => rest)
  }

  get(id: string): AgentSkillDetailDto | null {
    const row = this.db().prepare(`SELECT ${SKILL_COLS} FROM agent_skills WHERE id = ?`).get(id) as SkillRow | undefined
    return row ? this.toDetail(row, this.dek()) : null
  }

  findByName(name: string): AgentSkillDetailDto | null {
    const key = name.trim().toLowerCase()
    return this.listDetails().find((s) => s.name.toLowerCase() === key) ?? null
  }

  /** Tạo hoặc sửa (mỗi lần lưu = một phiên bản mới; giữ tối đa `SKILL_VERSION_CAP` bản gần nhất). */
  save(input: SaveSkillInput): AgentSkillDetailDto {
    const db = this.db()
    const dek = this.dek()
    const now = input.now ?? Date.now()
    const taken = this.findByName(input.draft.name)
    const note = input.note?.trim().slice(0, 200) || null

    db.exec('BEGIN')
    try {
      let id: string
      let version: number
      if (input.id) {
        const current = this.get(input.id)
        if (!current) throw new AgentSkillError('NOT_FOUND')
        if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) throw new AgentSkillError('CONFLICT')
        if (taken && taken.id !== current.id) throw new AgentSkillError('NAME_TAKEN')
        id = current.id
        version = current.version + 1
        db.prepare('UPDATE agent_skills SET data_enc = ?, version = ?, origin = ?, updated_at = ? WHERE id = ?').run(
          encryptField(dek, draftJson(input.draft)),
          version,
          input.origin,
          now,
          id
        )
      } else {
        if (taken) throw new AgentSkillError('NAME_TAKEN')
        const n = (db.prepare('SELECT COUNT(*) AS n FROM agent_skills').get() as { n: number }).n
        if (n >= SKILL_CAP) throw new AgentSkillError('CAP')
        id = randomUUID()
        version = 1
        db.prepare(
          `INSERT INTO agent_skills (id, data_enc, version, status, pinned, locked, origin, use_count, last_used_at, created_at, updated_at)
           VALUES (?, ?, 1, 'active', 0, 0, ?, 0, NULL, ?, ?)`
        ).run(id, encryptField(dek, draftJson(input.draft)), input.origin, now, now)
      }
      db.prepare('INSERT INTO agent_skill_versions (skill_id, version, data_enc, origin, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        version,
        encryptField(dek, draftJson(input.draft, { note })),
        input.origin,
        now
      )
      db.prepare('DELETE FROM agent_skill_versions WHERE skill_id = ? AND version <= ?').run(id, version - SKILL_VERSION_CAP)
      db.exec('COMMIT')
      return this.get(id)!
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  setFlags(id: string, flags: { pinned?: boolean; locked?: boolean; status?: AgentSkillStatus }, now = Date.now()): AgentSkillDto {
    const current = this.get(id)
    if (!current) throw new AgentSkillError('NOT_FOUND')
    const pinned = flags.pinned ?? current.pinned
    const locked = flags.locked ?? current.locked
    const status = flags.status ? asStatus(flags.status) : current.status
    this.db()
      .prepare('UPDATE agent_skills SET pinned = ?, locked = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(pinned ? 1 : 0, locked ? 1 : 0, status, now, id)
    const { body: _body, ...rest } = this.get(id)!
    return rest
  }

  /** User xoá: mất cả lịch sử phiên bản (CASCADE). AI không bao giờ gọi đường này. */
  delete(id: string): void {
    this.db().prepare('DELETE FROM agent_skills WHERE id = ?').run(id)
  }

  versions(id: string): AgentSkillVersionDto[] {
    const dek = this.dek()
    const rows = this.db()
      .prepare('SELECT version, data_enc, origin, created_at FROM agent_skill_versions WHERE skill_id = ? ORDER BY version DESC')
      .all(id) as Array<{ version: number; data_enc: string; origin: string; created_at: number }>
    const out: AgentSkillVersionDto[] = []
    for (const r of rows) {
      const raw = decryptField(dek, r.data_enc)
      const draft = parseDraft(raw)
      if (!draft) continue
      let note: string | null = null
      try {
        const n = (JSON.parse(raw!) as { note?: unknown }).note
        note = typeof n === 'string' ? n : null
      } catch {
        note = null
      }
      out.push({ ...draft, version: r.version, origin: asOrigin(r.origin), note, createdAt: r.created_at })
    }
    return out
  }

  /** Lấy lại nội dung một phiên bản cũ thành phiên bản MỚI — không viết lại lịch sử. */
  restore(id: string, version: number, now = Date.now()): AgentSkillDetailDto {
    const old = this.versions(id).find((v) => v.version === version)
    if (!old) throw new AgentSkillError('NOT_FOUND')
    const { version: _v, origin: _o, note: _n, createdAt: _c, ...draft } = old
    return this.save({ id, draft, origin: 'user', note: `restore v${version}`, now })
  }

  /** Trợ lý vừa nạp skill này để trả lời. */
  recordUse(id: string, now = Date.now()): void {
    this.db().prepare('UPDATE agent_skills SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').run(now, id)
  }

  // ── Đề xuất của AI ──────────────────────────────────────────────────────────

  proposals(): AgentSkillProposalDto[] {
    const dek = this.dek()
    const rows = this.db()
      .prepare('SELECT id, skill_id, base_version, data_enc, created_at FROM agent_skill_proposals ORDER BY created_at DESC')
      .all() as Array<{ id: string; skill_id: string | null; base_version: number | null; data_enc: string; created_at: number }>
    const out: AgentSkillProposalDto[] = []
    for (const r of rows) {
      const raw = decryptField(dek, r.data_enc)
      if (!raw) continue
      try {
        const o = JSON.parse(raw) as Record<string, unknown>
        const draft = parseDraft(JSON.stringify(o.draft ?? null))
        if (!draft) continue
        out.push({
          id: r.id,
          kind: o.kind === 'update' ? 'update' : 'create',
          skillId: r.skill_id,
          baseVersion: r.base_version,
          draft,
          reason: typeof o.reason === 'string' ? o.reason : '',
          chatId: typeof o.chatId === 'string' ? o.chatId : null,
          source: typeof o.source === 'string' ? o.source : null,
          createdAt: r.created_at,
          findings: Array.isArray(o.findings) ? (o.findings as SkillFinding[]) : []
        })
      } catch {
        /* bản ghi hỏng: bỏ qua, không làm sập danh sách */
      }
    }
    return out
  }

  getProposal(id: string): AgentSkillProposalDto | null {
    return this.proposals().find((p) => p.id === id) ?? null
  }

  /**
   * Thêm đề xuất. Đề xuất cũ cho CÙNG skill (sửa) hoặc cùng tên (tạo mới) bị thay — hàng chờ không
   * dồn năm bản nháp của một thứ. Giữ tối đa `SKILL_PROPOSAL_CAP` đề xuất mới nhất.
   */
  addProposal(input: Omit<AgentSkillProposalDto, 'id' | 'createdAt'> & { now?: number }): AgentSkillProposalDto {
    const db = this.db()
    const dek = this.dek()
    const now = input.now ?? Date.now()
    // Khoá = AI không được đề xuất sửa. Runner đã chặn trước; đây là lớp chặn cuối
    if (input.kind === 'update') {
      const target = input.skillId ? this.get(input.skillId) : null
      if (!target) throw new AgentSkillError('NOT_FOUND')
      if (target.locked) throw new AgentSkillError('LOCKED')
    }
    const id = randomUUID()
    const name = input.draft.name.toLowerCase()
    const same = this.proposals().filter((p) =>
      input.kind === 'update' ? p.kind === 'update' && p.skillId === input.skillId : p.kind === 'create' && p.draft.name.toLowerCase() === name
    )
    db.exec('BEGIN')
    try {
      for (const p of same) db.prepare('DELETE FROM agent_skill_proposals WHERE id = ?').run(p.id)
      db.prepare('INSERT INTO agent_skill_proposals (id, skill_id, base_version, data_enc, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        input.skillId,
        input.baseVersion,
        encryptField(
          dek,
          JSON.stringify({
            kind: input.kind,
            draft: input.draft,
            reason: input.reason.slice(0, 1000),
            chatId: input.chatId,
            source: input.source ?? null,
            findings: input.findings
          })
        ),
        now
      )
      db.prepare(
        `DELETE FROM agent_skill_proposals WHERE id NOT IN (
           SELECT id FROM agent_skill_proposals ORDER BY created_at DESC LIMIT ${SKILL_PROPOSAL_CAP})`
      ).run()
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    return this.getProposal(id)!
  }

  deleteProposal(id: string): void {
    this.db().prepare('DELETE FROM agent_skill_proposals WHERE id = ?').run(id)
  }

  /**
   * User chấp nhận đề xuất (có thể kèm bản họ sửa lại). Sửa skill: skill phải còn và chưa đổi kể từ
   * lúc AI đọc — đổi rồi thì báo CONFLICT thay vì ghi đè thay đổi của người khác. Có `edited` = user
   * đã tự gộp tay (form có cảnh báo skill đã đổi), nên không chặn nữa. Skill bị khoá vẫn chấp nhận
   * được: khoá chặn AI ĐỀ XUẤT, còn đây là user tự quyết.
   */
  acceptProposal(id: string, edited?: SkillDraft, now = Date.now()): AgentSkillDetailDto {
    const p = this.getProposal(id)
    if (!p) throw new AgentSkillError('NOT_FOUND')
    const draft = edited ?? p.draft
    let saved: AgentSkillDetailDto
    if (p.kind === 'update') {
      if (!p.skillId || !this.get(p.skillId)) throw new AgentSkillError('NOT_FOUND')
      saved = this.save({
        id: p.skillId,
        draft,
        origin: 'agent',
        note: p.reason,
        expectedVersion: edited ? undefined : (p.baseVersion ?? undefined),
        now
      })
    } else {
      saved = this.save({ draft, origin: 'agent', note: p.reason, now })
    }
    this.deleteProposal(id)
    return saved
  }
}
