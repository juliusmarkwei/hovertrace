export interface Library {
  /** Name the library exports. */
  name: string
  /** Packages it may be imported from, by name or as a default or namespace import (`pg.Pool`). Leave out when apps generate the package themselves. */
  from?: RegExp
  /**
   * What to hand to the runtime function: `new Name()`, the result of `name()`, its first argument, or the import itself
   * where it is given as an object property value, such as `transformer: superjson`. Use `default` as the name of a default export.
   */
  traces: 'instance' | 'result' | 'argument' | 'value'
  /** Function in `runtime.ts` that adds the tracing. */
  runtime: string
  /** Other exports of the same package to pass to the runtime function after the traced value. */
  with?: string[]
}

export const ROUTERS = /^(react-router(-dom)?|@remix-run\/react|@tanstack\/react-(router|start))$/
export const SERVER_FUNCTIONS = /^@tanstack\/(react-)?start$/

const FIRESTORE = /^(@?firebase\/firestore(\/lite)?)$/
const AXIOS_CALLS = ['default', 'create', 'request', 'get', 'delete', 'head', 'options', 'post', 'put', 'patch', 'postForm', 'putForm', 'patchForm']
const FIRESTORE_CALLS = [
  'getDoc', 'getDocs', 'getDocFromCache', 'getDocFromServer', 'getDocsFromCache', 'getDocsFromServer', 'onSnapshot', 'runTransaction',
]

export const LIBRARIES: Library[] = [
  { name: 'PrismaClient', traces: 'instance', runtime: 'prisma' },
  { name: 'drizzle', from: /^drizzle-orm\//, traces: 'result', runtime: 'drizzle' },
  { name: 'Kysely', from: /^kysely$/, traces: 'instance', runtime: 'kysely' },
  { name: 'Pool', from: /^pg$/, traces: 'instance', runtime: 'pg' },
  { name: 'Client', from: /^pg$/, traces: 'instance', runtime: 'pg' },
  { name: 'model', from: /^mongoose$/, traces: 'result', runtime: 'mongoose' },
  { name: 'create', from: /^zustand$/, traces: 'argument', runtime: 'store' },
  { name: 'useLoaderData', from: ROUTERS, traces: 'result', runtime: 'loaded' },
  { name: 'useRouteLoaderData', from: ROUTERS, traces: 'result', runtime: 'loaded' },
  { name: 'QueryClient', from: /^@tanstack\/([a-z]+-)?query(-core)?$/, traces: 'instance', runtime: 'queryClient', with: ['replaceEqualDeep'] },
  { name: 'InMemoryCache', from: /^@apollo\/client(\/cache)?$/, traces: 'instance', runtime: 'apolloCache' },
  { name: 'createSchema', from: /^graphql-yoga$/, traces: 'result', runtime: 'graphqlSchema' },
  { name: 'makeExecutableSchema', from: /^@graphql-tools\/schema$/, traces: 'result', runtime: 'graphqlSchema' },
  { name: 'default', from: /^superjson$/, traces: 'value', runtime: 'superjson' },
  { name: 'SuperJSON', from: /^superjson$/, traces: 'value', runtime: 'superjson' },
  { name: 'GraphQLSchema', from: /^graphql$/, traces: 'instance', runtime: 'graphqlSchema' },
  { name: 'default', from: /^stripe$/, traces: 'instance', runtime: 'stripe' },
  { name: 'Stripe', from: /^stripe$/, traces: 'instance', runtime: 'stripe' },
  ...AXIOS_CALLS.map((name): Library => ({ name, from: /^axios$/, traces: 'result', runtime: 'axios' })),
  ...FIRESTORE_CALLS.map((name): Library => ({ name, from: FIRESTORE, traces: 'result', runtime: 'firestore', with: ['DocumentSnapshot'] })),
]
