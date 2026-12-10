export class NonJsonResponseError extends Error {
  status: number;
  isHtml: boolean;

  constructor(status: number, isHtml: boolean) {
    const message = isHtml
      ? status >= 500
        ? `خطای سرور (کد ${status}). لطفاً چند لحظه دیگر دوباره تلاش کنید.`
        : `سرور به درخواست API پاسخ JSON برنگرداند (کد ${status}). مطمئن شوید بخش سرور یا Cloudflare Functions فعال است.`
      : `پاسخ نامعتبر از سرور دریافت شد (کد ${status}).`;
    super(message);
    this.name = 'NonJsonResponseError';
    this.status = status;
    this.isHtml = isHtml;
  }
}

export async function parseJsonResponse<T>(response: Response): Promise<T> {
  const rawText = await response.text();
  if (!rawText) {
    throw new NonJsonResponseError(response.status, false);
  }
  try {
    return JSON.parse(rawText) as T;
  } catch {
    const trimmed = rawText.trimStart().toLowerCase();
    const isHtml =
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<html') ||
      (response.headers.get('content-type') || '').includes('text/html');
    throw new NonJsonResponseError(response.status, isHtml);
  }
}
