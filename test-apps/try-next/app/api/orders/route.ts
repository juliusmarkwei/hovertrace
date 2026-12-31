import { findOrder } from '../../../lib/orders'

export async function GET() {
  return Response.json(await findOrder(1042))
}
