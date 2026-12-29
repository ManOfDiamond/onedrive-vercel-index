import axios from 'axios'
import type { NextApiRequest, NextApiResponse } from 'next'

import { encodePath, getAccessToken, getAuthTokenPath } from '.'
import apiConfig from '../../../config/api.config'
import siteConfig from '../../../config/site.config'

const SAFE_ITEM_ID = /^[a-zA-Z0-9!_-]+$/

/**
 * Sanitize the search query
 *
 * @param query User search query, which may contain special characters
 * @returns Sanitised query string, which:
 * - encodes the '<' and '>' characters,
 * - replaces '?' and '/' characters with ' ',
 * - replaces ''' with ''''
 * Reference: https://stackoverflow.com/questions/41491222/single-quote-escaping-in-microsoft-graph.
 */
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

  // Avoid caching search results that depend on protected-route filtering
  res.setHeader('Cache-Control', 'no-store')

  if (typeof searchQuery !== 'string' || !searchQuery.trim()) {
    res.status(200).json([])
    return
  }

  // Construct Microsoft Graph Search API URL, and perform search only under the base directory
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

    // SharePoint / OneDrive for Business omits parentReference.path in /search responses.
    // Resolve missing paths server-side and FAIL CLOSED if a path cannot be verified.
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
            // Fail closed when parent path cannot be resolved
            return null
          }
        }

        // Fail closed if path is still missing
        if (!parentPath) {
          return null
        }

        if (isUnderProtectedRoute(parentPath, item.name)) {
          return null
        }

        return item
      })
    )

    res.status(200).json(checked.filter(Boolean))
  } catch (error: any) {
    res.status(error?.response?.status ?? 500).json({ error: 'Search request failed.' })
  }
}
