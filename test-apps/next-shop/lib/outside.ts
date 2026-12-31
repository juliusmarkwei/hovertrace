import axios from 'axios'
import { createClient } from '@supabase/supabase-js'
import Stripe from 'stripe'
import { OUTSIDE_URL } from './outside-url'

export { OUTSIDE_URL }

const { hostname, port, protocol } = new URL(OUTSIDE_URL)

export const stripe = new Stripe('sk_test_local', {
  host: hostname,
  port: Number(port),
  protocol: protocol === 'https:' ? 'https' : 'http',
  maxNetworkRetries: 0,
})

export const supabase = createClient(OUTSIDE_URL, 'sb_publishable_local', { auth: { persistSession: false } })

export const weather = axios.create({ baseURL: `${OUTSIDE_URL}/weather` })
