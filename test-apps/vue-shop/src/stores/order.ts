import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchOrder, type Order } from '../order.ts'

export const useOrderStore = defineStore('order', () => {
  const order = ref<Order | null>(null)
  const customer = ref('')
  const itemCount = computed(() => order.value?.items.reduce((count, item) => count + item.quantity, 0) ?? 0)

  async function load(id: number) {
    order.value = await fetchOrder(id)
    customer.value = order.value.customer
  }

  return { order, customer, itemCount, load }
})
