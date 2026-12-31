import { fetchOrder, type Order } from './order.ts'

export function createOrderStore() {
  let order = $state<Order | null>(null)
  let customer = $state('')
  const itemCount = $derived(order?.items.reduce((count, item) => count + item.quantity, 0) ?? 0)

  return {
    get order() {
      return order
    },
    get customer() {
      return customer
    },
    get itemCount() {
      return itemCount
    },
    async load(id: number) {
      order = await fetchOrder(id)
      customer = order.customer
    },
  }
}

export const orderStore = createOrderStore()
