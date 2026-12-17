import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';

type Verdict = 'UNDER_REVIEW' | 'HUMANITY_PRESERVED' | 'EXTINCTION_RECOMMENDED';
type StorageMode = 'memory' | 'dynamodb';

interface Evidence {
  experimentId: string;
  category: string;
  callerArgument: string;
  supportingReason: string;
  alienCounterargument: string;
  anomalyDetected: boolean;
  anomalyExplanation: string;
  humanityDelta: number;
  evaluatorDelta: number;
  createdAt: string;
}

interface Report {
  verdict: Verdict;
  humanityConfidence: number;
  evaluatorConfidence: number;
  totalCalls: number;
  totalEvidence: number;
  reportVersion: number;
  updatedAt: string | null;
  latestExperimentId: string | null;
  latestEvidence: Evidence | null;
  latestNote: string | null;
}

interface DashboardState {
  storageMode: StorageMode;
  report: Report;
  evidence: Evidence[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readCallToken(response: Response): Promise<{ token: string }> {
  const payload: unknown = await response.json();
  if (!isRecord(payload) || typeof payload.token !== 'string') {
    throw new Error('Browser calling returned an invalid access token.');
  }
  return { token: payload.token };
}

function isReport(value: unknown): value is DashboardState {
  if (!isRecord(value) || !isRecord(value.report)) return false;
  const report = value.report;
  const validVerdict = report.verdict === 'UNDER_REVIEW'
    || report.verdict === 'HUMANITY_PRESERVED'
    || report.verdict === 'EXTINCTION_RECOMMENDED';
  return (value.storageMode === 'memory' || value.storageMode === 'dynamodb')
    && validVerdict
    && typeof report.humanityConfidence === 'number' && report.humanityConfidence >= 0 && report.humanityConfidence <= 100
    && typeof report.evaluatorConfidence === 'number' && report.evaluatorConfidence >= 0 && report.evaluatorConfidence <= 100
    && typeof report.totalCalls === 'number' && report.totalCalls >= 0
    && typeof report.totalEvidence === 'number' && report.totalEvidence >= 0
    && typeof report.reportVersion === 'number' && Number.isSafeInteger(report.reportVersion)
    && (report.updatedAt === null || typeof report.updatedAt === 'string')
    && (report.latestExperimentId === null || typeof report.latestExperimentId === 'string')
    && (report.latestNote === null || typeof report.latestNote === 'string')
    && (report.latestEvidence === null || isEvidence(report.latestEvidence))
    && Array.isArray(value.evidence)
    && value.evidence.every(isEvidence);
}

function isEvidence(value: unknown): value is Evidence {
  if (!isRecord(value)) return false;
  return typeof value.experimentId === 'string'
    && typeof value.category === 'string'
    && typeof value.callerArgument === 'string'
    && typeof value.supportingReason === 'string'
    && typeof value.alienCounterargument === 'string'
    && typeof value.anomalyDetected === 'boolean'
    && typeof value.anomalyExplanation === 'string'
    && typeof value.humanityDelta === 'number'
    && typeof value.evaluatorDelta === 'number'
    && typeof value.createdAt === 'string';
}

const evidencePageSize = 10;

interface EvidencePageState {
  evidence: Evidence[];
  total: number;
  hasMore: boolean;
}

function isEvidencePage(value: unknown): value is EvidencePageState {
  return isRecord(value)
    && Array.isArray(value.evidence)
    && value.evidence.every(isEvidence)
    && typeof value.total === 'number'
    && typeof value.hasMore === 'boolean';
}

function formatTime(value: string | null): string {
  if (!value) return 'No committed activity';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown time' : date.toLocaleString();
}

function verdictLabel(verdict: Verdict): string {
  switch (verdict) {
    case 'HUMANITY_PRESERVED':
      return 'Humanity preserved';
    case 'EXTINCTION_RECOMMENDED':
      return 'Extinction recommended';
    default:
      return 'Under review';
  }
}

function BrowserCall(props: { onCallEnd: () => void }) {
  const [status, setStatus] = React.useState<'idle' | 'connecting' | 'active' | 'ended' | 'error'>('idle');
  const [message, setMessage] = React.useState('Share your perspective with VEX-9.');
  const [volume, setVolume] = React.useState(80);
  const callRef = React.useRef<{ disconnect: () => void } | null>(null);
  const deviceRef = React.useRef<{ destroy: () => void } | null>(null);
  const remoteAudioRef = React.useRef<HTMLAudioElement | null>(null);
  const volumeRef = React.useRef(volume / 100);

  function disposeVoice(): void {
    callRef.current = null;
    remoteAudioRef.current = null;
    const device = deviceRef.current;
    deviceRef.current = null;
    device?.destroy();
  }

  function changeVolume(value: number): void {
    setVolume(value);
    volumeRef.current = value / 100;
    if (remoteAudioRef.current) remoteAudioRef.current.volume = volumeRef.current;
  }

  async function startCall() {
    setStatus('connecting');
    setMessage('Requesting a trial access token...');

    try {
      const headers: Record<string, string> = {};
      const browserAccessKey = window.localStorage.getItem('vex-browser-access-key');
      if (browserAccessKey) headers['x-browser-access-key'] = browserAccessKey;

      const tokenResponse = await fetch('/api/browser/call-token', { method: 'POST', headers });
      if (tokenResponse.status === 403) {
        const key = window.prompt('Enter the judge access key');
        if (!key) throw new Error('Judge access key was not provided.');
        headers['x-browser-access-key'] = key;
        const retryResponse = await fetch('/api/browser/call-token', { method: 'POST', headers });
        if (retryResponse.status === 429) {
          throw new Error('Too many call attempts. Please wait a minute and try again.');
        }
        if (!retryResponse.ok) throw new Error('Browser calling is not authorized.');
        window.localStorage.setItem('vex-browser-access-key', key);
        await connectWithToken(await readCallToken(retryResponse));
        return;
      }

      if (tokenResponse.status === 429) {
        throw new Error('Too many call attempts. Please wait a minute and try again.');
      }
      if (!tokenResponse.ok) throw new Error('Calling is currently unavailable. Please try again later.');
      await connectWithToken(await readCallToken(tokenResponse));
    } catch (error) {
      disposeVoice();
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Unable to start the call.');
    }
  }

  async function connectWithToken(payload: { token: string }) {
    const { Device } = await import('@twilio/voice-sdk');
    const device = new Device(payload.token, { logLevel: 'error' });
    deviceRef.current = device;
    device.on('error', () => {
      disposeVoice();
      setStatus('error');
      setMessage('The voice connection failed. Please try again.');
    });
    device.on('incoming', () => {
      disposeVoice();
      setStatus('error');
      setMessage('Incoming calls are not enabled in the browser calling experience.');
    });

    const call = await device.connect({ params: { callType: 'browser' } });
    callRef.current = call;
    call.on('audio', (remoteAudio) => {
      remoteAudioRef.current = remoteAudio;
      remoteAudio.volume = volumeRef.current;
    });
    setStatus('active');
    setMessage('Connected to VEX-9.');
    call.on('disconnect', () => {
      disposeVoice();
      setStatus('ended');
      setMessage('The trial channel has ended.');
      props.onCallEnd();
    });
  }

  return (
    <section className="hero-call" aria-live="polite">
      <button
        className="call-button"
        type="button"
        onClick={startCall}
        disabled={status === 'connecting' || status === 'active'}
      >
        <span className="call-orbit" aria-hidden="true">◉</span>
        {status === 'active' ? 'Trial in progress' : status === 'connecting' ? 'Connecting...' : 'Call VEX-9 — defend humanity'}
        <span aria-hidden="true">→</span>
      </button>
      {status === 'active' && (
        <div className="call-controls">
          <label className="volume-control">
            <span className="volume-heading">
              <span>Call volume</span>
              <span>{volume}%</span>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              value={volume}
              aria-label="Call volume"
              onChange={(event) => changeVolume(Number(event.currentTarget.value))}
            />
          </label>
          <button
            className="hangup-button"
            type="button"
            onClick={() => callRef.current?.disconnect()}
          >
            End call
          </button>
        </div>
      )}
      <p className="call-status">{message}</p>
    </section>
  );
}

function ConfidenceCard(props: { label: string; value: number | null; marker: string }) {
  return (
    <article className={`confidence-card ${props.marker === 'H / 01' ? 'humanity-card' : 'evaluator-card'}`}>
      <div className="confidence-heading">
        <span className="confidence-icon" aria-hidden="true">{props.marker === 'H / 01' ? '♟' : '◈'}</span>
        <span className="eyebrow">{props.label}</span>
        <span className="confidence-marker">{props.marker}</span>
      </div>
      <div className="confidence-value">
        {props.value ?? '—'}{props.value !== null && <span>%</span>}
      </div>
      <div className="confidence-track">
        {props.value !== null && (
          <span
            role="meter"
            aria-label={props.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={props.value}
            style={{ width: `${Math.min(100, Math.max(0, props.value))}%` }}
          />
        )}
      </div>
    </article>
  );
}

function EvidenceCard(props: { evidence: Evidence | null; loading: boolean; unavailable: boolean }) {
  if (!props.evidence) {
    return (
      <article className="panel latest-panel empty-panel">
        <p className="eyebrow">Latest evidence</p>
        <h2>{props.loading ? 'Loading evidence...' : props.unavailable ? 'Evidence unavailable' : 'No testimony recorded'}</h2>
        <p className="muted">
          {props.loading
            ? 'Waiting for the report service.'
            : props.unavailable
              ? 'The report service could not be reached.'
              : 'Testimony will appear here as the trial unfolds.'}
        </p>
      </article>
    );
  }

  const evidence = props.evidence;
  return (
    <article className="panel latest-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Latest evidence / {evidence.experimentId}</p>
          <h2>{evidence.category.replaceAll('_', ' ')}</h2>
        </div>
        {evidence.anomalyDetected
          ? <span className="anomaly-tag">Assumption challenged</span>
          : <span className="neutral-tag">No anomaly</span>}
      </div>
      <blockquote>{evidence.callerArgument}</blockquote>
      <div className="response-grid">
        <div>
          <p className="eyebrow">VEX-9 counterargument</p>
          <p>{evidence.alienCounterargument}</p>
        </div>
        <div>
          <p className="eyebrow">Internal note</p>
          <p>{evidence.anomalyDetected ? evidence.anomalyExplanation : evidence.supportingReason}</p>
        </div>
      </div>
      <div className="delta-row" aria-label="Score changes">
        <span>Humanity <b>{evidence.humanityDelta > 0 ? '+' : ''}{evidence.humanityDelta}</b></span>
        <span>Evaluator <b>{evidence.evaluatorDelta > 0 ? '+' : ''}{evidence.evaluatorDelta}</b></span>
        <time dateTime={evidence.createdAt}>{formatTime(evidence.createdAt)}</time>
      </div>
    </article>
  );
}

function HumanityReport() {
  const [report, setReport] = React.useState<DashboardState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [lastSuccessfulFetch, setLastSuccessfulFetch] = React.useState<string | null>(null);
  const [page, setPage] = React.useState(0);
  const [pageData, setPageData] = React.useState<EvidencePageState | null>(null);
  const pageRef = React.useRef(0);
  const requestId = React.useRef(0);
  const lastCompletedRequest = React.useRef(0);

  const refresh = React.useCallback(async () => {
    const currentRequest = ++requestId.current;
    try {
      const offset = pageRef.current * evidencePageSize;
      const [response, pageResponse] = await Promise.all([
        fetch('/api/report', { cache: 'no-store' }),
        fetch(`/api/report/evidence?limit=${evidencePageSize}&offset=${offset}`, { cache: 'no-store' }),
      ]);
      if (!response.ok || !pageResponse.ok) throw new Error('Report service is unavailable.');
      const payload: unknown = await response.json();
      const pagePayload: unknown = await pageResponse.json();
      if (!isReport(payload) || !isEvidencePage(pagePayload)) {
        throw new Error('Report service returned an invalid response.');
      }
      if (currentRequest < lastCompletedRequest.current) return;
      lastCompletedRequest.current = currentRequest;
      const lastPage = Math.max(0, Math.ceil(pagePayload.total / evidencePageSize) - 1);
      if (pageRef.current > lastPage) {
        pageRef.current = lastPage;
        setPage(lastPage);
      }
      setReport(payload);
      setPageData(pagePayload);
      setError(null);
      setLastSuccessfulFetch(new Date().toISOString());
    } catch (reason) {
      if (currentRequest < lastCompletedRequest.current) return;
      lastCompletedRequest.current = currentRequest;
      setError(reason instanceof Error ? reason.message : 'Report service is unavailable.');
    } finally {
      if (currentRequest === lastCompletedRequest.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 10_000);
    return () => {
      window.clearInterval(interval);
      lastCompletedRequest.current = ++requestId.current;
    };
  }, [refresh]);

  const snapshot = report?.report;
  const evidence = pageData?.evidence ?? [];
  const totalPages = Math.max(1, Math.ceil((pageData?.total ?? 0) / evidencePageSize));

  function goToPage(next: number): void {
    pageRef.current = next;
    setPage(next);
    void refresh();
  }
  const storageMode = report?.storageMode;

  return (
    <div className="dashboard-layout">
      <aside className="sidebar">
        <a className="sidebar-brand" href="#overview" aria-label="Earth: On Trial overview">
          <span className="brand-emblem" aria-hidden="true">△</span>
          <span className="brand-name">EARTH:<br />ON TRIAL</span>
          <span className="brand-tagline">The trial that<br />changes the judge.</span>
        </a>
        <nav className="sidebar-nav" aria-label="Dashboard sections">
          <a className="nav-link active" href="#overview"><span aria-hidden="true">⌂</span>Overview</a>
          <a className="nav-link" href="#humanity-report"><span aria-hidden="true">▥</span>Humanity report</a>
          <a className="nav-link" href="#evidence"><span aria-hidden="true">▤</span>Evidence</a>
          <a className="nav-link" href="#experiment"><span aria-hidden="true">⚗</span>Experiments</a>
          <a className="nav-link" href="#about"><span aria-hidden="true">◉</span>About VEX-9</a>
        </nav>
        <div className="sidebar-foot">
          <span className="signal-dot" />
          <span>Observer access<br /><b>Read-only report</b></span>
        </div>
      </aside>

      <main className="report-shell" id="overview">
        <header className="masthead">
          <div className="case-title">
            <span>EARTH CIVILIZATION</span><i>/</i> EVALUATION FILE 001
          </div>
          <div className="header-status">
            <span className={`verdict-pill ${snapshot?.verdict === 'HUMANITY_PRESERVED' ? 'verdict-positive' : snapshot?.verdict === 'EXTINCTION_RECOMMENDED' ? 'verdict-danger' : ''}`}>
              <span className="signal-dot" />
              {snapshot ? verdictLabel(snapshot.verdict) : loading ? 'Receiving report' : 'Report unavailable'}
            </span>
            <span className="updated-at">Last updated: {formatTime(snapshot?.updatedAt ?? null)}</span>
          </div>
        </header>

        {error && report && (
          <div className="notice stale-notice" role="status">
            Connection lost. Showing the last successful report snapshot from {formatTime(lastSuccessfulFetch)}.
          </div>
        )}
        {!report && !loading && (
          <div className="notice error-notice" role="alert">
            {error ?? 'Humanity Report is unavailable.'}
            <button type="button" className="text-button" onClick={() => { void refresh(); }}>Retry</button>
          </div>
        )}
        {storageMode === 'memory' && (
          <div className="notice memory-notice" role="status">
            Trial records are temporary and will be cleared when the service restarts.
          </div>
        )}

        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">Trial status / {snapshot?.latestExperimentId ?? 'Awaiting evidence'}</p>
            <h1 id="hero-title">The fate of humanity<br />is <span>{snapshot ? verdictLabel(snapshot.verdict) : loading ? 'under review' : 'unknown' }.</span></h1>
            <blockquote className="hero-quote">
              “My conclusion remains incomplete. Your species continues to produce contradictory evidence.”
            </blockquote>
            <BrowserCall onCallEnd={() => { void refresh(); }} />
            <p className="hero-caption"><span aria-hidden="true">◷</span> A completed conversation can add validated evidence to the shared report.</p>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="planet">
              <span className="planet-glow" />
              <span className="planet-land" />
            </div>
            <span className="art-coordinate">SOL / 03</span>
            <span className="art-signal">LIVE EVALUATION</span>
          </div>
        </section>

        <section className="dashboard-stats" id="humanity-report" aria-label="Humanity report indicators">
          <ConfidenceCard
            label="Humanity confidence"
            value={snapshot?.humanityConfidence ?? null}
            marker="H / 01"
          />
          <ConfidenceCard
            label="Evaluator confidence"
            value={snapshot?.evaluatorConfidence ?? null}
            marker="V / 09"
          />
          <div className="metrics-stack" aria-label="Trial totals">
            <article className="metric-card">
              <span className="metric-icon" aria-hidden="true">↗</span>
              <div><span className="eyebrow">Total calls</span><strong>{snapshot?.totalCalls ?? '—'}</strong></div>
            </article>
            <article className="metric-card">
              <span className="metric-icon metric-icon-purple" aria-hidden="true">▤</span>
              <div><span className="eyebrow">Validated evidence</span><strong>{snapshot?.totalEvidence ?? '—'}</strong></div>
            </article>
          </div>
        </section>

        <section className="lower-grid" aria-label="Trial activity">
          <article className="panel experiment-panel" id="experiment">
            <div className="panel-heading">
              <div><p className="eyebrow">Latest experiment</p><h2>{snapshot?.latestExperimentId ?? 'Awaiting testimony'}</h2></div>
              <span className="panel-glyph" aria-hidden="true">⚗</span>
            </div>
            <div className="experiment-visual" aria-hidden="true"><span>01</span><i>HUMANITY / TRIAL</i></div>
            <p className="experiment-detail">
              {snapshot?.latestEvidence && snapshot.latestEvidence.experimentId === snapshot.latestExperimentId
                ? snapshot.latestEvidence.category.replaceAll('_', ' ')
                : snapshot?.latestExperimentId
                  ? 'Awaiting testimony for this experiment.'
                  : 'The first experiment will appear here.'}
            </p>
            <a className="panel-link" href="#evidence">Explore trial record <span aria-hidden="true">→</span></a>
          </article>

          <EvidenceCard
            evidence={snapshot?.latestEvidence ?? null}
            loading={loading && !report}
            unavailable={!loading && !report}
          />

          <section className="panel timeline-section" id="evidence" aria-labelledby="timeline-title">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Evidence archive</p>
                <h2 id="timeline-title">Trial record</h2>
              </div>
              <button type="button" className="refresh-button" onClick={() => { void refresh(); }} aria-label="Refresh report">
                ↻
              </button>
            </div>
            {loading && !report && <p className="timeline-message">Establishing report link...</p>}
            {!loading && report && evidence.length === 0 && (
              <p className="timeline-message">No testimony has been recorded yet. Be the first to share your perspective.</p>
            )}
            {report && evidence.length > 0 && (
              <ol className="timeline">
                {evidence.map((entry, index) => (
                  <li className="timeline-entry" key={`${page}-${entry.createdAt}-${index}`}>
                    <span className="timeline-node" aria-hidden="true" />
                    <article className="timeline-card">
                      <div className="timeline-meta">
                        <span>{entry.experimentId} <i>/</i> {entry.category.replaceAll('_', ' ')}</span>
                        <time dateTime={entry.createdAt}>{formatTime(entry.createdAt)}</time>
                      </div>
                      <p className="caller-argument">{entry.callerArgument}</p>
                      <p className="counterargument"><span>VEX-9:</span> {entry.alienCounterargument}</p>
                      <div className="timeline-footer">
                        <span className={entry.anomalyDetected ? 'anomaly-tag' : 'neutral-tag'}>
                          {entry.anomalyDetected ? 'Anomaly detected' : 'No anomaly'}
                        </span>
                        <span>H {entry.humanityDelta > 0 ? '+' : ''}{entry.humanityDelta}</span>
                        <span>V {entry.evaluatorDelta > 0 ? '+' : ''}{entry.evaluatorDelta}</span>
                      </div>
                    </article>
                  </li>
                ))}
              </ol>
            )}
            {report && totalPages > 1 && (
              <nav className="pagination" aria-label="Trial record pages">
                <button type="button" className="refresh-button" disabled={page === 0} onClick={() => goToPage(page - 1)}>← Newer</button>
                <span>Page {page + 1} of {totalPages}</span>
                <button type="button" className="refresh-button" disabled={!pageData?.hasMore} onClick={() => goToPage(page + 1)}>Older →</button>
              </nav>
            )}
            {error && !report && <p className="timeline-message error-copy">{error}</p>}
          </section>
        </section>

        <section className="internal-note" id="about">
          <span className="note-mark" aria-hidden="true">◉</span>
          <div>
            <p className="eyebrow">VEX-9 / internal note</p>
            <p>{snapshot?.latestNote ?? 'The subject species may not be the only variable requiring evaluation.'}</p>
          </div>
          <span className="note-trace" aria-hidden="true">〰</span>
        </section>
        <footer className="footer-note">
          A science-fiction experience. Trial summaries are retained for up to 90 days.
          <span>Last refresh: {formatTime(lastSuccessfulFetch)}.</span>
        </footer>
      </main>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HumanityReport />
  </React.StrictMode>,
);
