import { DEFAULT_EDITOR, EDITORS, editorUrl, isEditor, type Editor } from './editors.ts'
import type { CodeLocation } from '../tracing/reads.ts'
import type { Origins } from './resolve.ts'
import { codeList, databaseList, earlierList, element, messageList, serviceList, type Earlier } from './sections.ts'

const EDITOR_KEY = 'hovertrace:editor'

const STYLE = `
.hovertrace { position: fixed; z-index: 2147483647; width: min(27rem, calc(100vw - 20px)); max-height: calc(100vh - 20px); overflow: auto; padding: 4px 20px; color: #e8eeea; background: #18211d; border-radius: 8px; box-shadow: 0 12px 32px rgb(24 33 29 / .25); font: 14px/1.5 system-ui, sans-serif; text-align: left; }
.hovertrace[hidden], .hovertrace footer[hidden] { display: none; }
.hovertrace section { margin: 0; padding: 14px 0; }
.hovertrace section + section, .hovertrace footer { border-top: 1px solid #35423b; }
.hovertrace h2 { margin: 0 0 4px; color: #a3b3aa; font: 500 13px/1.5 system-ui, sans-serif; }
.hovertrace code, .hovertrace pre { font: 12px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.hovertrace pre { margin: 2px 0 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
.hovertrace code, .hovertrace a { color: #7fdcb8; }
.hovertrace p { margin: 2px 0 6px; }
.hovertrace p.hovertrace-service { margin: 0 0 2px; font-weight: 500; }
.hovertrace ul { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 2px 0 8px; padding: 0; list-style: none; }
.hovertrace ul.hovertrace-earlier { flex-direction: column; gap: 0; }
.hovertrace small { margin-left: 6px; color: #a3b3aa; }
.hovertrace details { margin: 0 0 8px; }
.hovertrace summary { cursor: pointer; color: #a3b3aa; font-size: 12px; }
.hovertrace details pre { padding: 6px 8px; background: #222d28; border-radius: 4px; }
.hovertrace footer { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 8px 0 10px; color: #a3b3aa; font-size: 12px; }
.hovertrace select { padding: 1px 4px; color: #e8eeea; background: #222d28; border: 1px solid #35423b; border-radius: 4px; font: inherit; }
[data-hovertraced] { background: #dcf1e8 !important; box-shadow: 0 0 0 3px #dcf1e8 !important; border-radius: 2px; }`

function storedEditor(): Editor | undefined {
  try {
    const value = localStorage.getItem(EDITOR_KEY)
    return isEditor(value) ? value : undefined
  } catch {
    return undefined
  }
}

function editorPicker(initial: Editor, onChange: (editor: Editor) => void) {
  const select = element('select', ...Object.entries(EDITORS).map(([value, label]) => {
    const option = element('option', label)
    option.value = value
    return option
  }))
  select.value = initial
  select.setAttribute('aria-label', 'Editor for code links')
  select.addEventListener('change', () => {
    if (!isEditor(select.value)) return
    try {
      localStorage.setItem(EDITOR_KEY, select.value)
    } catch {}
    onChange(select.value)
  })
  return select
}

export function createPanel(configured?: Editor) {
  let editor = storedEditor() ?? configured ?? DEFAULT_EDITOR
  const style = element('style', STYLE)
  const content = element('div')
  const footer = element('footer', 'Open code in', editorPicker(editor, (chosen) => ((editor = chosen), updateLinks())))
  const panel = element('aside', content, footer)
  panel.className = 'hovertrace'
  panel.hidden = true
  document.head.append(style)
  document.body.append(panel)
  let marked: HTMLElement | null = null
  content.addEventListener('toggle', () => marked && place(marked), true)

  function updateLinks() {
    for (const link of content.querySelectorAll<HTMLAnchorElement>('a[data-file]')) {
      link.href = editorUrl(editor, link.dataset.file!, Number(link.dataset.line))
    }
  }

  function hide() {
    marked?.removeAttribute('data-hovertraced')
    marked = null
    panel.hidden = true
  }

  function place(target: HTMLElement) {
    const gap = 10
    const box = target.getBoundingClientRect()
    const fitsRight = box.right + panel.offsetWidth + gap * 2 <= innerWidth
    const fitsLeft = box.left - panel.offsetWidth - gap * 2 >= 0
    const beside = fitsRight || fitsLeft
    const left = fitsRight
      ? box.right + gap
      : fitsLeft
        ? box.left - panel.offsetWidth - gap
        : Math.min(box.left, innerWidth - panel.offsetWidth - gap)
    const below = box.bottom + gap + panel.offsetHeight <= innerHeight
    const top = beside ? box.top - gap : below ? box.bottom + gap : box.top - panel.offsetHeight - gap
    panel.style.left = `${Math.max(gap, left)}px`
    panel.style.top = `${Math.max(gap, Math.min(top, innerHeight - panel.offsetHeight - gap))}px`
  }

  function display(target: HTMLElement, steps: [string, Node[]][]) {
    const open = new Set([...content.querySelectorAll<HTMLDetailsElement>('details[open] pre')].map((pre) => pre.textContent))
    const reopen = target === marked
    hide()
    marked = target
    target.setAttribute('data-hovertraced', '')
    content.replaceChildren(
      ...steps.filter(([, nodes]) => nodes.length > 0).map(([title, nodes]) => element('section', element('h2', title), ...nodes)),
    )
    if (reopen) for (const details of content.querySelectorAll('details')) details.open = open.has(details.querySelector('pre')!.textContent)
    updateLinks()
    footer.hidden = !content.querySelector('a[data-file]')
    panel.hidden = false
    place(target)
  }

  function show(target: HTMLElement, { messages, responses, code, database, services }: Origins, earlier: Earlier[] = []) {
    const sources = Map.groupBy(responses, ({ source }) => source)
    display(target, [
      ['Live message', messageList(messages)],
      ['Earlier', earlierList(earlier)],
      ['Arrived through', [...sources].map(([source, items]) =>
        element('div', element('code', source), element('pre', items.map(({ path }) => path).join('\n'))),
      )],
      ['Outside API', serviceList(services)],
      ['Code', codeList(code)],
      ['Database', databaseList(database)],
    ])
  }

  function showUntraced(target: HTMLElement, location: CodeLocation, earlier: Earlier[] = []) {
    const gaps = element('a', 'Known gaps')
    gaps.href = 'https://github.com/juliusmarkwei/hovertrace#known-gaps'
    gaps.target = '_blank'
    gaps.rel = 'noreferrer'
    display(target, [
      ['No source found', [
        element('p', 'Hovertrace follows Prisma, Drizzle, Kysely, pg and Mongoose queries, live messages, and JSON from outside APIs, Stripe, Supabase and Firestore. Values from another database, and values written in your code, have no source to show yet.'),
        element('p', gaps),
      ]],
      ['Earlier', earlierList(earlier)],
      ['Code', codeList([location])],
    ])
  }

  function showFailure(target: HTMLElement) {
    display(target, [
      ['Trace not loaded', [
        element('p', 'Reload the page to trace this value again.'),
        element('p', 'If that does not help, check that your sign-in lets ', element('code', '/api/hovertrace/*'), ' through.'),
      ]],
    ])
  }

  return { show, showUntraced, showFailure, hide, contains: (node: Node) => panel.contains(node), remove: () => (panel.remove(), style.remove()) }
}
