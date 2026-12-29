import type { NextApiRequest, NextApiResponse } from 'next'
import {
  createSessionToken,
  getUploadAuthConfig,
  isSameOrigin,
  safeEqual,
  setSessionCookie,
} from '../../../utils/uploadAuth'

const MAX_ATTEMPTS = 10
const WINDOW_MS = 15 * 60 * 1000 // 15 minutes
const failedAttempts: Record<string, { count: number; resetAt: number }> = {}

function getClientIp(req: NextApiRequest): string {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim()
  }
  return req.socket?.remoteAddress || 'unknown'
}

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

  const config = getUploadAuthConfig()
  if (!config.configured) {
    res.status(503).json({
      error: 'Upload login is not configured. Set UPLOAD_USERNAME, UPLOAD_PASSWORD, and SESSION_SECRET in environment variables.',
    })
    return
  }

  const ip = getClientIp(req)
  const now = Date.now()
  const record = failedAttempts[ip]
  if (record && record.resetAt > now && record.count >= MAX_ATTEMPTS) {
    const retryAfter = Math.ceil((record.resetAt - now) / 1000)
    res.setHeader('Retry-After', String(retryAfter))
    res.status(429).json({ error: 'Too many failed login attempts. Try again later.' })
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
    if (!record || record.resetAt <= now) {
      failedAttempts[ip] = { count: 1, resetAt: now + WINDOW_MS }
    } else {
      record.count += 1
    }
    res.status(401).json({ error: 'Invalid username or password.' })
    return
  }

  // Clear counter on success
  delete failedAttempts[ip]

  const token = createSessionToken(config.username, config.sessionSecret)
  setSessionCookie(res, token)

  res.status(200).json({ authenticated: true, username: config.username })
}
