<script lang="ts">
  import ApiOrder from './ApiOrder.svelte'
  import LiveOrder from './LiveOrder.svelte'
  import StoreOrder from './StoreOrder.svelte'

  const FREE_SHIPPING_CENTS = 5000
</script>

<main>
  <h1>Svelte shop</h1>
  <ApiOrder />
  <StoreOrder />
  <LiveOrder />
  <p>
    Free shipping over <span id="no-source">{FREE_SHIPPING_CENTS / 100}</span> dollars
  </p>
</main>
