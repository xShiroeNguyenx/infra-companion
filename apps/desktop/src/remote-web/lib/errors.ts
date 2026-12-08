import { RemoteCallError } from './client'
import { errorText } from './i18n'

export type Notify = (text: string, kind?: 'info' | 'error') => void

export function errorCode(error: unknown): string {
  return error instanceof RemoteCallError ? error.code : 'failed'
}

/** Lỗi từ `client.call` → câu nói được nguyên nhân cho người dùng. */
export function callErrorText(error: unknown): string {
  return errorText(errorCode(error))
}
