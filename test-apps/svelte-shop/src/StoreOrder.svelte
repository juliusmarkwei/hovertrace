<script lang="ts">
  import { orderStore } from './store.svelte.ts'

  orderStore.load(1042)
</script>

{#if orderStore.order}
  <section>
    <h2>From the store</h2>
    <p>
      <span id="store-customer">{orderStore.customer}</span> ordered <span id="store-count">{orderStore.itemCount}</span> items,
      now <span id="store-status">{orderStore.order.status}</span>
    </p>
  </section>
{:else}
  <p>Loading the store</p>
{/if}
