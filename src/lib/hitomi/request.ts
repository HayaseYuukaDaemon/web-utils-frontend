import { fetchViaProxy, getReverseProxy } from '../reverse-proxy.ts'

export function createHitomiFetch(onFallback?: () => void) {
  let useProxy = false

  return async (url: string, signal: AbortSignal, range?: string) => {
    const proxy = getReverseProxy()
    if (!useProxy || !proxy) {
      try {
        return await fetch(url, {
          signal,
          credentials: 'omit',
          headers: range ? { Range: range } : undefined,
        })
      } catch (cause) {
        signal.throwIfAborted()
        // 浏览器将 CORS 拦截和部分网络错误都报告为 TypeError。同一批请求只提示一次。
        if (!(cause instanceof TypeError) || !proxy) throw cause
        if (!useProxy) {
          useProxy = true
          onFallback?.()
        }
      }
    }
    return fetchViaProxy(proxy, url, { Referer: 'https://hitomi.la/', Range: range }, signal)
  }
}
