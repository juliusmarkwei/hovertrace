<script setup lang="ts">
import { useLiveOrder } from './useLiveOrder.ts'

const { status, items } = useLiveOrder()
</script>

<template>
  <p>
    Order 1042 live: <span id="live-order-status">{{ status ?? 'Waiting' }}</span> with
    <span id="live-order-items">{{ items ?? 'Waiting' }}</span> items
  </p>
</template>
