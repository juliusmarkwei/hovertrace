# Hovertrace

Hover over any value in a React, Vue or Svelte app (Next.js, Vite, React Router or TanStack Start) to see where it came from: the live message or API response, the lines of code that changed it, and the database columns and rows behind it, even when they were read by a separate API server or came from an outside API like Stripe or Supabase.

![Hovering over a live basket total. A panel lists the live price messages, the lines of code and the database columns behind it, and updates as prices change.](docs/demo.gif)

You don't label anything by hand. A build step follows values through your code while you develop, and production builds leave it out.

> Early and experimental. It has been tested with Next.js 16 (Turbopack and webpack), Vite 8, React Router 7, TanStack Start 1, React 19, Vue 3.5, Svelte 5, Prisma 6 and 7, Drizzle 0.45, Kysely 0.29, pg 8 (Postgres) and Mongoose 8 (MongoDB 8).

## Try it

In your own app, without changing any file:

```sh
npx hovertrace try -- pnpm dev   # or: npx hovertrace try -- next dev / vite / react-router dev
```

This runs your usual dev command with Hovertrace added: the Vite plugin or `withHovertrace` is applied while your config loads, TypeScript API servers your command starts are traced, and the panel appears on every page. Stop the command and your project is exactly as it was. It refuses build and start commands. When you want it on every time, run `npx hovertrace init`.

Or start from an example. Copy one from [`examples/`](examples), then run `pnpm install` and `pnpm dev`. Their database runs inside Node, so nothing else is needed.

| Example | Shows |
|---|---|
| [`vite-express-drizzle`](examples/vite-express-drizzle) | A Vite page, a separate Express API with Drizzle, a live WebSocket value and React state |
| [`next-drizzle`](examples/next-drizzle) | Next.js App Router with Drizzle in a server component and an API route |

### Work on Hovertrace

The test apps in `test-apps/` cover every supported library. You need Node 22 or later, pnpm, Postgres (`initdb` and `postgres` on your PATH) and Chrome for the browser tests.

```sh
pnpm install
cp test-apps/next-shop/.env.example test-apps/next-shop/.env
pnpm db:init     # once: creates a private Postgres in test-apps/next-shop/.pgdata
pnpm db          # keep running in its own terminal
pnpm bootstrap   # builds Hovertrace, creates tables and sample data
pnpm dev         # http://localhost:4478
pnpm live        # optional, in its own terminal: prices for /live
pnpm mongo       # optional: MongoDB in Docker, for /mongo
```

For the Vite example: `pnpm --filter vite-shop dev` and open http://127.0.0.1:4490. Its live prices need nothing else. Its order comes from two API servers that use the same database; start them with `pnpm --filter vite-shop api` (Express) and `pnpm --filter vite-shop api:hono` (Hono), each in its own terminal.

Hover to inspect, Option-click (Alt-click) to keep the panel open, Escape to close. The panel also shows the SQL each database value came from, with its timing, and the value's earlier values.

## Add it to an app

Inside your app's folder:

```sh
npx hovertrace init   # add --dry-run to see the changes first
```

It installs Hovertrace with the package manager your app already uses. In a Next.js app, `init` wraps your config, creates one route and adds the panel to your root layout. In a Vite app (including React Router and TanStack Start), it adds the plugin to your config and the panel next to your app. When the Vite app and an Express or Hono API share one folder, it also sets up the API's dev script. It keeps your formatting, and tells you if something has to be done by hand. Running it twice is safe.

<details>
<summary>Set up Vue or Svelte by hand</summary>

Add the plugin before the framework plugin, and mount the panel once after mounting your app. `hovertrace/panel` doesn't need React.

```ts
// vite.config.ts
plugins: [hovertrace(), vue()] // or [hovertrace(), svelte()]

// src/main.ts
import { mountPanel } from 'hovertrace/panel'

createApp(App).mount('#app') // or mount(App, { target })
mountPanel()
```

Vue 3 needs `@vitejs/plugin-vue`; Svelte 5 needs runes and `@sveltejs/vite-plugin-svelte`. Code links point at the `.vue`, `.svelte` or `.svelte.ts` file you wrote. In SvelteKit, call `mountPanel()` in `onMount` in your root `+layout.svelte`.

</details>

### Check your setup

```sh
npx hovertrace doctor                              # checks the files in this folder
npx hovertrace doctor --url http://localhost:3000  # also checks the running dev server
```

It lists each problem with how to fix it, and exits with an error when something is wrong.

### Open code in your editor

Code links in the panel open in VS Code by default. Pick another editor in the panel, or set it for everyone in the project: `withHovertrace(config, { editor: 'cursor' })`, `hovertrace({ editor: 'zed' })`, or the `HOVERTRACE_EDITOR` environment variable. Supported: `vscode`, `cursor`, `windsurf`, `zed`, `webstorm`, `intellij`.

<details>
<summary>Set up Next.js by hand</summary>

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

</details>

<details>
<summary>Set up Vite by hand</summary>

Add the plugin before your framework plugin in `vite.config.ts`:

```ts
import react from '@vitejs/plugin-react'
import { hovertrace } from 'hovertrace/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [hovertrace(), react()],
})
```

Then render `<Inspector />` from `hovertrace/inspector` once, next to your app. The plugin serves traces itself, so no route is needed, and it does nothing in `vite build`.

</details>

### Separate API server

If your app gets its data from your own Node server (Express, Hono, Fastify, Koa and others), run `npx hovertrace init` in the server's folder too. It adds `--import hovertrace/register` to your `dev` script:

```json
"dev": "tsx watch --import hovertrace/register src/index.ts"
```

