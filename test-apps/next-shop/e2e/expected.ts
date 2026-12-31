export type Expected = Record<string, string[]>

const line = ['order_items.quantity', 'order_items.unit_price_cents']
const total = [...line, 'orders.shipping_cents']
const shipping = {
  '#ship-city': ['customers.city'],
  '#ship-cost': ['orders.shipping_cents'],
  '#ship-status': ['orders.status'],
}

export const MONGO_PAGES = new Set(['/mongo'])

export const pages: Record<string, Expected> = {
  '/orders/1042': {
    h1: ['orders.id'],
    '#placed': ['customers.full_name', 'orders.placed_on'],
    '#item-1 .name': ['order_items.product_name'],
    '#item-1 .quantity': ['order_items.quantity'],
    '#item-1 .money': line,
    '#item-2 .name': ['order_items.product_name'],
    '#item-2 .quantity': ['order_items.quantity'],
    '#item-2 .money': line,
    '#discount': ['orders.discount_percent'],
    '#total .money': total,
    '#ship-city': ['customers.city'],
    '#ship-cost': ['orders.shipping_cents'],
    '#ship-status': ['orders.status'],
  },
  '/': {
    '#order-count': ['count(orders)'],
    '#items-sold': ['sum(order_items.quantity)'],
    '#open-count': ['orders.status'],
    '#paid-count': ['orders.status'],
    '#open-value': [...total, 'orders.status'],
    '#order-rows': ['orders: number of rows returned'],
    '#largest': total,
    ...Object.fromEntries(
      [1042, 1043, 1044].flatMap((id) => [
        [`#row-${id} a`, ['orders.id']],
        [`#row-${id} .customer`, ['customers.city', 'customers.full_name']],
        [`#row-${id} .money`, total],
      ]),
    ),
  },
  '/limits': {
    '#async-number': total,
    '#raw-sql': ['customers.city'],
    '#transaction': ['orders.status'],
    '#batch-transaction': ['orders.status'],
    '#json-copy': ['orders.status'],
    '#state-number span': ['count(orders)'],
  },
  '/drizzle': {
    '#drizzle-total .money': total,
    '#drizzle-related': ['customers.full_name'],
    '#drizzle-joined': ['customers.full_name'],
    '#drizzle-sum': ['sum(order_items.quantity)'],
    '#drizzle-count': ['count(orders)'],
    '#drizzle-raw': ['customers.city'],
    '#drizzle-transaction': ['orders.status'],
    '#ship-city': ['customers.city'],
    '#ship-cost': ['orders.shipping_cents'],
    '#ship-status': ['orders.status'],
  },
  '/kysely': {
    '#kysely-total .money': total,
    '#kysely-joined': ['customers.full_name'],
    '#kysely-all': ['customers.full_name'],
    '#kysely-sum': ['sum(order_items.quantity)'],
    '#kysely-count': ['count(orders)'],
    '#kysely-raw': ['customers.city'],
    '#kysely-transaction': ['orders.status'],
    ...shipping,
  },
  '/pg': {
    '#pg-total .money': total,
    '#pg-customer': ['customers.full_name'],
    '#pg-count': ['raw SQL.orders'],
    '#pg-transaction': ['orders.status'],
    ...shipping,
  },
  '/mongo': {
    '#mongo-total .money': ['orders.items.quantity', 'orders.items.unitPriceCents', 'orders.shippingCents'],
    '#mongo-customer': ['customers.fullName'],
    '#mongo-status': ['orders.status'],
    '#mongo-city': ['customers.city'],
    '#mongo-count': ['count(orders)'],
    '#mongo-shipping .money': ['sum(orders.shippingCents)'],
  },
  '/live': {
    '#live-1 .name': ['order_items.product_name'],
    '#live-1 .quantity': ['order_items.quantity'],
    '#live-1 .price': [],
    '#live-1 .change': [],
    '#live-2 .name': ['order_items.product_name'],
    '#live-2 .quantity': ['order_items.quantity'],
    '#live-2 .price': [],
    '#live-2 .change': [],
    '#live-total': ['order_items.product_name', 'order_items.quantity'],
  },
}

export interface OutsideValue {
  call: string
  fields: string[]
}

const OUTSIDE = '127.0.0.1:4489'

export const outside: Record<string, OutsideValue> = {
  '#stripe-email': { call: 'Stripe · GET /v1/customers/cus_RmLx42', fields: ['customer.email'] },
  '#stripe-city': { call: 'Stripe · GET /v1/customers/cus_RmLx42', fields: ['customer.address.city'] },
  '#stripe-amount .money': { call: 'Stripe · GET /v1/payment_intents/pi_3Q7vB2', fields: ['payment_intent.amount'] },
  '#fetch-stars': { call: `${OUTSIDE} · GET /repos/7310`, fields: ['stars'] },
  '#ky-owner': { call: `${OUTSIDE} · GET /repos/7310`, fields: ['owner.login'] },
  '#ofetch-rate': { call: `${OUTSIDE} · GET /rates`, fields: ['rates.EUR'] },
  '#axios-high': { call: `${OUTSIDE} · GET /weather/lisbon`, fields: ['today.high'] },
  '#axios-carrier': { call: `${OUTSIDE} · GET /shipments`, fields: ['[0].carrier'] },
  '#supabase-1042 .status': { call: 'Supabase · GET /rest/v1/orders', fields: ['orders.status'] },
  '#supabase-1043 .customer': { call: 'Supabase · GET /rest/v1/orders', fields: ['customers.full_name'] },
}
