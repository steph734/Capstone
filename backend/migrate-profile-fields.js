// Declares the new OPTIONAL profile fields in the users and branchs validators (nothing becomes required).
//   node migrate-profile-fields.js            dry run
//   node migrate-profile-fields.js --apply    update the validators (validationLevel "moderate")
const mongoose = require('mongoose');
require('dotenv').config();
const apply = process.argv.includes('--apply');

const NEW = {
  users: {
    phone: { bsonType: 'string', description: 'Contact number.' },
    profile_photo_url: { bsonType: 'string', description: 'URL of the profile photo.' },
    about: { bsonType: 'string', maxLength: 300, description: 'Short text about the person.' },
    pending_email: { bsonType: 'string', description: 'New email waiting for confirmation.' },
    pending_email_token_hash: { bsonType: 'string', description: 'SHA-256 of the confirmation token.' },
    pending_email_expires_at: { bsonType: 'date', description: 'When the confirmation link stops working.' },
  },
  branchs: {
    business_name: { bsonType: 'string', description: 'Registered business name (main branch).' },
    business_license: { bsonType: 'string', description: 'Business license number (main branch).' },
  },
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  for (const [name, fields] of Object.entries(NEW)) {
    const validator = (await db.listCollections({ name }).toArray())[0]?.options?.validator;
    if (!validator?.$jsonSchema) { console.log(`${name}: no validator, nothing to do`); continue; }
    const props = validator.$jsonSchema.properties || {};
    const add = Object.keys(fields).filter((k) => !props[k]);
    if (!add.length) { console.log(`${name}: already declares every field`); continue; }
    console.log(`${apply ? 'APPLY' : 'WOULD'}  ${name}: add optional ${add.join(', ')}`);
    if (apply) {
      validator.$jsonSchema.properties = { ...props, ...Object.fromEntries(add.map((k) => [k, fields[k]])) };
      await db.command({ collMod: name, validator, validationLevel: 'moderate' });
    }
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make these changes.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
