export const customer = {
  id: 'cus_RmLx42',
  object: 'customer',
  email: 'maya.lin@example.com',
  name: 'Maya Lin',
  address: { city: 'Lisbon', country: 'PT' },
  balance: -1250,
  metadata: {},
}

export const paymentIntent = {
  id: 'pi_3Q7vB2',
  object: 'payment_intent',
  amount: 6480,
  currency: 'usd',
  status: 'succeeded',
  client_secret: 'pi_3Q7vB2_secret_9mZ',
  customer: 'cus_RmLx42',
}

export const orders = [
  { id: 1042, status: 'paid', total_cents: 6480, customer: { id: 7, full_name: 'Maya Lin' } },
  { id: 1043, status: 'open', total_cents: 2190, customer: { id: 8, full_name: 'Sam Roe' } },
]

export const repo = { id: 7310, name: 'hovertrace', stars: 412, owner: { id: 31, login: 'deskside' } }

export const forecast = { city: 'Lisbon', today: { high: 24, low: 15 }, updated: '2026-12-31T09:00:00Z' }

export const rates = { base: 'USD', rates: { EUR: 0.92, GBP: 0.79 } }

export const shipments = [{ id: 'shp_1', carrier: 'DHL', eta_days: 3 }]
