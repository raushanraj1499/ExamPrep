import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  LoaderCircle,
  Upload,
  X,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, fileUrl, uploadFile } from './api.js'

export function Spinner({ size = 18 }) {
  return <LoaderCircle size={size} className="spin" aria-hidden="true" />
}

export function Markdown({ children }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{ a: ({ children: text }) => <span>{text}</span>, img: () => null }}
    >
      {children || ''}
    </ReactMarkdown>
  )
}

export function Status({ value }) {
  const labels = {
    ready: 'Ready',
    queued: 'Queued',
    processing: 'Indexing',
    failed: 'Needs attention',
    paused: 'Paused',
    running: 'In progress',
    completed: 'Complete',
  }
  return (
    <span className={`status status-${value}`}>
      {value === 'processing' || value === 'running' ? (
        <Spinner size={12} />
      ) : value === 'ready' || value === 'completed' ? (
        <Check size={12} />
      ) : null}
      {labels[value] || value}
    </span>
  )
}

export function ErrorBox({ error, onDismiss }) {
  if (!error) return null
  return (
    <div className="error-box" role="alert">
      <AlertCircle size={19} />
      <div>
        <strong>
          {error.code === 'rate_limited'
            ? 'Generation is on a short break'
            : 'Something needs your attention'}
        </strong>
        <p>
          {error.message || String(error)}
          {error.retryAfter ? ` Try again in about ${error.retryAfter} seconds.` : ''}
        </p>
      </div>
      {onDismiss && (
        <button className="icon-button" onClick={onDismiss} aria-label="Dismiss error">
          <X size={16} />
        </button>
      )}
    </div>
  )
}

export function Modal({ title, subtitle, children, onClose, wide = false }) {
  const dialog = useRef(null)
  useEffect(() => {
    const previous = document.activeElement
    const element = dialog.current
    if (!element.open) element.showModal()
    return () => {
      element.close()
      previous?.focus?.()
    }
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      className={`modal ${wide ? 'modal-wide' : ''}`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) onClose()
      }}
    >
      <div className="modal-header">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Close dialog">
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  )
}

export function UploadModal({ onClose, onComplete, notify, limits }) {
  const [tab, setTab] = useState('files')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [dragging, setDragging] = useState(false)
  const input = useRef(null)

  async function upload(files) {
    if (busy || !files.length) return
    setBusy(true)
    setError(null)
    const queue = Array.from(files).map((file) => ({ file, progress: 0, status: 'waiting' }))
    setItems(queue)
    let accepted = 0
    for (let index = 0; index < queue.length; index++) {
      const update = (patch) =>
        setItems((old) => old.map((item, i) => (i === index ? { ...item, ...patch } : item)))
      try {
        const file = queue[index].file
        if (!/\.(pdf|txt|md|markdown)$/i.test(file.name))
          throw new Error('Use PDF, TXT, or Markdown files.')
        if (file.size > (limits?.upload_mb || 20) * 1024 * 1024)
          throw new Error(`Maximum file size is ${limits?.upload_mb || 20} MB.`)
        update({ status: 'uploading' })
        const result = await uploadFile(file, (progress) => update({ progress }))
        update({ status: result.duplicate ? 'already in library' : 'added', progress: 100 })
        accepted++
        onComplete()
      } catch (err) {
        update({ status: 'failed', message: err.message })
      }
    }
    setBusy(false)
    if (accepted)
      notify(`${accepted} document${accepted > 1 ? 's' : ''} added or already in your library.`)
  }

  async function saveNote(event) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const result = await api('/notes', { method: 'POST', body: { title, text } })
      onComplete()
      notify(
        result.duplicate
          ? 'These notes are already in your library.'
          : 'Notes added. Indexing will start shortly.',
      )
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Add to your library"
      subtitle="Bring your study material together in one place."
      onClose={busy ? () => {} : onClose}
    >
      <div className="segmented">
        <button
          className={tab === 'files' ? 'active' : ''}
          disabled={busy}
          onClick={() => setTab('files')}
        >
          Upload files
        </button>
        <button
          className={tab === 'paste' ? 'active' : ''}
          disabled={busy}
          onClick={() => setTab('paste')}
        >
          Paste notes
        </button>
      </div>
      <ErrorBox error={error} />
      {tab === 'files' ? (
        <>
          <button
            className={`dropzone ${dragging ? 'dragging' : ''}`}
            disabled={busy}
            onClick={() => input.current.click()}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              upload(event.dataTransfer.files)
            }}
          >
            <span className="upload-orb">
              <Upload size={25} />
            </span>
            <strong>{busy ? 'Adding your documents…' : 'Drop your notes here'}</strong>
            <span>or click to browse your files</span>
            <small>PDF, TXT, MD · up to {limits?.upload_mb || 20} MB each</small>
          </button>
          <input
            ref={input}
            type="file"
            multiple
            accept=".pdf,.txt,.md,.markdown"
            className="sr-only"
            onChange={(event) => {
              upload(event.target.files)
              event.target.value = ''
            }}
          />
          <div className="upload-list">
            {items.map((item, index) => (
              <div className="upload-item" key={`${item.file.name}-${index}`}>
                <FileText size={18} />
                <div>
                  <strong>{item.file.name}</strong>
                  <small>{item.message || item.status}</small>
                  {item.status === 'uploading' && <progress value={item.progress} max="100" />}
                </div>
                {item.status === 'added' || item.status === 'already in library' ? (
                  <Check size={18} className="success-text" />
                ) : item.status === 'uploading' ? (
                  <Spinner />
                ) : null}
              </div>
            ))}
          </div>
          <p className="helper-text">
            Text-based documents work best. Scanned pages and handwritten notes need a text-based
            version. The first upload downloads the search model.
          </p>
          <div className="modal-footer">
            <button className="button primary" disabled={busy} onClick={onClose}>
              {busy ? (
                <>
                  <Spinner /> Uploading
                </>
              ) : (
                'Done'
              )}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={saveNote}>
          <label className="field-label" htmlFor="note-title">
            Note title
          </label>
          <input
            id="note-title"
            className="text-input"
            placeholder="e.g. Neural networks — lecture 04"
            maxLength={120}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            required
          />
          <label className="field-label" htmlFor="note-text">
            Your notes
          </label>
          <textarea
            id="note-text"
            className="text-input note-text"
            placeholder="Paste your lecture notes, definitions, or study material…"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={500000}
            required
          />
          <div className="modal-footer">
            <span className="helper-text">Stored locally on your computer</span>
            <button className="button primary" disabled={busy || !title.trim() || !text.trim()}>
              {busy ? <Spinner /> : <BookOpen size={17} />}Add notes
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}

