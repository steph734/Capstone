import { getMongo, getDb } from '../mongo.js'

// GET /api/spot-scenes -> the picture pairs for Spot the Differences, in order.
// Each scene: { id, title, image_a, image_b, differences: [{ x, y, r, hint_text }] }
// (x, y, r are percent of the picture). Scenes are public game content, not user data.
// The client has a bundled copy and uses it when this list is empty.
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed' })
  }
  try {
    await getMongo()
    const db = await getDb()
    const docs = await db.collection('spot_scenes').find({ active: { $ne: false } }).sort({ order: 1, _id: 1 }).toArray()
    const scenes = docs.map((s) => ({
      id: String(s.id || s._id),
      title: s.title,
      image_a: s.image_a,
      image_b: s.image_b,
      differences: (s.differences || []).map((d) => ({ x: Number(d.x), y: Number(d.y), r: Number(d.r), hint_text: d.hint_text || '' })),
    }))
    return res.status(200).json({ scenes })
  } catch (err) {
    console.error('spot-scenes failed:', err.message)
    return res.status(500).json({ error: 'Could not load the scenes.' })
  }
}
