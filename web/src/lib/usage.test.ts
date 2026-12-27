import { describe, expect, it } from 'vitest';
import { MAX_LEAVES, MAX_REQUESTS, originOf, Usage, type UsageEnv, type UsageEvents } from './usage';

interface Sent {
  url: string;
  init: RequestInit;
  body: { type: string; payload: Record<string, unknown> };
}

/** A page on the published site, with a fake network that records every request. */
function page(over: Partial<UsageEnv> = {}, answer: (n: number) => Promise<Response> = () => Promise.resolve(Response.json({ cache: 'token-1' }))) {
  const sent: Sent[] = [];
  const listeners: Record<string, (() => void)[]> = {};
  let hidden = false;
  let now = 1000;
  let disabled: string | null = null;
  const env: UsageEnv = {
    protocol: 'https:',
    hostname: 'parfait.adz.pm',
    doNotTrack: [null, undefined],
    globalPrivacyControl: undefined,
    webdriver: false,
    disabled: () => disabled,
    language: 'en-US',
    screen: { width: 1920, height: 1080 },
    referrer: '',
    hidden: () => hidden,
    on: (event, fn) => (listeners[event] ??= []).push(fn),
    fetch: (url, init) => {
      sent.push({ url, init, body: JSON.parse(String(init.body)) });
      return answer(sent.length);
    },
    now: () => now,
    ...over,
  };
  const fire = (event: string) => listeners[event]?.forEach((fn) => fn());
  return {
    env,
    sent,
    usage: new Usage(env),
    hide() {
      hidden = true;
      fire('visibilitychange');
    },
    show() {
      hidden = false;
      fire('visibilitychange');
    },
    pagehide: () => fire('pagehide'),
    wait: (ms: number) => (now += ms),
    disable: (v: string | null) => (disabled = v),
    listeners,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

// The payload's keys and the shape of each value, written out here and not
// taken from the module: nothing else may go out.
const PAYLOAD: Record<string, (v: unknown) => boolean> = {
  website: (v) => v === '9d095a0f-47f6-47a7-9369-ae361b41b95e',
  hostname: (v) => v === 'parfait.adz.pm',
  url: (v) => v === '/',
  title: (v) => v === 'parfait',
  referrer: (v) => v === '' || (typeof v === 'string' && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(v)),
  language: (v) => typeof v === 'string' && /^([A-Za-z]{2,3}(-[A-Za-z0-9]{1,8}){0,3})?$/.test(v),
  screen: (v) => typeof v === 'string' && /^\d{1,5}x\d{1,5}$/.test(v),
  name: (v) => typeof v === 'string',
  data: (v) => typeof v === 'object' && v !== null,
};
// Each event's name and the shape of its data (none, or a small fixed vocabulary).
const KINDS = ['container', 'text', 'spacer', 'divider', 'instance', 'markdown', 'itemlist', 'datatable', 'paginator', 'timer', 'stopwatch', 'filepicker', 'textinput', 'textarea', 'spinner', 'progress', 'help', 'viewport', 'list', 'tree', 'table', 'formgroup', 'forminput', 'formtext', 'formselect', 'formmultiselect', 'formconfirm', 'formnote', 'formfilepicker', 'form'];
const DATA: Record<string, ((d: Record<string, unknown>) => boolean) | null> = {
  play: null,
  'export-open': null,
  'export-copy': null,
  'export-download': null,
  'design-new': null,
  'design-open': null,
  'design-save': null,
  'block-add': (d) => Object.keys(d).join() === 'kind' && KINDS.includes(d.kind as string),
  'binding-add': (d) => Object.keys(d).join() === 'type' && (d.type === 'key' || d.type === 'event'),
  leave: (d) => Object.keys(d).join() === 'seconds' && Number.isInteger(d.seconds) && (d.seconds as number) % 10 === 0 && (d.seconds as number) >= 0,
};

function holdsToAllowList(s: Sent) {
  expect(s.url).toBe('https://stats.adz.pm/api/send');
  expect(s.init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
  expect(Object.keys(s.body).sort()).toEqual(['payload', 'type']);
  expect(s.body.type).toBe('event');
  const p = s.body.payload;
  for (const [k, v] of Object.entries(p)) {
    expect(PAYLOAD[k], `key ${k}`).toBeDefined();
    expect(PAYLOAD[k](v), `${k}: ${JSON.stringify(v)}`).toBe(true);
  }
  expect(p).not.toHaveProperty('ip');
  expect(p).not.toHaveProperty('userAgent');
  if ('name' in p) {
    expect(Object.keys(DATA)).toContain(p.name);
    const shape = DATA[p.name as string];
    if (shape) expect(shape(p.data as Record<string, unknown>), JSON.stringify(p.data)).toBe(true);
    else expect(p).not.toHaveProperty('data');
  } else {
    expect(p).not.toHaveProperty('data');
  }
  expect(String(s.init.body).length).toBeLessThan(16 * 1024);
}

const EVERY: [keyof UsageEvents, ...unknown[]][] = [
  ['play'],
  ['export-open'],
  ['export-copy'],
  ['export-download'],
  ['design-new'],
  ['design-open'],
  ['design-save'],
  ['block-add', { kind: 'textinput' }],
  ['binding-add', { type: 'event' }],
];

describe('usage counting', () => {
  it('sends a page view on start, then each event once, with exactly the allow-listed shape', async () => {
    const p = page({ referrer: 'https://github.com/adzpm/parfait?tab=readme#usage' });
    p.usage.start();
    for (const [name, ...data] of EVERY) {
      (p.usage.track as (n: string, ...d: unknown[]) => void)(name, ...data);
      (p.usage.track as (n: string, ...d: unknown[]) => void)(name, ...data);
    }
    p.wait(43_000);
    p.hide();
    await settle();
    expect(p.sent.map((s) => s.body.payload.name ?? 'pageview')).toEqual(['pageview', ...EVERY.map((e) => e[0]), 'leave']);
    p.sent.forEach(holdsToAllowList);
    expect(p.sent[0].body.payload).toEqual({
      website: '9d095a0f-47f6-47a7-9369-ae361b41b95e',
      hostname: 'parfait.adz.pm',
      url: '/',
      title: 'parfait',
      referrer: 'https://github.com',
      language: 'en-US',
      screen: '1920x1080',
    });
    expect(p.sent.at(-1)!.body.payload.data).toEqual({ seconds: 40 });
  });

  it('sends the cache token back on later requests of the page', async () => {
    const p = page();
    p.usage.start();
    expect(p.sent[0].init.headers).not.toHaveProperty('x-umami-cache');
    await settle();
    p.usage.track('play');
    expect(p.sent[1].init.headers).toMatchObject({ 'x-umami-cache': 'token-1', 'Content-Type': 'application/json' });
  });

  const leaves = (p: ReturnType<typeof page>) => p.sent.filter((s) => s.body.payload.name === 'leave').map((s) => (s.body.payload.data as { seconds: number }).seconds);

  it('reports only foreground time, each leave the time since the previous one', () => {
    const p = page();
    p.usage.start();
    p.wait(12_000);
    p.hide();
    p.pagehide(); // already reported: nothing more
    p.wait(600_000); // in the background: not counted
    p.show();
    p.wait(26_000);
    p.pagehide(); // leaves without a visibilitychange
    expect(leaves(p)).toEqual([10, 30]);
  });

  it('adds up, over many short stretches, to the foreground time of the page load', () => {
    const p = page();
    p.usage.start();
    for (let i = 0; i < 9; i++) {
      p.wait(4_000); // 36 s in the foreground, in stretches shorter than the rounding
      p.hide();
      p.wait(60_000);
      p.show();
    }
    p.wait(4_000);
    p.pagehide();
    expect(leaves(p)).toHaveLength(MAX_LEAVES);
    expect(leaves(p).reduce((a, b) => a + b, 0)).toBe(40);
  });

  it('keeps the last leave for the page going away: an hour after the tab switches is still reported', () => {
    const p = page();
    p.usage.start();
    for (let i = 0; i < 5; i++) {
      p.wait(10_000);
      p.hide();
      p.show();
    }
    expect(leaves(p)).toEqual([10, 10]);
    p.wait(3_600_000);
    p.hide(); // past the budget for hides: the time waits
    expect(leaves(p)).toHaveLength(MAX_LEAVES - 1);
    p.pagehide();
    expect(leaves(p)).toEqual([10, 10, 3630]);
  });

  it('leaves and actions do not starve each other', () => {
    const p = page();
    p.usage.start();
    for (let i = 0; i < 30; i++) {
      p.wait(10_000);
      p.hide();
      p.show();
    }
    for (const kind of KINDS) p.usage.track('block-add', { kind });
    for (const [name, ...data] of EVERY) (p.usage.track as (n: string, ...d: unknown[]) => void)(name, ...data);
    const names = new Set(p.sent.map((s) => s.body.payload.name));
    for (const [name] of EVERY) expect(names.has(name), name).toBe(true);
    p.pagehide();
    expect(leaves(p)).toHaveLength(MAX_LEAVES);
    expect(leaves(p).reduce((a, b) => a + b, 0)).toBe(300);
  });

  it('sends nothing and makes no request off the published host', () => {
    for (const where of [
      { hostname: 'localhost', protocol: 'http:' },
      { hostname: '127.0.0.1', protocol: 'http:' },
      { hostname: 'adzpm.github.io', protocol: 'https:' },
      { hostname: 'parfait.adz.pm.example.com', protocol: 'https:' },
      { hostname: 'preview.parfait.adz.pm', protocol: 'https:' },
      { hostname: 'parfait.adz.pm', protocol: 'http:' },
    ]) {
      const p = page(where);
      p.usage.start();
      p.usage.track('play');
      p.hide();
      p.pagehide();
      expect(p.sent, where.hostname).toEqual([]);
      expect(p.listeners, where.hostname).toEqual({});
    }
    // No page at all (the unit tests, server-side): nothing.
    const none = new Usage(null);
    none.start();
    none.track('play');
  });

  it('sends nothing when the browser or the person says no', () => {
    const noes: [string, Partial<UsageEnv>][] = [
      ['navigator.doNotTrack', { doNotTrack: ['1', undefined] }],
      ['window.doNotTrack', { doNotTrack: [null, '1'] }],
      ['doNotTrack yes', { doNotTrack: ['yes'] }],
      ['globalPrivacyControl', { globalPrivacyControl: true }],
      ['an automated browser', { webdriver: true }],
      ['umami.disabled', { disabled: () => '1' }],
      ['umami.disabled, empty', { disabled: () => '' }],
      ['storage that throws', { disabled: () => { throw new Error('denied'); } }],
    ];
    for (const [why, over] of noes) {
      const p = page(over);
      p.usage.start();
      p.usage.track('play');
      p.hide();
      expect(p.sent, why).toEqual([]);
    }
  });

  it('stops at once when umami.disabled is set during the visit', () => {
    const p = page();
    p.usage.start();
    p.disable('1');
    p.usage.track('play');
    p.hide();
    expect(p.sent).toHaveLength(1);
  });

  it('sends nothing before the page view, nor a second page view', () => {
    const p = page();
    p.usage.track('play');
    expect(p.sent).toEqual([]);
    p.usage.start();
    p.usage.start();
    expect(p.sent).toHaveLength(1);
  });

  it('caps what one page load sends: a burst of block kinds never pushes out the other events', () => {
    const p = page();
    p.usage.start();
    for (const kind of KINDS) p.usage.track('block-add', { kind });
    for (const [name, ...data] of EVERY) (p.usage.track as (n: string, ...d: unknown[]) => void)(name, ...data);
    p.usage.track('binding-add', { type: 'key' });
    p.usage.track('binding-add', { type: 'key' });
    const names = p.sent.map((s) => s.body.payload.name ?? 'pageview');
    expect(names).toEqual([
      'pageview',
      'block-add',
      'block-add',
      'block-add',
      'play',
      'export-open',
      'export-copy',
      'export-download',
      'design-new',
      'design-open',
      'design-save',
      'binding-add',
      'binding-add',
    ]);
    expect(p.sent.slice(1, 4).map((s) => s.body.payload.data)).toEqual([{ kind: 'container' }, { kind: 'text' }, { kind: 'spacer' }]);
    for (let i = 0; i < 20; i++) {
      p.wait(10_000);
      p.hide();
      p.show();
    }
    expect(p.sent).toHaveLength(names.length + MAX_LEAVES - 1);
    p.pagehide();
    p.pagehide();
    expect(p.sent).toHaveLength(MAX_REQUESTS);
    expect(MAX_REQUESTS).toBe(16);
  });

  it('refuses a detail outside its vocabulary', () => {
    const p = page();
    p.usage.start();
    p.usage.track('block-add', { kind: 'My secret screen' });
    p.usage.track('block-add', { kind: '=cmd' });
    expect(p.sent).toHaveLength(1);
  });

  it('a failing or refused endpoint changes nothing and is not retried', async () => {
    for (const answer of [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.resolve(new Response('busy', { status: 429 })),
      () => Promise.resolve(new Response('not json', { status: 200 })),
    ]) {
      const p = page({}, answer);
      p.usage.start();
      await settle();
      p.usage.track('play');
      await settle();
      expect(p.sent).toHaveLength(2);
      expect(p.sent[1].init.headers).not.toHaveProperty('x-umami-cache');
    }
    // fetch itself throwing (a policy, an extension): still silent.
    const p = page({
      fetch: () => {
        throw new Error('blocked');
      },
    });
    expect(() => {
      p.usage.start();
      p.usage.track('play');
    }).not.toThrow();
  });

  it('keeps only the origin of a referrer from another site', () => {
    expect(originOf('https://news.example.com/item?id=1#c')).toBe('https://news.example.com');
    expect(originOf('https://parfait.adz.pm/?x=1')).toBe('');
    expect(originOf('android-app://com.example/')).toBe('');
    expect(originOf('')).toBe('');
    expect(originOf('not a url')).toBe('');
  });
});
