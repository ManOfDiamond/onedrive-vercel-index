import { posix as pathPosix } from 'path'
import type { NextApiRequest, NextApiResponse } from 'next'
import axios from 'axios'

import apiConfig from '../../../config/api.config'
import { encodePath, getAccessToken } from './index'
import { getUploadAuthConfig, isSameOrigin, verifyUploadSession } from '../../utils/uploadAuth'

const ALLOWED_CONFLICT_BEHAVIORS = ['rename', 'replace', 'fail']
const INVALID_NAME_REGEX = /[<>:"/\\|?*\x00-\x1f]/

function sanitizeItemName(rawName: unknown): string | null {
  if (typeof rawName !== 'string') return null
  const trimmed = rawName.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') return null
  if (trimmed.toLowerCase() === '.password') return null
  if (INVALID_NAME_REGEX.test(trimmed)) return null
  return trimmed
}

function sanitizeFolderPath(rawPath: unknown): string {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return '/'
  let decoded = rawPath
  try {
    decoded = decodeURIComponent(rawPath)
  } catch {
    decoded = rawPath
  }
  return pathPosix.resolve('/', pathPosix.normalize(decoded)).replace(/\/$/, '') || '/'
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
      error: 'Upload is not configured. Set UPLOAD_USERNAME, UPLOAD_PASSWORD, and SESSION_SECRET in environment variables.',
    })
    return
  }

  const session = verifyUploadSession(req)
  if (!session.authenticated) {
    res.status(401).json({ error: 'Authentication required.' })
    return
  }

  const accessToken = await getAccessToken()
  if (!accessToken) {
    res.status(403).json({ error: 'No OneDrive access token. Complete OAuth setup first.' })
    return
  }

  const { action = 'createUploadSession', path = '/', fileName, folderName, conflictBehavior = 'rename' } = req.body || {}
  const cleanDirPath = sanitizeFolderPath(path)

  try {
    if (action === 'createFolder') {
      const safeFolder = sanitizeItemName(folderName)
      if (!safeFolder) {
        res.status(400).json({ error: 'Invalid folder name.' })
        return
      }

      const encodedDir = encodePath(cleanDirPath)
      const createUrl = `${apiConfig.driveApi}/root${encodedDir}${encodedDir ? ':' : ''}/children`

      const { data } = await axios.post(
        createUrl,
        {
          name: safeFolder,
          folder: {},
          '@microsoft.graph.conflictBehavior': 'rename',
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        }
      )

      res.status(200).json({ folder: data })
      return
    }

    const safeFileName = sanitizeItemName(fileName)
    if (!safeFileName) {
      res.status(400).json({ error: 'Invalid file name.' })
      return
    }

    const safeConflict = ALLOWED_CONFLICT_BEHAVIORS.includes(conflictBehavior) ? conflictBehavior : 'rename'
    const targetFilePath = pathPosix.join(cleanDirPath, safeFileName)
    const encodedTarget = encodePath(targetFilePath)
    const sessionUrl = `${apiConfig.driveApi}/root${encodedTarget}:/createUploadSession`

    const { data } = await axios.post(
      sessionUrl,
      {
        item: {
          '@microsoft.graph.conflictBehavior': safeConflict,
          name: safeFileName,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
      }
    )

    res.status(200).json({
      uploadUrl: data.uploadUrl,
      expirationDateTime: data.expirationDateTime,
      targetPath: targetFilePath,
    })
  } catch (error: any) {
    const status = error?.response?.status ?? 500
    const graphMsg = error?.response?.data?.error?.message
    res.status(status).json({
      error: graphMsg || 'Failed to communicate with OneDrive API.',
      hint:
        status === 403
          ? 'Ensure config/api.config.js includes files.readwrite.all scope and re-run the OAuth setup.'
          : undefined,
    })
  }
}
