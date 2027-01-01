import { posix as pathPosix } from 'path'

import type { NextApiRequest, NextApiResponse } from 'next'
import axios, { AxiosResponseHeaders } from 'axios'
import Cors from 'cors'

import { driveApi, cacheControlHeader } from '../../../config/api.config'
import { encodePath, getAccessToken, checkAuthRoute } from '.'

// CORS middleware for raw links: https://nextjs.org/docs/api-routes/api-middlewares
export function runCorsMiddleware(req: NextApiRequest, res: NextApiResponse) {
  const cors = Cors({ methods: ['GET', 'HEAD'] })
  return new Promise((resolve, reject) => {
    cors(req, res, result => {
      if (result instanceof Error) {
        return reject(result)
      }

      return resolve(result)
    })
  })
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accessToken = await getAccessToken()
  if (!accessToken) {
    res.status(403).json({ error: 'No access token.' })
    return
  }

  const { path = '/', odpt = '', proxy = false, urlOnly = '' } = req.query

  // Sometimes the path parameter is defaulted to '[...path]' which we need to handle
  if (path === '[...path]') {
    res.status(400).json({ error: 'No path specified.' })
    return
  }
  // If the path is not a valid path, return 400
  if (typeof path !== 'string') {
    res.status(400).json({ error: 'Path query invalid.' })
    return
  }
  const cleanPath = pathPosix.resolve('/', pathPosix.normalize(path))

  // Never serve .password files
  if (pathPosix.basename(cleanPath).toLowerCase() === '.password') {
    res.status(404).json({ error: 'File not found.' })
    return
  }

  // Handle protected routes authentication
  const odTokenHeader = (typeof req.headers['od-protected-token'] === 'string' ? req.headers['od-protected-token'] : '') || (typeof odpt === 'string' ? odpt : '')

  const { code, message } = await checkAuthRoute(cleanPath, accessToken, odTokenHeader)
  // Status code other than 200 means user has not authenticated yet
  if (code !== 200) {
    res.status(code).json({ error: message })
    return
  }
  // If message is empty, then the path is not protected.
  // Conversely, protected routes are not allowed to serve from cache.
  if (message !== '') {
    res.setHeader('Cache-Control', 'no-store')
  } else {
    res.setHeader('Cache-Control', cacheControlHeader)
  }

  await runCorsMiddleware(req, res)
  try {
    // Handle response from OneDrive API
    const requestUrl = `${driveApi}/root${encodePath(cleanPath)}`
    const { data } = await axios.get(requestUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: {
        // OneDrive international version fails when only selecting the downloadUrl (what a stupid bug)
        select: 'id,size,@microsoft.graph.downloadUrl',
      },
    })

    if ('@microsoft.graph.downloadUrl' in data) {
      const downloadUrl = data['@microsoft.graph.downloadUrl'] as string

      // Return the direct SharePoint/OneDrive CDN URL so video players send Range requests
      // straight to Microsoft CDN instead of hitting /api/raw (and Graph API) on every seek/chunk.
      if (urlOnly === '1' || urlOnly === 'true') {
        res.status(200).json({ url: downloadUrl })
        return
      }

      // Only proxy raw file content response for files up to 4MB
      if (proxy && 'size' in data && data['size'] < 4194304) {
        const { headers, data: stream } = await axios.get(downloadUrl, {
          responseType: 'stream',
        })
        headers['Cache-Control'] = message !== '' ? 'no-store' : cacheControlHeader
        headers['X-Content-Type-Options'] = 'nosniff'
        // Send data stream as response
        res.writeHead(200, headers as AxiosResponseHeaders)
        stream.pipe(res)
      } else {
        res.redirect(302, downloadUrl)
      }
    } else {
      res.status(404).json({ error: 'No download url found.' })
    }
    return
  } catch (error: any) {
    res.status(error?.response?.status ?? 500).json({ error: 'Failed to fetch raw file.' })
    return
  }
}
