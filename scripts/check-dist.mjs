#!/usr/bin/env node
// Verify that every JavaScript file in dist/ parses as ES2017, check package boundaries, and print sizes.
import { parse } from 'acorn'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('..', import.meta.url))
const distDir = join(root, 'dist')

function walkFiles(dir, prefix = '') {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return walkFiles(full, rel)
    return entry.isFile() ? [rel] : []
  })
}

function collectExportTargets(node, out = []) {
  if (typeof node === 'string') {
    out.push(node)
  } else if (Array.isArray(node)) {
    for (const item of node) collectExportTargets(item, out)
  } else if (node && typeof node === 'object') {
    for (const value of Object.values(node)) collectExportTargets(value, out)
  }
  return out
}

const files = walkFiles(distDir)
let failed = false

for (const file of files.filter((f) => /\.(c?js)$/.test(f))) {
  const code = readFileSync(join(distDir, file), 'utf8')
  try {
    parse(code, { ecmaVersion: 2017, sourceType: file.endsWith('.cjs') ? 'script' : 'module' })
  } catch (error) {
    failed = true
    console.error(`[check-dist] ${file} is not valid ES2017: ${error.message}`)
  }
}

// The library runs in browsers; a Node `engines` field would only block consumers' installs
// (e.g. with engine-strict). The development Node version lives in .nvmrc instead.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (pkg.engines) {
  failed = true
  console.error('[check-dist] package.json must not declare "engines"; put the dev Node version in .nvmrc')
}

if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  failed = true
  console.error('[check-dist] package.json must have zero runtime dependencies')
}

for (const required of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) {
  if (!files.includes(required)) {
    failed = true
    console.error(`[check-dist] missing dist/${required}`)
  }
}

const declaredTargets = [pkg.main, pkg.module, pkg.types, ...collectExportTargets(pkg.exports)].filter(
  (t) => typeof t === 'string',
)
for (const target of declaredTargets) {
  const full = join(root, target)
  if (!existsSync(full) || !statSync(full).isFile() || statSync(full).size === 0) {
    failed = true
    console.error(`[check-dist] declared package target missing or empty: ${target}`)
  }
}

console.log('[check-dist] file                 raw      gzip')
for (const file of files.sort()) {
  const buf = readFileSync(join(distDir, file))
  console.log(
    `[check-dist] ${file.padEnd(20)} ${String(buf.length).padStart(6)}  ${String(gzipSync(buf).length).padStart(6)}`,
  )
}

if (failed) process.exit(1)
console.log('[check-dist] ok: all JavaScript output parses as ES2017')
