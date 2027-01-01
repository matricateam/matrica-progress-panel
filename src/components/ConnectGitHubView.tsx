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
    <div className="max-w-3xl mx-auto py-12 px-4 sm:px-6">
      <div className="mp-panel rounded-[12px] p-6 sm:p-8">
        <div className="flex items-start justify-between gap-6 flex-wrap pb-6 border-b border-[var(--border-subtle)]">
          <div className="space-y-2 max-w-xl">
            <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight [text-wrap:balance]">
              اتصال زنده به پروژه <bdi dir="ltr">Riton Hackathon ID 2026</bdi>
            </h1>
            <p className="text-[13.5px] leading-7 text-[var(--text-secondary)]">
              اطلاعات <bdi dir="ltr">GitHub Projects v2</bdi> و وضعیت ایشوها و Pull Requestهای ریپازیتوری‌های متصل، از طریق
              API رسمی گیتهاب به‌صورت لحظه‌ای خوانده می‌شود. برای شروع یکی از دو روش زیر را فعال کنید.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {oauthConfigured ? (
              <button
                type="button"
                onClick={handleOAuthConnect}
                disabled={connecting}
                className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium rounded-[8px] bg-[var(--accent-primary)] text-white dark:text-[#0B1017] hover:bg-[var(--accent-primary-hover)] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                {connecting ? 'در حال اتصال...' : 'اتصال با گیتهاب'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-medium rounded-[8px] bg-[var(--accent-primary)] text-white dark:text-[#0B1017] hover:bg-[var(--accent-primary-hover)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
            className="mt-6 px-4 py-3 text-[13px] sem-coral rounded-[8px]"
          >
            {oauthError || errorMessage}
          </div>
        )}

        <div className="mt-7 grid grid-cols-1 md:grid-cols-2 gap-7">
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
              <KeyRound className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <h2>روش ۱: توکن سرور (سریع‌ترین روش)</h2>
            </div>
            <p className="text-[13.5px] leading-6 text-[var(--text-secondary)]">
              یک Personal Access Token در گیتهاب با دسترسی‌های{' '}
              <bdi dir="ltr" className="font-mono text-xs text-[var(--text-primary)]">
                read:project, repo, read:org
              </bdi>{' '}
              بسازید و در بخش <strong className="font-semibold text-[var(--text-primary)]">Settings &gt; Secrets</strong> با نام زیر ذخیره کنید:
            </p>
            <div
              dir="ltr"
              className="font-mono text-xs px-3 py-2 rounded-[8px] bg-[var(--surface-inset)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
            >
              GITHUB_TOKEN
            </div>
            <p className="text-xs leading-6 text-[var(--text-muted)]">
              پس از ذخیره، بدون نیاز به ورود مجدد، داشبورد تمام ریپازیتوری‌ها و موارد در انتظار را نمایش می‌دهد.
            </p>
          </section>

          <section className="space-y-3 md:border-s md:border-[var(--border-subtle)] md:ps-7">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
              <ExternalLink className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <h2>روش ۲: ورود با GitHub OAuth</h2>
            </div>
            <p className="text-[13.5px] leading-6 text-[var(--text-secondary)]">
              در صورت تمایل به ورود از طریق پاپ‌آپ گیتهاب، یک OAuth App در گیتهاب بسازید و مقادیر{' '}
              <bdi dir="ltr" className="font-mono text-xs text-[var(--text-primary)]">
                GITHUB_CLIENT_ID
              </bdi>{' '}
              و{' '}
              <bdi dir="ltr" className="font-mono text-xs text-[var(--text-primary)]">
                GITHUB_CLIENT_SECRET
              </bdi>{' '}
              را در Secrets وارد کنید.
            </p>
            <div className="space-y-1.5">
              <div className="text-xs text-[var(--text-muted)]">Authorization callback URL:</div>
              <div className="flex items-center gap-2">
                <code
                  dir="ltr"
                  className="flex-1 min-w-0 truncate font-mono text-xs px-3 py-2 rounded-[8px] bg-[var(--surface-inset)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                >
                  {callbackUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyCallback}
                  aria-label="کپی آدرس Callback"
                  className="p-2 rounded-[8px] mp-control cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-4 h-4 sem-text-emerald" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
