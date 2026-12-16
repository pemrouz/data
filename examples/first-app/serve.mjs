// A small file server for this folder, so the page can load its modules.
// It serves only files inside this folder, on this computer only.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const port = Number(process.env.PORT) || 5173
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
}

createServer(async (req, res) => {
  let path
  try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname) } catch { path = null }
  const file = path === null ? null : normalize(join(root, path === '/' ? 'index.html' : path))
  if (file === null || !file.startsWith(root)) return res.writeHead(403).end('not here')
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body)
  } catch {
    res.writeHead(404).end('not found')
  }
}).on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Set PORT to another one.` : e.message)
  process.exit(1)
}).listen(port, '127.0.0.1', () => {
  console.log(`The app is at http://127.0.0.1:${port} (Ctrl-C stops it)`)
})
