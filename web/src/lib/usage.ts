// Anonymous usage counting for the published site, described in the README
// ("Usage counting"). The owner's own Umami server gets a page view when the
// editor is ready, one event for each kind of thing done in it (once a page
// load), and a leave event when the page is hidden, with the time it was in
// the foreground since the previous one. Nothing a person typed, drew, loaded or made is sent, and no
// identifier is stored in the browser: Umami tells visitors apart on its
// side. On any other host, when the browser asks not to be tracked, or with
// localStorage['umami.disabled'] set, nothing is sent and no request is made.

/** The counting service, and the one host that sends to it. */
export const USAGE = {
  endpoint: 'https://stats.adz.pm/api/send',
  website: '9d095a0f-47f6-47a7-9369-ae361b41b95e',
  host: 'parfait.adz.pm',
  /** The title sent: a fixed one, never the page's, which could change. */
  title: 'parfait',
} as const;

/** The events, each with its detail (a small fixed vocabulary) or none. */
export interface UsageEvents {
  /** Play started on a screen. */
  play: undefined;
  /** The Go code was shown. */
  'export-open': undefined;
  /** A file of the Go code was copied. */
  'export-copy': undefined;
  /** The Go project was downloaded as a .zip. */
  'export-download': undefined;
  /** A block was added: its kind, a name of the core's registry (text, textinput, …). */
  'block-add': { kind: string };
  /** A key binding or an event binding was added. */
  'binding-add': { type: 'key' | 'event' };
  /** New project. */
  'design-new': undefined;
  /** A design file was opened. */
  'design-open': undefined;
  /** The design was saved to a file. */
  'design-save': undefined;
}

/**
 * How many of each event one page load sends: each name once, except
 * block-add (its first three kinds) and binding-add (each of its two types).
 * So every name has room of its own, and no burst of one can push out the
 * others.
 */
export const TIMES: Record<keyof UsageEvents, number> = {
  play: 1,
  'export-open': 1,
  'export-copy': 1,
  'export-download': 1,
  'block-add': 3,
  'binding-add': 2,
  'design-new': 1,
  'design-open': 1,
  'design-save': 1,
};

/**
 * The page view and events one page load sends at most, and the leave
 * events, on a budget of their own: 16 requests in all. The proxy in front
 * of the service (traefik) answers 429 past bursts of 20 requests per
 * address, and 413 to a body over 16 KiB; a body here is about 250 bytes.
 * The last leave is kept for the page going away (pagehide), so the end of
 * a visit is always reported.
 */
export const MAX_EVENTS = 1 + Object.values(TIMES).reduce((a, b) => a + b, 0);
export const MAX_LEAVES = 3;
export const MAX_REQUESTS = MAX_EVENTS + MAX_LEAVES;

/** What the counter reads from the page, and how it sends; a test gives its own. */
export interface UsageEnv {
  protocol: string;
  hostname: string;
  /** navigator.doNotTrack and window.doNotTrack (older browsers). */
  doNotTrack: unknown[];
  globalPrivacyControl: unknown;
  /** An automated browser (navigator.webdriver): a test, not a person. */
  webdriver: unknown;
  /** localStorage['umami.disabled'], read before each request. */
  disabled(): string | null;
  language: string;
  screen: { width: number; height: number };
  referrer: string;
  hidden(): boolean;
  on(event: 'visibilitychange' | 'pagehide', fn: () => void): void;
  fetch(url: string, init: RequestInit): Promise<Response>;
  now(): number;
}

type Data = Record<string, string | number>;

/** A detail of block-add: a kind name of the core's registry. */
const KIND = /^[a-z]{1,24}$/;
const LANGUAGE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3}$/;

export class Usage {
  private readonly env: UsageEnv | null;
  private started = false;
  private events = 0;
  private leaves = 0;
  private readonly seen = new Set<string>();
  private readonly times = new Map<string, number>();
  private cache = '';
  /** Milliseconds in the foreground, and since when it is (null: hidden). */
  private foreground = 0;
  private visibleSince: number | null = null;
  /** Seconds of foreground already reported, and whether some are not. */
  private reported = 0;
  private pending = false;

  constructor(env: UsageEnv | null) {
    this.env = env && env.protocol === 'https:' && env.hostname === USAGE.host ? env : null;
  }

  /** The page view, once the editor is ready. */
  start(): void {
    const env = this.env;
    if (!env || this.started || !this.allowed()) return;
    this.started = true;
    if (!env.hidden()) this.visibleSince = env.now();
    env.on('visibilitychange', () => (env.hidden() ? this.hide() : this.show()));
    env.on('pagehide', () => this.leave());
    this.send(undefined, undefined);
  }

