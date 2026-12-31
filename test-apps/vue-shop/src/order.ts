export interface Item {
  id: number
  name: string
  quantity: number
  unitPriceCents: number
}

export interface Order {
  status: string
  customer: string
  city: string
  items: Item[]
}

export async function fetchOrder(id: number): Promise<Order> {
  const response = await fetch(`/api/orders/${id}`)
  return response.json()
}

export const formatMoney = (cents: number) => `$${(cents / 100).toFixed(2)}`
