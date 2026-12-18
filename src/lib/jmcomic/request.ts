import type { RequestOptions } from './types.ts'

type DomainGroup = 'api' | 'image'
const lastSuccessfulDomain: Partial<Record<DomainGroup, string>> = {}

export function orderedDomains(group: DomainGroup, domains: readonly string[]): readonly string[] {
  const preferred = lastSuccessfulDomain[group]
  return preferred && domains.indexOf(preferred) > 0
    ? [preferred, ...domains.filter((domain) => domain !== preferred)]
    : domains
}

export async function withDomains<T>(
  group: DomainGroup,
  domains: readonly string[],
  { signal, timeoutMs = 10_000 }: RequestOptions,
  attempt: (domain: string, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (!domains.length) throw new Error('JMComic 域名列表为空')
  const errors: Error[] = []
  for (const domain of orderedDomains(group, domains)) {
    signal?.throwIfAborted()
    const timeout = AbortSignal.timeout(timeoutMs)
    const current = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      const result = await attempt(domain, current)
      current.throwIfAborted()
      lastSuccessfulDomain[group] = domain
      return result
    } catch (cause) {
      // 调用方取消时立即终止，单个域名超时则继续尝试。
      signal?.throwIfAborted()
      const message = cause instanceof Error ? cause.message : String(cause)
      errors.push(new Error(`${domain}: ${message}`, { cause }))
    }
  }
  const networkFailure = errors.every(
    ({ cause }) =>
      cause instanceof TypeError ||
      (cause instanceof DOMException && cause.name === 'TimeoutError'),
  )
  const hint = networkFailure ? '，请检查网络和 Header Editor 配置' : ''
  throw new AggregateError(
    errors,
    `JMComic 所有域名均失败${hint}。最后一次错误为 ${errors.at(-1)?.message}`,
  )
}
