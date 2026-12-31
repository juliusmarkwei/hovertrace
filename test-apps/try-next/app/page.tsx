import { ApiStatus } from '../components/ApiStatus'
import { findOrder } from '../lib/orders'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const order = await findOrder(1042)
  if (!order) return <p>Order not found</p>
  return (
    <main>
      <h1>Order 1042</h1>
      <p id="customer">{order.customer}</p>
      <p id="subtotal">{`$${(order.subtotalCents / 100).toFixed(2)}`}</p>
      <ApiStatus />
    </main>
  )
}
