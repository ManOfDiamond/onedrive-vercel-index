import type { NextApiRequest, NextApiResponse } from 'next'
import axios from 'axios'

import apiConfig from '../../../config/api.config'
import { getAccessToken } from './index'
import { getUploadAuthConfig, isSameOrigin, verifyUploadSession } from '../../utils/uploadAuth'

const INVALID_NAME_REGEX = /[<>:"/\\|?*\x00-\x1f]/

function sanitizeItemName(rawName: unknown): string | null {
  if (typeof rawName !== 'string') return null
  const trimmed = rawName.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') return null
  if (trimmed.toLowerCase() === '.password') return null
  if (INVALID_NAME_REGEX.test(trimmed)) return null
  return trimmed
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

  const { configured } = getUploadAuthConfig()
  if (!configured) {
    res.status(503).json({
      error: 'Admin login is not configured. Set UPLOAD_USERNAME, UPLOAD_PASSWORD, and SESSION_SECRET.',
    })
    return
  }

  const session = verifyUploadSession(req)
  if (!session.authenticated) {
    res.status(401).json({ error: 'Authentication required.' })
    return
  }

  const { itemId, newName } = req.body || {}
  if (typeof itemId !== 'string' || !/^[a-zA-Z0-9!_-]+$/.test(itemId.trim())) {
    res.status(400).json({ error: 'Invalid item ID.' })
    return
  }

  const safeNewName = sanitizeItemName(newName)
  if (!safeNewName) {
    res.status(400).json({ error: 'Invalid file or folder name.' })
    return
  }

  const accessToken = await getAccessToken()
  if (!accessToken) {
    res.status(403).json({ error: 'No OneDrive access token. Complete OAuth setup first.' })
    return
  }

  const itemUrl = `${apiConfig.driveApi}/items/${encodeURIComponent(itemId.trim())}`

  try {
    // Verify the target item is not .password
    const { data: currentItem } = await axios.get(itemUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: { select: 'id,name' },
    })

    if (typeof currentItem?.name === 'string' && currentItem.name.toLowerCase() === '.password') {
      res.status(403).json({ error: 'Renaming .password is not allowed.' })
      return
    }

    const { data: updatedItem } = await axios.patch(
      itemUrl,
      { name: safeNewName },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    )

    res.status(200).json({ item: updatedItem })
  } catch (error: any) {
    const status = error?.response?.status ?? 500
    const graphMsg = error?.response?.data?.error?.message
    res.status(status).json({
      error: graphMsg || 'Failed to rename item.',
      hint:
        status === 403
          ? 'Ensure config/api.config.js includes files.readwrite.all scope and re-run the OAuth setup.'
          : undefined,
    })
  }
}