export function Citation({ citation, onOpen }) {
  return (
    <button
      className="citation"
      title={`${citation.name} — ${citation.kind === 'pdf' ? `page ${citation.page}` : 'text passage'}`}
      onClick={() => onOpen(citation)}
    >
      {citation.label}
    </button>
  )
}

export function Claims({ claims, citations, onOpen }) {
  const lookup = Object.fromEntries(citations.map((source) => [source.label, source]))
  return (
    <div className="claims">
      {claims.map((claim, index) => (
        <div className="claim" key={index}>
          <Markdown>{claim.text}</Markdown>
          <span className="inline-citations">
            {claim.citation_labels.map(
              (label) =>
                lookup[label] && <Citation key={label} citation={lookup[label]} onOpen={onOpen} />,
            )}
          </span>
        </div>
      ))}
    </div>
  )
}

export function SourcePanel({ source, onClose }) {
  const [page, setPage] = useState(source.page || 1)
  const [tab, setTab] = useState('text')
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    setPage(source.page || 1)
    setTab('text')
  }, [source])
  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError(null)
    api(`/documents/${source.document_id}/pages/${page}`, { signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (err.name !== 'AbortError') setError(err)
      })
    return () => controller.abort()
  }, [source.document_id, page])
  const originalPage = page === source.page
  const text = data?.text || ''
  const start = originalPage && source.start_offset != null ? source.start_offset : -1
  const end = originalPage && source.end_offset != null ? source.end_offset : -1
  return (
    <Modal title="Source reader" subtitle={source.name} onClose={onClose} wide>
      <div className="reader-toolbar">
        <div className="segmented compact">
          <button className={tab === 'text' ? 'active' : ''} onClick={() => setTab('text')}>
            Extracted text
          </button>
          {source.kind === 'pdf' && (
            <button className={tab === 'pdf' ? 'active' : ''} onClick={() => setTab('pdf')}>
              Original PDF
            </button>
          )}
        </div>
        <a
          className="icon-button"
          href={fileUrl(source.document_id, page)}
          target="_blank"
          rel="noreferrer"
          title="Open original file"
          aria-label="Open original file"
        >
          <ExternalLink size={18} />
        </a>
      </div>
      <ErrorBox error={error} />
      {tab === 'pdf' ? (
        <iframe
          className="pdf-viewer"
          title={`${source.name}, page ${page}`}
          src={fileUrl(source.document_id, page)}
        />
      ) : (
        <div className="source-page">
          {!data && !error ? (
            <div className="loading-state">
              <Spinner />
              Loading page…
            </div>
          ) : text ? (
            <pre>
              {start >= 0 ? (
                <>
                  {text.slice(0, start)}
                  <mark>{text.slice(start, end)}</mark>
                  {text.slice(end)}
                </>
              ) : (
                text
              )}
            </pre>
          ) : (
            !error && <p className="muted">No readable text was extracted from this page.</p>
          )}
        </div>
      )}
      <div className="reader-footer">
        <span>
          {source.kind === 'pdf'
            ? `Page ${page}${data ? ` of ${data.page_count}` : ''}`
            : 'Text document'}
        </span>
        <div>
          <button
            className="icon-button"
            disabled={page <= 1}
            onClick={() => setPage((old) => old - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft size={19} />
          </button>
          <button
            className="icon-button"
            disabled={!data || page >= data.page_count}
            onClick={() => setPage((old) => old + 1)}
            aria-label="Next page"
          >
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
    </Modal>
  )
}
