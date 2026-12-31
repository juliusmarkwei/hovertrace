import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { editPanelEntry } from './panel.ts'
import { planSetup } from './project.ts'

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'hovertrace-panel-'))
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
  return root
}

const vueMain = `import { createApp } from 'vue'
import App from './App.vue'

createApp(App).use(router).mount('#app')
`

const svelteMain = `import { mount } from 'svelte'
import App from './App.svelte'

const app = mount(App, { target: document.getElementById('app')! })

export default app
`

const config = (plugin: string, from: string) => `import ${plugin} from '${from}'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [${plugin}()],
})
`

const html = '<div id="app"></div>\n<script type="module" src="/src/main.ts"></script>\n'

test('mounts the panel after a Vue or Svelte app mounts', () => {
  assert.equal(
    editPanelEntry(vueMain, 'src/main.ts'),
    `import { mountPanel } from 'hovertrace/panel'\n${vueMain.replace("mount('#app')\n", "mount('#app')\nmountPanel()\n")}`,
  )
  assert.equal(
    editPanelEntry(svelteMain, 'src/main.ts'),
    `import { mountPanel } from 'hovertrace/panel'\n${svelteMain.replace('! })\n', '! })\nmountPanel()\n')}`,
  )
  assert.match(editPanelEntry('import App from "./App.svelte";\nnew App({ target: document.body });\n', 'src/main.js')!, /new App\(\{ target: document\.body \}\);\nmountPanel\(\);\n$/)
  assert.match(editPanelEntry('const app = createApp(App)\nawait app.mount("#app")\n', 'src/main.ts')!, /^import \{ mountPanel \} from "hovertrace\/panel"\n/)
  assert.equal(editPanelEntry('import "./style.css"\n', 'src/main.ts'), null)
})

test('plans a Vue setup, and nothing the second time', () => {
  const files = {
    'package.json': JSON.stringify({ dependencies: { vue: '^3.5.0', pinia: '^3' }, devDependencies: { vite: '^8.0.0', '@vitejs/plugin-vue': '^6' } }),
    'tsconfig.json': '{}',
    'vite.config.ts': config('vue', '@vitejs/plugin-vue'),
    'index.html': html,
    'src/main.ts': vueMain,
  }
  const plan = planSetup(project(files))
  assert.deepEqual(plan.changes.map(({ file }) => file), ['vite.config.ts', 'src/main.ts'])
  assert.match(plan.changes[0]!.content, /plugins: \[hovertrace\(\), vue\(\)\]/)
  assert.match(plan.changes[1]!.content, /mountPanel\(\)\n$/)
  assert.deepEqual(plan.manual, [])
  assert.ok(plan.notes.some((note) => note.includes('Vue refs, computed values and Pinia setup stores')))
  const changed = Object.fromEntries(plan.changes.map(({ file, content }) => [file, content]))
  assert.deepEqual(planSetup(project({ ...files, ...changed })).changes, [])
})

test('plans a Svelte setup and leaves SvelteKit layouts to the developer', () => {
  const files = {
    'package.json': JSON.stringify({ devDependencies: { svelte: '^5', vite: '^8.0.0', '@sveltejs/vite-plugin-svelte': '^7' } }),
    'vite.config.ts': config('svelte', '@sveltejs/vite-plugin-svelte').replace('import svelte from', 'import { svelte } from').replace("'@sveltejs/vite-plugin-svelte'", "'@sveltejs/vite-plugin-svelte'"),
    'index.html': html,
    'src/main.ts': svelteMain,
  }
  const plan = planSetup(project(files))
  assert.deepEqual(plan.changes.map(({ file }) => file), ['vite.config.ts', 'src/main.ts'])
  assert.ok(plan.notes.includes('This app has no tsconfig.json. Only values in .ts and .svelte files are followed so far.'))
  assert.ok(plan.notes.some((note) => note.includes('$state, $derived and props')))

  const kit = planSetup(project({
    'package.json': JSON.stringify({ devDependencies: { svelte: '^5', vite: '^8.0.0', '@sveltejs/kit': '^2' } }),
    'vite.config.ts': "import { sveltekit } from '@sveltejs/kit/vite'\nexport default { plugins: [sveltekit()] }\n",
  }))
  assert.deepEqual(kit.manual, ['src/routes/+layout.svelte: call mountPanel() from "hovertrace/panel" in onMount.'])
})
