// Seeds the spot_scenes collection from the bundled scenes.json (idempotent: upserts by scene id).
//   node api/_lib/seeders/seedSpotScenes.js
import { readFileSync } from 'node:fs'
import { getMongo, getDb } from '../mongo.js'

process.loadEnvFile?.()

const scenes = JSON.parse(readFileSync(new URL('../../../src/components/spot-the-difference/spotScenes.json', import.meta.url), 'utf8'))

async function main() {
  await getMongo()
  const db = await getDb()
  const col = db.collection('spot_scenes')
  await col.createIndex({ id: 1 }, { unique: true })
  let n = 0
  for (const [i, s] of scenes.entries()) {
    await col.updateOne(
      { id: s.id },
      { $set: { id: s.id, title: s.title, image_a: s.image_a, image_b: s.image_b, differences: s.differences, order: i + 1, active: true, updated_at: new Date() }, $setOnInsert: { created_at: new Date() } },
      { upsert: true },
    )
    n += 1
  }
  console.log(`spot_scenes: ${n} scenes seeded`)
  process.exit(0)
}
main().catch((e) => { console.error(e.message); process.exit(1) })