  /** Counts something a person did: once a page load for each name and detail, up to TIMES for the name. */
  track<K extends keyof UsageEvents>(name: K, ...data: UsageEvents[K] extends undefined ? [] : [UsageEvents[K]]): void {
    if (!this.started) return;
    const d = data[0] as Data | undefined;
    if (d && 'kind' in d && !KIND.test(String(d.kind))) return;
    const key = name + (d ? ' ' + JSON.stringify(d) : '');
    const times = this.times.get(name) ?? 0;
    if (this.seen.has(key) || times >= (TIMES[name] ?? 0)) return;
    this.seen.add(key);
    this.times.set(name, times + 1);
    this.send(name, d);
  }

  private show() {
    if (this.visibleSince === null) this.visibleSince = this.env!.now();
  }

  /** Ends a stretch in the foreground: its time waits to be reported. */
  private background() {
    if (this.visibleSince === null) return;
    this.foreground += Math.max(0, this.env!.now() - this.visibleSince);
    this.visibleSince = null;
    this.pending = true;
  }

  /**
   * The page was hidden (another tab, another window): reported while the
   * leave budget has more than the one kept for pagehide; past that, the
   * time waits for pagehide.
   */
  private hide() {
    this.background();
    if (this.pending && this.leaves < MAX_LEAVES - 1) this.report();
  }

  /** The page goes away: what was not reported yet goes out, in the last slot if need be. */
  private leave() {
    this.background();
    if (this.pending) this.report();
  }

  /**
   * One leave event: the foreground time since the previous one, in tens of
   * seconds. Rounded on the total, so the reports of a page load add up to
   * its foreground time.
   */
  private report() {
    if (this.leaves >= MAX_LEAVES) return;
    const total = Math.min(86_400, Math.round(this.foreground / 10_000) * 10);
    const seconds = Math.max(0, total - this.reported);
    this.reported += seconds;
    this.pending = false;
    this.send('leave', { seconds });
  }

  private allowed(): boolean {
    const env = this.env;
    if (!env) return false;
    if (env.doNotTrack.some((v) => v === '1' || v === 'yes')) return false;
    if (env.globalPrivacyControl === true || env.webdriver === true) return false;
    try {
      return env.disabled() === null;
    } catch {
      return false;
    }
  }

  private send(name: string | undefined, data: Data | undefined) {
    const env = this.env;
    if (!env || !this.allowed()) return;
    if (name === 'leave') {
      if (this.leaves >= MAX_LEAVES) return;
      this.leaves++;
    } else {
      if (this.events >= MAX_EVENTS) return;
      this.events++;
    }
    try {
      const payload: Record<string, unknown> = {
        website: USAGE.website,
        hostname: USAGE.host,
        url: '/',
        title: USAGE.title,
        referrer: originOf(env.referrer),
        language: LANGUAGE.test(env.language) ? env.language : '',
        screen: `${Math.round(env.screen.width) || 0}x${Math.round(env.screen.height) || 0}`,
      };
      if (name) payload.name = name;
      if (data) payload.data = data;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.cache) headers['x-umami-cache'] = this.cache;
      env
        .fetch(USAGE.endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({ type: 'event', payload }),
          credentials: 'omit',
          keepalive: true,
          mode: 'cors',
          referrerPolicy: 'no-referrer',
        })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: unknown) => {
          const c = (j as { cache?: unknown } | null)?.cache;
          if (typeof c === 'string' && c.length <= 4096) this.cache = c;
        })
        .catch(() => {});
    } catch {
      // Counting never gets in the way.
    }
  }
}

/** The origin of a referrer from another site, or nothing. */
export function originOf(referrer: string): string {
  try {
    const u = new URL(referrer);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname === USAGE.host) return '';
    return u.origin;
  } catch {
    return '';
  }
}

function browserEnv(): UsageEnv | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  const nav = navigator as Navigator & { globalPrivacyControl?: unknown };
  return {
    protocol: location.protocol,
    hostname: location.hostname,
    doNotTrack: [nav.doNotTrack, (window as Window & { doNotTrack?: unknown }).doNotTrack],
    globalPrivacyControl: nav.globalPrivacyControl,
    webdriver: nav.webdriver,
    disabled: () => localStorage.getItem('umami.disabled'),
    language: nav.language ?? '',
    screen: { width: screen.width, height: screen.height },
    referrer: document.referrer,
    hidden: () => document.visibilityState === 'hidden',
    on: (event, fn) => (event === 'pagehide' ? window : document).addEventListener(event, fn),
    fetch: (url, init) => fetch(url, init),
    now: () => performance.now(),
  };
}

/** The page's counter: it sends nothing off the published site. */
export const usage = new Usage(browserEnv());
