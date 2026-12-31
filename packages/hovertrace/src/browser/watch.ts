import { configuredEditor } from './editors.ts'
import { createHistory } from './history.ts'
import { createPanel } from './panel.ts'
import { resolveOrigins } from './resolve.ts'

const TRACED = '[data-origin], [data-untraced]'

function buildEditor(): string | undefined {
  try {
    return process.env.HOVERTRACE_EDITOR
  } catch {
    return undefined
  }
}

export function watch(editor?: string): () => void {
  const panel = createPanel(configuredEditor(editor ?? buildEditor(), 'HOVERTRACE_EDITOR'))
  let current: Element | null = null
  let pinned = false
  const refresh = () => current instanceof HTMLElement && !pinned && void render(current)
  const changes = new MutationObserver(refresh)
  const history = createHistory(TRACED, (target) => target === current && refresh())

  function close() {
    changes.disconnect()
    current = null
    pinned = false
    panel.hide()
  }

  async function open(target: HTMLElement) {
    if (target === current) return
    changes.disconnect()
    current = target
    changes.observe(target, { attributes: true, attributeFilter: ['data-origin', 'data-untraced'] })
    await render(target)
  }

  async function render(target: HTMLElement) {
    const { origin, untraced } = target.dataset
    if (origin === undefined) {
      if (untraced === undefined) panel.hide()
      else panel.showUntraced(target, JSON.parse(untraced), history.earlier(target))
      return
    }
    const origins = await resolveOrigins(origin).catch(() => null)
    if (current !== target || origin !== target.dataset.origin) return
    if (origins) panel.show(target, origins, history.earlier(target))
    else panel.showFailure(target)
  }

  function onPointerOver(event: PointerEvent) {
    if (pinned || !(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>(TRACED)
    if (target) void open(target)
    else if (!panel.contains(event.target)) close()
  }

  function onClick(event: MouseEvent) {
    if (!(event.target instanceof Element) || panel.contains(event.target)) return
    const target = event.target.closest<HTMLElement>(TRACED)
    if (event.altKey && target) {
      event.preventDefault()
      event.stopPropagation()
      void open(target)
      pinned = true
    } else {
      close()
    }
  }

  const onKeyDown = (event: KeyboardEvent) => event.key === 'Escape' && close()
  document.addEventListener('pointerover', onPointerOver)
  document.addEventListener('click', onClick, true)
  document.addEventListener('keydown', onKeyDown)
  return () => {
    changes.disconnect()
    history.stop()
    document.removeEventListener('pointerover', onPointerOver)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('keydown', onKeyDown)
    panel.remove()
  }
}
