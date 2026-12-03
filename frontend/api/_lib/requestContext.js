// Per-request context (AsyncLocalStorage) for Super Admin module access.
//   scope.kind   'module'   Super Admin in a module with live data, read-only
//                'view_as'  Super Admin viewing as one real user (read-only, or write after confirmation)
//                'sandbox'  Super Admin in a module on the demo database (therapypro_sandbox)
// getDb() / Mongoose read it to pick the sandbox database, and the mailer / SMS sender read it to stay silent.
import { AsyncLocalStorage } from 'node:async_hooks'

const store = new AsyncLocalStorage()

export const runWithContext = (ctx, fn) => store.run(ctx, fn)
export const requestContext = () => store.getStore() || null
export const currentScope = () => store.getStore()?.scope || null
export const isSandbox = () => store.getStore()?.scope?.kind === 'sandbox'
// No real email, SMS or push may be caused by a Super Admin scoped session (view-as, module or sandbox).
export const outboundMuted = () => !!store.getStore()?.scope
