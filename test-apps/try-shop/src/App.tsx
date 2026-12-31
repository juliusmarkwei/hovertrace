import { useEffect, useState } from 'react'

interface Order {
  status: string
  customer: string
  subtotalCents: number
}

export function App() {
  const [order, setOrder] = useState<Order>()
  useEffect(() => {
    fetch('/api/orders/1042')
      .then((response) => response.json() as Promise<Order>)
      .then(setOrder)
  }, [])
  if (!order) return <p>Loading…</p>
  const subtotal = `$${(order.subtotalCents / 100).toFixed(2)}`
  return (
    <main>
      <h1>Order 1042</h1>
      <p id="customer">{order.customer}</p>
      <p id="status">{order.status}</p>
      <p id="subtotal">{subtotal}</p>
    </main>
  )
}
