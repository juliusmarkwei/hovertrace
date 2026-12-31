<script lang="ts">
  import { liveOrder } from './liveOrder.svelte.ts'

  const live = liveOrder()
</script>

<p>
  Order 1042 live: <span id="live-order-status">{live.status ?? 'Waiting'}</span> with
  <span id="live-order-items">{live.items ?? 'Waiting'}</span> items
</p>
