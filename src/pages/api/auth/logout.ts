import type { NextApiRequest, NextApiResponse } from 'next'
import { clearSessionCookie, isSameOrigin } from '../../../utils/uploadAuth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  if (!isSameOrigin(req)) {
    res.status(403).json({ error: 'Cross-site request blocked.' })
    return
  }

  clearSessionCookie(res)
  res.status(200).json({ authenticated: false })
}
