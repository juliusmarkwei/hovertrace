<script setup lang="ts">
defineProps<{ name: string; quantity: number }>()
</script>

<template>
  <li class="line"><span class="line-name">{{ name }}</span> × <span class="line-quantity">{{ quantity }}</span></li>
</template>
