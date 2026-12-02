import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  Sparkles,
  Search,
  Library,
  History,
  Settings,
  Plus,
  FileText,
  Check,
  ChevronDown,
  ChevronRight,
  X,
  Trash2,
  RefreshCw,
  PanelLeft,
  Layers,
  ShieldCheck,
  Quote,
  Download,
  Copy,
  CircleHelp,
  FolderOpen,
  SlidersHorizontal,
  Zap,
  AlertCircle,
  CheckCheck,
} from 'lucide-react'
import { api } from './api.js'
import {
  Claims,
  ErrorBox,
  Markdown,
  Modal,
  SourcePanel,
  Spinner,
  Status,
  UploadModal,
} from './components.jsx'

const tabs = [
  { id: 'workspace', label: 'Study workspace', icon: Sparkles },
  { id: 'library', label: 'My library', icon: Library },
  { id: 'summaries', label: 'Summaries', icon: Layers },
  { id: 'history', label: 'Recent questions', icon: History },
]
const statusLabels = {
  answered: 'Grounded in your notes',
  partial: 'Partial answer',
  not_found: 'Not enough evidence',
  needs_clarification: 'A little more context needed',
  conflicting_sources: 'Sources disagree',
}
const prompts = [
  'Explain a concept from my notes',
  'Compare two topics in my material',
  'What definitions should I revise?',
]
const bytes = (value) =>
  value > 1024 * 1024
    ? `${(value / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(value / 1024))} KB`