![Hovering over an order from two API servers. The panel shows the request each value arrived through, the server's lines of code and the database column it read.](docs/demo-api.gif)

It works with tsx and with Node's built-in TypeScript support, for ES modules and CommonJS, on Node 22.12 or later. It switches itself off when `NODE_ENV` is `production`, but keep it out of your production start command anyway.

The page sees the server's database columns when it calls the server through the Vite proxy (`server.proxy`), or directly on `localhost` or `127.0.0.1`. Responses from other hosts show which request they arrived through, without columns.

If you use middleware for sign-in, let `/api/hovertrace/*` through during development.

**Keep the development server private.** Anyone who can reach it can read traced database values through that route. The route returns 404 in production.

## What it follows

Databases, with the SQL and timing of each query:

- Prisma queries, counts and totals, including nested records and JSON columns
- Drizzle queries: selects, joins, relational queries, totals, counts, returned rows and transactions
- Kysely queries (Postgres): selected and aliased columns, joins, `count`/`sum`/`avg`/`min`/`max`, `returning` and transactions
- Plain `pg` `Pool` and `Client` queries, labelled with the table and column Postgres reports for each result column. Raw SQL through Prisma `$queryRaw` (with `@prisma/adapter-pg`) and Drizzle on node-postgres is labelled the same way.
- Mongoose models: `find`, `findOne`, `findById` (lean or not), `populate`, `countDocuments` and `$group` totals, as `collection.field` with the document `_id`

Outside APIs, in their own "Outside API" section, never with headers, query strings, request bodies or anything that looks like a key:

- JSON from `fetch` in server code (including through ky, ofetch and axios, with its Node adapter), and from other hosts in the browser, with the service, method, path and field
- Supabase `from(table).select()` rows as `table.column` with the row id, including embedded tables, plus Auth and Storage results
- Stripe SDK results as `object.field` with the object's id and API path
- Firestore `getDoc`, `getDocs` and `onSnapshot` data as `collection.field` with the document id

Frameworks and data fetching:

- Server components, client props, API routes and server actions in Next.js
- Loader data in React Router and TanStack Start
- Vue 3 templates: refs, `computed`, props, composables and Pinia setup stores
- Svelte 5 templates: `$state`, `$derived`, `$props` and runes in `.svelte.ts` modules
- JSON responses from your own Node server, with the columns it read and its lines of code
- TanStack Query (including structural sharing and `select`), SWR, tRPC with `httpBatchLink` (with or without superjson), Apollo Client and urql
- GraphQL servers built with graphql-yoga `createSchema`, `makeExecutableSchema` or `new GraphQLSchema`
- Which request a fetched JSON value arrived through, for your own APIs on the same origin or `localhost`

In your code:

- React state, values returned from your own hooks, Zustand stores and values copied through JSON
- Values assigned to an object's key (`totals[key] = price`), and the condition of the `if` around an assignment
- WebSocket and server-sent event messages read with `JSON.parse(event.data)`, linked to what the sending server read when it is traced too. Server-sent events are not covered by tests yet.
- The length of a query's results, as a row count

## Known gaps

- Only `.ts` and `.tsx` files are followed. In Next.js, only the App Router is supported.
- A separate API server is only followed in `.ts`, `.mts` and `.cts` files run with Node. Bun, Deno, `.tsx` server files, files with decorators (such as NestJS) and Fastify routes with a response schema run normally but show no source.
- Values from other databases, and values written in your code, show "No source found" with the line of code
- Kysely: columns from raw `sql`, subqueries, CTEs, unqualified columns in joins, and `selectAll()` across joins show nothing. Raw Postgres SQL is only labelled with node-postgres; expression columns show "raw SQL".
- Mongoose: no query text; `$group` only after `$match`, `$sort`, `$limit` or `$skip`; models made with `connection.model()` and cursors are not followed
- Apollo Client results are only followed in its development build, the default in Vite and Next.js dev. Not followed: urql Graphcache, Apollo Server's own `typeDefs`/`resolvers` option (use `makeExecutableSchema`), async resolvers for scalar GraphQL fields, batched GraphQL requests, tRPC `httpBatchStreamLink` and `.output()` validators that copy data. A per-query TanStack Query `structuralSharing` setting turns tracing off for that query.
- Drizzle 1.0 (still a release candidate) runs normally but its values show no source. With Drizzle 0.45, `db.batch()` and relational `extras` show none either. SQLite and MySQL are only covered by code tests, not a real database.
- Batch `$transaction([...])` results show no trace
- Vue: text at a component root, `v-text`/`v-html`, and scalars assigned into `reactive()` objects or option stores are not followed. Svelte: `a?.b.c` chains through `$state`, `{@html}`, `{#await}` values and scalars assigned straight from `await` are not followed.
- Firestore is only covered by code tests with a fake SDK, not the emulator. Cached Next.js fetches and redirected requests show no method.
- `hovertrace try` needs a Vite config file, follows only Node processes started by your command, and relies on Vite and Next.js internals: if they change, the app runs without tracing
- Values added with array methods such as `push`, or assigned through `this` or a longer path (`a.b.c = value`), show no trace
- Only the `if` (and its `else if` chain) directly around an assignment adds its condition; `switch` cases, loop conditions and `condition && count++` do not
- A value set with an updater function (`setCount((count) => count + 1)`) shows no trace
- A live trace only reaches the sending server when it runs on the page's own origin or on `localhost` and is traced too
- Server action results, API responses, JSON copies and live messages are matched by content, so two identical results can share a trace

Fixing one of these is a good first contribution. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
