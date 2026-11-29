// Owner on the main branch, Manager on every other branch: the remaining database steps.
// (The users / branchs validators already accept the new fields and the 'Manager' role; this checks that.)
//   node migrate-owner-manager.js            dry run: only lists what would change
//   node migrate-owner-manager.js --apply    creates the unique indexes, marks the main branch and links the Owner
// Safe to run again. Employees are not touched.
const mongoose = require('mongoose');
require('dotenv').config();

const MAIN = 'Davao Main Branch';
const apply = process.argv.includes('--apply');

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const say = (text) => console.log(`${apply ? 'APPLY ' : 'WOULD '} ${text}`);

  const props = async (name) => (await db.listCollections({ name }).toArray())[0]?.options?.validator?.$jsonSchema?.properties || {};
  const users = await props('users');
  const branches = await props('branchs');
  const missing = [
    !users.role?.enum?.includes('Manager') && "users.role 'Manager'", !users.branch_id && 'users.branch_id',
    ...['is_main', 'owner_user_id', 'manager_user_id', 'manager_invite'].map((k) => !branches[k] && `branchs.${k}`),
  ].filter(Boolean);
  if (missing.length) throw new Error(`The validators do not allow: ${missing.join(', ')}. Update them first (validationLevel "moderate").`);
  console.log('Validators: OK');

  const indexes = [
    ['branchs', { is_main: 1 }, 'uniq_main_branch', { is_main: true }],
    ['branchs', { manager_user_id: 1 }, 'uniq_branch_manager', { manager_user_id: { $type: 'objectId' } }],
    ['users', { branch_id: 1 }, 'uniq_manager_branch', { role: 'Manager', branch_id: { $type: 'objectId' } }],
  ];
  for (const [col, key, name, partialFilterExpression] of indexes) {
    if ((await db.collection(col).indexes()).some((i) => i.name === name)) { console.log(`Index ${name}: already there`); continue; }
    say(`create unique index ${name} on ${col}`);
    if (apply) await db.collection(col).createIndex(key, { name, unique: true, partialFilterExpression });
  }

  const main = await db.collection('branchs').findOne({ branch_name: MAIN });
  if (!main) throw new Error(`Branch "${MAIN}" was not found.`);
  const owners = await db.collection('users').find({ role: 'Owner', is_archived: { $ne: true } }).project({ email: 1 }).toArray();
  const owner = owners.find((o) => String(o._id) === String(main.owner_user_id || main.owner_id)) || (owners.length === 1 ? owners[0] : null);
  if (main.is_main === true && main.owner_user_id) console.log(`${MAIN}: already marked as main with an Owner`);
  else {
    say(`mark "${MAIN}" as the main branch${owner ? ` and link the Owner ${owner.email}` : ' (no single Owner found: pick one in Edit branch)'}`);
    if (apply) await db.collection('branchs').updateOne({ _id: main._id }, { $set: { is_main: true, ...(owner ? { owner_user_id: owner._id, owner_id: owner._id } : {}) } });
  }

  const others = await db.collection('branchs').find({ _id: { $ne: main._id }, status: 'Active', manager_user_id: { $exists: false } }).project({ branch_name: 1 }).toArray();
  if (others.length) console.log(`Active branches that still need a Manager (left Active): ${others.map((b) => b.branch_name).join(', ')}`);
  if (!apply) console.log('\nDry run only. Run again with --apply to make these changes.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
