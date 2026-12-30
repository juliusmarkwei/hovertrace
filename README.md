# Hovertrace

Hover over any value in a Next.js app to see where it came from: the live message or API response, the lines of code that changed it, and the database columns and rows behind it.

![Hovering over a live basket total. A panel lists the live price messages, the lines of code and the database columns behind it, and updates as prices change.](docs/demo.gif)

You don't label anything by hand. A build step follows values through your code while you develop, and production builds leave it out.

> Early and experimental. It has been tested with Next.js 16 (Turbopack), React 19, and Prisma 6 and 7. It isn't on npm yet.

## Try it

You need Node 22 or later, pnpm, Postgres (`initdb` and `postgres` on your PATH) and Chrome for the browser tests.

```sh
pnpm install
cp shop/.env.example shop/.env
pnpm db:init     # once: creates a private Postgres in shop/.pgdata
pnpm db          # keep running in its own terminal
pnpm bootstrap   # builds Hovertrace, creates tables and sample data
pnpm dev         # http://localhost:4478
pnpm live        # optional, in its own terminal: prices for /live
```

Hover to inspect, Option-click (Alt-click) to keep the panel open, Escape to close.

## Add it to an app

1. Wrap your config in `next.config.ts`:

   ```ts
   import { withHovertrace } from 'hovertrace/next'

   export default withHovertrace({})
   ```

2. Create `app/api/hovertrace/[id]/route.ts`:

   ```ts
   export { GET } from 'hovertrace/route'
   ```

3. Put `<Inspector />` from `hovertrace/inspector` at the end of `<body>` in your root layout.

If you use middleware for sign-in, let `/api/hovertrace/*` through during development.

**Keep the development server private.** Anyone who can reach it can read traced database values through that route. The route returns 404 in production.

## What it follows

- Prisma queries, counts and totals, including nested records and JSON columns
- Raw SQL, as the result column and the code (not the real table)
- Server components, client props, API routes and server actions
- React state, Zustand stores and values copied through JSON
- WebSocket and server-sent event messages read with `JSON.parse(event.data)`. Server-sent events are not covered by tests yet.

## Known gaps

- Batch `$transaction([...])` results show no trace
- Values assigned to an object after it is created, such as `totals[key] = price`, show no trace
- Values set or counted inside an `if` don't show what the condition checked, as in `if (order.status === 'open') count++`
- A live trace stops at the message and does not show where the sending server got the value
- Server action results and JSON copies are matched by content, so two identical results can share a trace

Fixing one of these is a good first contribution. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
