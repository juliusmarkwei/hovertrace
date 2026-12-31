import assert from 'node:assert/strict'
import test from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'
import { box, track, type DatabaseRead, type Read } from '../tracing/reads.ts'
import * as runtime from '../tracing/runtime.ts'
import { load } from '../tracing/store.ts'
import { instrument } from './index.ts'

const SVELTE: string = 'svelte/internal/client'
const svelte: unknown = await import(SVELTE)

function row<T extends Record<string, unknown>>(table: string, value: T): T {
  return track(value, (column): DatabaseRead[] => [
    { kind: 'database', table, column, operation: null, rowId: String(value.id), value: String(value[column]), code: [] },
  ])
}

function compileModule(source: string, file: string, modules: Record<string, unknown>): Record<string, (...args: never[]) => unknown> {
  const { outputText } = ts.transpileModule(instrument(source, file, '/app'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('exports', 'require', outputText)(exports, (name: string) => modules[name] ?? runtime)
  return exports
}

const names = (reads: Read[]) => reads.map((read) => (read.kind === 'database' ? `${read.table}.${read.column}` : read.kind)).sort()
const readsOf = (evaluate: () => unknown) => names(box(evaluate, undefined).reads)

class FakeElement {
  nodeType = 1
  childNodes: unknown[] = []
  attributes = new Map<string, string>()
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
}

const shownReads = (element: FakeElement) => names((load(element.attributes.get('data-origin') ?? '') as Read[] | undefined) ?? [])

const vueSource = `
import { computed, ref, createElementVNode as _createElementVNode, toDisplayString as _toDisplayString } from 'vue'
export function main(order: any) {
  const status = ref('')
  const quantity = ref(order.quantity)
  const total = computed(() => order.price * quantity.value)
  status.value = order.status
  return { status, quantity, total }
}
export function render($setup: any) {
  return [
    _createElementVNode('span', null, _toDisplayString($setup.status.value), 1),
    _createElementVNode('b', null, 'Total ' + _toDisplayString($setup.total.value)),
    _createElementVNode('i', null, _toDisplayString(2 + 2), 0),
    _createElementVNode('s', null, _toDisplayString($setup.status.value), -1),
  ]
}
export const Child = {
  setup(__props: any) {
    return () => __props.name
  },
}
`

test('follows Vue refs, computed values, props and template text', () => {
  const order = row('orders', { id: 1, status: 'paid', quantity: 2, price: 5, name: 'Lamp' })
  const parentProps = row('order_items', { id: 3, name: 'Lamp' })
  const modules = {
    vue: {
      ...vue,
      withDirectives: (node: { dirs?: unknown }, dirs: unknown) => Object.assign(node, { dirs }),
      getCurrentInstance: () => ({ vnode: { props: parentProps } }),
    },
  }
  const { main, render, Child } = compileModule(vueSource, '/app/src/Order.vue', modules) as unknown as {
    main: (order: unknown) => { status: vue.Ref<string>; quantity: vue.Ref<number>; total: vue.Ref<number> }
    render: (setup: unknown) => { patchFlag: number; dirs?: [[{ mounted(element: unknown, binding: { value: unknown }): void }, unknown]] }[]
    Child: { setup(props: unknown): () => unknown }
  }
  const state = main(order)
  assert.ok(vue.isRef(state.status) && vue.isRef(state.quantity))
  assert.deepEqual(readsOf(() => state.status.value), ['orders.status'])
  assert.deepEqual(readsOf(() => state.quantity.value), ['orders.quantity'])
  assert.deepEqual(readsOf(() => state.total.value), ['orders.price', 'orders.quantity'])
  assert.equal(state.total.value, 10)

  state.quantity.value = 3
  assert.deepEqual(readsOf(() => state.quantity.value), [])
  assert.deepEqual(readsOf(() => state.total.value), ['orders.price'])
  assert.equal(state.total.value, 15)

  const [span, bold, literal, cached] = render(state)
  assert.equal(span!.patchFlag, 1)
  assert.equal(bold!.patchFlag, 512)
  assert.equal(literal!.patchFlag, 512)
  assert.ok(!cached!.dirs)
  const shown = [span, bold, literal].map((node) => {
    const element = new FakeElement()
    const [[directive, value]] = node!.dirs!
    directive.mounted(element, { value })
    return element
  })
  assert.deepEqual(shownReads(shown[0]!), ['orders.status'])
  assert.deepEqual(shownReads(shown[1]!), ['orders.price'])
  assert.match(shown[2]!.attributes.get('data-untraced')!, /"label":"src\/Order\.vue:\d+"/)

  assert.deepEqual(readsOf(Child.setup({ name: 'Lamp' })), ['order_items.name'])
  assert.deepEqual(readsOf(Child.setup({ name: 'Desk' })), [])
})

const svelteSource = `
import * as $ from 'svelte/internal/client'
export function main(row: any, node: any) {
  let order = $.state($.proxy(row))
  let count = $.state(0)
  let total = $.derived(() => $.get(order).price * $.get(count))
  $.set(count, $.get(order).quantity)
  $.set_text(node, $.get(order)?.status)
  return {
    name: () => $.get(order).name,
    count: () => $.get(count),
    total: () => $.get(total),
    rename: () => ($.get(order).name = 'Desk'),
    bump: () => $.set(count, 9),
  }
}
`

test('follows Svelte $state proxies, signals, deriveds and text', () => {
  const order = row('orders', { id: 1, name: 'Lamp', status: 'paid', quantity: 2, price: 5 })
  const element = new FakeElement()
  const text = { nodeType: 3, nodeValue: '', parentElement: element }
  element.childNodes = [text]
  const { main } = compileModule(svelteSource, '/app/src/Order.svelte', { 'svelte/internal/client': svelte })
  const state = main!(order as never, text as never) as Record<string, () => unknown>
  assert.equal(text.nodeValue, 'paid')
  assert.deepEqual(shownReads(element), ['orders.status'])
  assert.deepEqual(readsOf(state.name!), ['orders.name'])
  assert.deepEqual(readsOf(state.count!), ['orders.quantity'])
  assert.deepEqual(readsOf(state.total!), ['orders.price', 'orders.quantity'])
  assert.equal(state.total!(), 10)

  state.rename!()
  assert.equal(state.name!(), 'Desk')
  assert.deepEqual(readsOf(state.name!), [])
  state.bump!()
  assert.deepEqual(readsOf(state.count!), [])
  assert.deepEqual(readsOf(state.total!), ['orders.price'])
})

test('keeps Svelte template effects and their values computed ahead', () => {
  const code = instrument(
    `import * as $ from 'svelte/internal/client'
export function main(text, order) {
  $.template_effect(($0) => {
    $.set_text(text, $0)
  }, [() => format($.get(order).total)])
}`,
    '/app/src/Total.svelte',
    '/app',
  )
  assert.match(code, /const _ahead = _inspect\.svelteDep\(/)
  assert.match(code, /_inspect\.svelteText\(\$\.set_text, [^\n]*, _ahead\)/)
  assert.match(code, /_inspect\.svelteInit\(\$\)/)
})
