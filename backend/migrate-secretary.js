// Branch secretary: describes the two new fields of `branchs` in its validator and adds the partial unique index that
// keeps one person to one branch. No document is touched and `employees` is not changed.
//   node migrate-secretary.js            dry run
//   node migrate-secretary.js --apply    write it
const mongoose = require('mongoose');
require('dotenv').config({ quiet: true });
const apply = process.argv.includes('--apply');

const SECRETARY = {
  bsonType: ['object', 'null'],
  properties: {
    employee_id: { bsonType: 'objectId' }, user_id: { bsonType: 'objectId' }, assigned_by: { bsonType: 'objectId' }, assigned_at: { bsonType: 'date' },
  },
};
const MODE = { bsonType: 'string', enum: ['secretary_only', 'secretary_and_owner'] };

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const info = (await db.listCollections({ name: 'branchs' }).toArray())[0];
  const validator = info?.options?.validator;
  const props = validator?.$jsonSchema?.properties;
  if (!props) console.log('branchs: no validator, nothing to describe');
  else if (props.secretary && props.payment_verification) console.log('branchs: validator already describes secretary');
  else {
    console.log(`${apply ? 'APPLY' : 'WOULD'}  branchs validator: + secretary, + payment_verification`);
    if (apply) {
      props.secretary = SECRETARY; props.payment_verification = MODE;
      await db.command({ collMod: 'branchs', validator, validationLevel: info.options.validationLevel || 'strict' });
    }
  }
  const indexes = await db.collection('branchs').indexes();
  if (indexes.some((i) => i.name === 'uniq_branch_secretary')) console.log('branchs: index uniq_branch_secretary already exists');
  else {
    console.log(`${apply ? 'APPLY' : 'WOULD'}  branchs index uniq_branch_secretary (one secretary per branch, one branch per person)`);
    if (apply) await db.collection('branchs').createIndex({ 'secretary.user_id': 1 }, { name: 'uniq_branch_secretary', unique: true, partialFilterExpression: { 'secretary.user_id': { $type: 'objectId' } } });
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make this change.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
