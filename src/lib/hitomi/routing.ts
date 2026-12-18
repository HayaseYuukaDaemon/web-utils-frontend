const ggUrl = 'https://ltn.gold-usergeneratedcontent.net/gg.js'

interface Routing {
  base: string
  routes: [shard: number, host: number][]
}

// gg.js 在严格模式下给已有的全局变量 gg 赋值。只在无同源权限的沙箱内运行它。
function routingFrame() {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.srcdoc = `<!doctype html>
    <meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' ${ggUrl}">
    <script>var gg = {}</script>
    <script src="${ggUrl}?_=${Date.now()}" crossorigin="anonymous"></script>
    <script>
      onmessage = ({ source, data, ports }) => {
        if (source !== parent || !ports[0]) return
        try {
          const routes = data.map(hash => {
            const shard = Number(gg.s(hash))
            return [shard, gg.m(shard)]
          })
          ports[0].postMessage({ base: gg.b, routes })
        } catch {
          ports[0].postMessage(null)
        }
      }
    </script>`
  return frame
}

// 只接受分片数据，图片域名和文件名由主页面确定。
function imageUrls(hashes: string[], routing: Routing | null) {
  if (
    !routing ||
    typeof routing.base !== 'string' ||
    !/^\d+\/$/.test(routing.base) ||
    !Array.isArray(routing.routes) ||
    routing.routes.length !== hashes.length
  ) {
    throw new Error('Hitomi gg.js 加载失败或返回了无效数据')
  }
  return hashes.map((hash, index) => {
    const route = routing.routes[index]
    if (!Array.isArray(route)) throw new Error('Hitomi 图片分片缺失')
    const [shard, host] = route
    if (!Number.isInteger(shard) || shard < 0 || shard > 4095 || (host !== 0 && host !== 1)) {
      throw new Error('Hitomi 图片分片无效')
    }
    return `https://w${1 + host}.gold-usergeneratedcontent.net/${routing.base}${shard}/${hash}.webp`
  })
}

export async function resolveImages(hashes: string[], signal: AbortSignal): Promise<string[]> {
  signal.throwIfAborted()
  const frame = routingFrame()
  const { port1, port2 } = new MessageChannel()
  try {
    const routing = await new Promise<Routing | null>((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      port1.onmessage = (event) => {
        signal.removeEventListener('abort', abort)
        resolve(event.data)
      }
      frame.addEventListener('load', () => frame.contentWindow?.postMessage(hashes, '*', [port2]), {
        once: true,
      })
      document.body.append(frame)
    })
    return imageUrls(hashes, routing)
  } finally {
    port1.close()
    port2.close()
    frame.remove()
  }
}
