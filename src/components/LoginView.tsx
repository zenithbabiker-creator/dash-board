import { useState, type FormEvent } from 'react';
import { Globe, Lock, RefreshCw, ServerOff, CheckCircle2, AlertCircle } from 'lucide-react';
import { DashboardApiError } from '../api/client.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { useI18n } from '../context/I18nContext.tsx';

export function LoginView({ onOpenIntegrationGuide }: { onOpenIntegrationGuide?: () => void }) {
  const { t, toggleLanguage } = useI18n();
  const {
    health,
    healthLoading,
    refreshHealth,
    login,
    sessionExpiredNotice,
    centralLogoutWarning,
    clearExpiredNotice,
    clearLogoutWarning,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    clearExpiredNotice();
    clearLogoutWarning();
    setSubmitting(true);

    try {
      await login(email.trim(), password);
    } catch (err) {
      if (err instanceof DashboardApiError) {
        if (err.code === 'BACKEND_NOT_CONFIGURED') {
          setErrorMessage(t.auth.backendNotConfiguredBody);
        } else if (err.code === 'BACKEND_UNREACHABLE') {
          setErrorMessage(t.auth.backendUnreachable);
        } else if (err.status === 401) {
          setErrorMessage(t.auth.unauthorized);
        } else if (err.status === 403) {
          setErrorMessage(t.auth.forbidden);
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Login error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            {t.brandName}
          </span>
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={toggleLanguage}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.languageToggle}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-6 py-12">
        <div className="grid w-full grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
          <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-emerald-700">{t.brandSubtitle}</p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900" style={{ textWrap: 'balance' }}>
                {t.auth.title}
              </h1>
              <p className="mt-2 text-sm text-slate-600">{t.auth.subtitle}</p>

              {sessionExpiredNotice && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>{t.auth.sessionExpired}</span>
                </div>
              )}

              {centralLogoutWarning && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <span>{t.auth.centralLogoutUnconfirmed}</span>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="admin-email"
                    className="block text-xs font-medium text-slate-700"
                  >
                    {t.auth.emailLabel}
                  </label>
                  <input
                    id="admin-email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.auth.emailPlaceholder}
                    className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-medium text-slate-700"
                  >
                    {t.auth.passwordLabel}
                  </label>
                  <input
                    id="admin-password"
                    name="password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.auth.passwordPlaceholder}
                    className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || !email.trim() || !password}
                  className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  <span>{submitting ? t.auth.signingIn : t.auth.signIn}</span>
                </button>
              </form>
            </div>

            <p className="mt-6 border-t border-slate-100 pt-4 text-xs leading-relaxed text-slate-500">
              {t.auth.securityNote}
            </p>
          </section>

          <aside className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-8 flex flex-col justify-between">
            <div className="space-y-6">
              <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {t.overview.backendConnection}
                  </h2>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">
                    /api/proxy/health
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => refreshHealth()}
                  disabled={healthLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${healthLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{t.common.refresh}</span>
                </button>
              </div>

              {health && !health.configured && (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/70 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-900">
                    <ServerOff className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                    <span>{t.auth.backendNotConfiguredTitle}</span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-700">
                    {t.auth.backendNotConfiguredBody}
                  </p>
                </div>
              )}

              {health && health.configured && !health.reachable && (
                <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/70 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
                    <ServerOff className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
                    <span>{t.auth.backendDisconnected}</span>
                  </div>
                  <p className="text-sm text-slate-700">{t.auth.backendUnreachable}</p>
                </div>
              )}

              {health && health.configured && health.reachable && (
                <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    <span>{t.auth.backendConnected}</span>
                  </div>
                  <p className="font-mono text-xs text-slate-600">
                    HTTP {health.statusCode ?? 200}
                  </p>
                </div>
              )}

              <div className="space-y-2 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-semibold text-slate-900">
                  {t.integration.workspaceFindingTitle}
                </h3>
                <p className="text-xs leading-relaxed text-slate-600">
                  {t.integration.workspaceFindingBody}
                </p>
              </div>
            </div>

            {onOpenIntegrationGuide && (
              <div className="mt-6 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={onOpenIntegrationGuide}
                  className="text-xs font-medium text-emerald-700 hover:text-emerald-800 hover:underline"
                >
                  {t.nav.integration}
                </button>
              </div>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}
