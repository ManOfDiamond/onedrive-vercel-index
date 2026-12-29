import type { NextApiRequest, NextApiResponse } from 'next'
import { getUploadAuthConfig, verifyUploadSession } from '../../../utils/uploadAuth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  const { configured } = getUploadAuthConfig()
  const session = verifyUploadSession(req)

  res.status(200).json({
    configured,
    authenticated: session.authenticated,
    username: session.username || null,
  })
}
