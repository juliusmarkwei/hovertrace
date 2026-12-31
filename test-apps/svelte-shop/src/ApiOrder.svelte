<script lang="ts">
  import OrderLine from './OrderLine.svelte'
  import { fetchOrder, formatMoney, type Order } from './order.ts'

  let order = $state<Order | null>(null)
  let status = $state('')
  let quantity = $state(1)
  let totalCents = $derived.by(() => {
    let cents = 0
    for (const item of order?.items ?? []) cents += item.unitPriceCents * item.quantity
    return cents
  })

  async function load() {
    order = await fetchOrder(1042)
    status = order.status
  }
  load()
</script>

{#if order}
  <section>
    <h2>Order 1042</h2>
    <p>
      Status <span id="api-status">{order.status}</span>, for <span id="api-customer">{order.customer}</span>
      in <span id="api-city" title={order.city}>{order.city}</span>
    </p>
    <p>Copied status <span id="local-status">{status}</span></p>
    <p>Total <span id="api-total">{formatMoney(totalCents)}</span></p>
    <ul>
      {#each order.items as item (item.id)}
        <OrderLine name={item.name} quantity={item.quantity} />
      {/each}
    </ul>
    <p>
      Quantity <span id="local-quantity">{quantity}</span>
      <button id="more" onclick={() => quantity++}>More</button>
    </p>
  </section>
{:else}
  <p>Loading the order</p>
{/if}
