<script lang="ts">
  let { name, quantity }: { name: string; quantity: number } = $props()
</script>

<li class="line"><span class="line-name">{name}</span> × <span class="line-quantity">{quantity}</span></li>
