import { useState, type ReactNode } from 'react'
import {
  LOCAL_API_ENDPOINTS,
  LOCAL_API_ERROR_CODES,
  LOCAL_API_EXAMPLE_LANGS,
  LOCAL_API_LIMITS,
  LOCAL_API_PROPOSAL_EXAMPLE,
  LOCAL_API_RESPONSE_EXAMPLES,
  LOCAL_API_SCOPES,
  LOCAL_API_TOKEN_ENV,
  localApiBaseUrl,
  localApiExamples,
  type LocalApiEndpointId,
  type LocalApiExampleLang
} from '@infra/shared'
import { useT } from '../../i18n'
import type { I18nKey } from '../../i18n/dict'
import { CopyButton } from './CopyButton'
import { ENDPOINT_DESC, ERROR_DOC, SCOPE_DESC, SCOPE_LABEL } from './localApiView'

/**
 * Tài liệu API ngay trong app. Danh sách endpoint, quyền, ví dụ và giới hạn đều đọc từ cùng nguồn
 * với server (`@infra/shared`), nên tài liệu không lệch khỏi thứ server phục vụ.
 */

const LANG_LABEL: Record<LocalApiExampleLang, string> = { curl: 'curl (bash)', powershell: 'PowerShell', node: 'Node.js' }

const FIELDS: ReadonlyArray<{ name: string; type: string; required?: boolean; desc: I18nKey }> = [
  { name: 'hostname', type: 'string', required: true, desc: 'lapi.fHostname' },
  { name: 'label', type: 'string', desc: 'lapi.fLabel' },
  { name: 'port', type: 'number', desc: 'lapi.fPort' },
  { name: 'username', type: 'string', desc: 'lapi.fUsername' },
  { name: 'protocol', type: '"ssh" | "telnet" | "vnc" | "rdp"', desc: 'lapi.fProtocol' },
  { name: 'tags', type: 'string[]', desc: 'lapi.fTags' },
  { name: 'group', type: 'string', desc: 'lapi.fGroup' }
]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-edge border-b px-4 py-4 last:border-b-0">
      <h3 className="text-content mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function Code({ text, maxH = 'max-h-72' }: { text: string; maxH?: string }) {
  const t = useT()
  return (
    <div className="ui-well border-edge-strong bg-input relative rounded-md border">
      <pre className={`text-content ${maxH} overflow-auto px-3 py-2 pr-12 font-mono text-[11px] leading-relaxed whitespace-pre`}>{text}</pre>
      <div className="absolute top-1.5 right-1.5">
        <CopyButton text={text} label={t('lapi.copy')} icon />
      </div>
    </div>
  )
}

function MethodBadge({ method }: { method: string }) {
  return (
    <span className={`inline-block w-12 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-[10px] font-bold ${method === 'GET' ? 'bg-success/15 text-success' : 'bg-accent-soft/40 text-accent'}`}>
      {method}
    </span>
  )
}

