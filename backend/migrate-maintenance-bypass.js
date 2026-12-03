// Declares users.maintenance_bypass (optional boolean, missing = false) in the users $jsonSchema validator.
// Nothing becomes required and no document is changed. Test accounts are chosen on the System Maintenance page,
// never here: this script holds no emails or passwords.
//   node migrate-maintenance-bypass.js            dry run
//   node migrate-maintenance-bypass.js --apply    update the validator (keeps the current validationLevel)
const mongoose = require('mongoose');
require('dotenv').config();
const apply = process.argv.includes('--apply');

const FIELD = { bsonType: 'bool', description: 'Maintenance test account: may sign in during system maintenance. Set only by a Super Admin.' };

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const info = (await db.listCollections({ name: 'users' }).toArray())[0];
  const validator = info?.options?.validator;
  if (!validator?.$jsonSchema) console.log('users: no validator, nothing to do');
  else if (validator.$jsonSchema.properties?.maintenance_bypass) console.log('users: already declares maintenance_bypass');
  else {
    console.log(`${apply ? 'APPLY' : 'WOULD'}  users: add optional maintenance_bypass (bool)`);
    if (apply) {
      validator.$jsonSchema.properties = { ...(validator.$jsonSchema.properties || {}), maintenance_bypass: FIELD };
      await db.command({ collMod: 'users', validator, validationLevel: info.options.validationLevel || 'strict' });
    }
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make this change.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
