import { StoredTotal } from '@/components/StoredTotal'
import { orderTotal } from '@/lib/pricing'
import { prisma } from '@/lib/prisma'

const RETURNS_WINDOW = '30 days'

async function getTotal(id: number): Promise<number> {
  const order = await prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true } })
  return orderTotal(order)
}

export default async function LimitsPage() {
  const total = await getTotal(1042)
  const [raw] = await prisma.$queryRaw<{ city: string }[]>`SELECT city FROM customers WHERE id = 7`
  const order = await prisma.order.findUniqueOrThrow({ where: { id: 1042 } })
  const paidStatus = await prisma.$transaction(async (tx) => {
    const paid = await tx.order.findUniqueOrThrow({ where: { id: 1042 } })
    return paid.status
  })
  const [batchOrder] = await prisma.$transaction([prisma.order.findUniqueOrThrow({ where: { id: 1042 } })])
  const copy = JSON.parse(JSON.stringify(order)) as typeof order

  return (
    <main>
      <h1>Harder cases</h1>
      <dl className="card rows">
        <dt>Number returned by an async function</dt>
        <dd id="async-number">{total}</dd>
        <dt>Raw SQL</dt>
        <dd id="raw-sql">{raw?.city}</dd>
        <dt>Read in a transaction</dt>
        <dd id="transaction">{paidStatus}</dd>
        <dt>Read in a batch transaction</dt>
        <dd id="batch-transaction">{batchOrder.status}</dd>
        <dt>Copied through JSON</dt>
        <dd id="json-copy">{copy.status}</dd>
        <dt>Number kept in React state</dt>
        <dd id="state-number">
          <StoredTotal />
        </dd>
        <dt>Written in the code</dt>
        <dd id="no-source">{RETURNS_WINDOW}</dd>
      </dl>
    </main>
  )
}
