import axios from 'axios'
import type { NextApiRequest, NextApiResponse } from 'next'

import { getAccessToken, getAuthTokenPath } from '.'
import apiConfig from '../../../config/api.config'
import siteConfig from '../../../config/site.config'

const SAFE_ITEM_ID = /^[a-zA-Z0-9!_-]+$/

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function isUnderProtectedRoute(parentPath: string, itemName: string): boolean {
  const decodedParent = safeDecode(parentPath)
  const markerIdx = decodedParent.toLowerCase().indexOf('/root:')
  const relParent = markerIdx >= 0 ? decodedParent.slice(markerIdx + '/root:'.length) : decodedParent
  const baseDir = (siteConfig.baseDirectory || '/').replace(/\/$/, '')
  const stripped =
    baseDir && relParent.toLowerCase().startsWith(baseDir.toLowerCase())
      ? relParent.slice(baseDir.length)
      : relParent
  const fullRelPath = `${stripped}/${safeDecode(itemName)}`.replace(/\/+/g, '/')
  return getAuthTokenPath(fullRelPath) !== ''
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accessToken = await getAccessToken()
  if (!accessToken) {
    res.status(403).json({ error: 'No access token.' })
    return
  }

  const { id = '' } = req.query

  res.setHeader('Cache-Control', apiConfig.cacheControlHeader)

  if (typeof id !== 'string' || !SAFE_ITEM_ID.test(id)) {
    res.status(400).json({ error: 'Invalid driveItem ID.' })
    return
  }

  const itemApi = `${apiConfig.driveApi}/items/${encodeURIComponent(id)}`

  try {
    const { data } = await axios.get(itemApi, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: {
        select: 'id,name,parentReference',
      },
    })

    if (typeof data?.name === 'string' && data.name.toLowerCase() === '.password') {
      res.status(404).json({ error: 'Item not found.' })
      return
    }

    const parentPath = typeof data?.parentReference?.path === 'string' ? data.parentReference.path : ''
    if (parentPath && typeof data?.name === 'string' && isUnderProtectedRoute(parentPath, data.name)) {
      res.status(403).json({ error: 'Access denied.' })
      return
    }

    res.status(200).json(data)
  } catch (error: any) {
    res.status(error?.response?.status ?? 500).json({ error: 'Failed to fetch item.' })
  }
}
