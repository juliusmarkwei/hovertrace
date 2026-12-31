import { eq } from 'drizzle-orm'
import { db, orders } from './db'

export async function findOrder(id: number) {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, id), with: { customer: true, items: true } })
  if (!order) return undefined
  let subtotalCents = 0
  for (const item of order.items) subtotalCents += item.unitPriceCents * item.quantity
  return { status: order.status, customer: order.customer.fullName, subtotalCents }
}
