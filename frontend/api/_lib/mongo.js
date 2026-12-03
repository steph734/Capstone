// Cached MongoDB connection for Vercel serverless functions. Serverless
// invocations reuse the same warm container, so we must NOT open a new
// connection every call — that exhausts the Atlas connection limit fast.
import mongoose from 'mongoose'
import { isSandbox } from './requestContext.js'

let cached = global.__therapyproMongoose
if (!cached) {
  cached = global.__therapyproMongoose = { conn: null, promise: null }
}

export async function getMongo() {
  // Read lazily rather than into a module-level const at import time: ES
  // module imports are hoisted above the rest of a file's top-level code, so
  // a seeder script's own `process.loadEnvFile?.()` call (which runs after
  // its `import { getMongo } from '../mongo.js'`) would otherwise always be
  // too late — this file would already have captured `undefined`.
  const MONGO_URI = process.env.MONGO_URI
  if (!MONGO_URI) {
    throw new Error('MONGO_URI is not set. Add it in Vercel > Settings > Environment Variables (and frontend/.env for `vercel dev`).')
  }
  if (cached.conn && cached.conn.connection.readyState === 1) { patchMongooseForSandbox(cached.conn); return cached.conn }

  if (!cached.promise) {
    cached.promise = mongoose.connect(MONGO_URI, {
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 5,
    }).catch((err) => {
      // A failed connect must not stick around as a permanently-rejected
      // promise — every later call in this warm container would await the
      // same rejection forever instead of retrying, so this route (and only
      // this route, on whichever container got the bad connect) would be
      // broken until Vercel recycles the instance.
      cached.promise = null
      throw err
    })
  }
  cached.conn = await cached.promise
  patchMongooseForSandbox(cached.conn)
  return cached.conn
}

// Super Admin sandbox: a second database with the same collections, holding only demo data.
export const SANDBOX_DB = process.env.SANDBOX_DB_NAME || 'therapypro_sandbox'

// Mongoose models are bound to the production connection. For a sandbox request (requestContext: scope.kind ===
// 'sandbox') every model query is sent to the same collection in the sandbox database instead, so demo writes can
// never land in production collections. Patched once per process.
function patchMongooseForSandbox(conn) {
  if (global.__therapyproSandboxPatched) return
  const proto = Object.getPrototypeOf(conn.connection.collection('users'))
  const original = proto._getCollection
  if (typeof original !== 'function') return
  proto._getCollection = function sandboxAware() {
    const real = original.call(this)
    if (!real || !isSandbox()) return real
    return this.conn.client.db(SANDBOX_DB).collection(this.name)
  }
  global.__therapyproSandboxPatched = true
}

// Convenience: the raw driver Db, for collections we write with the native API
// (the collections carry $jsonSchema validators, so we build docs by hand).
// Inside a sandbox request this is the sandbox database.
export async function getDb() {
  const conn = await getMongo()
  patchMongooseForSandbox(conn)
  return isSandbox() ? conn.connection.client.db(SANDBOX_DB) : conn.connection.db
}

// Always production (sessions, view_as_sessions, the audit trail of Super Admin access), whatever the request is.
export async function getProdDb() {
  const conn = await getMongo()
  patchMongooseForSandbox(conn)
  return conn.connection.db
}

export async function getSandboxDb() {
  const conn = await getMongo()
  return conn.connection.client.db(SANDBOX_DB)
}
