import type { NextApiRequest, NextApiResponse } from 'next'
import { createSessionToken, getUploadAuthConfig, safeEqual, setSessionCookie } from '../../../utils/uploadAuth'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Method not allowed.' })
    return
  }

  const config = getUploadAuthConfig()
  if (!config.configured) {
    res.status(503).json({
      error: 'Upload login is not configured. Set UPLOAD_USERNAME, UPLOAD_PASSWORD, and SESSION_SECRET in environment variables.',
    })
    return
  }

  const { username, password } = req.body || {}
  if (typeof username !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Username and password are required.' })
    return
  }

  const usernameValid = safeEqual(username.trim(), config.username)
  const passwordValid = safeEqual(password, config.password)

  if (!usernameValid || !passwordValid) {
    res.status(401).json({ error: 'Invalid username or password.' })
    return
  }

  const token = createSessionToken(config.username, config.sessionSecret)
  setSessionCookie(res, token)

  res.status(200).json({ authenticated: true, username: config.username })
}
