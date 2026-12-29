import crypto from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'

const SESSION_COOKIE_NAME = 'ovi_upload_session'
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7 // 7 days

export interface UploadSession {
  authenticated: boolean
  username?: string
}

export function getUploadAuthConfig() {
  const username = (process.env.UPLOAD_USERNAME || '').trim()
  const password = process.env.UPLOAD_PASSWORD || ''
  const sessionSecret = process.env.SESSION_SECRET || ''

  return {
    username,
    password,
    sessionSecret,
    configured: Boolean(username && password && sessionSecret),
  }
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) {
    // Compare against itself to keep timing roughly uniform
    crypto.timingSafeEqual(bufA, bufA)
    return false
  }
  return crypto.timingSafeEqual(bufA, bufB)
}

function deriveSigningKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret, 'utf8').digest()
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto.createHmac('sha256', deriveSigningKey(secret)).update(encodedPayload).digest('base64url')
}

export function isSameOrigin(req: NextApiRequest): boolean {
  const origin = req.headers.origin
  if (!origin) return true // Non-browser clients / same-origin requests omitting Origin
  const host = req.headers['x-forwarded-host'] || req.headers.host
  if (!host || typeof host !== 'string') return false
  try {
    return new URL(origin).host === host.split(',')[0].trim()
  } catch {
    return false
  }
}

export function createSessionToken(username: string, secret: string): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS
  const payload = Buffer.from(JSON.stringify({ u: username, exp }), 'utf8').toString('base64url')
  const signature = signPayload(payload, secret)
  return `${payload}.${signature}`
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!cookieHeader) return cookies

  cookieHeader.split(';').forEach(pair => {
    const idx = pair.indexOf('=')
    if (idx === -1) return
    const key = pair.slice(0, idx).trim()
    const value = pair.slice(idx + 1).trim()
    cookies[key] = decodeURIComponent(value)
  })
  return cookies
}

export function verifyUploadSession(req: NextApiRequest): UploadSession {
  const { sessionSecret, configured } = getUploadAuthConfig()
  if (!configured) {
    return { authenticated: false }
  }

  const cookies = parseCookies(req.headers.cookie)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) {
    return { authenticated: false }
  }

  const parts = token.split('.')
  if (parts.length !== 2) {
    return { authenticated: false }
  }

  const [payload, signature] = parts
  const expectedSig = signPayload(payload, sessionSecret)
  if (!safeEqual(signature, expectedSig)) {
    return { authenticated: false }
  }

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (typeof decoded.u !== 'string' || typeof decoded.exp !== 'number') {
      return { authenticated: false }
    }
    if (decoded.exp < Math.floor(Date.now() / 1000)) {
      return { authenticated: false }
    }
    return { authenticated: true, username: decoded.u }
  } catch {
    return { authenticated: false }
  }
}

export function setSessionCookie(res: NextApiResponse, token: string): void {
  const isProd = process.env.NODE_ENV === 'production'
  const cookieParts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ]
  if (isProd) {
    cookieParts.push('Secure')
  }
  res.setHeader('Set-Cookie', cookieParts.join('; '))
}

export function clearSessionCookie(res: NextApiResponse): void {
  const isProd = process.env.NODE_ENV === 'production'
  const cookieParts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0']
  if (isProd) {
    cookieParts.push('Secure')
  }
  res.setHeader('Set-Cookie', cookieParts.join('; '))
}
