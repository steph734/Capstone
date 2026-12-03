// 1) Declares the OPTIONAL branch fields address_line1, address_line2 (string) and lat, lng (number) in the branchs
//    validator (nothing becomes required; validationLevel is kept).
// 2) Fills the Owner's main branch with the clinic details from the Patient Home brief, the same way the Owner would in
//    My Profile > Edit > "Clinic address for patients". No phone number or opening hours are added.
//   node migrate-branch-address.js            dry run (prints what would change, including the current values)
//   node migrate-branch-address.js --apply    write it
const mongoose = require('mongoose');
require('dotenv').config({ quiet: true });
const apply = process.argv.includes('--apply');

const FIELDS = {
  address_line1: { bsonType: 'string', description: 'Clinic address, first line (street, barangay).' },
  address_line2: { bsonType: 'string', description: 'Clinic address, second line (city, ZIP, province).' },
  lat: { bsonType: ['double', 'int', 'decimal'], minimum: -90, maximum: 90, description: 'Map pin latitude.' },
  lng: { bsonType: ['double', 'int', 'decimal'], minimum: -180, maximum: 180, description: 'Map pin longitude.' },
};
const CLINIC = { branch_name: 'Brickpath Therapy Center', address_line1: 'Tahimik Ave, Bangkal', address_line2: 'Davao City, 8000 Davao del Sur' };

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const info = (await db.listCollections({ name: 'branchs' }).toArray())[0];
  const validator = info?.options?.validator;
  if (validator?.$jsonSchema) {
    const props = validator.$jsonSchema.properties || {};
    const add = Object.keys(FIELDS).filter((k) => !props[k]);
    console.log(add.length ? `${apply ? 'APPLY' : 'WOULD'}  branchs validator: add optional ${add.join(', ')}` : 'branchs validator: already declares the fields');
    if (apply && add.length) {
      validator.$jsonSchema.properties = { ...props, ...Object.fromEntries(add.map((k) => [k, FIELDS[k]])) };
      await db.command({ collMod: 'branchs', validator, validationLevel: info.options.validationLevel || 'strict' });
    }
  }
  const owner = await db.collection('users').findOne({ role: 'Owner', is_archived: { $ne: true } }, { sort: { created_at: 1 } });
  const main = owner && await db.collection('branchs').findOne({ is_main: true, owner_user_id: owner._id });
  if (!main) console.log('No main branch for the Owner: nothing to fill.');
  else {
    console.log(`Main branch now: name "${main.branch_name}", address "${main.address || ''}", line1 "${main.address_line1 || ''}", line2 "${main.address_line2 || ''}"`);
    const set = { ...CLINIC, address: `${CLINIC.address_line1}, ${CLINIC.address_line2}`, updated_at: new Date() };
    console.log(`${apply ? 'APPLY' : 'WOULD'}  set name "${set.branch_name}", line1 "${set.address_line1}", line2 "${set.address_line2}", address "${set.address}"`);
    if (apply) await db.collection('branchs').updateOne({ _id: main._id }, { $set: set });
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make these changes.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
