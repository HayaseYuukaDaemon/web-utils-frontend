const proxy = 'https://reverse.speedtest.hayaseyuuka.date/'

export function createHitomiFetch(onFallback?: () => void) {
  let useProxy = false

  return async (url: string, signal: AbortSignal, range?: string) => {
    if (!useProxy) {
      try {
        return await fetch(url, {
          signal,
          credentials: 'omit',
          headers: range ? { Range: range } : undefined,
        })
      } catch (cause) {
        signal.throwIfAborted()
        // 浏览器将 CORS 拦截和部分网络错误都报告为 TypeError。同一批请求只提示一次。
        if (!(cause instanceof TypeError)) throw cause
        if (!useProxy) {
          useProxy = true
          onFallback?.()
        }
      }
    }
    return fetch(proxy, {
      method: 'POST',
      signal,
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, headers: { Referer: 'https://hitomi.la/', Range: range } }),
    })
  }
}
