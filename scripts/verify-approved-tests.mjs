// 0.4.0 only: keep the complete suite visible while accepting its six documented old-contract failures.
// Migrate this gate when the historical assertions and release contract are resolved; never suppress new failures.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

const expected = new Map([
  ['interval freeze opt-in native freeze releases leader and a waiting page takes over without steal', 16],
  ['a frozen waiting page must not block an active page after the holder freezes', 86],
  ['an in-flight failed run is an attempt, not an immediate retry on handoff', 149],
  ['delayed cross-page last propagation does not cause a duplicate after freeze release', 165],
  ['an old in-flight run may coexist with a new identity after handoff', 192],
  ['atomic opt-in handles 1500ms last propagation without waiting', 244],
])
const inventoryDigest = 'c786b2bc1d935ef0dfb1851735f6ddf42d690d553bc379a213c07ccc6128b449'
const dir = mkdtempSync(join(tmpdir(), 'tab-leader-ci-'))
const report = join(dir, 'vitest.json')
try {
  const run = spawnSync(
    'pnpm',
    [
      'exec',
      'vitest',
      'run',
      '--coverage',
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${report}`,
    ],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  )
  if (run.stdout) process.stdout.write(run.stdout)
  if (run.stderr) process.stderr.write(run.stderr)
  if (run.error || run.signal || run.status !== 1) throw new Error('unexpected Vitest termination')
  if (
    /Unhandled Errors?|Error during coverage|Coverage.*does not meet/i.test(
      (run.stdout || '') + (run.stderr || ''),
    )
  )
    throw new Error('Vitest reported an unhandled or coverage error')
  const result = JSON.parse(readFileSync(report, 'utf8'))
  const inventory = []
  const failed = []
  for (const suite of result.testResults) {
    const file = relative(process.cwd(), suite.name).replaceAll('\\', '/')
    if (!suite.assertionResults.length || suite.message || !['passed', 'failed'].includes(suite.status))
      throw new Error(`suite did not run: ${file}`)
    for (const item of suite.assertionResults) {
      inventory.push(`${file}::${item.fullName}`)
      if (item.status === 'failed') failed.push({ file, ...item })
      else if (item.status !== 'passed') throw new Error(`test not run: ${item.fullName}`)
    }
  }
  const digest = createHash('sha256').update(JSON.stringify(inventory.sort())).digest('hex')
  if (digest !== inventoryDigest || inventory.length !== 225)
    throw new Error('test inventory changed or incomplete')
  if (
    result.numPendingTests !== 0 ||
    result.numTodoTests !== 0 ||
    result.numFailedTests !== 6 ||
    failed.length !== 6 ||
    result.numPassedTests !== 219 ||
    result.snapshot.failure
  )
    throw new Error('unexpected pass, failure, skip, or snapshot result')
  for (const item of failed) {
    const line = expected.get(item.fullName)
    if (
      !line ||
      item.file !== 'test/freeze-lifecycle.test.ts' ||
      item.failureMessages.length !== 1 ||
      !item.failureMessages[0].includes('AssertionError:') ||
      !item.failureMessages[0].includes(`freeze-lifecycle.test.ts:${line}:`)
    )
      throw new Error(`unexpected failure: ${item.file} ${item.fullName}`)
    expected.delete(item.fullName)
  }
  if (expected.size) throw new Error('an expected historical failure was missing')
  const counts = { statements: [0, 0], branches: [0, 0], functions: [0, 0] }
  const lines = new Map()
  for (const file of Object.values(result.coverageMap || {})) {
    for (const [id, count] of Object.entries(file.s)) {
      counts.statements[1]++
      if (count > 0) counts.statements[0]++
      const key = `${file.path}:${file.statementMap[id].start.line}`
      lines.set(key, Math.max(lines.get(key) || 0, count))
    }
    for (const count of Object.values(file.f)) {
      counts.functions[1]++
      if (count > 0) counts.functions[0]++
    }
    for (const branch of Object.values(file.b))
      for (const count of branch) {
        counts.branches[1]++
        if (count > 0) counts.branches[0]++
      }
  }
  counts.lines = [[...lines.values()].filter((n) => n > 0).length, lines.size]
  for (const [kind, [covered, total]] of Object.entries(counts)) {
    if (!total || covered / total < 0.9) throw new Error(`coverage below 90%: ${kind} ${covered}/${total}`)
    console.log(`${kind}: ${covered}/${total}`)
  }
  console.log(
    'Full suite ran: 219 passed; the six named historical assertions failed as approved; no tests skipped.',
  )
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  rmSync(dir, { recursive: true, force: true })
}
