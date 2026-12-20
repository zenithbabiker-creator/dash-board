import { AlertTriangle, Inbox, RefreshCw, ShieldAlert } from 'lucide-react';
import { DashboardApiError } from '../api/client.ts';
import { useI18n } from '../context/I18nContext.tsx';

export function ApiErrorNotice({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const { t } = useI18n();

  const apiErr = error instanceof DashboardApiError ? error : null;
  let title = t.common.endpointMissing;
  let detail = error instanceof Error ? error.message : String(error);

  const isUnauthorized =
    apiErr !== null &&
    (apiErr.status === 401 ||
      apiErr.code === 'UNAUTHORIZED' ||
      apiErr.code === 'AUTH_REQUIRED' ||
      apiErr.code === 'INVALID_CREDENTIALS');
  const isForbidden = apiErr !== null && (apiErr.status === 403 || apiErr.code === 'FORBIDDEN');

  if (apiErr) {
    if (apiErr.code === 'BACKEND_NOT_CONFIGURED') {
      title = t.auth.backendNotConfiguredTitle;
      detail = t.auth.backendNotConfiguredBody;
    } else if (apiErr.code === 'BACKEND_UNREACHABLE') {
      title = t.auth.backendDisconnected;
      detail = t.auth.backendUnreachable;
    } else if (isForbidden) {
      title = t.auth.forbidden;
      detail = apiErr.message;
    } else if (isUnauthorized) {
      title = t.auth.unauthorized;
      detail = apiErr.message;
    } else if (apiErr.code === 'ENDPOINT_NOT_SUPPORTED') {
      title = t.common.endpointMissing;
      detail = apiErr.message;
    } else {
      title = apiErr.code;
      detail = apiErr.message;
    }
  }

  return (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50/60 p-4 text-slate-900"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          {isForbidden || isUnauthorized ? (
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
          )}
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="text-sm leading-relaxed text-slate-700">{detail}</p>
            {apiErr?.endpoint && (
              <p className="font-mono text-xs text-slate-500">{apiErr.endpoint}</p>
            )}
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.common.retry}</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
      <Inbox className="mb-3 h-8 w-8 text-slate-400" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {description && (
        <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="divide-y divide-slate-100">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="grid gap-4 px-4 py-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div key={cIdx} className="h-4 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
