import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CLIENT_FOLDERS, CLIENT_PATHS } from './client.ts'

const DIST = fileURLToPath(new URL('..', import.meta.url))

test('the copied client folders hold every file the client entries import', () => {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    for (const [, specifier] of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) visit(resolve(dirname(file), specifier!))
  }
  for (const entry of Object.values(CLIENT_PATHS)) visit(join(DIST, entry))
  const outside = [...seen].map((file) => relative(DIST, file)).filter((file) => !CLIENT_FOLDERS.includes(file.split('/')[0]!))
  assert.deepEqual(outside, [])
})
