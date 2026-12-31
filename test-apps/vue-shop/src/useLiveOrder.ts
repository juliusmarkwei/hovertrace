import { onMounted, onUnmounted, ref } from 'vue'
import { LIVE_ORDER_PATH, type OrderMessage } from './live.ts'

export function useLiveOrder() {
  const status = ref<string>()
  const items = ref<number>()
  let socket: WebSocket | undefined
  onMounted(() => {
    socket = new WebSocket(`ws://${location.host}${LIVE_ORDER_PATH}`)
    socket.onmessage = (event: MessageEvent<string>) => {
      const { data } = JSON.parse(event.data) as OrderMessage
      status.value = data.status
      items.value = data.items
    }
  })
  onUnmounted(() => socket?.close())
  return { status, items }
}
