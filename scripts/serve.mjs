// Minimal static server for the demo page and browser tests. Serves only /demo and /dist.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const demoRoot = join(root, 'demo') + sep
const distRoot = join(root, 'dist') + sep
const port = Number(process.env.PORT) || 4789
// HOST=0.0.0.0 lets other devices on the local network open the demo (manual tests on old browsers).
const host = process.env.HOST || '127.0.0.1'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

createServer(async (req, res) => {
  try {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
    } catch {
      res.writeHead(400)
      return res.end('Bad request')
    }
    if (pathname === '/' || pathname === '/demo') {
      res.writeHead(302, { location: '/demo/' })
      return res.end()
    }
    const relative = normalize(pathname.endsWith('/') ? pathname + 'index.html' : pathname).replace(
      /^[/\\]+/,
      '',
    )
    const target = resolve(root, relative)
    const allowed = target.startsWith(demoRoot) || target.startsWith(distRoot)
    if (!allowed) {
      res.writeHead(404)
      return res.end('Not found')
    }
    try {
      const body = await readFile(target)
      res.writeHead(200, {
        'content-type': types[extname(target)] || 'application/octet-stream',
        'cache-control': 'no-store',
      })
      res.end(body)
    } catch {
      res.writeHead(404)
      res.end('Not found')
    }
  } catch {
    if (!res.headersSent) res.writeHead(500)
    if (!res.writableEnded) res.end('Internal server error')
  }
}).listen(port, host, () => {
  console.log(`tab-leader demo: http://127.0.0.1:${port}/demo/`)
  if (host === '127.0.0.1') return
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal)
        console.log(`  on the local network: http://${net.address}:${port}/demo/`)
    }
  }
})
