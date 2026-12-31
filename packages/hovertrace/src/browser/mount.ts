let stop: (() => void) | undefined
let mounted = false

export function mountPanel(): () => void {
  if (process.env.NODE_ENV !== 'development' || typeof document === 'undefined' || mounted) return () => {}
  mounted = true
  let active = true
  void import('./watch.ts').then(({ watch }) => {
    if (active) stop = watch()
  })
  return () => {
    active = false
    mounted = false
    stop?.()
    stop = undefined
  }
}