const date = (value) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export default function App() {
  const [view, setView] = useState('workspace')
  const [documents, setDocuments] = useState([])
  const [selected, setSelected] = useState([])
  const [health, setHealth] = useState(null)
  const [offline, setOffline] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState('hybrid')
  const [busy, setBusy] = useState('')
  const [results, setResults] = useState(null)
  const [answer, setAnswer] = useState(null)
  const [error, setError] = useState(null)
  const [source, setSource] = useState(null)
  const [toast, setToast] = useState('')
  const [history, setHistory] = useState([])
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState(null)
  const [summaryJob, setSummaryJob] = useState(null)
  const [summaryBusy, setSummaryBusy] = useState(false)
  const [summaryError, setSummaryError] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkResult, setCheckResult] = useState(null)
  const [checkError, setCheckError] = useState(null)
  const known = useRef(new Set())
  const requestId = useRef(0)
  const summaryRequestId = useRef(0)
  const questionInput = useRef(null)

  const notify = useCallback((message) => setToast(message), [])
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(''), 4500)
      return () => clearTimeout(timer)
    }
  }, [toast])

  const refresh = useCallback(async () => {
    try {
      const [library, status] = await Promise.all([api('/documents'), api('/health')])
      setDocuments(library.documents)
      setHealth(status)
      setOffline(false)
      const ready = library.documents.filter((doc) => doc.status === 'ready').map((doc) => doc.id)
      const additions = ready.filter((id) => !known.current.has(id))
      setSelected((old) => [...new Set([...old.filter((id) => ready.includes(id)), ...additions])])
      known.current = new Set(ready)
    } catch {
      setOffline(true)
    }
  }, [])

  useEffect(() => {
    refresh()
    const timer = setInterval(refresh, 4000)
    return () => clearInterval(timer)
  }, [refresh])

  const loadHistory = useCallback(async () => {
    setHistoryBusy(true)
    setHistoryError(null)
    try {
      setHistory((await api('/history')).history)
    } catch (err) {
      setHistoryError(err)
    } finally {
      setHistoryBusy(false)
    }
  }, [])
  useEffect(() => {
    if (view === 'history') loadHistory()
  }, [view, loadHistory])

  useEffect(() => {
    if (!summaryJob || !['queued', 'running'].includes(summaryJob.status)) return
    let alive = true
    const timer = setInterval(async () => {
      try {
        const result = await api(`/jobs/${summaryJob.id}`)
        if (alive) {
          setSummaryJob(result)
          setSummaryError(null)
        }
      } catch (err) {
        if (alive) setSummaryError(err)
      }
    }, 2500)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [summaryJob?.id, summaryJob?.status])

  function navigate(next) {
    setView(next)
    setMobileMenu(false)
  }
  function resetQueryResult() {
    requestId.current++
    setResults(null)
    setAnswer(null)
    setError(null)
    setBusy('')
  }
  function toggleDocument(id) {
    resetQueryResult()
    setSelected((old) => (old.includes(id) ? old.filter((item) => item !== id) : [...old, id]))
  }

  async function ask(action) {
    if (!query.trim() || !selected.length || busy) return
    const ticket = ++requestId.current
    setBusy(action)
    setError(null)
    setAnswer(null)
    setResults(null)
    const snapshot = { query: query.trim(), document_ids: [...selected] }
    try {
      const matches = await api('/search', {
        method: 'POST',
        body: { ...snapshot, mode: action === 'answer' ? 'hybrid' : mode },
      })
      if (ticket !== requestId.current) return
      setResults(matches)
      if (action === 'answer') {
        const result = await api('/answers', {
          method: 'POST',
          body: { question: snapshot.query, document_ids: snapshot.document_ids },
        })
        if (ticket === requestId.current) setAnswer(result)
      }
    } catch (err) {
      if (ticket === requestId.current) setError(err)
    } finally {
      if (ticket === requestId.current) {
        setBusy('')
        refresh()
      }
    }
  }

  async function retry(doc) {
    try {
      await api(`/documents/${doc.id}/retry`, { method: 'POST' })
      notify('Document queued for processing.')
      refresh()
    } catch (err) {
      notify(err.message)
    }
  }

  async function removeDocument() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api(`/documents/${deleteTarget.id}`, { method: 'DELETE' })
      if (summaryJob?.document_id === deleteTarget.id) {
        summaryRequestId.current++
        setSummaryJob(null)
        setSummaryError(null)
      }
      if (source?.document_id === deleteTarget.id) setSource(null)
      resetQueryResult()
      setDeleteTarget(null)
      notify('Document and its saved study content deleted.')
      await refresh()
      if (view === 'history') loadHistory()
    } catch (err) {
      notify(err.message)
    } finally {
      setDeleting(false)
    }
  }

  async function summarize(doc) {
    const ticket = ++summaryRequestId.current
    navigate('summaries')
    setSummaryBusy(true)
    setSummaryError(null)
    setSummaryJob(null)
    try {
      const job = await api(`/documents/${doc.id}/summary`, { method: 'POST' })
      if (ticket === summaryRequestId.current) setSummaryJob(job)
    } catch (err) {
      if (ticket === summaryRequestId.current) setSummaryError(err)
    } finally {
      if (ticket === summaryRequestId.current) setSummaryBusy(false)
    }
  }

  async function resumeSummary() {
    setSummaryBusy(true)
    setSummaryError(null)
    try {
      setSummaryJob(await api(`/jobs/${summaryJob.id}/resume`, { method: 'POST' }))
    } catch (err) {
      setSummaryError(err)
    } finally {
      setSummaryBusy(false)
    }
  }

  async function checkProvider() {
    setChecking(true)
    setCheckError(null)
    setCheckResult(null)
    try {
      setCheckResult(await api('/provider/check', { method: 'POST' }))
      refresh()
    } catch (err) {
      setCheckError(err)
    } finally {
      setChecking(false)
    }
  }

  function openHistory(item) {
    resetQueryResult()
    setQuery(item.question)
    setSelected(item.document_ids)
    setAnswer({ ...item.result, cached: true })
    setResults({ query: item.question, mode: 'hybrid', sources: item.result.sources })
    navigate('workspace')
  }

  async function copyAnswer() {
    const text =
      answer.claims
        .map(
          (claim) =>
            `${claim.text} ${claim.citation_labels.map((label) => `[${label}]`).join(' ')}`,
        )
        .join('\n\n') || answer.answer
    const refs = answer.citations
      .map(
        (item) =>
          `[${item.label}] ${item.name}${item.kind === 'pdf' ? ` — page ${item.page}` : ''}`,
      )
      .join('\n')
    try {
      await navigator.clipboard.writeText(`${text}\n\n${refs}`)
      notify('Answer and citations copied.')
    } catch {
      notify('Clipboard access is unavailable in this browser.')
    }
  }

  function downloadSummary() {
    const summary = summaryJob.result
    const claimText = (claims) =>
      claims
        .map(
          (claim) =>
            `- ${claim.text} ${claim.citation_labels.map((label) => `[${label}]`).join(' ')}`,
        )
        .join('\n')
    const text = `# ${summary.name}\n\n## Overview\n${claimText(summary.overview)}\n\n${summary.sections.map((section) => `## ${section.heading}\n${claimText(section.claims)}`).join('\n\n')}\n\n## Sources\n${summary.citations.map((item) => `[${item.label}] ${item.name} — page ${item.page}`).join('\n')}\n\n${summary.warnings.length ? `## Coverage notes\n${summary.warnings.join('\n')}` : ''}`
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${summary.name.replace(/\.[^.]+$/, '')}-summary.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const readyDocs = documents.filter((doc) => doc.status === 'ready')
  const totalPages = readyDocs.reduce((sum, doc) => sum + doc.page_count, 0)
  const isEmpty = !results && !answer && !busy
  const summary = summaryJob?.result

  return (
    <div className="app-shell">
      {mobileMenu && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileMenu(false)}
        />
      )}
      <aside className={`sidebar ${mobileMenu ? 'is-open' : ''}`}>
        <a
          className="brand"
          href="#"
          onClick={(event) => {
            event.preventDefault()
            navigate('workspace')
          }}
        >
          <span className="brand-symbol">
            <BookOpen size={23} />
          </span>
          <span>
            Exam<span className="brand-accent">Prep</span>
            <small>YOUR STUDY COMPANION</small>
          </span>
        </a>
        <button className="button primary sidebar-upload" onClick={() => setUploadOpen(true)}>
          <Plus size={19} />
          Add study material
        </button>
        <div className="sidebar-section-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={view === id ? 'nav-item active' : 'nav-item'}
              onClick={() => navigate(id)}
              aria-current={view === id ? 'page' : undefined}
            >
              <Icon size={19} />
              <span>{label}</span>
              {id === 'library' && documents.length > 0 && (
                <span className="nav-count">{documents.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-divider" />
        <div className="sidebar-section-label documents-label">
          <span>YOUR DOCUMENTS</span>
          <button
            className="icon-button"
            onClick={() => setUploadOpen(true)}
            aria-label="Add document"
          >
            <Plus size={16} />
          </button>
        </div>
        <div className="sidebar-documents">
          {documents.length ? (
            documents.map((doc) => (
              <button
                key={doc.id}
                className={`sidebar-document ${selected.includes(doc.id) ? 'selected' : ''}`}
                disabled={doc.status !== 'ready'}
                onClick={() => toggleDocument(doc.id)}
                title={`${doc.name} — ${doc.status}`}
              >
                <span className={`file-mini ${doc.kind === 'pdf' ? 'pdf' : ''}`}>
                  <FileText size={16} />
                </span>
                <span className="document-label">
                  <strong>{doc.name}</strong>
                  <small>
                    {doc.status === 'ready'
                      ? `${doc.page_count} ${doc.kind === 'pdf' ? 'pages' : 'text document'}`
                      : doc.status === 'failed'
                        ? 'Needs attention · open library'
                        : 'Processing…'}
                  </small>
                </span>
                {selected.includes(doc.id) && <Check size={15} className="selection-check" />}
              </button>
            ))
          ) : (
            <div className="sidebar-empty">
              <FolderOpen size={24} />
              <p>Your notes belong here.</p>
              <span>Add a document to get started.</span>
            </div>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="grounding-note">
            <ShieldCheck size={19} />
            <div>
              <strong>Your notes. Your answers.</strong>
              <p>Every answer starts with a source.</p>
            </div>
          </div>
          <button
            className={`nav-item ${view === 'settings' ? 'active' : ''}`}
            onClick={() => navigate('settings')}
          >
            <Settings size={19} />
            <span>Settings & connection</span>
          </button>
          <div className="profile">
            <span className="avatar">S</span>
            <div>
              <strong>My study space</strong>
              <small>Personal workspace</small>
            </div>
            <span className="local-tag">LOCAL</span>
          </div>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu-button"
              onClick={() => setMobileMenu(true)}
              aria-label="Open navigation"
            >
              <PanelLeft size={21} />
            </button>
            <BookOpen size={16} />
            <span>My study space</span>
            <ChevronRight size={14} />
            <strong>{tabs.find((tab) => tab.id === view)?.label || 'Settings'}</strong>
          </div>
          <div className="topbar-right">
            <span className={`connection-badge ${offline ? 'disconnected' : ''}`}>
              <span />
              {offline ? 'Backend offline' : 'Local workspace'}
            </span>
            <button
              className="icon-button"
              onClick={() => navigate('settings')}
              aria-label="Setup help"
            >
              <CircleHelp size={19} />
            </button>
          </div>
        </header>
        {offline && (
          <div className="offline-banner" role="alert">
            <AlertCircle size={18} />
            <span>
              Backend is offline. Run <code>start.ps1</code> from the project folder, then
              reconnect.
            </span>
            <button onClick={refresh}>Reconnect</button>
          </div>
        )}

        <main className={`main-content ${view === 'workspace' ? 'workspace-content' : ''}`}>
          {view === 'workspace' && (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">
                    <span />A LITTLE CLARITY GOES A LONG WAY
                  </div>
                  <h1>
                    Your notes, <span>connected.</span>
                  </h1>
                  <p>Find the right passage. Understand the bigger picture.</p>
                </div>
                <div className="workspace-stats">
                  <div>
                    <strong>{readyDocs.length.toString().padStart(2, '0')}</strong>
                    <span>documents</span>
                  </div>
                  <span className="stat-divider" />
                  <div>
                    <strong>{totalPages.toString().padStart(2, '0')}</strong>
                    <span>pages to explore</span>
                  </div>
                </div>
              </div>

              <section className="question-card" aria-label="Search your notes">
                <div className="question-card-label">
                  <span className="tiny-spark">
                    <Sparkles size={17} />
                  </span>
                  What would you like to understand?
                </div>
                <textarea
                  ref={questionInput}
                  className="question-input"
                  aria-label="Your question"
                  placeholder="Ask a question about your study material…"
                  value={query}
                  maxLength={2000}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                      event.preventDefault()
                      ask('answer')
                    }
                  }}
                />
                <div className="question-controls">
                  <div className="search-options">
                    <label className="mode-select">
                      <SlidersHorizontal size={15} />
                      <select
                        value={mode}
                        disabled={!!busy}
                        aria-label="Search mode"
                        onChange={(event) => {
                          setMode(event.target.value)
                          resetQueryResult()
                        }}
                      >
                        <option value="hybrid">Hybrid search</option>
                        <option value="semantic">Semantic search</option>
                        <option value="keyword">Keyword search</option>
                      </select>
                      <ChevronDown size={14} />
                    </label>
                    <span className="selected-count">
                      <FileText size={14} />
                      {selected.length} selected
                    </span>
                  </div>
                  <div className="query-actions">
                    <button
                      className="button secondary"
                      disabled={!!busy || !query.trim() || !selected.length || offline}
                      onClick={() => ask('search')}
                    >
                      {busy === 'search' ? <Spinner /> : <Search size={17} />}Search notes
                    </button>
                    <button
                      className="button primary"
                      disabled={!!busy || !query.trim() || !selected.length || offline}
                      onClick={() => ask('answer')}
                    >
                      {busy === 'answer' ? <Spinner /> : <Sparkles size={17} />}Answer from notes
                    </button>
                  </div>
                </div>
                <div className="question-footnote">
                  <ShieldCheck size={13} />
                  <span>
                    Answers use only your selected notes. Missing evidence is always called out.
                  </span>
                  <kbd>Ctrl ↵</kbd>
                </div>
              </section>

              {!selected.length && (
                <div className="selection-hint">
                  <FileText size={16} />
                  {readyDocs.length
                    ? 'Select at least one document in the sidebar to start.'
                    : documents.length
                      ? 'Your documents will appear here when indexing is complete. Check My library for progress.'
                      : 'Add your first document to start searching and asking questions.'}
                </div>
              )}
              <ErrorBox error={error} onDismiss={() => setError(null)} />

              {isEmpty && (
                <div className="workspace-empty">
                  <div className="section-heading">
                    <h2>A better way to study</h2>
                    <span>FROM FINDING TO UNDERSTANDING</span>
                  </div>
                  <div className="feature-grid">
                    <div className="feature-card">
                      <span className="feature-icon purple">
                        <Search size={22} />
                      </span>
                      <h3>Search beyond keywords</h3>
                      <p>Find what you mean, even when your notes use different words.</p>
                      <span className="feature-detail">Semantic + keyword search</span>
                    </div>
                    <div className="feature-card">
                      <span className="feature-icon blue">
                        <Sparkles size={22} />
                      </span>
                      <h3>Turn passages into clarity</h3>
                      <p>Get concise explanations that connect ideas across your material.</p>
                      <span className="feature-detail">Answers grounded in evidence</span>
                    </div>
                    <div className="feature-card">
                      <span className="feature-icon green">
                        <Quote size={22} />
                      </span>
                      <h3>Go straight to the source</h3>
                      <p>Follow every answer back to the exact passage in your notes.</p>
                      <span className="feature-detail">Clickable source references</span>
                    </div>
                  </div>
                  <div className="start-prompt">
                    <span className="start-prompt-icon">
                      <BookOpen size={28} />
                    </span>
                    <div>
                      <h3>
                        {readyDocs.length
                          ? 'A good question is a great start.'
                          : 'Make room for your next lightbulb moment.'}
                      </h3>
                      <p>
                        {readyDocs.length
                          ? 'Be specific about the concept, comparison, or explanation you need.'
                          : 'Upload your lecture PDFs or paste notes. We’ll take care of connecting the ideas.'}
                      </p>
                    </div>
                    {!readyDocs.length && (
                      <button className="button secondary" onClick={() => setUploadOpen(true)}>
                        <Plus size={17} />
                        Add your notes
                      </button>
                    )}
                  </div>
                  {readyDocs.length > 0 && (
                    <div className="prompt-chips">
                      {prompts.map((prompt) => (
                        <button
                          key={prompt}
                          onClick={() => {
                            setQuery(prompt)
                            questionInput.current?.focus()
                          }}
                        >
                          <Sparkles size={13} />
                          {prompt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {busy && (
                <div className="working-indicator" role="status">
                  <Spinner size={21} />
                  <div>
                    <strong>
                      {busy === 'search' || !results
                        ? 'Finding the most relevant passages…'
                        : 'Building an answer, then checking its sources…'}
                    </strong>
                    <p>
                      {!results
                        ? 'Search models load on first use. This may take a little longer.'
                        : 'Only verified claims will appear in your answer.'}
                    </p>
                  </div>
                </div>
              )}

              {answer && (
                <section className={`answer-card answer-${answer.status}`}>
                  <div className="answer-heading">
                    <div>
                      <span className="answer-icon">
                        <Sparkles size={21} />
                      </span>
                      <h2>Answer from your notes</h2>
                    </div>
                    <button
                      className="icon-button"
                      onClick={copyAnswer}
                      title="Copy answer and citations"
                      aria-label="Copy answer and citations"
                    >
                      <Copy size={17} />
                    </button>
                  </div>
                  <div className="answer-status">
                    <ShieldCheck size={14} />
                    {statusLabels[answer.status]}
                    {answer.cached && <span className="cache-label">Saved answer</span>}
                  </div>
                  <p className="answered-question">{answer.question}</p>
                  {answer.claims.length ? (
                    <Claims
                      claims={answer.claims}
                      citations={answer.citations}
                      onOpen={setSource}
                    />
                  ) : (
                    <div className="answer-message">
                      <Markdown>{answer.answer}</Markdown>
                    </div>
                  )}
                  {answer.missing_information.length > 0 && (
                    <div className="missing-info">
                      <strong>What the notes don’t establish</strong>
                      <ul>
                        {answer.missing_information.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {answer.citations.length > 0 && (
                    <div className="answer-sources">
                      {answer.citations.map((item) => (
                        <button key={item.id} onClick={() => setSource(item)}>
                          <span>{item.label}</span>
                          <FileText size={13} />
                          <strong>{item.name}</strong>
                          {item.kind === 'pdf' && <small>p. {item.page}</small>}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="answer-footer">
                    Generated with Groq · Check the cited passages when revising.
                  </div>
                </section>
              )}

              {results && (
                <section className="results-section">
                  <div className="section-heading">
                    <h2>
                      {answer?.status === 'not_found'
                        ? 'Related passages'
                        : 'Passages from your notes'}{' '}
                      <span className="count-pill">{results.sources.length}</span>
                    </h2>
                    <span>
                      {results.mode.toUpperCase()} SEARCH
                      {results.elapsed_ms != null
                        ? ` · ${(results.elapsed_ms / 1000).toFixed(1)}s`
                        : ''}
                    </span>
                  </div>
                  <p className="results-query">Results for “{results.query}”</p>
                  {results.sources.length ? (
                    <div className="results-list">
                      {results.sources.map((item, index) => (
                        <article className="result-card" key={item.id}>
                          <div className="result-header">
                            <span className="result-number">
                              {String(index + 1).padStart(2, '0')}
                            </span>
                            <FileText size={17} />
                            <strong>{item.name}</strong>
                            <span className="page-chip">
                              {item.kind === 'pdf' ? `Page ${item.page}` : 'Text passage'}
                            </span>
                          </div>
                          <p>{item.text}</p>
                          <button className="text-button" onClick={() => setSource(item)}>
                            <BookOpen size={15} />
                            Open source
                          </button>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="empty-state small">
                      <Search size={28} />
                      <h3>No matching passages</h3>
                      <p>
                        Try different wording, select more documents, or switch to hybrid search.
                      </p>
                    </div>
                  )}
                </section>
              )}
              <footer className="workspace-footer">
                <BookOpen size={15} />A little less searching. A little more understanding.
                <span>ExamPrep</span>
              </footer>
            </>
          )}

          {view === 'library' && (
            <>
              <div className="page-heading simple">
                <div>
                  <div className="eyebrow">YOUR KNOWLEDGE, ALL TOGETHER</div>
                  <h1>My library</h1>
                  <p>
                    {documents.length} of {health?.limits.documents || 10} documents · PDF, text,
                    and Markdown
                  </p>
                </div>
                <button className="button primary" onClick={() => setUploadOpen(true)}>
                  <Plus size={18} />
                  Add material
                </button>
              </div>
              {!documents.length ? (
                <div className="empty-state bordered">
                  <span className="empty-icon">
                    <Library size={32} />
                  </span>
                  <h2>A fresh start for your study notes.</h2>
                  <p>
                    Add your lecture PDFs, reading material, or pasted notes.
                    <br />
                    Your searchable library starts here.
                  </p>
                  <button className="button primary" onClick={() => setUploadOpen(true)}>
                    <Plus size={18} />
                    Add your first document
                  </button>
                </div>
              ) : (
                <div className="library-list">
                  {documents.map((doc) => (
                    <article className="library-card" key={doc.id}>
                      <div className="library-card-top">
                        <span className={`document-type ${doc.kind === 'pdf' ? 'pdf' : ''}`}>
                          <FileText size={25} />
                          <small>{doc.kind.toUpperCase()}</small>
                        </span>
                        <div className="library-document-title">
                          <h3>{doc.name}</h3>
                          <p>
                            {bytes(doc.size)} · {doc.page_count ? `${doc.page_count} pages · ` : ''}
                            Added {date(doc.created_at)}
                          </p>
                        </div>
                        <Status value={doc.status} />
                        <button
                          className="icon-button danger-hover"
                          onClick={() => setDeleteTarget(doc)}
                          aria-label={`Delete ${doc.name}`}
                        >
                          <Trash2 size={17} />
                        </button>
                      </div>
                      {['queued', 'processing'].includes(doc.status) && (
                        <div className="index-progress">
                          <div>
                            <Spinner size={14} />
                            <span>{doc.message || 'Waiting to process…'}</span>
                            <strong>{doc.progress}%</strong>
                          </div>
                          <progress value={doc.progress} max="100" />
                        </div>
                      )}
                      {doc.status === 'failed' && (
                        <div className="document-error">
                          <AlertCircle size={16} />
                          <span>{doc.message}</span>
                          <button className="text-button" onClick={() => retry(doc)}>
                            <RefreshCw size={14} />
                            Retry
                          </button>
                        </div>
                      )}
                      {doc.warnings.length > 0 && (
                        <details className="document-warnings">
                          <summary>
                            {doc.warnings.length} extraction note
                            {doc.warnings.length > 1 ? 's' : ''}
                          </summary>
                          <ul>
                            {doc.warnings.map((warning, index) => (
                              <li key={index}>{warning}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      {doc.status === 'ready' && (
                        <div className="library-card-footer">
                          <span>
                            <CheckCheck size={15} />
                            {doc.chunk_count} searchable passages
                          </span>
                          <div>
                            <button
                              className="button subtle"
                              onClick={() =>
                                setSource({
                                  document_id: doc.id,
                                  name: doc.name,
                                  kind: doc.kind,
                                  page: 1,
                                })
                              }
                            >
                              <BookOpen size={15} />
                              Read
                            </button>
                            <button className="button subtle" onClick={() => summarize(doc)}>
                              <Layers size={15} />
                              Summarize
                            </button>
                            <button
                              className="button secondary small-button"
                              onClick={() => {
                                resetQueryResult()
                                setSelected([doc.id])
                                navigate('workspace')
                                questionInput.current?.focus()
                              }}
                            >
                              <Search size={15} />
                              Study this
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
              <div className="info-strip">
                <ShieldCheck size={18} />
                <p>
                  Original documents and search indexes stay on your computer. Relevant excerpts are
                  sent to Groq only when you request an answer or summary.
                </p>
              </div>
            </>
          )}

          {view === 'summaries' && (
            <>
              <div className="page-heading simple">
                <div>
                  <div className="eyebrow">THE BIG PICTURE, MADE CLEAR</div>
                  <h1>Document summaries</h1>
                  <p>Cover the whole document, one verified section at a time.</p>
                </div>
              </div>
              <div className="summary-doc-picker">
                <label htmlFor="summary-doc">Choose a document</label>
                <div className="select-wrap">
                  <FileText size={18} />
                  <select
                    id="summary-doc"
                    value={summaryJob?.document_id || ''}
                    disabled={summaryBusy}
                    onChange={(event) => {
                      const doc = readyDocs.find((item) => item.id === event.target.value)
                      if (doc) summarize(doc)
                    }}
                  >
                    <option value="" disabled>
                      Select from your library…
                    </option>
                    {readyDocs.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} />
                </div>
                <p>
                  Existing summaries open instantly. New summaries run in the background and save
                  their progress.
                </p>
              </div>
              <ErrorBox error={summaryError} onDismiss={() => setSummaryError(null)} />
              {summaryBusy && (
                <div className="working-indicator">
                  <Spinner />
                  <span>Opening your summary…</span>
                </div>
              )}
              {summaryJob && summaryJob.status !== 'completed' && (
                <div className="summary-progress-card">
                  <div>
                    <span className="feature-icon purple">
                      <Layers size={24} />
                    </span>
                    <Status value={summaryJob.status} />
                  </div>
                  <h2>
                    {summaryJob.status === 'paused'
                      ? 'Your progress is saved.'
                      : 'Connecting the key ideas…'}
                  </h2>
                  <p>{summaryJob.message || 'Queued for generation'}</p>
                  <progress max="100" value={summaryJob.progress} />
                  <div className="progress-caption">
                    <span>{summaryJob.progress}% complete</span>
                    <span>You can keep studying while this runs.</span>
                  </div>
                  {summaryJob.retry_at && (
                    <p className="helper-text">
                      Retry after {new Date(summaryJob.retry_at).toLocaleTimeString()}.
                    </p>
                  )}
                  {['paused', 'failed'].includes(summaryJob.status) && (
                    <button
                      className="button primary"
                      disabled={summaryBusy}
                      onClick={resumeSummary}
                    >
                      <RefreshCw size={17} />
                      Resume summary
                    </button>
                  )}
                </div>
              )}
              {summary && (
                <section className="summary-result">
                  <div className="summary-title">
                    <div>
                      <span className="eyebrow">DOCUMENT OVERVIEW</span>
                      <h2>{summary.name}</h2>
                      <p>
                        {summary.readable_pages} of {summary.total_pages} pages readable ·{' '}
                        {summary.processed_chunks} passages processed
                      </p>
                    </div>
                    <button className="button secondary" onClick={downloadSummary}>
                      <Download size={16} />
                      Export
                    </button>
                  </div>
                  <Claims
                    claims={summary.overview}
                    citations={summary.citations}
                    onOpen={setSource}
                  />
                  <div className="section-heading">
                    <h2>Section by section</h2>
                    <span>{summary.sections.length} SECTIONS</span>
                  </div>
                  {summary.sections.map((section, index) => (
                    <details className="summary-section" key={index}>
                      <summary>
                        <span>{section.heading}</span>
                        <small>p. {section.pages.join(', ')}</small>
                        <ChevronDown size={17} />
                      </summary>
                      {section.claims.length ? (
                        <Claims
                          claims={section.claims}
                          citations={summary.citations}
                          onOpen={setSource}
                        />
                      ) : (
                        <p className="muted">
                          No supported summary claims could be produced for this section. Review its
                          original passages.
                        </p>
                      )}
                    </details>
                  ))}
                  {summary.warnings.length > 0 && (
                    <div className="missing-info">
                      <strong>Coverage notes</strong>
                      <ul>
                        {summary.warnings.map((warning, index) => (
                          <li key={index}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="answer-footer">
                    Generated with Groq · Source references preserved throughout.
                  </div>
                </section>
              )}
              {!summaryJob && !summaryBusy && !summaryError && (
                <div className="empty-state">
                  <span className="empty-icon">
                    <Layers size={31} />
                  </span>
                  <h2>The essentials, without losing the context.</h2>
                  <p>
                    {readyDocs.length
                      ? 'Choose a document above to create its complete study summary.'
                      : 'Add a document to your library to create your first summary.'}
                  </p>
                  {!readyDocs.length && (
                    <button className="button secondary" onClick={() => setUploadOpen(true)}>
                      <Plus size={17} />
                      Add material
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {view === 'history' && (
            <>
              <div className="page-heading simple">
                <div>
                  <div className="eyebrow">PICK UP WHERE YOU LEFT OFF</div>
                  <h1>Recent questions</h1>
                  <p>Your last 50 saved answers, ready to revisit.</p>
                </div>
                <button className="button secondary" onClick={loadHistory} disabled={historyBusy}>
                  <RefreshCw size={17} />
                  Refresh
                </button>
              </div>
              <ErrorBox error={historyError} />
              {historyBusy && (
                <div className="loading-state">
                  <Spinner />
                  Loading your questions…
                </div>
              )}
              {!historyBusy && !history.length && !historyError ? (
                <div className="empty-state bordered">
                  <span className="empty-icon">
                    <History size={30} />
                  </span>
                  <h2>Every question is a step forward.</h2>
                  <p>Your answers will be saved here as you study.</p>
                  <button className="button secondary" onClick={() => navigate('workspace')}>
                    <Sparkles size={17} />
                    Ask your first question
                  </button>
                </div>
              ) : (
                <div className="history-list">
                  {history.map((item) => (
                    <button
                      className="history-item"
                      key={item.id}
                      onClick={() => openHistory(item)}
                    >
                      <span className="history-icon">
                        <Sparkles size={18} />
                      </span>
                      <div>
                        <h3>{item.question}</h3>
                        <p>
                          {statusLabels[item.result.status]} · {item.document_ids.length} document
                          {item.document_ids.length !== 1 ? 's' : ''}
                        </p>
                      </div>
                      <span>{date(item.created_at)}</span>
                      <ChevronRight size={18} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {view === 'settings' && (
            <>
              <div className="page-heading simple">
                <div>
                  <div className="eyebrow">A WORKSPACE THAT WORKS FOR YOU</div>
                  <h1>Settings & connection</h1>
                  <p>A small local app, with a little help from Groq.</p>
                </div>
              </div>
              <section className="settings-card">
                <div className="settings-heading">
                  <span className="feature-icon purple">
                    <Zap size={24} />
                  </span>
                  <div>
                    <h2>Groq connection</h2>
                    <p>Answers and summaries are generated in the cloud.</p>
                  </div>
                  <span
                    className={`status ${health?.provider_configured ? 'status-ready' : 'status-paused'}`}
                  >
                    {health?.provider_configured ? 'Key configured' : 'Setup needed'}
                  </span>
                </div>
                <div className="setting-row">
                  <span>Generation model</span>
                  <code>{health?.model || 'openai/gpt-oss-20b'}</code>
                </div>
                <div className="setup-instructions">
                  <h3>Connect your API key</h3>
                  <ol>
                    <li>
                      Open <code>backend/.env</code> in your project folder.
                    </li>
                    <li>
                      Add your key after <code>GROQ_API_KEY=</code> and save the file.
                    </li>
                    <li>Use the button below to check the connection.</li>
                  </ol>
                  <p>
                    Your key stays in the backend and is never sent to this browser. Keep your Groq
                    account on the Free plan to avoid paid usage.
                  </p>
                </div>
                <ErrorBox error={checkError} />
                {checkResult && (
                  <div className="success-box">
                    <Check size={18} />
                    {checkResult.message}
                  </div>
                )}
                <button
                  className="button primary"
                  disabled={checking || offline}
                  onClick={checkProvider}
                >
                  {checking ? <Spinner /> : <Zap size={17} />}Check connection
                </button>
                <p className="helper-text">Makes one small API request using your free quota.</p>
              </section>
              <section className="settings-card">
                <div className="settings-heading">
                  <span className="feature-icon green">
                    <ShieldCheck size={24} />
                  </span>
                  <div>
                    <h2>Grounded by design</h2>
                    <p>A clear boundary between evidence and guesswork.</p>
                  </div>
                </div>
                <div className="setting-row">
                  <span>Answer sources</span>
                  <strong>Selected notes only</strong>
                </div>
                <div className="setting-row">
                  <span>Automatic web or general-knowledge fallback</span>
                  <strong>Off</strong>
                </div>
                <div className="setting-row">
                  <span>Search models</span>
                  <strong>Local CPU</strong>
                </div>
                <div className="setting-row">
                  <span>Original documents</span>
                  <strong>Stored locally</strong>
                </div>
                <p className="helper-text">
                  For answers, selected excerpts go to Groq. Full-document summaries send readable
                  sections in batches. When the quota is exhausted, search stays available and
                  summary jobs can resume later.
                </p>
              </section>
              <section className="settings-card">
                <h2>Working with your notes</h2>
                <p className="muted">
                  Use English, text-based PDFs, TXT, or Markdown. Scanned images, handwriting, and
                  diagrams are not interpreted. First use downloads two small retrieval models;
                  subsequent search works offline.
                </p>
                <div className="setting-row">
                  <span>Document limit</span>
                  <strong>{health?.limits.documents || 10}</strong>
                </div>
                <div className="setting-row">
                  <span>Maximum PDF size</span>
                  <strong>
                    {health?.limits.upload_mb || 20} MB / {health?.limits.pdf_pages || 200} pages
                  </strong>
                </div>
                <p className="helper-text">
                  Source checks reduce unsupported answers, but cannot guarantee factual
                  correctness. Follow the citations when an answer matters.
                </p>
              </section>
            </>
          )}
        </main>
      </div>

      {uploadOpen && (
        <UploadModal
          onClose={() => setUploadOpen(false)}
          onComplete={refresh}
          notify={notify}
          limits={health?.limits}
        />
      )}
      {source && <SourcePanel source={source} onClose={() => setSource(null)} />}
      {deleteTarget && (
        <Modal
          title="Delete this document?"
          subtitle={deleteTarget.name}
          onClose={deleting ? () => {} : () => setDeleteTarget(null)}
        >
          <p className="delete-explanation">
            This removes the original file, search index, summaries, and saved answers that use this
            document. You can upload the original again later.
          </p>
          <div className="modal-footer">
            <button
              className="button secondary"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Keep document
            </button>
            <button className="button danger" disabled={deleting} onClick={removeDocument}>
              {deleting ? <Spinner /> : <Trash2 size={16} />}Delete document
            </button>
          </div>
        </Modal>
      )}
      {toast && (
        <div className="toast" role="status">
          <Check size={17} />
          <span>{toast}</span>
          <button onClick={() => setToast('')} aria-label="Dismiss notification">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  )
}
