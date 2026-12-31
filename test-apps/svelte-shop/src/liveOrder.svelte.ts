import { LIVE_ORDER_PATH, type OrderMessage } from './live.ts'

export function liveOrder() {
  let status = $state<string>()
  let items = $state<number>()
  $effect(() => {
    const socket = new WebSocket(`ws://${location.host}${LIVE_ORDER_PATH}`)
    socket.onmessage = (event: MessageEvent<string>) => {
      const { data } = JSON.parse(event.data) as OrderMessage
      status = data.status
      items = data.items
    }
    return () => socket.close()
  })
  return {
    get status() {
      return status
    },
    get items() {
      return items
    },
  }
}
