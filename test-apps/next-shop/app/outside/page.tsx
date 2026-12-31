import axios from 'axios'
import ky from 'ky'
import { ofetch } from 'ofetch'
import { Money } from '@/components/Money'
import { OUTSIDE_URL, stripe, supabase, weather } from '@/lib/outside'

export const dynamic = 'force-dynamic'

interface Repo {
  name: string
  stars: number
  owner: { login: string }
}

interface Order {
  id: number
  status: string
  customer: { full_name: string } | null
}

async function readOrders(): Promise<Order[]> {
  const { data } = await supabase.from('orders').select('id, status, total_cents, customer:customers(id, full_name)').order('id')
  return (data ?? []) as unknown as Order[]
}

export default async function OutsidePage() {
  const customer = await stripe.customers.retrieve('cus_RmLx42')
  const payment = await stripe.paymentIntents.retrieve('pi_3Q7vB2')
  const orders = await readOrders()
  const repo: Repo = await (await fetch(`${OUTSIDE_URL}/repos/7310?access_token=local`)).json()
  const owner = await ky.get(`${OUTSIDE_URL}/repos/7310`).json<Repo>()
  const rates = await ofetch<{ rates: { EUR: number } }>(`${OUTSIDE_URL}/rates`)
  const { data: forecast } = await weather.get<{ today: { high: number } }>('/lisbon')
  const { data: shipments } = await axios.get<{ carrier: string; eta_days: number }[]>(`${OUTSIDE_URL}/shipments`)
  const email = 'deleted' in customer ? '' : customer.email
  const city = 'deleted' in customer ? '' : customer.address?.city

  return (
    <main>
      <h1>Outside APIs</h1>
      <div className="split">
        <dl className="card rows">
          <dt>Stripe customer</dt>
          <dd id="stripe-email">{email}</dd>
          <dt>Billing city</dt>
          <dd id="stripe-city">{city}</dd>
          <dt>Last payment</dt>
          <dd id="stripe-amount">
            <Money cents={payment.amount} />
          </dd>
          <dt>Repository stars</dt>
          <dd id="fetch-stars">{repo.stars}</dd>
          <dt>Repository owner</dt>
          <dd id="ky-owner">{owner.owner.login}</dd>
          <dt>Euro rate</dt>
          <dd id="ofetch-rate">{rates.rates.EUR}</dd>
          <dt>High today</dt>
          <dd id="axios-high">{forecast.today.high}</dd>
          <dt>Carrier</dt>
          <dd id="axios-carrier">{shipments[0]?.carrier}</dd>
        </dl>
        <dl className="card rows">
          {orders.map((order) => (
            <div key={order.id} id={`supabase-${order.id}`}>
              <dt className="customer">{order.customer?.full_name}</dt>
              <dd className="status">{order.status}</dd>
            </div>
          ))}
        </dl>
      </div>
    </main>
  )
}
