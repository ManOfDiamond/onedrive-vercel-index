import type { OdFolderChildren } from '../types'
import { Dialog, Transition } from '@headlessui/react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import axios from 'axios'
import { ChangeEvent, DragEvent, FC, FormEvent, Fragment, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'

// 3.2 MiB (multiple of 320 KiB as required by Microsoft Graph upload sessions)
const CHUNK_SIZE = 320 * 1024 * 10

interface UploadItem {
  id: string
  file: File
  progress: number
  status: 'queued' | 'uploading' | 'done' | 'error'
  error?: string
}

interface UploadModalProps {
  isOpen: boolean
  onClose: () => void
  currentPath: string
  onUploaded?: (items?: OdFolderChildren[]) => void
}

const formatBytes = (bytes: number): string => {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

const UploadModal: FC<UploadModalProps> = ({ isOpen, onClose, currentPath, onUploaded }) => {
  const [authLoading, setAuthLoading] = useState(true)
  const [configured, setConfigured] = useState(true)
  const [authenticated, setAuthenticated] = useState(false)
  const [authUser, setAuthUser] = useState<string | null>(null)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginLoading, setLoginLoading] = useState(false)
  const [loginError, setLoginError] = useState('')

  const [conflictBehavior, setConflictBehavior] = useState<'rename' | 'replace'>('rename')
  const [queue, setQueue] = useState<UploadItem[]>([])
  const [isUploading, setIsUploading] = useState(false)
  const [isDragging, setIsDragging] = useState(false)

  const [newFolderName, setNewFolderName] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  const decodedPath = (() => {
    try {
      return decodeURIComponent(currentPath || '/')
    } catch {
      return currentPath || '/'
    }
  })()

  const fetchAuthStatus = async () => {
    setAuthLoading(true)
    try {
      const { data } = await axios.get('/api/auth/status')
      setConfigured(Boolean(data.configured))
      setAuthenticated(Boolean(data.authenticated))
      setAuthUser(data.username || null)
    } catch {
      setConfigured(false)
      setAuthenticated(false)
    } finally {
      setAuthLoading(false)
    }
  }

  useEffect(() => {
    if (isOpen) {
      fetchAuthStatus()
      setLoginError('')
    }
  }, [isOpen])

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    setLoginLoading(true)
    setLoginError('')
    try {
      const { data } = await axios.post('/api/auth/login', { username, password })
      setAuthenticated(true)
      setAuthUser(data.username)
      setPassword('')
      toast.success(`Signed in as ${data.username}`)
    } catch (err: any) {
      setLoginError(err?.response?.data?.error || 'Login failed.')
    } finally {
      setLoginLoading(false)
    }
  }

  const handleLogout = async () => {
    try {
      await axios.post('/api/auth/logout')
      setAuthenticated(false)
      setAuthUser(null)
      setQueue([])
      toast.success('Signed out')
    } catch {
      toast.error('Failed to sign out')
    }
  }

  const addFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return
    const items: UploadItem[] = Array.from(files).map(file => ({
      id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      progress: 0,
      status: 'queued',
    }))
    setQueue(prev => [...prev, ...items])
  }

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    addFiles(e.target.files)
    e.target.value = ''
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    addFiles(e.dataTransfer.files)
  }

  const removeQueueItem = (id: string) => {
    setQueue(prev => prev.filter(item => item.id !== id))
  }

  const uploadSingleFile = async (item: UploadItem): Promise<OdFolderChildren | null> => {
    setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'uploading', progress: 0, error: undefined } : q)))

    try {
      const { data } = await axios.post('/api/upload', {
        action: 'createUploadSession',
        path: decodedPath,
        fileName: item.file.name,
        conflictBehavior,
      })

      const uploadUrl: string = data.uploadUrl
      const totalSize = item.file.size

      if (totalSize === 0) {
        // Microsoft Graph upload sessions do not accept 0-byte Content-Range uploads cleanly in all tenants
        throw new Error('Empty (0 B) files are not supported by OneDrive upload sessions.')
      }

      let offset = 0
      let uploadedItem: OdFolderChildren | null = null
      while (offset < totalSize) {
        const end = Math.min(offset + CHUNK_SIZE, totalSize)
        const chunk = item.file.slice(offset, end)

        const resp = await fetch(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Length': String(end - offset),
            'Content-Range': `bytes ${offset}-${end - 1}/${totalSize}`,
          },
          body: chunk,
        })

        if (!resp.ok && resp.status !== 202 && resp.status !== 201 && resp.status !== 200) {
          const text = await resp.text()
          throw new Error(`Upload failed (${resp.status}): ${text.slice(0, 120)}`)
        }

        if (resp.status === 200 || resp.status === 201) {
          try {
            const meta = await resp.json()
            if (meta && meta.id && meta.name) {
              uploadedItem = {
                id: meta.id,
                name: meta.name,
                size: meta.size ?? totalSize,
                lastModifiedDateTime: meta.lastModifiedDateTime || new Date().toISOString(),
                file: meta.file ?? {},
                folder: meta.folder,
                video: meta.video,
                image: meta.image,
              }
            }
          } catch {
            // Fall back to cache-bust refetch if metadata cannot be parsed
          }
        }

        offset = end
        const pct = Math.round((offset / totalSize) * 100)
        setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, progress: pct } : q)))
      }

      setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, status: 'done', progress: 100 } : q)))
      return uploadedItem
    } catch (err: any) {
      const msg = err?.response?.data?.error || err?.message || 'Upload failed.'
      const hint = err?.response?.data?.hint
      setQueue(prev =>
        prev.map(q => (q.id === item.id ? { ...q, status: 'error', error: hint ? `${msg} (${hint})` : msg } : q))
      )
      return null
    }
  }

  const handleStartUpload = async () => {
    const pending = queue.filter(q => q.status === 'queued' || q.status === 'error')
    if (pending.length === 0) return

    setIsUploading(true)
    const uploadedItems: OdFolderChildren[] = []

    for (const item of pending) {
      const meta = await uploadSingleFile(item)
      if (meta) uploadedItems.push(meta)
    }

    setIsUploading(false)

    if (uploadedItems.length > 0) {
      toast.success(`Uploaded ${uploadedItems.length} file${uploadedItems.length > 1 ? 's' : ''}`)
      if (onUploaded) onUploaded(uploadedItems)
    }
  }

  const handleCreateFolder = async (e: FormEvent) => {
    e.preventDefault()
    if (!newFolderName.trim()) return

    setCreatingFolder(true)
    try {
      const { data } = await axios.post('/api/upload', {
        action: 'createFolder',
        path: decodedPath,
        folderName: newFolderName.trim(),
      })
      toast.success(`Created folder "${newFolderName.trim()}"`)
      setNewFolderName('')
      if (onUploaded) {
        onUploaded(data?.folder?.id ? [data.folder as OdFolderChildren] : undefined)
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to create folder.')
    } finally {
      setCreatingFolder(false)
    }
  }

  const hasPending = queue.some(q => q.status === 'queued' || q.status === 'error')

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog
        as="div"
        className="fixed inset-0 z-[150] overflow-y-auto"
        onClose={() => {
          if (!isUploading) onClose()
        }}
      >
        <div className="min-h-screen px-4 text-center">
          <Transition.Child
            as={Fragment}
            enter="ease-out duration-150"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="ease-in duration-100"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
          >
            <Dialog.Overlay className="fixed inset-0 bg-black/40 backdrop-blur-sm" />
          </Transition.Child>

          <span className="inline-block h-screen align-middle" aria-hidden="true">
            &#8203;
          </span>

          <Transition.Child
            as={Fragment}
            enter="ease-out duration-150"
            enterFrom="opacity-0 scale-95"
            enterTo="opacity-100 scale-100"
            leave="ease-in duration-100"
            leaveFrom="opacity-100 scale-100"
            leaveTo="opacity-0 scale-95"
          >
            <div className="my-8 inline-block w-full max-w-lg transform overflow-hidden rounded-xl border border-gray-200 bg-white p-6 text-left align-middle shadow-xl transition-all dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
              <div className="flex items-center justify-between border-b border-gray-200 pb-3 dark:border-gray-700">
                <Dialog.Title className="flex items-center space-x-2 text-lg font-semibold">
                  <FontAwesomeIcon icon={authenticated ? 'cloud-upload-alt' : 'lock'} className="text-blue-500" />
                  <span>{authenticated ? 'Upload to OneDrive' : 'Admin Login'}</span>
                </Dialog.Title>
                <button
                  onClick={onClose}
                  disabled={isUploading}
                  className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
                  aria-label="Close"
                >
                  <FontAwesomeIcon icon="times" />
                </button>
              </div>

              {authLoading ? (
                <div className="py-10 text-center text-sm text-gray-500">Checking login status...</div>
              ) : !configured ? (
                <div className="mt-4 rounded-lg border border-yellow-300 bg-yellow-50 p-4 text-sm text-yellow-900 dark:border-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-200">
                  <p className="font-semibold">Upload login is not configured yet.</p>
                  <p className="mt-1">
                    Set <code className="font-mono">UPLOAD_USERNAME</code>,{' '}
                    <code className="font-mono">UPLOAD_PASSWORD</code>, and{' '}
                    <code className="font-mono">SESSION_SECRET</code> in your Vercel environment variables (or{' '}
                    <code className="font-mono">.env.local</code>) and redeploy.
                  </p>
                </div>
              ) : !authenticated ? (
                <form onSubmit={handleLogin} className="mt-4 space-y-4">
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    Sign in to upload files or create folders inside{' '}
                    <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs dark:bg-gray-800">
                      {decodedPath}
                    </code>
                    .
                  </p>

                  <div>
                    <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-gray-500">
                      Username
                    </label>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={e => setUsername(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-600 dark:bg-gray-800"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-gray-500">
                      Password
                    </label>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-600 dark:bg-gray-800"
                    />
                  </div>

                  {loginError && (
                    <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-300">
                      {loginError}
                    </p>
                  )}

                  <div className="flex justify-end space-x-2 pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100 dark:border-gray-600 dark:hover:bg-gray-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={loginLoading}
                      className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                    >
                      {loginLoading ? 'Signing in...' : 'Sign in'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-xs dark:bg-gray-800">
                    <span className="truncate">
                      Destination: <code className="font-mono font-medium">{decodedPath}</code>
                    </span>
                    <button
                      onClick={handleLogout}
                      disabled={isUploading}
                      className="ml-2 shrink-0 text-red-600 hover:underline disabled:opacity-50 dark:text-red-400"
                    >
                      Sign out{authUser ? ` (${authUser})` : ''}
                    </button>
                  </div>

                  <form onSubmit={handleCreateFolder} className="flex space-x-2">
                    <input
                      type="text"
                      placeholder="New folder name..."
                      value={newFolderName}
                      onChange={e => setNewFolderName(e.target.value)}
                      disabled={creatingFolder || isUploading}
                      className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none dark:border-gray-600 dark:bg-gray-800"
                    />
                    <button
                      type="submit"
                      disabled={creatingFolder || !newFolderName.trim() || isUploading}
                      className="flex items-center space-x-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-800"
                    >
                      <FontAwesomeIcon icon="folder-plus" />
                      <span>{creatingFolder ? 'Creating...' : 'Create'}</span>
                    </button>
                  </form>

                  <div
                    onDragOver={e => {
                      e.preventDefault()
                      setIsDragging(true)
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition ${
                      isDragging
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                        : 'border-gray-300 hover:border-blue-400 dark:border-gray-600 dark:hover:border-blue-500'
                    }`}
                  >
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileChange} />
                    <FontAwesomeIcon icon="cloud-upload-alt" className="mb-2 text-3xl text-blue-500" />
                    <p className="text-sm font-medium">Drop files here or click to browse</p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      Uploads directly to OneDrive (no 4.5 MB Vercel limit)
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-400">
                    <span>If file already exists:</span>
                    <select
                      value={conflictBehavior}
                      onChange={e => setConflictBehavior(e.target.value as 'rename' | 'replace')}
                      disabled={isUploading}
                      className="rounded border border-gray-300 bg-white px-2 py-1 text-xs dark:border-gray-600 dark:bg-gray-800"
                    >
                      <option value="rename">Auto-rename</option>
                      <option value="replace">Replace existing</option>
                    </select>
                  </div>

                  {queue.length > 0 && (
                    <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                      {queue.map(item => (
                        <div key={item.id} className="rounded bg-gray-50 p-2 text-xs dark:bg-gray-800">
                          <div className="flex items-center justify-between">
                            <span className="truncate font-medium">{item.file.name}</span>
                            <div className="ml-2 flex shrink-0 items-center space-x-2">
                              <span className="text-gray-500">{formatBytes(item.file.size)}</span>
                              {item.status === 'done' && (
                                <FontAwesomeIcon icon={['far', 'check-circle']} className="text-green-500" />
                              )}
                              {item.status === 'queued' && !isUploading && (
                                <button
                                  onClick={() => removeQueueItem(item.id)}
                                  className="text-gray-400 hover:text-red-500"
                                  aria-label="Remove file"
                                >
                                  <FontAwesomeIcon icon="times" />
                                </button>
                              )}
                            </div>
                          </div>
                          {(item.status === 'uploading' || item.status === 'done') && (
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                              <div
                                className={`h-full transition-all ${
                                  item.status === 'done' ? 'bg-green-500' : 'bg-blue-500'
                                }`}
                                style={{ width: `${item.progress}%` }}
                              />
                            </div>
                          )}
                          {item.error && <p className="mt-1 text-red-600 dark:text-red-400">{item.error}</p>}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end space-x-2 pt-2">
                    <button
                      type="button"
                      onClick={onClose}
                      disabled={isUploading}
                      className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-800"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={handleStartUpload}
                      disabled={isUploading || !hasPending}
                      className="flex items-center space-x-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      <FontAwesomeIcon icon="upload" />
                      <span>{isUploading ? 'Uploading...' : 'Start upload'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </Transition.Child>
        </div>
      </Dialog>
    </Transition>
  )
}

export default UploadModal
