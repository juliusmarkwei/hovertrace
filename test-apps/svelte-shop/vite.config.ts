import { svelte } from '@sveltejs/vite-plugin-svelte'
import { hovertrace } from 'hovertrace/vite'
import { defineConfig } from 'vite'

const api = `http://127.0.0.1:${process.env.EXPRESS_PORT ?? 4486}`

export default defineConfig({
  plugins: [hovertrace(), svelte()],
  server: {
    proxy: {
      '/api/orders': api,
      '/api/live-order': { target: api, ws: true },
    },
  },
})
