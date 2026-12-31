# Contributing

Thanks for helping. The most useful reports are small pieces of code where the panel shows the wrong source or nothing at all.

## Set up

Follow "Try it" in the [README](README.md).

## Layout

The package lives in `packages/hovertrace/src/`, in one folder per job:

| Path | What it does |
|---|---|
| `transform/` | Build step that rewrites app code so values can be followed. `libraries.ts` is the list of supported libraries; `members.ts`, `guards.ts` and `hooks.ts` follow object keys, `if` conditions and custom hooks; `vue.ts` and `svelte.ts` rewrite compiled Vue and Svelte output. |
| `tracing/` | What rewritten code calls while the app runs: `reads.ts` records which sources a calculation read, `objects.ts` follows values through objects, props and responses, `boundaries.ts` handles React state, Zustand and server actions, `json.ts` JSON copies and live messages, `loaders.ts` loader data, `content.ts` recognises copies of responses made by client libraries, `clients.ts` hooks TanStack Query, Apollo Client and superjson, `graphql.ts` follows GraphQL resolvers, `fetched.ts` labels JSON from outside APIs, `vue.ts` and `svelte.ts` are the Vue and Svelte runtime, `store.ts` keeps traces. `element.ts` is the only part that needs React, so servers without it can be traced. |
| `databases/` | Label database results with table, column, row and SQL: `prisma.ts`, `drizzle.ts`, `kysely.ts`, `pg.ts`, `mongoose.ts`, the Postgres catalog lookup in `catalog.ts`, and shared helpers in `database.ts` |
| `services/` | Label outside API results: service names, PostgREST, Stripe, axios, Firestore, and `secrets.ts`, which keeps keys and tokens out |
| `browser/` | The panel shown on hover: `inspector.tsx` for React, `mount.ts` for any framework, `watch.ts`, `panel.ts`, `sections.ts`, editor links and earlier values |
| `integrations/` | Hook the build step into Next.js (`next.ts`, `loader.ts`, `route.ts`) and Vite (`vite.ts`), and trace a separate Node API server (`register.ts`, `node/`) |
| `setup/` | The `hovertrace init` and `hovertrace doctor` commands, and the project detection they share |
| `try/` | `hovertrace try`: runs a dev command with Hovertrace injected through Node module hooks, without changing files |

Apps used to test all of it, with no Hovertrace labels in their code:

| Path | What it is |
|---|---|
| `test-apps/next-shop/` | Next.js with Prisma, Drizzle, Kysely, pg, Mongoose, and outside APIs served by a fake server in `outside/` |
| `test-apps/vite-shop/` | Vite with live prices, an order from Express and Hono API servers, and TanStack Query, SWR, tRPC, Apollo and urql pages served by `api/data.ts` |
| `test-apps/rr-shop/` | React Router in framework mode, with loaders |
| `test-apps/start-shop/` | TanStack Start, with server functions |
| `test-apps/vue-shop/` | Vue 3 with Pinia and an Express + Drizzle API |
| `test-apps/svelte-shop/` | Svelte 5 with runes and an Express + Drizzle API |
| `test-apps/try-shop/`, `test-apps/try-next/` | Vite and Next.js apps with no Hovertrace setup, run through `hovertrace try` |

`examples/` holds small apps for users to copy. They install Hovertrace from npm and are not part of the workspace.

## Make a change

1. Reproduce the problem with a failing test. Use `packages/hovertrace/src/transform/transform.test.ts` for code patterns, or add a value to a test app page and to `test-apps/next-shop/e2e/expected.ts`.
2. Fix it in the package, not by changing how the test app is written.
3. Rebuild with `pnpm build:tracer`, delete `test-apps/next-shop/.next` and restart `pnpm dev`. Next otherwise reuses pages built with the old version.

## Add a library

Each supported library is one line in a list and one function. Drizzle is a good example to copy.

1. Add the library to `transform/libraries.ts`: the name it exports, the package it comes from, and whether to trace `new Name()`, the result of `name()` or its first argument.
2. Write that function in its own file and export it from `tracing/runtime.ts`. It receives the client and returns it with results labelled. For a database, use `track()` from `tracing/reads.ts` for rows and `databaseRead()` from `databases/database.ts` for each column. For a query that returns one number, use `promises` from `tracing/promises.ts`.
3. If the client doesn't look the way you expect, return it unchanged. A new version of the library must never break someone's app.
4. Add code tests like `databases/drizzle.test.ts`, then a test app page that uses the library and its values in `test-apps/next-shop/e2e/expected.ts`.

## Check it

```sh
pnpm test             # code patterns, init, and Node servers under tsx and plain Node
pnpm typecheck
pnpm test:browser     # hovers over every test app value in Chrome; needs `pnpm db`, and `pnpm mongo` for the Mongoose page
pnpm test:production  # confirms production builds contain no tracing; needs `pnpm db`
```

GitHub runs the same checks on every pull request.

## Ground rules

- Tracing must never change what the app does. If a pattern can't be followed safely, leave it alone.
- Showing nothing is better than showing the wrong source.
- Nothing may reach production builds.
- Everything is TypeScript.
- Update "Known gaps" in the README when you close or find one.
