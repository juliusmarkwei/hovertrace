<script setup lang="ts">
import ApiOrder from './ApiOrder.vue'
import LiveOrder from './LiveOrder.vue'
import StoreOrder from './StoreOrder.vue'

const FREE_SHIPPING_CENTS = 5000
</script>

<template>
  <main>
    <h1>Vue shop</h1>
    <ApiOrder />
    <StoreOrder />
    <LiveOrder />
    <p>
      Free shipping over <span id="no-source">{{ FREE_SHIPPING_CENTS / 100 }}</span> dollars
    </p>
  </main>
</template>
