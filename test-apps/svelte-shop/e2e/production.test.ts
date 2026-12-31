import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')

test('a production build contains no tracing', async () => {
  execFileSync(resolve(root, 'node_modules/.bin/vite'), ['build'], { cwd: root, stdio: 'ignore' })
  const files = await readdir(resolve(root, 'dist'), { recursive: true })
  const scripts = files.filter((name) => name.endsWith('.js'))
  assert.ok(scripts.length > 0)
  for (const file of scripts) {
    assert.doesNotMatch(await readFile(resolve(root, 'dist', file), 'utf8'), /data-origin|data-untraced|hovertrace|vueOrigin|stateMember/, file)
  }
})
