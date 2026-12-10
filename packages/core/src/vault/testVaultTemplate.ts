import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { VaultService as VaultServiceType } from './VaultService'

/**
 * Chỉ dùng trong test: phát vault đã mở, mỗi cái một file riêng, mà chỉ tốn **một** lần argon2id.
 *
 * Vì sao cần: `vault.setup()` là argon2id 19 MiB pure-JS, khoảng 1 giây mỗi lần. Test tạo một vault
 * mới cho từng ca (để các ca không dính dữ liệu của nhau) thì một file gọi nó hàng chục lần. Trên
 * máy CI Windows chậm, cả file vượt mốc 30 giây và job phát hành đỏ (đã dính ở v0.9.5).
 *
 * Cách làm: dựng một vault mẫu một lần, giữ lại DEK của nó, rồi mỗi lần `make()` chép file mẫu sang
 * thư mục mới và mở bằng `unlockWithDek` (không có KDF). Mỗi ca vẫn có file riêng nên vẫn cách ly
 * như trước; tham số KDF giữ nguyên. Các vault cùng một mẫu thì **cùng DEK**: test nào cần hai máy
 * có DEK khác nhau (xuất ở máy này, nhập ở máy kia) thì dùng hai mẫu khác nhau.
 */
export function vaultTemplate(
  VaultService: typeof VaultServiceType,
  label: string
): { make(name?: string): VaultServiceType; dispose(): void; readonly password: string } {
  /** Master password của mẫu — cho ca cố ý khoá rồi mở lại bằng mật khẩu (một lần argon2id là chủ đích). */
  const password = `master-${label}-12345678`
  const dirs: string[] = []
  const open: VaultServiceType[] = []
  let template: { path: string; dek: Buffer } | null = null

  const newDir = (name: string): string => {
    const dir = mkdtempSync(join(tmpdir(), `infra-${label}-${name}-`))
    dirs.push(dir)
    return dir
  }

  const ensureTemplate = (): { path: string; dek: Buffer } => {
    if (template) return template
    const path = join(newDir('template'), 'vault.db')
    const vault = new VaultService(path)
    vault.setup(password)
    // Sao ra TRƯỚC khi đóng: `close()` khoá vault, và khoá thì xoá DEK trong bộ nhớ
    const dek = Buffer.from(vault.currentDek())
    vault.close() // đóng kết nối cuối → SQLite gộp WAL vào file chính
    template = { path, dek }
    return template
  }

  return {
    password,
    make(name = 'case') {
      const t = ensureTemplate()
      const path = join(newDir(name), 'vault.db')
      copyFileSync(t.path, path)
      if (existsSync(`${t.path}-wal`)) copyFileSync(`${t.path}-wal`, `${path}-wal`)
      const vault = new VaultService(path)
      if (!vault.unlockWithDek(t.dek)) throw new Error(`vault template ${label}: DEK did not open the copy`)
      open.push(vault)
      return vault
    },
    dispose() {
      for (const v of open) v.close() // SQLite còn mở thì rmSync dính EPERM trên Windows
      for (const d of dirs) rmSync(d, { recursive: true, force: true })
    }
  }
}
