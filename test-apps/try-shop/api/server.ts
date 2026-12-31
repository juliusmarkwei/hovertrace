import { eq } from 'drizzle-orm'
import express from 'express'
import { db, orders } from './db.ts'

const PORT = Number(process.env.API_PORT ?? 4471)
const app = express()

app.get('/api/orders/:id', async (request, response) => {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, Number(request.params.id)), with: { customer: true, items: true } })
  if (!order) {
    response.status(404).json({ error: 'Order not found' })
    return
  }
  let subtotalCents = 0
  for (const item of order.items) subtotalCents += item.unitPriceCents * item.quantity
  response.json({ status: order.status, customer: order.customer.fullName, subtotalCents })
})

app.listen(PORT, '127.0.0.1', () => console.log(`API on http://127.0.0.1:${PORT}`))
