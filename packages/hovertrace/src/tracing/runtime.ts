import type { CodeLocation } from './reads.ts'

export { object, property, spread } from './objects.ts'
export { argument, loaded, served } from './loaders.ts'
export { action, hookCall, hookEnter, hooked, hookReturn, hookTuple, returned, selected, sent, state, stateReads, store } from './boundaries.ts'
export { parse, stringify } from './json.ts'
export { apolloCache, queryClient, superjson } from './clients.ts'
export { graphqlSchema } from './graphql.ts'
export { drizzle } from '../databases/drizzle.ts'
export { kysely } from '../databases/kysely.ts'
export { mongoose } from '../databases/mongoose.ts'
export { pg } from '../databases/pg.ts'
export { prisma } from '../databases/prisma.ts'
export { axios } from '../services/axios.ts'
export { firestore } from '../services/firestore.ts'
export { stripe } from '../services/stripe.ts'
export { all, resultOf, settled } from './promises.ts'
export { stateMember, svelteContent, svelteDep, svelteDerived, svelteGet, svelteInit, svelteSet, svelteSource, svelteText } from './svelte.ts'
export { vueComputed, vueOrigin, vueProp, vueRef } from './vue.ts'
export { assigned, box, from, guard, length, member, merge, passthrough, reference, updated } from './reads.ts'

export function locations(file: string, label: string, lines: [number, string][]): CodeLocation[] {
  return lines.map(([line, source]) => ({ file, label: `${label}:${line}`, line, source }))
}
