import type { OdFolderChildren } from '../types'
import { Dialog, Transition } from '@headlessui/react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import axios from 'axios'
import { FC, FormEvent, Fragment, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'

interface RenameModalProps {
  item: OdFolderChildren | null
  onClose: () => void
  onRenamed: (itemId: string, newName: string, updatedItem?: Partial<OdFolderChildren>) => void
}

const RenameModal: FC<RenameModalProps> = ({ item, onClose, onRenamed }) => {
  const [newName, setNewName] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (item) {
      setNewName(item.name)
      setError('')
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus()
          // Select filename without extension for files
          const dotIdx = !item.folder ? item.name.lastIndexOf('.') : -1
          if (dotIdx > 0) {
            inputRef.current.setSelectionRange(0, dotIdx)
          } else {
            inputRef.current.select()
          }
        }
      }, 50)
    }
  }, [item])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!item) return

    const trimmed = newName.trim()
    if (!trimmed) {
      setError('Name cannot be empty.')
      return
    }
    if (trimmed === item.name) {
      onClose()
      return
    }
    if (trimmed.toLowerCase() === '.password') {
      setError('Cannot rename to .password.')
      return
    }

    setLoading(true)
    setError('')
    try {
      const { data } = await axios.post('/api/rename', {
        itemId: item.id,
        newName: trimmed,
      })
      toast.success(`Renamed to "${trimmed}"`)
      onRenamed(item.id, trimmed, data?.item)
      onClose()
    } catch (err: any) {
      const msg = err?.response?.data?.error || 'Failed to rename item.'
      const hint = err?.response?.data?.hint
      setError(hint ? `${msg} (${hint})` : msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <Transition appear show={Boolean(item)} as={Fragment}>
      <Dialog
        as="div"
        className="fixed inset-0 z-[150] overflow-y-auto"
        onClose={() => {
          if (!loading) onClose()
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
            <div className="my-8 inline-block w-full max-w-md transform overflow-hidden rounded-xl border border-gray-200 bg-white p-6 text-left align-middle shadow-xl transition-all dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
              <div className="flex items-center justify-between border-b border-gray-200 pb-3 dark:border-gray-700">
                <Dialog.Title className="flex items-center space-x-2 text-lg font-semibold">
                  <FontAwesomeIcon icon="pen" className="text-blue-500" />
                  <span>Rename {item?.folder ? 'folder' : 'file'}</span>
                </Dialog.Title>
                <button
                  onClick={onClose}
                  disabled={loading}
                  className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-50 dark:hover:bg-gray-800"
                  aria-label="Close"
                >
                  <FontAwesomeIcon icon="times" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-gray-500">
                    New name
                  </label>
                  <input
                    ref={inputRef}
                    type="text"
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    disabled={loading}
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-gray-600 dark:bg-gray-800"
                  />
                </div>

                {error && (
                  <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-300">
                    {error}
                  </p>
                )}

                <div className="flex justify-end space-x-2 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={loading}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading || !newName.trim()}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
                  >
                    {loading ? 'Renaming...' : 'Rename'}
                  </button>
                </div>
              </form>
            </div>
          </Transition.Child>
        </div>
      </Dialog>
    </Transition>
  )
}

export default RenameModal
