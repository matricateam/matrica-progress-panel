import { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, RefreshCw } from 'lucide-react';
import { parseJsonResponse } from '../utils/apiClient';

interface ConnectGitHubViewProps {
  oauthConfigured: boolean;
  errorMessage?: string | null;
  onConnected: () => void;
  onRetry: () => void;
}

export function ConnectGitHubView({
  oauthConfigured,
  errorMessage,
  onConnected,
  onRetry,
}: ConnectGitHubViewProps) {
  const [connecting, setConnecting] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback';

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(null);
        onConnected();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(event.data.error || 'خطا در احراز هویت گیتهاب.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onConnected]);

  const handleOAuthConnect = async () => {
    setOauthError(null);
    setConnecting(true);
    try {
      const response = await fetch('/api/auth/url', { credentials: 'include' });
      const data = await parseJsonResponse<{ url?: string; error?: string }>(response);
      if (!response.ok || !data.url) {
        throw new Error(data.error || 'امکان شروع اتصال OAuth گیتهاب وجود ندارد.');
      }

      const popup = window.open(data.url, 'github_oauth_popup', 'width=640,height=720');
      if (!popup) {
        setConnecting(false);
        setOauthError('پنجره پاپ‌آپ توسط مرورگر مسدود شد. لطفاً اجازه باز شدن Popup را فعال کنید.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const statusRes = await fetch('/api/auth/status', { credentials: 'include' });
          if (statusRes.ok) {
            const statusData = await parseJsonResponse<{ authenticated: boolean }>(statusRes);
            if (statusData.authenticated) onConnected();
          }
        } catch {
          // Ignore transient status check errors when popup closes manually
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setOauthError(err instanceof Error ? err.message : 'خطا در اتصال به گیتهاب.');
    }
  };

  const handleCopyCallback = async () => {
    try {
      await navigator.clipboard.writeText(callbackUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-12 px-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
        <div className="flex items-start justify-between gap-6 flex-wrap pb-6 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-2 max-w-xl">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight [text-wrap:balance]">
              اتصال زنده به پروژه Riton Hackathon ID 2026
            </h1>
            <p className="text-sm leading-7 text-slate-600 dark:text-slate-400">
              اطلاعات GitHub Projects v2 و وضعیت ایشوها و Pull Requestهای ریپازیتوری‌های متصل، از طریق
              API رسمی گیتهاب به‌صورت لحظه‌ای خوانده می‌شود. برای شروع یکی از دو روش زیر را فعال کنید.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {oauthConfigured ? (
              <button
                type="button"
                onClick={handleOAuthConnect}
                disabled={connecting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                {connecting ? 'در حال اتصال...' : 'اتصال با گیتهاب'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                بررسی مجدد اتصال
              </button>
            )}
          </div>
        </div>

        {(errorMessage || oauthError) && (
          <div
            role="alert"
            className="mt-6 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg"
          >
            {oauthError || errorMessage}
          </div>
        )}

        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-8">
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2>روش ۱: توکن سرور (سریع‌ترین روش)</h2>
            </div>
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">
              یک Personal Access Token در گیتهاب با دسترسی‌های{' '}
              <span dir="ltr" className="font-mono text-xs text-slate-800 dark:text-slate-200">
                read:project, repo, read:org
              </span>{' '}
              بسازید و در بخش <strong className="font-semibold text-slate-800 dark:text-slate-200">Settings &gt; Secrets</strong> با نام زیر ذخیره کنید:
            </p>
            <div
              dir="ltr"
              className="font-mono text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
            >
              GITHUB_TOKEN
            </div>
            <p className="text-xs leading-6 text-slate-500 dark:text-slate-400">
              پس از ذخیره، بدون نیاز به ورود مجدد، داشبورد تمام ریپازیتوری‌ها و موارد در انتظار را نمایش می‌دهد.
            </p>
          </section>

          <section className="space-y-3 md:border-r md:border-slate-200 md:dark:border-slate-800 md:pr-8">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <ExternalLink className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2>روش ۲: ورود با GitHub OAuth</h2>
            </div>
            <p className="text-sm leading-6 text-slate-600 dark:text-slate-400">
              در صورت تمایل به ورود از طریق پاپ‌آپ گیتهاب، یک OAuth App در گیتهاب بسازید و مقادیر{' '}
              <span dir="ltr" className="font-mono text-xs text-slate-800 dark:text-slate-200">
                GITHUB_CLIENT_ID
              </span>{' '}
              و{' '}
              <span dir="ltr" className="font-mono text-xs text-slate-800 dark:text-slate-200">
                GITHUB_CLIENT_SECRET
              </span>{' '}
              را در Secrets وارد کنید.
            </p>
            <div className="space-y-1.5">
              <div className="text-xs text-slate-500 dark:text-slate-400">Authorization callback URL:</div>
              <div className="flex items-center gap-2">
                <code
                  dir="ltr"
                  className="flex-1 min-w-0 truncate font-mono text-xs px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                >
                  {callbackUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyCallback}
                  aria-label="کپی آدرس Callback"
                  className="p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
