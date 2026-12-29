// ============================================================================
// Google Calendar 公開カレンダーID 正規化・検証・統合埋め込みURL生成ヘルパー
// ============================================================================

export type GoogleCalendarViewMode = 'MONTH' | 'WEEK' | 'AGENDA';

const GOOGLE_CALENDAR_ID_REGEX = /^[A-Za-z0-9._%+#-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/**
 * ユーザーが入力した Googleカレンダーアドレス / 共有URL / 埋め込みiframeタグ から
 * 安全なカレンダーID（例: xxxx@group.calendar.google.com）を抽出・検証します。
 */
export function normalizeGoogleCalendarId(rawInput: string): {
  valid: boolean;
  calendarId: string;
  error?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: true, calendarId: '' };
  }

  let candidate = trimmed;

  // 1. <iframe ... src="https://calendar.google.com/..."> がそのまま貼られた場合
  const iframeSrcMatch = candidate.match(/src\s*=\s*["'](https?:\/\/[^"']+)["']/i);
  if (iframeSrcMatch && iframeSrcMatch[1]) {
    candidate = iframeSrcMatch[1].replace(/&amp;/g, '&').trim();
  }

  // 2. https://calendar.google.com/... のURLが貼られた場合（src= または cid= を抽出）
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname !== 'calendar.google.com') {
        return {
          valid: false,
          calendarId: '',
          error:
            'Googleカレンダーのアドレス（calendar.google.com）またはカレンダーIDを入力してください。',
        };
      }
      const srcParam = parsed.searchParams.get('src');
      const cidParam = parsed.searchParams.get('cid');
      if (srcParam) {
        candidate = srcParam.trim();
      } else if (cidParam) {
        const rawCid = cidParam.trim();
        if (rawCid.includes('@')) {
          candidate = rawCid;
        } else {
          // Googleカレンダー共有リンクの cid は Base64 エンコードされたカレンダーIDの場合がある
          try {
            const normalizedB64 = rawCid.replace(/-/g, '+').replace(/_/g, '/');
            const decoded =
              typeof atob === 'function'
                ? atob(normalizedB64)
                : Buffer.from(normalizedB64, 'base64').toString('utf-8');
            candidate = decoded.trim();
          } catch {
            candidate = rawCid;
          }
        }
      } else {
        return {
          valid: false,
          calendarId: '',
          error:
            'URLからカレンダーID（src または cid）を読み取れませんでした。「カレンダーID（例: xxx@group.calendar.google.com）」を直接貼り付けてください。',
        };
      }
    } catch {
      return {
        valid: false,
        calendarId: '',
        error: 'URLの形式が正しくありません。',
      };
    }
  }

  // 3. URLエンコードされた @ (%40) 等を復元
  try {
    if (candidate.includes('%40') || candidate.includes('%23')) {
      candidate = decodeURIComponent(candidate);
    }
  } catch {
    // ignore malformed URI sequence
  }

  candidate = candidate.trim();

  if (candidate.length > 300) {
    return {
      valid: false,
      calendarId: '',
      error: 'GoogleカレンダーIDは300文字以内で入力してください。',
    };
  }

  if (!GOOGLE_CALENDAR_ID_REGEX.test(candidate)) {
    return {
      valid: false,
      calendarId: '',
      error:
        'カレンダーIDの形式が正しくありません（例: xxxx@group.calendar.google.com または埋め込みURL）。',
    };
  }

  return { valid: true, calendarId: candidate };
}

/**
 * 1つ以上の公開GoogleカレンダーIDをグループカラー付きで1枚のGoogleカレンダー埋め込みURLに統合します。
 */
export function buildGoogleCalendarEmbedUrl(
  entries: { calendarId: string; color?: string }[],
  options?: {
    mode?: GoogleCalendarViewMode;
    timeZone?: string;
    weekStart?: '1' | '2'; // 1: 日曜始まり, 2: 月曜始まり
  }
): string | null {
  const validEntries = entries
    .map((entry) => ({
      id: normalizeGoogleCalendarId(entry.calendarId),
      color: entry.color,
    }))
    .filter((item) => item.id.valid && item.id.calendarId.length > 0);

  if (validEntries.length === 0) return null;

  const params = new URLSearchParams();
  params.set('ctz', options?.timeZone || 'Asia/Tokyo');
  params.set('hl', 'ja');
  params.set('wkst', options?.weekStart || '1');
  params.set('mode', options?.mode || 'MONTH');
  params.set('showTitle', '0');
  params.set('showNav', '1');
  params.set('showDate', '1');
  params.set('showPrint', '0');
  params.set('showTabs', '1');
  params.set('showCalendars', '1');
  params.set('showTz', '0');

  for (const item of validEntries) {
    params.append('src', item.id.calendarId);
    if (item.color && /^#[0-9a-fA-F]{6}$/.test(item.color)) {
      params.append('color', item.color);
    }
  }

  return `https://calendar.google.com/calendar/embed?${params.toString()}`;
}

/**
 * 自分のGoogleカレンダーアプリへこのカレンダーを追加するための公式リンクを生成します。
 */
export function buildGoogleCalendarSubscribeUrl(calendarId: string): string | null {
  const res = normalizeGoogleCalendarId(calendarId);
  if (!res.valid || !res.calendarId) return null;
  return `https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(res.calendarId)}`;
}
