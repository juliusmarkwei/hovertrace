<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import OrderLine from './OrderLine.vue'
import { fetchOrder, formatMoney, type Order } from './order.ts'

const order = ref<Order | null>(null)
const status = ref('')
const quantity = ref(1)

const totalCents = computed(() => {
  let cents = 0
  for (const item of order.value?.items ?? []) cents += item.unitPriceCents * item.quantity
  return cents
})

onMounted(async () => {
  order.value = await fetchOrder(1042)
  status.value = order.value.status
})
</script>

<template>
  <section v-if="order">
    <h2>Order 1042</h2>
    <p>
      Status <span id="api-status">{{ order.status }}</span>, for <span id="api-customer">{{ order.customer }}</span>
      in <span id="api-city" :title="order.city">{{ order.city }}</span>
    </p>
    <p>Copied status <span id="local-status">{{ status }}</span></p>
    <p>Total <span id="api-total">{{ formatMoney(totalCents) }}</span></p>
    <ul>
      <OrderLine v-for="item in order.items" :key="item.id" :name="item.name" :quantity="item.quantity" />
    </ul>
    <p>
      Quantity <span id="local-quantity">{{ quantity }}</span>
      <button id="more" @click="quantity++">More</button>
    </p>
  </section>
  <p v-else>Loading the order</p>
</template>
