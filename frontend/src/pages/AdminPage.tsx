import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  RefreshCw,
  CheckCircle,
  XCircle,
  Activity,
  Database,
  Globe,
  AlertTriangle,
  LogOut,
  Radio,
  Star,
  Clock,
  Trash2,
} from 'lucide-react';
import { Article, DashboardStats, NewsSource, SystemLog } from '@techsphere/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  fetchAdminArticles,
  fetchAdminLogs,
  fetchAdminRetention,
  fetchAdminSources,
  fetchAdminStats,
  fetchAdminAutomation,
  probeGemini,
  runAiBatch,
  toggleAdminSource,
  triggerAdminCleanup,
  triggerAdminCollection,
  updateAdminArticleStatus,
  type GeminiProbeResult,
} from '../services/newsApi';

function Metric({ label, value, ok }: { label: string; value: ReactNode; ok?: boolean }) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4">
      <p className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">{label}</p>
      <p className={`mt-1 text-lg font-bold ${ok === false ? 'text-red-500' : 'text-[var(--text-primary)]'}`}>
        {value}
      </p>
    </div>
  );
}

type Tab = 'overview' | 'articles' | 'sources' | 'logs' | 'automation' | 'retention' | 'ai-diagnostics';

export function AdminPage() {
  const { isAuthenticated, isAdmin, profile, loading: authLoading, getIdToken, logout } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>('overview');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [articles, setArticles] = useState<Article[]>([]);
  const [sources, setSources] = useState<NewsSource[]>([]);
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [retention, setRetention] = useState<{
    retentionDays: number;
    lastCleanupAt?: string;
    nextScheduledCleanup?: string;
    expiredDetected: number;
    deletedPrimary: number;
    deletedSecondary: number;
    pendingRetries: number;
    lastError?: string;
    dryRun: boolean;
  } | null>(null);
  const [probeResult, setProbeResult] = useState<GeminiProbeResult | null>(null);
  const [batchResult, setBatchResult] = useState<{
    perJob: { id: string; outcome: string }[];
    summary: Record<string, unknown>;
    capBefore: { count: number; remaining: number; counterAvailable: boolean } | null;
    capAfter: { count: number; remaining: number; counterAvailable: boolean } | null;
    skippedLockActive: boolean;
    skippedCircuitOpen: boolean;
    stoppedReason?: string;
  } | null>(null);
  const [probing, setProbing] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [loading, setLoading] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState('');

  const loadDashboard = async () => {
    const token = await getIdToken();
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const [s, a, src, lg] = await Promise.all([
        fetchAdminStats(token),
        fetchAdminArticles(token, 'all'),
        fetchAdminSources(token),
        fetchAdminLogs(token),
      ]);
      setStats(s);
      setArticles(a);
      setSources(src);
      setLogs(lg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load admin console.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAuthenticated && isAdmin) {
      loadDashboard();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, isAdmin]);

  const [automation, setAutomation] = useState<Awaited<ReturnType<typeof fetchAdminAutomation>> | null>(null);
  const [autoLoading, setAutoLoading] = useState(false);

  useEffect(() => {
    if (tab !== 'automation') return;
    let cancelled = false;
    const load = async () => {
      const token = await getIdToken();
      if (!token || cancelled) return;
      setAutoLoading(true);
      try {
        setAutomation(await fetchAdminAutomation(token, 1, 20));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load automation monitor.';
        setError(msg);
      } finally {
        if (!cancelled) setAutoLoading(false);
      }

    };
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAuthenticated, isAdmin]);

  useEffect(() => {
    if (tab !== 'retention') return;
    loadRetention();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAuthenticated, isAdmin]);

  useEffect(() => {
    if (tab !== 'ai-diagnostics') return;
    void loadDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, isAuthenticated, isAdmin]);

  const loadRetention = async () => {
    const token = await getIdToken();
    if (!token) return;
    try {
      setRetention(await fetchAdminRetention(token));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load retention stats.';
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleRunCleanup = async (dryRun: boolean) => {
    const token = await getIdToken();
    if (!token) return;
    setCleaning(true);
    try {
      const res = await triggerAdminCleanup(token, { dryRun });
      const label = dryRun ? 'Dry run' : 'Cleanup';
      showToast(
        `${label} complete: ${res.expiredDetected} expired detected, ${res.deletedPrimary} deleted (primary), ${res.deletedSecondary} deleted (secondary), ${res.pendingRetries} pending retry.`,
        'success'
      );
      await loadRetention();
      await loadDashboard();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cleanup failed.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setCleaning(false);
    }
  };

  const handleRunGeminiProbe = async () => {
    const token = await getIdToken();
    if (!token) return;
    setProbing(true);
    try {
      const res = await probeGemini(token);
      setProbeResult(res);
      showToast(
        res.skipped
          ? `Probe skipped: ${res.skipped}`
          : res.ok
            ? `Gemini probe OK (${res.model}, ${res.durationMs}ms).`
            : `Gemini probe failed: ${res.sanitizedError ?? 'unknown'}`,
        res.ok ? 'success' : 'error'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Probe failed.';
      setProbeResult(null);
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setProbing(false);
    }
  };

  const handleRunTestBatch = async (maxJobs: number) => {
    const token = await getIdToken();
    if (!token) return;
    setRunningBatch(true);
    setConfirmBatch(false);
    try {
      const res = await runAiBatch(token, maxJobs);
      setBatchResult(res);
      const pub = (res.summary?.published as number) ?? 0;
      const ret = (res.summary?.retryScheduled as number) ?? 0;
      const fail = (res.summary?.failed as number) ?? 0;
      showToast(
        res.stoppedReason
          ? `Test batch stopped: ${res.stoppedReason}`
          : `Test batch: ${pub} published, ${ret} retry-scheduled, ${fail} failed.`,
        pub > 0 || ret > 0 ? 'success' : 'error'
      );
      await loadDashboard();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Test batch failed.';
      setBatchResult(null);
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setRunningBatch(false);
    }
  };

  const handleTriggerCollection = async () => {
    const token = await getIdToken();
    if (!token) return;
    setCollecting(true);
    try {
      const res = await triggerAdminCollection(token);
      showToast(
        `Collection complete: ${res.result.newArticlesQueuedForAi ?? 0} queued for AI, ${res.result.duplicatesSkipped ?? 0} duplicates skipped.`,
        'success'
      );
      await loadDashboard();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Collection failed.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setCollecting(false);
    }
  };

  const handleArticleAction = async (
    id: string,
    payload: { status: Article['status']; isBreaking?: boolean; isFeatured?: boolean },
    label: string
  ) => {
    const token = await getIdToken();
    if (!token) return;
    try {
      await updateAdminArticleStatus(token, id, payload);
      showToast(`Article updated: ${label}.`, 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handleToggleSource = async (source: NewsSource) => {
    const token = await getIdToken();
    if (!token) return;
    try {
      await toggleAdminSource(token, source.id, { enabled: !source.enabled });
      showToast(`${source.name} ${source.enabled ? 'paused' : 'enabled'}.`, 'success');
      await loadDashboard();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Source update failed.', 'error');
    }
  };

  const handleLogout = async () => {
    await logout();
    showToast('Administrator signed out.', 'info');
    navigate('/login');
  };

  if (authLoading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg-muted)]" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-14 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-sky-600" />
        <h1 className="mt-3 text-xl font-bold text-[var(--text-primary)]">
          Authentication Required
        </h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Please sign in with an authorized account to continue.
        </p>
        <Link
          to="/login"
          className="mt-6 inline-block rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white dark:bg-sky-500 dark:text-slate-950"
        >
          Go to Login
        </Link>
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-14 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <h1 className="mt-3 text-xl font-bold text-[var(--text-primary)]">Access Denied (403)</h1>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          Your account ({profile?.email}) does not have administrator privileges. Admin
          permissions are enforced on the backend.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-bold uppercase tracking-wider">Admin Console</span>
          </div>
          <h1 className="mt-1 text-2xl font-extrabold text-[var(--text-primary)]">
            TechSphere Operations &amp; Editorial Control
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={collecting}
            onClick={handleTriggerCollection}
            className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-sky-500 dark:text-slate-950"
          >
            <RefreshCw className={`h-4 w-4 ${collecting ? 'animate-spin' : ''}`} />
            {collecting ? 'Collecting News...' : 'Run News Collection Now'}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
          >
            <LogOut className="h-4 w-4" />
            Logout
          </button>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-3">
        {(
          [
            { id: 'overview', label: 'Overview', icon: Activity },
            { id: 'articles', label: `Articles & Queue (${articles.length})`, icon: Database },
            { id: 'sources', label: `Sources (${sources.length})`, icon: Globe },
            { id: 'logs', label: `System Logs (${logs.length})`, icon: ShieldCheck },
            { id: 'automation', label: 'Automation Monitor', icon: Activity },
            { id: 'retention', label: 'News Retention', icon: Clock },
            { id: 'ai-diagnostics', label: 'AI Diagnostics', icon: Activity },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                  : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading && <div className="h-32 animate-pulse rounded-xl bg-[var(--bg-muted)]" />}

      {!loading && tab === 'overview' && stats && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Collected Articles', value: stats.totalArticles },
              { label: 'Published Articles', value: stats.publishedArticles },
              { label: 'Pending Review Queue', value: stats.pendingArticles },
              { label: 'Active News Sources', value: `${stats.activeSources} / ${stats.totalSources}` },
              { label: 'Successful Sources', value: stats.successfulSources ?? 0 },
              { label: 'Failed Sources', value: stats.failedSources ?? 0 },
              { label: 'AI API Calls Today', value: stats.aiCallsToday },
              { label: 'Failed Jobs (24h)', value: stats.failedJobs24h },
            ].map((metric) => (
              <div
                key={metric.label}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5"
              >
                <p className="text-xs font-medium text-[var(--text-muted)]">{metric.label}</p>
                <p className="mt-2 text-2xl font-extrabold text-[var(--text-primary)]">
                  {metric.value}
                </p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2 md:col-span-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Daily Trusted Publishing Cap
              </p>
              {stats.dailyCap ? (
                <>
                  <div className="grid grid-cols-2 gap-1 text-xs text-[var(--text-secondary)] sm:grid-cols-4">
                    <span>Today (UTC): {stats.dailyCap.date}</span>
                    <span>Published: {stats.dailyCap.count}</span>
                    <span>Max: {stats.dailyCap.cap}</span>
                    <span>Remaining: {Math.max(0, stats.dailyCap.remaining)}</span>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
                    <span>Counter: {stats.dailyCap.counterAvailable ? 'available' : 'unavailable (fail-closed)'}</span>
                    <span>Active DB: {stats.dailyCap.publishingActiveRole}</span>
                    {stats.dailyCap.count >= stats.dailyCap.cap && (
                      <span className="font-semibold text-amber-600 dark:text-amber-400">Daily limit reached — deferring eligible articles to the next UTC day.</span>
                    )}
                    {!stats.dailyCap.counterAvailable && (
                      <span className="font-semibold text-red-600 dark:text-red-400">Counter unavailable — auto-publication is failing closed (articles held for review).</span>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">Daily cap metrics unavailable.</p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Trust & Queue Snapshot
              </p>
              <div className="grid grid-cols-2 gap-1 text-xs text-[var(--text-secondary)]">
                <span>Pending: {stats.aiQueue?.pending ?? 0}</span>
                <span>Processing: {stats.aiQueue?.processing ?? 0}</span>
                <span>Completed: {stats.aiQueue?.completed ?? 0}</span>
                <span>Retry Scheduled: {stats.aiQueue?.retryScheduled ?? 0}</span>
                <span className="text-red-600 dark:text-red-400">Failed: {stats.aiQueue?.failed ?? 0}</span>
              </div>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Gemini AI Health
              </p>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Status: {stats.geminiHealth?.status ?? 'unknown'} ({stats.geminiHealth?.model ?? 'n/a'})
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Circuit Breaker: {stats.geminiHealth?.circuitOpen ? 'OPEN' : 'Closed'}
              </p>
              {stats.geminiHealth?.lastError && (
                <p className="text-xs text-red-600 dark:text-red-400 break-words">
                  {stats.geminiHealth.lastError}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Firestore AI Queue
              </p>
              <div className="grid grid-cols-2 gap-1 text-xs text-[var(--text-secondary)]">
                <span>Pending: {stats.aiQueue?.pending ?? 0}</span>
                <span>Processing: {stats.aiQueue?.processing ?? 0}</span>
                <span>Completed: {stats.aiQueue?.completed ?? 0}</span>
                <span>Retry Scheduled: {stats.aiQueue?.retryScheduled ?? 0}</span>
                <span className="text-red-600 dark:text-red-400">
                  Failed (Dead-letter): {stats.aiQueue?.failed ?? 0}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Serverless Schedule
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Last Ingestion:{' '}
                {stats.automation?.lastSuccessfulIngestion
                  ? new Date(stats.automation.lastSuccessfulIngestion).toLocaleString()
                  : 'Not recorded yet'}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Last AI Processing:{' '}
                {stats.automation?.lastAiProcessingAt
                  ? new Date(stats.automation.lastAiProcessingAt).toLocaleString()
                  : 'Not recorded yet'}
              </p>
              <p className="text-xs text-[var(--text-secondary)]">
                Schedule: {stats.automation?.nextScheduledExecution ?? 'Vercel Cron / GitHub Actions'}
              </p>
            </div>
          </div>
        </div>
      )}

      {!loading && tab === 'articles' && (
        <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-muted)] text-[var(--text-secondary)]">
              <tr>
                <th className="p-3 text-start">Headline</th>
                <th className="p-3 text-start">Source</th>
                <th className="p-3 text-start">Category</th>
                <th className="p-3 text-start">Confidence</th>
                <th className="p-3 text-start">Status</th>
                <th className="p-3 text-end">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {articles.map((a) => (
                <tr key={a.id}>
                  <td className="p-3 font-medium text-[var(--text-primary)] max-w-md truncate">
                    {a.originalTitle}
                  </td>
                  <td className="p-3 text-[var(--text-secondary)]">{a.sourceName}</td>
                  <td className="p-3 text-[var(--text-secondary)]">{a.categoryName}</td>
                  <td className="p-3 font-mono-tech">
                    {(a.aiMetadata.confidenceScore * 100).toFixed(0)}%
                  </td>
                  <td className="p-3">
                    <span className="rounded bg-[var(--bg-muted)] px-2 py-0.5 font-medium">
                      {a.status}
                    </span>
                  </td>
                  <td className="p-3 text-end space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() =>
                        handleArticleAction(a.id, { status: 'published' }, 'Published')
                      }
                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      <CheckCircle className="h-3.5 w-3.5" />
                      Publish
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleArticleAction(
                          a.id,
                          { status: a.status, isBreaking: !a.isBreaking },
                          a.isBreaking ? 'Removed Breaking' : 'Marked Breaking'
                        )
                      }
                      className={`inline-flex items-center gap-1 hover:underline ${
                        a.isBreaking ? 'text-red-600 font-semibold' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Breaking
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleArticleAction(
                          a.id,
                          { status: a.status, isFeatured: !a.isFeatured },
                          a.isFeatured ? 'Unfeatured' : 'Featured'
                        )
                      }
                      className={`inline-flex items-center gap-1 hover:underline ${
                        a.isFeatured ? 'text-amber-600 font-semibold' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      <Star className="h-3.5 w-3.5" />
                      Featured
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleArticleAction(a.id, { status: 'rejected' }, 'Rejected')
                      }
                      className="inline-flex items-center gap-1 text-red-600 hover:underline dark:text-red-400"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && tab === 'sources' && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map((src) => (
            <div
              key={src.id}
              className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4"
            >
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">{src.name}</h3>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                      src.enabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {src.enabled ? 'Active' : 'Paused'}
                  </span>
                </div>
                <p className="mt-1 truncate text-xs text-[var(--text-muted)]">{src.url}</p>
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  Collected: {src.articlesCollected} · Credibility:{' '}
                  {(src.credibilityScore * 100).toFixed(0)}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleSource(src)}
                className="mt-4 rounded-lg border border-[var(--border-subtle)] py-1.5 text-xs font-semibold hover:bg-[var(--bg-muted)]"
              >
                {src.enabled ? 'Pause Source' : 'Enable Source'}
              </button>
            </div>
          ))}
        </div>
      )}

      {!loading && tab === 'automation' && (
        <div className="space-y-6">
          {autoLoading && !automation && (
            <div className="h-40 animate-pulse rounded-2xl bg-[var(--bg-muted)]" />
          )}
          {automation && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Metric label="AI Pending" value={automation.aiQueue.pending ?? 0} />
                <Metric label="AI Processing" value={automation.aiQueue.processing ?? 0} />
                <Metric label="AI Completed" value={automation.aiQueue.completed ?? 0} />
                <Metric label="AI Retry Scheduled" value={automation.aiQueue.retryScheduled ?? 0} />
                <Metric label="AI Failed" value={automation.aiQueue.failed ?? 0} />
                <Metric
                  label="Replication Backlog"
                  value={(automation.replication.backlog as number) ?? 0}
                  ok={(automation.replication.backlog as number) === 0}
                />
                <Metric
                  label="Gemini Status"
                  value={String(automation.gemini.status)}
                  ok={automation.gemini.circuitOpen === false}
                />
                <Metric
                  label="Quota/Rate-limit Hint"
                  value={automation.gemini.quotaOrRateLimitHint ? 'Yes' : 'No'}
                />
              </div>

              <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
                <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Failed Jobs (sanitized, most recent first)
                </h2>
                {(automation.failedJobs.jobs ?? []).length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No dead-letter failed jobs.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[var(--text-muted)]">
                          <th className="py-1 pr-3">ID</th>
                          <th className="py-1 pr-3">Attempts</th>
                          <th className="py-1 pr-3">Updated</th>
                          <th className="py-1">Last error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {(automation.failedJobs.jobs ?? []).map((j) => (
                          <tr key={String(j.id)}>
                            <td className="py-1 pr-3 font-mono">{String(j.id).slice(0, 12)}…</td>
                            <td className="py-1 pr-3">{String(j.attempts)}</td>
                            <td className="py-1 pr-3">
                              {j.updatedAt ? new Date(String(j.updatedAt)).toLocaleString() : '—'}
                            </td>
                            <td className="py-1 font-mono text-[var(--text-secondary)]">
                              {String(j.lastError)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                  Total failed: {automation.failedJobs.total ?? 0}
                </p>
              </section>

              <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
                <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Gemini &amp; Replication
                </h2>
                <dl className="grid gap-1 text-xs text-[var(--text-secondary)] sm:grid-cols-2">
                  <div className="flex justify-between gap-2"><dt>Model</dt><dd className="font-mono">{String(automation.gemini.model)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Circuit open</dt><dd className="font-mono">{String(automation.gemini.circuitOpen)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Last sync</dt><dd className="font-mono">{String(automation.replication.lastSyncedAt)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>In sync</dt><dd className="font-mono">{String(automation.replication.inSync)}</dd></div>
                </dl>
              </section>
            </>
          )}
        </div>
      )}

      {!loading && tab === 'retention' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
              <Clock className="h-4 w-4" /> News Retention Policy
            </h2>
            <dl className="grid gap-1 text-xs text-[var(--text-secondary)] sm:grid-cols-3">
              <div className="flex justify-between gap-2"><dt>Retention period</dt><dd className="font-mono">{retention?.retentionDays ?? '—'} days</dd></div>
              <div className="flex justify-between gap-2"><dt>Last cleanup</dt><dd className="font-mono">{retention?.lastCleanupAt ? new Date(retention.lastCleanupAt).toLocaleString() : 'Never'}</dd></div>
              <div className="flex justify-between gap-2"><dt>Next scheduled</dt><dd className="font-mono">{retention?.nextScheduledCleanup ? new Date(retention.nextScheduledCleanup).toLocaleString() : 'Not scheduled'}</dd></div>
              <div className="flex justify-between gap-2"><dt>Expired detected</dt><dd className="font-mono">{retention?.expiredDetected ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt>Deleted from Primary</dt><dd className="font-mono">{retention?.deletedPrimary ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt>Deleted from Secondary</dt><dd className="font-mono">{retention?.deletedSecondary ?? 0}</dd></div>
              <div className="flex justify-between gap-2"><dt>Pending retries</dt><dd className="font-mono text-amber-600 dark:text-amber-400">{retention?.pendingRetries ?? 0}</dd></div>
            </dl>
            {retention?.lastError && (
              <p className="mt-3 text-xs text-red-600 dark:text-red-400 break-words">
                Last error: {retention.lastError}
              </p>
            )}
            <div className="mt-4 flex gap-3">
              <button
                type="button"
                disabled={cleaning}
                onClick={() => handleRunCleanup(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-4 py-2.5 text-xs font-semibold hover:bg-[var(--bg-muted)] disabled:opacity-50"
              >
                <Clock className={`h-3.5 w-3.5 ${cleaning ? 'animate-spin' : ''}`} />
                Dry Run (no deletion)
              </button>
              <button
                type="button"
                disabled={cleaning}
                onClick={() => handleRunCleanup(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className={`h-3.5 w-3.5 ${cleaning ? 'animate-spin' : ''}`} />
                Run Cleanup Now
              </button>
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Articles older than {retention?.retentionDays ?? 7} days (by publishedAt, UTC) are removed from both Primary and
              Secondary Firestore. User profiles, bookmarks, reading history, and AI queue records are preserved.
            </p>
          </div>
        </div>
      )}

            {!loading && tab === 'ai-diagnostics' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
              <Activity className="h-4 w-4" /> Gemini Generation Probe
            </h2>
            <p className="mb-3 text-xs text-[var(--text-secondary)]">
              Runs one harmless generation with the configured model/fallbacks. Creates no article and no queue
              job. Rate-limited (one probe per minute). Updates health evidence.
            </p>
            <button
              type="button"
              disabled={probing}
              onClick={handleRunGeminiProbe}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
            >
              <Activity className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
              {probing ? 'Probing...' : 'Run Gemini Probe'}
            </button>
            {probeResult && (
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-muted)] p-3 text-xs">
                <p className="font-semibold">
                  Result: {probeResult.ok ? 'SUCCESS' : 'FAILURE'}
                  {probeResult.skipped ? ' (skipped)' : ''}
                </p>
                <p className="mt-1 text-[var(--text-secondary)]">
                  Primary selected: {probeResult.model}
                  {probeResult.modelUsed && probeResult.modelUsed !== probeResult.model
                    ? ` (succeeded via fallback: ${probeResult.modelUsed})`
                    : probeResult.modelUsed
                      ? ` (succeeded: ${probeResult.modelUsed})`
                      : ''}{' '}
                  &middot; {probeResult.durationMs}ms &middot; {new Date(probeResult.timestamp).toLocaleString()}
                </p>
                {probeResult.attemptedModels && probeResult.attemptedModels.length > 0 && (
                  <p className="mt-1 text-[var(--text-secondary)]">
                    Attempted: {probeResult.attemptedModels.join(' → ')}
                    {probeResult.httpStatus !== null ? ` (last HTTP ${probeResult.httpStatus})` : ''}
                    {probeResult.fallbackAttempts > 0
                      ? ` (${probeResult.fallbackAttempts} fallback attempt${probeResult.fallbackAttempts > 1 ? 's' : ''})`
                      : ''}
                  </p>
                )}
                {probeResult.attempts && probeResult.attempts.length > 1 && (
                  <ul className="mt-1 space-y-0.5">
                    {probeResult.attempts.map((a, i) => (
                      <li key={i} className="font-mono text-[var(--text-secondary)]">
                        {a.model} → {a.ok ? `HTTP ${a.status ?? '?'} OK` : `HTTP ${a.status ?? 'ERR'} ${a.ok ? 'OK' : 'FAILED'}`}
                      </li>
                    ))}
                  </ul>
                )}
                {probeResult.ok && probeResult.modelUsed && probeResult.modelUsed !== probeResult.model && (
                  <p className="mt-1 font-semibold text-amber-600 dark:text-amber-400">
                    Note: succeeded on a fallback model, not the primary.
                  </p>
                )}
                {probeResult.sanitizedError && (
                  <p className="mt-1 break-words text-red-600 dark:text-red-400">Error: {probeResult.sanitizedError}</p>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
              Daily Counter & Bounded 3-Job Test
            </h2>
            <div className="grid gap-1 text-xs text-[var(--text-secondary)] sm:grid-cols-4">
              <span>Today (UTC): {stats?.dailyCap?.date ?? '—'}</span>
              <span>Published: {stats?.dailyCap?.count ?? '—'}</span>
              <span>Max: {stats?.dailyCap?.cap ?? 125}</span>
              <span>Remaining: {stats?.dailyCap ? Math.max(0, stats.dailyCap.remaining) : '—'}</span>
              <span>Counter available: {stats?.dailyCap ? (stats.dailyCap.counterAvailable ? 'yes' : 'NO') : '—'}</span>
              <span>Doc exists: {stats?.dailyCap ? (stats.dailyCap.docExists ? 'yes' : 'no') : '—'}</span>
              <span>Active DB: {stats?.dailyCap?.publishingActiveRole ?? '—'}</span>
            </div>
            {stats?.dailyCap && !stats.dailyCap.counterAvailable && (
              <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">
                Counter unavailable — auto-publication is failing closed. Test batch will refuse to run.
              </p>
            )}
            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                disabled={runningBatch || !confirmBatch || !stats?.dailyCap?.counterAvailable}
                onClick={() => handleRunTestBatch(3)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
              >
                <Activity className={`h-3.5 w-3.5 ${runningBatch ? 'animate-spin' : ''}`} />
                {runningBatch ? 'Running...' : 'Run 3-Job Test'}
              </button>
              {!confirmBatch ? (
                <span className="text-xs text-[var(--text-secondary)]">
                  <button type="button" onClick={() => setConfirmBatch(true)} className="underline">
                    Confirm
                  </button>{' '}
                  before running (max 3 jobs, respects the 125/day cap and normal worker).
                </span>
              ) : (
                <span className="text-xs text-[var(--text-secondary)]">
                  Confirmed.{' '}
                  <button type="button" onClick={() => setConfirmBatch(false)} className="underline">
                    Cancel
                  </button>
                </span>
              )}
            </div>
            {batchResult && (
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-muted)] p-3 text-xs">
                <p className="font-semibold">
                  Test batch: {((batchResult.summary?.published as number) ?? 0)} published,{' '}
                  {(batchResult.summary?.retryScheduled as number) ?? 0} retry-scheduled,{' '}
                  {(batchResult.summary?.failed as number) ?? 0} failed,{' '}
                  {(batchResult.summary?.queuedForReview as number) ?? 0} review,{' '}
                  {(batchResult.summary?.deferred as number) ?? 0} deferred.
                </p>
                <p className="mt-1 text-[var(--text-secondary)]">
                  Counter before: {batchResult.capBefore ? `${batchResult.capBefore.count}/${125}` : '—'} &rarr; after:{' '}
                  {batchResult.capAfter ? `${batchResult.capAfter.count}/${125}` : '—'}
                </p>
                {batchResult.stoppedReason && (
                  <p className="mt-1 text-amber-600 dark:text-amber-400">Stopped: {batchResult.stoppedReason}</p>
                )}
                {batchResult.perJob.length > 0 && (
                  <ul className="mt-2 space-y-0.5">
                    {batchResult.perJob.map((j) => (
                      <li key={j.id} className="font-mono">
                        {j.id.slice(0, 12)}… &rarr; {j.outcome}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && tab === 'logs' && (
        <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 font-mono-tech text-xs">
          {logs.map((log) => (
            <div
              key={log.id}
              className="flex flex-wrap items-baseline gap-2 border-b border-[var(--border-subtle)] pb-2 last:border-b-0"
            >
              <span className="text-[var(--text-muted)]">{log.createdAt}</span>
              <span
                className={`font-bold uppercase ${
                  log.level === 'error'
                    ? 'text-red-600'
                    : log.level === 'warn'
                      ? 'text-amber-600'
                      : 'text-sky-600'
                }`}
              >
                [{log.level}]
              </span>
              <span className="text-[var(--text-secondary)]">[{log.service}]</span>
              <span className="text-[var(--text-primary)]">{log.message}</span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
