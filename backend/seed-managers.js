// Test Manager accounts in `users`, to pick from "Assign manager" on the Super Admin Branches page.
// They are NOT linked to a branch (they show as "Available"). Safe to re-run: existing accounts are left alone.
//
//   node seed-managers.js
//
// Password: SEED_MANAGER_PASSWORD (12+ characters), otherwise one is generated and printed once. Never hard-coded.
// The addresses use the reserved ".test" domain, so no real person ever receives their notices.
require('dotenv').config();
const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MANAGERS = [
  { username: 'ben.santos', full_name: 'Ben Santos' },
  { username: 'carla.lim', full_name: 'Carla Lim' },
  { username: 'diego.reyes', full_name: 'Diego Reyes' },
  { username: 'elena.cruz', full_name: 'Elena Cruz' },
];

(async () => {
  const fromEnv = String(process.env.SEED_MANAGER_PASSWORD || '');
  const password = fromEnv.length >= 12 ? fromEnv : crypto.randomBytes(12).toString('base64url');
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const users = mongoose.connection.db.collection('users');
  let added = 0;
  for (const m of MANAGERS) {
    const email = `${m.username}@therapypro.test`;
    if (await users.findOne({ $or: [{ email }, { username: m.username }] }, { projection: { _id: 1 } })) {
      console.log(`exists  ${email}`);
      continue;
    }
    // The app sends SHA-256 of the password at sign in, so that is what gets hashed (same as sign up).
    const digest = crypto.createHash('sha256').update(password).digest('hex');
    const now = new Date();
    await users.insertOne({
      username: m.username, password: await bcrypt.hash(digest, 10), full_name: m.full_name, role: 'Manager', email,
      is_verified: true, status: 'Active', is_locked: false, is_archived: false,
      failed_login_attempts: new mongoose.mongo.Int32(0), created_at: now, updated_at: now,
    });
    added += 1;
    console.log(`added   ${email}`);
  }
  if (added && fromEnv.length < 12) console.log(`\nPassword for the ${added} new account(s), shown once: ${password}`);
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
