import { useEffect, useState } from 'react'
import { type Build, type BuildFile, fetchBuilds, fileUrl, formatBytes, formatDate, PLATFORMS } from './api'

function Download({ build, file }: { build: Build; file: BuildFile }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!file.sha256) return
    await navigator.clipboard.writeText(file.sha256)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="file">
      <a className="button" href={fileUrl(build.build, file.name)} download>
        Download
      </a>
      <div className="file-info">
        <span className="file-name">{file.name}</span>
        <span className="muted">{formatBytes(file.size)}</span>
        {file.sha256 && (
          <button type="button" className="link" onClick={() => void copy()} title={file.sha256}>
            {copied ? 'Copied' : 'Copy SHA-256'}
          </button>
        )}
      </div>
    </div>
  )
}

function Latest({ build }: { build: Build }) {
  return (
    <section aria-labelledby="latest">
      <h2 id="latest">
        Latest build{build.version ? <span className="version"> v{build.version}</span> : null}
      </h2>
      <p className="muted">
        Build {build.build}
        {build.commit ? ` · ${build.commit.slice(0, 7)}` : ''} · {formatDate(build.createdAt)}
      </p>
      <div className="cards">
        {PLATFORMS.map((p) => {
          const files = build.files.filter((f) => f.platform === p.id)
          return (
            <article className="card" key={p.id}>
              <h3>{p.label}</h3>
              {files.length === 0 ? (
                <p className="muted">Not available in this build.</p>
              ) : (
                files.map((f) => <Download key={f.name} build={build} file={f} />)
              )}
              <p className="hint">{p.hint}</p>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function Older({ builds }: { builds: Build[] }) {
  if (builds.length === 0) return null
  return (
    <section aria-labelledby="older">
      <h2 id="older">Earlier builds</h2>
      <ul className="older">
        {builds.map((b) => (
          <li key={b.build}>
            <details>
              <summary>
                <span>
                  Build {b.build}
                  {b.version ? ` · v${b.version}` : ''}
                </span>
                <span className="muted">{formatDate(b.createdAt)}</span>
              </summary>
              {b.files.map((f) => (
                <Download key={f.name} build={b} file={f} />
              ))}
            </details>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function App() {
  const [builds, setBuilds] = useState<Build[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const ctrl = new AbortController()
    fetchBuilds(ctrl.signal)
      .then(setBuilds)
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'The list could not be loaded.')
      })
    return () => ctrl.abort()
  }, [])

  return (
    <main>
      <header>
        <h1>Laconic AI Workspace</h1>
        <p className="muted">Desktop app downloads. These installers are not code-signed yet.</p>
      </header>
      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : builds === null ? (
        <p className="muted">Loading…</p>
      ) : builds.length === 0 ? (
        <p className="muted">No builds have been published yet.</p>
      ) : (
        <>
          <Latest build={builds[0]} />
          <Older builds={builds.slice(1)} />
        </>
      )}
    </main>
  )
}
