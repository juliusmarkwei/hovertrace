# Hovertrace

Hover over any value in a React, Vue or Svelte app to see where it came from: the live message or API response, the lines of code that changed it, and the database columns and rows behind it.

![Hovering over a live basket total. A panel lists the live price messages, the lines of code and the database columns behind it.](https://raw.githubusercontent.com/juliusmarkwei/hovertrace/main/docs/demo.gif)

```sh
npx hovertrace init
```

Run it inside your app's folder, and in your API server's folder if you have one. To try it first without changing any file: `npx hovertrace try -- pnpm dev`. Restart the development servers and hover over a value. Add `--dry-run` to see the changes first.

Early and experimental. Needs TypeScript, and either Next.js 16 or later with the App Router and React 19, or Vite 7 or later with React 19, Vue 3 or Svelte 5. Database columns appear for Prisma, Drizzle, Kysely, pg and Mongoose, also when a separate Node API server read them, and through TanStack Query, SWR, tRPC and Apollo Client. Outside APIs such as Stripe and Supabase show the request and field. Run `npx hovertrace doctor` if nothing shows up.

It only runs in development. **Keep the development server private:** anyone who can reach it can read traced database values.

[Examples, what it follows, known gaps and how to contribute](https://github.com/juliusmarkwei/hovertrace#readme)

MIT
