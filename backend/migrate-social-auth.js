// Google / Facebook sign in: prepares the users collection.
//   1. users $jsonSchema: `password` is no longer required (social-only accounts have none), and the new optional
//      fields are declared: auth_providers, signup_method, email_verified, terms_accepted_at, terms_version.
//      Existing users are not touched: no auth_providers means "password only".
//   2. A unique index on (auth_providers.provider, auth_providers.provider_user_id), so one Google / Facebook account
//      can belong to one TherapyPro user only. Partial: users without a linked provider are not indexed.
//   node migrate-social-auth.js            dry run
//   node migrate-social-auth.js --apply    update the validator (keeps the current validationLevel) and build the index
const mongoose = require('mongoose');
require('dotenv').config();
const apply = process.argv.includes('--apply');

const PROVIDER = {
  bsonType: 'object',
  required: ['provider', 'provider_user_id'],
  properties: {
    provider: { enum: ['google', 'facebook'] },
    provider_user_id: { bsonType: 'string' },
    email: { bsonType: ['string', 'null'] },
    email_verified: { bsonType: 'bool' },
    linked_at: { bsonType: 'date' },
  },
};
const FIELDS = {
  auth_providers: { bsonType: 'array', items: PROVIDER, description: 'Linked Google / Facebook accounts. Missing means password only.' },
  signup_method: { enum: ['password', 'google', 'facebook'], description: 'How the account was created. Missing means password.' },
  email_verified: { bsonType: 'bool', description: 'Email confirmed by the provider (Google) at social sign up.' },
  terms_accepted_at: { bsonType: 'date' },
  terms_version: { bsonType: 'string' },
};
const INDEX_NAME = 'uniq_auth_provider';

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const info = (await db.listCollections({ name: 'users' }).toArray())[0];
  const validator = info?.options?.validator;
  if (!validator?.$jsonSchema) console.log('users: no validator, nothing to change there');
  else {
    const s = validator.$jsonSchema;
    const missing = Object.keys(FIELDS).filter((k) => !s.properties?.[k]);
    const pwRequired = (s.required || []).includes('password');
    if (!missing.length && !pwRequired) console.log('users: validator already up to date');
    else {
      if (pwRequired) console.log(`${apply ? 'APPLY' : 'WOULD'}  users: password becomes optional`);
      if (missing.length) console.log(`${apply ? 'APPLY' : 'WOULD'}  users: declare ${missing.join(', ')}`);
      if (apply) {
        s.required = (s.required || []).filter((k) => k !== 'password');
        s.properties = { ...(s.properties || {}), ...Object.fromEntries(missing.map((k) => [k, FIELDS[k]])) };
        await db.command({ collMod: 'users', validator, validationLevel: info.options.validationLevel || 'strict' });
      }
    }
  }

  const has = (await db.collection('users').indexes()).some((i) => i.name === INDEX_NAME);
  if (has) console.log(`users: index ${INDEX_NAME} already exists`);
  else {
    console.log(`${apply ? 'APPLY' : 'WOULD'}  users: unique index ${INDEX_NAME} on auth_providers.provider + auth_providers.provider_user_id`);
    if (apply) {
      await db.collection('users').createIndex(
        { 'auth_providers.provider': 1, 'auth_providers.provider_user_id': 1 },
        { name: INDEX_NAME, unique: true, partialFilterExpression: { 'auth_providers.provider_user_id': { $exists: true } } },
      );
    }
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make these changes.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
