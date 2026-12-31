<script setup lang="ts">
import { onMounted } from 'vue'
import { useOrderStore } from './stores/order.ts'

const store = useOrderStore()
onMounted(() => store.load(1042))
</script>

<template>
  <section v-if="store.order">
    <h2>From the store</h2>
    <p>
      <span id="store-customer">{{ store.customer }}</span> ordered <span id="store-count">{{ store.itemCount }}</span> items,
      now <span id="store-status">{{ store.order.status }}</span>
    </p>
  </section>
  <p v-else>Loading the store</p>
</template>
