import type { OdFileObject } from '../../types'

import { FC, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next'

import axios from 'axios'
import toast from 'react-hot-toast'
import Plyr from 'plyr-react'
import { useAsync } from 'react-async-hook'
import { useClipboard } from 'use-clipboard-copy'

import { getBaseUrl } from '../../utils/getBaseUrl'
import { getExtension } from '../../utils/getFileIcon'
import { getStoredToken } from '../../utils/protectedRouteHandler'

import { DownloadButton } from '../DownloadBtnGtoup'
import { DownloadBtnContainer, PreviewContainer } from './Containers'
import FourOhFour from '../FourOhFour'
import Loading from '../Loading'
import CustomEmbedLinkMenu from '../CustomEmbedLinkMenu'

import 'plyr-react/plyr.css'

const VideoPlayer: FC<{
  videoName: string
  videoUrl: string
  width?: number
  height?: number
  thumbnail: string
  subtitle: string
  isFlv: boolean
  mpegts: any
}> = ({ videoName, videoUrl, width, height, thumbnail, subtitle, isFlv, mpegts }) => {
  const [subtitleBlobUrl, setSubtitleBlobUrl] = useState<string>('')

  useEffect(() => {
    let active = true
    let createdUrl = ''

    axios
      .get(subtitle, { responseType: 'blob' })
      .then(resp => {
        if (!active) return
        createdUrl = URL.createObjectURL(resp.data)
        setSubtitleBlobUrl(createdUrl)
      })
      .catch(() => {
        if (active) setSubtitleBlobUrl('')
      })

    return () => {
      active = false
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl)
      }
    }
  }, [subtitle])

  useEffect(() => {
    if (!isFlv || !mpegts) return
    const video = document.getElementById('plyr') as HTMLMediaElement | null
    if (!video) return

    const flv = mpegts.createPlayer({ url: videoUrl, type: 'flv' })
    flv.attachMediaElement(video)
    flv.load()

    return () => {
      try {
        flv.unload()
        flv.detachMediaElement()
        flv.destroy()
      } catch {
        // Ignore cleanup errors on unmount
      }
    }
  }, [videoUrl, isFlv, mpegts])

  // Memoize source/options so Plyr does not tear down and glitch on unrelated re-renders
  const plyrSource = useMemo(() => {
    const source: Record<string, any> = {
      type: 'video',
      title: videoName,
      poster: thumbnail,
    }
    if (subtitleBlobUrl) {
      source.tracks = [{ kind: 'captions', label: videoName, src: subtitleBlobUrl, default: true }]
    }
    if (!isFlv) {
      source.sources = [{ src: videoUrl }]
    }
    return source as Plyr.SourceInfo
  }, [videoName, thumbnail, subtitleBlobUrl, isFlv, videoUrl])

  const plyrOptions = useMemo<Plyr.Options>(
    () => ({
      ratio: `${width ?? 16}:${height ?? 9}`,
      fullscreen: { iosNative: true },
    }),
    [width, height]
  )

  return <Plyr id="plyr" source={plyrSource} options={plyrOptions} />
}

const VideoPreview: FC<{ file: OdFileObject }> = ({ file }) => {
  const { asPath } = useRouter()
  const hashedToken = getStoredToken(asPath)
  const clipboard = useClipboard()

  const [menuOpen, setMenuOpen] = useState(false)
  const { t } = useTranslation()

  const thumbnail = `/api/thumbnail/?path=${asPath}&size=large${hashedToken ? `&odpt=${hashedToken}` : ''}`
  const vtt = `${asPath.substring(0, asPath.lastIndexOf('.'))}.vtt`
  const subtitle = `/api/raw/?path=${vtt}${hashedToken ? `&odpt=${hashedToken}` : ''}`
  const rawVideoUrl = `/api/raw/?path=${asPath}${hashedToken ? `&odpt=${hashedToken}` : ''}`

  // Resolve the direct SharePoint/OneDrive CDN URL once so every Range seek/chunk
  // goes straight to Microsoft CDN instead of hitting /api/raw concurrently.
  const { result: resolvedVideoUrl, loading: urlLoading } = useAsync(async () => {
    try {
      const { data } = await axios.get<{ url?: string }>(`${rawVideoUrl}&urlOnly=1`)
      if (data?.url) return data.url
    } catch {
      // Fall back to /api/raw redirect if direct URL lookup fails
    }
    return rawVideoUrl
  }, [rawVideoUrl])

  const isFlv = getExtension(file.name) === 'flv'
  const {
    loading: flvLoading,
    error,
    result: mpegts,
  } = useAsync(async () => {
    if (isFlv) {
      return (await import('mpegts.js')).default
    }
  }, [isFlv])

  return (
    <>
      <CustomEmbedLinkMenu path={asPath} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
      <PreviewContainer>
        {error ? (
          <FourOhFour errorMsg={error.message} />
        ) : urlLoading || (flvLoading && isFlv) ? (
          <Loading loadingText={isFlv ? t('Loading FLV extension...') : t('Loading ...')} />
        ) : (
          <VideoPlayer
            videoName={file.name}
            videoUrl={resolvedVideoUrl || rawVideoUrl}
            width={file.video?.width}
            height={file.video?.height}
            thumbnail={thumbnail}
            subtitle={subtitle}
            isFlv={isFlv}
            mpegts={mpegts}
          />
        )}
      </PreviewContainer>

      <DownloadBtnContainer>
        <div className="flex flex-wrap justify-center gap-2">
          <DownloadButton
            onClickCallback={() => window.open(rawVideoUrl)}
            btnColor="blue"
            btnText={t('Download')}
            btnIcon="file-download"
          />
          <DownloadButton
            onClickCallback={() => {
              clipboard.copy(`${getBaseUrl()}${rawVideoUrl}`)
              toast.success(t('Copied direct link to clipboard.'))
            }}
            btnColor="pink"
            btnText={t('Copy direct link')}
            btnIcon="copy"
          />
          <DownloadButton
            onClickCallback={() => setMenuOpen(true)}
            btnColor="teal"
            btnText={t('Customise link')}
            btnIcon="pen"
          />

          <DownloadButton
            onClickCallback={() => window.open(`iina://weblink?url=${getBaseUrl()}${rawVideoUrl}`)}
            btnText="IINA"
            btnImage="/players/iina.png"
          />
          <DownloadButton
            onClickCallback={() => window.open(`vlc://${getBaseUrl()}${rawVideoUrl}`)}
            btnText="VLC"
            btnImage="/players/vlc.png"
          />
          <DownloadButton
            onClickCallback={() => window.open(`potplayer://${getBaseUrl()}${rawVideoUrl}`)}
            btnText="PotPlayer"
            btnImage="/players/potplayer.png"
          />
          <DownloadButton
            onClickCallback={() => window.open(`nplayer-http://${window?.location.hostname ?? ''}${rawVideoUrl}`)}
            btnText="nPlayer"
            btnImage="/players/nplayer.png"
          />
        </div>
      </DownloadBtnContainer>
    </>
  )
}

export default VideoPreview
