import { relations } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { integer, pgTable, text } from 'drizzle-orm/pg-core'

export const customers = pgTable('customers', {
  id: integer().primaryKey(),
  fullName: text('full_name').notNull(),
  city: text().notNull(),
})

export const orders = pgTable('orders', {
  id: integer().primaryKey(),
  customerId: integer('customer_id').notNull(),
  status: text().notNull(),
})

export const orderItems = pgTable('order_items', {
  id: integer().primaryKey(),
  orderId: integer('order_id').notNull(),
  productName: text('product_name').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  quantity: integer().notNull(),
})

const orderRelations = relations(orders, ({ one, many }) => ({
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
  items: many(orderItems),
}))

const itemRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
}))

export const db = drizzle(process.env.DATABASE_URL ?? 'postgresql://shop@127.0.0.1:54329/shop', {
  schema: { customers, orders, orderItems, orderRelations, itemRelations },
})
