import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { VERSION } from '../../version.ts'
import { doctor, type DoctorResult } from './index.ts'

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hovertrace-doctor-panel-'))
  const installed = { 'node_modules/hovertrace/package.json': JSON.stringify({ version: VERSION }), 'node_modules/vite/package.json': '{"version":"8.4.6"}' }
  for (const [file, content] of Object.entries({ ...files, ...installed })) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const problems = (result: DoctorResult) => result.checks.filter(({ mark }) => mark === 'problem').map(({ text }) => text)
const oks = (result: DoctorResult) => result.checks.filter(({ mark }) => mark === 'ok').map(({ text }) => text)

const app = (plugins: string, main: string, framework: Record<string, string>) => ({
  'package.json': JSON.stringify({ scripts: { dev: 'vite' }, dependencies: { hovertrace: VERSION, vite: '^8.0.0', ...framework } }),
  'tsconfig.json': '{}',
  'vite.config.ts': `import vue from '@vitejs/plugin-vue'\nimport { svelte } from '@sveltejs/vite-plugin-svelte'\nimport { hovertrace } from 'hovertrace/vite'\nexport default { plugins: [${plugins}] }\n`,
  'index.html': '<script type="module" src="/src/main.ts"></script>\n',
  'src/main.ts': main,
})

const mounted = "import { mountPanel } from 'hovertrace/panel'\ncreateApp(App).mount('#app')\nmountPanel()\n"

test('passes a Vue or Svelte setup that mounts the panel', async () => {
  const vue = await doctor(project(app('hovertrace(), vue()', mounted, { vue: '^3.5.0', '@vitejs/plugin-vue': '^6' })))
  assert.deepEqual(problems(vue), [])
  assert.ok(oks(vue).includes('mountPanel() is called in src/main.ts.'))
  const svelte = await doctor(project({ ...app('hovertrace(), svelte()', "mount(App, { target })\n", { svelte: '^5', '@sveltejs/vite-plugin-svelte': '^7' }), 'src/lib/panel.ts': mounted }))
  assert.deepEqual(problems(svelte), [])
  assert.ok(oks(svelte).includes('mountPanel() is called in src/lib/panel.ts.'))
})

test('explains a missing panel and a late plugin in a Vue app', async () => {
  const result = await doctor(project(app('vue(), hovertrace()', "createApp(App).mount('#app')\n", { vue: '^3.5.0', '@vitejs/plugin-vue': '^6' })))
  assert.deepEqual(problems(result), ['In vite.config.ts, hovertrace() comes after vue().', 'src/main.ts does not call mountPanel().'])
})
