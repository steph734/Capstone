// Adds 'gotyme' to the allowed values of payments.method (the validator only listed the older methods, so a verified
// GoTyme payment could not be recorded). Nothing else changes and no document is touched.
//   node migrate-gotyme.js            dry run
//   node migrate-gotyme.js --apply    write it
const mongoose = require('mongoose');
require('dotenv').config({ quiet: true });
const apply = process.argv.includes('--apply');

(async () => {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 30000 });
  const db = mongoose.connection.db;
  const info = (await db.listCollections({ name: 'payments' }).toArray())[0];
  const validator = info?.options?.validator;
  const list = validator?.$jsonSchema?.properties?.method?.enum;
  if (!list) console.log('payments: no method list in the validator, nothing to do');
  else if (list.includes('gotyme')) console.log('payments: already allows gotyme');
  else {
    console.log(`${apply ? 'APPLY' : 'WOULD'}  payments.method: [${list.join(', ')}] + gotyme`);
    if (apply) {
      validator.$jsonSchema.properties.method.enum = [...list, 'gotyme'];
      await db.command({ collMod: 'payments', validator, validationLevel: info.options.validationLevel || 'strict' });
    }
  }
  if (!apply) console.log('\nDry run only. Run again with --apply to make this change.');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('FAILED:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
