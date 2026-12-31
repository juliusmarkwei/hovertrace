export const LIVE_ORDER_PATH = '/api/live-order'

export interface OrderMessage {
  type: 'order'
  data: { status: string; items: number }
}
