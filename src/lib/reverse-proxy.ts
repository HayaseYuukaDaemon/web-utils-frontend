export function getReverseProxy() {
  try {
    return localStorage.getItem('reverse_proxy')?.trim() ?? ''
  } catch {
    // 浏览器禁止访问本地存储时仍可直连。
    return ''
  }
}

export function fetchViaProxy(
  proxy: string,
  url: string,
  headers: Record<string, string | undefined>,
  signal: AbortSignal,
) {
  return fetch(proxy, {
    method: 'POST',
    signal,
    credentials: 'omit',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, headers }),
  })
}
