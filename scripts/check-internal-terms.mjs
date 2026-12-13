#!/usr/bin/env node
// Scan the working tree and optionally the full git history for terms that must never
// appear in this public repository. The term list itself lives OUTSIDE the repository.
//
// Usage: node scripts/check-internal-terms.mjs [--history] [--strict]
// Term list: $TAB_LEADER_INTERNAL_TERMS or ~/.config/tab-leader/internal-terms.txt
//   one case-insensitive regular expression per line, `#` starts a comment;
//   prefix a line with `cs:` to make that expression case-sensitive.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const strict = process.argv.includes('--strict')
const includeHistory = process.argv.includes('--history')
const listPath =
  process.env.TAB_LEADER_INTERNAL_TERMS || join(homedir(), '.config', 'tab-leader', 'internal-terms.txt')

if (!existsSync(listPath)) {
  const msg = `[check-internal-terms] term list not found at ${listPath}; ${strict ? 'failing (--strict).' : 'skipped.'}`
  if (strict) {
    console.error(msg)
    process.exit(1)
  }
  console.warn(msg)
  process.exit(0)
}

let rawList
try {
  rawList = readFileSync(listPath, 'utf8')
} catch (error) {
  console.error(`[check-internal-terms] unable to read term list: ${error.code || error.message}`)
  process.exit(1)
}

const patterns = rawList
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => (line.startsWith('cs:') ? new RegExp(line.slice(3)) : new RegExp(line, 'i')))

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })
const hits = []

// Never log matched line contents or potentially sensitive paths verbatim in CI output.
function scan(label, text) {
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const patternIndex = patterns.findIndex((re) => re.test(line))
    if (patternIndex >= 0) {
      hits.push(`${label}:${index + 1} (pattern #${patternIndex + 1})`)
    }
  }
}

const trackedFiles = git('ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean)
for (let i = 0; i < trackedFiles.length; i++) {
  const file = trackedFiles[i]
  if (!existsSync(file)) continue
  const pathPatternIndex = patterns.findIndex((re) => re.test(file))
  const label = pathPatternIndex >= 0 ? `file#${i + 1}` : file
  if (pathPatternIndex >= 0) {
    hits.push(`${label}:0 (path pattern #${pathPatternIndex + 1})`)
  }
  scan(label, readFileSync(file, 'utf8'))
}

if (includeHistory) {
  let hasCommits = false
  try {
    git('rev-parse', '--verify', 'HEAD')
    hasCommits = true
  } catch {
    // Empty repository with no commits yet.
  }
  if (hasCommits) {
    const log = git('log', '--all', '-p', '--format=commit %H%n%B')
    scan('history', log)
  }
}

if (hits.length) {
  console.error(`[check-internal-terms] ${hits.length} hit(s):`)
  for (const hit of hits) console.error('  ' + hit)
  process.exit(1)
}
console.log(
  `[check-internal-terms] clean (${patterns.length} patterns${includeHistory ? ', history included' : ''}).`,
)
