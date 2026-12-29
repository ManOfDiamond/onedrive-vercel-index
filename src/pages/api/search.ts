import axios from 'axios'
import type { NextApiRequest, NextApiResponse } from 'next'

import { checkAuthRoute, encodePath, getAccessToken, getAuthTokenPath } from '.'
import apiConfig from '../../../config/api.config'
import siteConfig from '../../../config/site.config'
import { verifyUploadSession } from '../../utils/uploadAuth'

const SAFE_ITEM_ID = /^[a-zA-Z0-9!_-]+$/

function sanitiseQuery(query: string): string {
  const sanitisedQuery = query
    .replace(/'/g, "''")
    .replace('<', ' &lt; ')
    .replace('>', ' &gt; ')
    .replace('?', ' ')
    .replace('/', ' ')
  return encodeURIComponent(sanitisedQuery)
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function getItemRelativePath(parentPath: string, itemName: string): string {
  const decodedParent = safeDecode(parentPath)
  const markerIdx = decodedParent.toLowerCase().indexOf('/root:')
  const relParent = markerIdx >= 0 ? decodedParent.slice(markerIdx + '/root:'.length) : decodedParent
  const baseDir = (siteConfig.baseDirectory || '/').replace(/\/$/, '')
  const stripped =
    baseDir && relParent.toLowerCase().startsWith(baseDir.toLowerCase())
      ? relParent.slice(baseDir.length)
      : relParent
  return `${stripped}/${safeDecode(itemName)}`.replace(/\/+/g, '/')
}

function parseTokenMap(header: unknown): Record<string, string> {
  if (typeof header !== 'string' || !header.trim()) return {}
  try {
    const parsed = JSON.parse(header)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    Object.keys(parsed).forEach(k => {
      if (typeof parsed[k] === 'string') {
        const normalizedKey = k.toLowerCase().replace(/\/$/, '') + '/.password'
        out[normalizedKey] = parsed[k]
      }
    })
    return out
  } catch {
    return {}
  }
}

interface SearchItem {
  id: string
  name?: string
  file?: unknown
  folder?: unknown
  parentReference?: { path?: string; [key: string]: unknown }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accessToken = await getAccessToken()
  if (!accessToken) {
    res.status(403).json({ error: 'No access token.' })
    return
  }

  const { q: searchQuery = '' } = req.query

  // Never cache search results since visibility depends on caller auth state
  res.setHeader('Cache-Control', 'no-store')

  if (typeof searchQuery !== 'string' || !searchQuery.trim()) {
    res.status(200).json([])
    return
  }

  const isAdmin = verifyUploadSession(req).authenticated
  const tokenMap = parseTokenMap(req.headers['od-protected-tokens'])
  const authResultCache: Record<string, Promise<boolean>> = {}

  const canAccessProtectedPath = (relPath: string, authTokenPath: string): Promise<boolean> => {
    if (isAdmin) return Promise.resolve(true)
    const token = tokenMap[authTokenPath]
    if (!token) return Promise.resolve(false)
    if (!authResultCache[authTokenPath]) {
      authResultCache[authTokenPath] = checkAuthRoute(relPath, accessToken, token)
        .then(r => r.code === 200)
        .catch(() => false)
    }
    return authResultCache[authTokenPath]
  }

  const searchRootPath = encodePath('/')
  const encodedPath = searchRootPath === '' ? searchRootPath : searchRootPath + ':'
  const searchApi = `${apiConfig.driveApi}/root${encodedPath}/search(q='${sanitiseQuery(searchQuery)}')`

  try {
    const { data } = await axios.get(searchApi, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: {
        select: 'id,name,file,folder,parentReference',
        top: siteConfig.maxItems,
      },
    })

    const rawItems: SearchItem[] = Array.isArray(data.value) ? data.value : []

    const checked = await Promise.all(
      rawItems.map(async item => {
        if (typeof item?.name !== 'string' || item.name.toLowerCase() === '.password') {
          return null
        }

        let parentPath = typeof item.parentReference?.path === 'string' ? item.parentReference.path : ''

        if (!parentPath) {
          if (typeof item.id !== 'string' || !SAFE_ITEM_ID.test(item.id)) {
            return null
          }
          try {
            const { data: meta } = await axios.get(`${apiConfig.driveApi}/items/${encodeURIComponent(item.id)}`, {
              headers: { Authorization: `Bearer ${accessToken}` },
              params: { select: 'id,name,parentReference' },
            })
            parentPath = typeof meta?.parentReference?.path === 'string' ? meta.parentReference.path : ''
            if (parentPath) {
              item.parentReference = { ...item.parentReference, ...meta.parentReference }
            }
          } catch {
            return isAdmin ? item : null
          }
        }

        if (!parentPath) {
          return isAdmin ? item : null
        }

        const relPath = getItemRelativePath(parentPath, item.name)
        const authTokenPath = getAuthTokenPath(relPath)
        if (authTokenPath !== '') {
          const allowed = await canAccessProtectedPath(relPath, authTokenPath)
          if (!allowed) return null
        }

        return item
      })
    )

    res.status(200).json(checked.filter(Boolean))
  } catch (error: any) {
    res.status(error?.response?.status ?? 500).json({ error: 'Search request failed.' })
  }
}
