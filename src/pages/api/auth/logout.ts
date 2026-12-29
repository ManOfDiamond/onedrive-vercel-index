import type { NextApiRequest, NextApiResponse } from 'next'
import { clearSessionCookie } from '../../../utils/uploadAuth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  clearSessionCookie(res)
  res.status(200).json({ authenticated: false })
}