export function LocalApiDocs({ port }: { port: number }) {
  const t = useT()
  const [lang, setLang] = useState<LocalApiExampleLang>('curl')
  const [open, setOpen] = useState<LocalApiEndpointId | null>('proposalCreate')
  const base = localApiBaseUrl(port)
  const examples = localApiExamples(port)

  return (
    <div className="text-content">
      <Section title={t('lapi.docsOverview')}>
        <p className="text-muted text-xs leading-relaxed">{t('lapi.docsIntro')}</p>
        <div className="mt-2 flex items-center gap-2">
          <code className="ui-well border-edge bg-input text-content min-w-0 flex-1 truncate rounded-md border px-2 py-1.5 font-mono text-[11px]">{base}</code>
          <CopyButton text={base} label={t('lapi.copy')} icon />
        </div>
      </Section>

      <Section title={t('lapi.docsAuthTitle')}>
        <p className="text-muted mb-2 text-xs leading-relaxed">{t('lapi.docsAuth', { env: LOCAL_API_TOKEN_ENV })}</p>
        <Code text={'Authorization: Bearer icapi_…'} />
        <div className="mt-3 grid gap-1.5 @3xl:grid-cols-2">
          {LOCAL_API_SCOPES.map((scope) => (
            <div key={scope} className="border-edge rounded-md border px-3 py-2">
              <div className="flex items-center gap-2">
                <code className="text-accent font-mono text-[11px]">{scope}</code>
                <span className="text-content text-xs font-medium">{t(SCOPE_LABEL[scope])}</span>
              </div>
              <div className="text-muted mt-0.5 text-[11px] leading-snug">{t(SCOPE_DESC[scope])}</div>
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('lapi.docsEndpoints')}>
        <div className="border-edge overflow-hidden rounded-lg border">
          {LOCAL_API_ENDPOINTS.map((endpoint) => {
            const expanded = open === endpoint.id
            return (
              <div key={endpoint.id} className="border-edge/70 border-b last:border-b-0">
                <button type="button" className="hover:bg-hover/60 flex w-full items-center gap-2 px-3 py-2 text-left" onClick={() => setOpen(expanded ? null : endpoint.id)} aria-expanded={expanded}>
                  <MethodBadge method={endpoint.method} />
                  <code className="text-content min-w-0 font-mono text-xs">{endpoint.path}</code>
                  <span className="text-muted hidden min-w-0 flex-1 truncate text-[11px] @3xl:block">{t(ENDPOINT_DESC[endpoint.id])}</span>
                  <code className="text-subtle ml-auto shrink-0 font-mono text-[10px]">{endpoint.scope ?? t('lapi.docsScopeNone')}</code>
                  <span className="text-subtle shrink-0 text-[10px]">{expanded ? '▾' : '▸'}</span>
                </button>
                {expanded && (
                  <div className="bg-panel/40 flex flex-col gap-2 px-3 pt-1 pb-3">
                    <p className="text-muted text-xs leading-relaxed">{t(ENDPOINT_DESC[endpoint.id])}</p>
                    {endpoint.id === 'events' && <p className="text-muted text-[11px]">{t('lapi.docsEventsQuery', { max: LOCAL_API_LIMITS.eventsMax })}</p>}
                    {endpoint.id === 'proposalCreate' && (
                      <>
                        <div className="text-muted text-[11px] font-medium">{t('lapi.docsRequestBody')}</div>
                        <Code text={JSON.stringify(LOCAL_API_PROPOSAL_EXAMPLE, null, 2)} />
                      </>
                    )}
                    <div className="text-muted text-[11px] font-medium">{t('lapi.docsExample')}</div>
                    <Code text={JSON.stringify(LOCAL_API_RESPONSE_EXAMPLES[endpoint.id], null, 2)} maxH="max-h-56" />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Section>

      <Section title={t('lapi.docsProposalTitle')}>
        <ul className="text-muted mb-3 list-disc space-y-1 pl-5 text-xs leading-relaxed">
          <li>{t('lapi.docsProposal1')}</li>
          <li>{t('lapi.docsProposal2')}</li>
          <li>{t('lapi.docsProposal3')}</li>
          <li>{t('lapi.docsProposal4')}</li>
        </ul>
        <div className="border-edge overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-xs">
            <thead className="bg-panel text-muted text-[11px]">
              <tr>
                <th className="px-3 py-1.5 font-medium">{t('lapi.docsField')}</th>
                <th className="px-3 py-1.5 font-medium">{t('lapi.docsType')}</th>
                <th className="px-3 py-1.5 font-medium">{t('lapi.docsDesc')}</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((field) => (
                <tr key={field.name} className="border-edge/70 border-t align-top">
                  <td className="px-3 py-1.5 font-mono text-[11px] whitespace-nowrap">
                    {field.name}
                    {field.required && <span className="text-danger ml-0.5">*</span>}
                  </td>
                  <td className="text-subtle px-3 py-1.5 font-mono text-[11px]">{field.type}</td>
                  <td className="text-muted px-3 py-1.5 leading-snug">{t(field.desc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('lapi.docsExamplesTitle')}>
        <div className="mb-2 flex flex-wrap gap-1">
          {LOCAL_API_EXAMPLE_LANGS.map((id) => (
            <button key={id} type="button" aria-pressed={lang === id} onClick={() => setLang(id)} className="ui-pill px-2.5 py-1 text-[11px]">
              {LANG_LABEL[id]}
            </button>
          ))}
        </div>
        <Code text={examples[lang]} maxH="max-h-[28rem]" />
        <p className="text-subtle mt-2 text-[11px] leading-relaxed">{t('lapi.docsTokenSafety', { env: LOCAL_API_TOKEN_ENV })}</p>
      </Section>

      <Section title={t('lapi.docsErrorsTitle')}>
        <p className="text-muted mb-2 text-xs">{t('lapi.docsErrorShape')}</p>
        <Code text={JSON.stringify({ error: { code: 'forbidden_scope', message: 'This token does not have the "monitor.read" permission', required: 'monitor.read' } }, null, 2)} maxH="max-h-40" />
        <div className="border-edge mt-3 overflow-x-auto rounded-lg border">
          <table className="w-full text-left text-xs">
            <tbody>
              {LOCAL_API_ERROR_CODES.map((code) => (
                <tr key={code} className="border-edge/70 border-t align-top first:border-t-0">
                  <td className="text-subtle w-12 px-3 py-1.5 font-mono text-[11px]">{ERROR_DOC[code].status}</td>
                  <td className="px-3 py-1.5 font-mono text-[11px] whitespace-nowrap">{code}</td>
                  <td className="text-muted px-3 py-1.5 leading-snug">{t(ERROR_DOC[code].desc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={t('lapi.docsLimitsTitle')}>
        <p className="text-muted text-xs leading-relaxed">
          {t('lapi.docsLimits', { rate: LOCAL_API_LIMITS.ratePerMinute, rows: LOCAL_API_LIMITS.maxRows, pending: LOCAL_API_LIMITS.maxPendingPerToken })}
        </p>
      </Section>
    </div>
  )
}
