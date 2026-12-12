import { describe, expect, it, vi } from 'vitest';
import {
  installDemoSampleContent,
  sampleContentIndex,
  shownSampleContent,
  storedSampleContent,
} from './demoSampleContent';

// A stand-in table of placeholder words: the stored text on the left, the shown one on the right.
const table = {
  'Titulus primus': 'First title',
  'Lorem ipsum dolor sit amet consectetur, adipiscing elit sed.':
    'A long stored text with many words that ends somewhere.',
  'Exordium:\n• Punctum primum\n• Punctum secundum':
    'Introduction:\n• First item\n• Second item',
  Signum: 'Label',
};
const index = sampleContentIndex(table);

function jsonAnswer(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
}

function installed(
  answer: (url: string, init?: RequestInit) => Response,
  options: {
    language?: () => string;
    load?: () => Promise<Record<string, string>>;
  } = {},
) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const host = {
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push({ url, init });
      return answer(url, init);
    }),
  };
  const load = vi.fn(options.load ?? (async () => table));
  installDemoSampleContent(host, {
    language: options.language ?? (() => 'en'),
    tables: { en: load },
  });
  return { host, calls, load };
}

describe('shownSampleContent', () => {
  it('replaces whole values at any depth and leaves keys and other values alone', () => {
    const answer = {
      items: [
        { id: '1', title: 'Titulus primus', tags: ['Signum', 'Proprium'] },
      ],
      'Titulus primus': 3,
    };
    expect(shownSampleContent(answer, index)).toEqual({
      items: [{ id: '1', title: 'First title', tags: ['Label', 'Proprium'] }],
      'Titulus primus': 3,
    });
  });

  it('never rewrites a text that only contains a sample text', () => {
    const typed = { title: 'Titulus primus, a me auctus', note: 'Signum!' };
    expect(shownSampleContent(typed, index)).toEqual(typed);
  });

  it('returns the same value when nothing matched', () => {
    const answer = { items: [{ title: 'Proprium' }], total: 1 };
    expect(shownSampleContent(answer, index)).toBe(answer);
  });

  it('shows a shortened sample text as the same number of words', () => {
    expect(
      shownSampleContent({ excerpt: 'Lorem ipsum dolor sit amet…' }, index),
    ).toEqual({ excerpt: 'A long stored text with…' });
    expect(
      shownSampleContent({ excerpt: 'Lorem ipsum dolor sit' }, index),
    ).toEqual({ excerpt: 'A long stored text' });
  });

  it('follows an excerpt that dropped the line markers', () => {
    expect(
      shownSampleContent(
        { excerpt: 'Exordium: Punctum primum Punctum' },
        index,
      ),
    ).toEqual({ excerpt: 'Introduction: First item Second' });
  });

  it('shows the single lines of a sample text with several lines', () => {
    const blocks = [
      { kind: 'PARAGRAPH', runs: [{ text: 'Exordium:' }] },
      { kind: 'BULLET', runs: [{ text: 'Punctum secundum' }] },
    ];
    expect(shownSampleContent({ blocks }, index)).toEqual({
      blocks: [
        { kind: 'PARAGRAPH', runs: [{ text: 'Introduction:' }] },
        { kind: 'BULLET', runs: [{ text: 'Second item' }] },
      ],
    });
  });

  it('keeps a short beginning or a cut inside a word as stored', () => {
    const answer = { a: 'Lorem ipsum', b: 'Lorem ipsum dolor si' };
    expect(shownSampleContent(answer, index)).toBe(answer);
  });
});

describe('storedSampleContent', () => {
  it('maps an unchanged shown text back and keeps what the visitor wrote', () => {
    expect(
      storedSampleContent(
        {
          title: 'First title',
          body: 'First title, but edited',
          tags: ['Label'],
        },
        index,
      ),
    ).toEqual({
      title: 'Titulus primus',
      body: 'First title, but edited',
      tags: ['Signum'],
    });
  });
});

describe('storedSampleContent lines', () => {
  it('maps the unchanged lines of a note back, one by one', () => {
    const blocks = [
      { kind: 'PARAGRAPH', runs: [{ text: 'Introduction:' }] },
      { kind: 'BULLET', runs: [{ text: 'First item' }] },
      { kind: 'BULLET', runs: [{ text: 'A line of my own' }] },
    ];
    expect(storedSampleContent({ blocks }, index)).toEqual({
      blocks: [
        { kind: 'PARAGRAPH', runs: [{ text: 'Exordium:' }] },
        { kind: 'BULLET', runs: [{ text: 'Punctum primum' }] },
        { kind: 'BULLET', runs: [{ text: 'A line of my own' }] },
      ],
    });
  });
});

describe('installDemoSampleContent', () => {
  it('shows the answers of the product interface in the interface language', async () => {
    const { host } = installed(() => jsonAnswer({ title: 'Titulus primus' }));
    const response = await host.fetch(
      'https://demo.test/api/v1/spaces/1/memories',
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: 'First title' });
  });

  it('hands the stored language through untouched for another interface language', async () => {
    const answer = jsonAnswer({ title: 'Titulus primus' });
    const { host, load } = installed(() => answer, { language: () => 'de' });
    expect(await host.fetch('/api/v1/spaces/1/memories')).toBe(answer);
    expect(load).not.toHaveBeenCalled();
  });

  it('leaves requests outside the product interface alone', async () => {
    const answer = jsonAnswer({ title: 'Titulus primus' });
    const { host, load } = installed(() => answer);
    expect(await host.fetch('https://tiles.test/style.json')).toBe(answer);
    expect(load).not.toHaveBeenCalled();
  });

  it('returns the original answer when it holds no sample text or no JSON', async () => {
    const plain = jsonAnswer({ title: 'Proprium' });
    const image = new Response('binary', {
      headers: { 'Content-Type': 'image/webp' },
    });
    const empty = new Response(null, { status: 204 });
    const answers = [plain, image, empty];
    const { host } = installed(() => answers.shift() as Response);
    expect(await host.fetch('/api/v1/a')).toBe(plain);
    expect(await host.fetch('/api/v1/b')).toBe(image);
    expect(await host.fetch('/api/v1/c')).toBe(empty);
  });

  it('keeps status and headers of a rewritten answer', async () => {
    const { host } = installed(() =>
      jsonAnswer(
        { title: 'Titulus primus' },
        {
          status: 201,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': '999',
            ETag: '"v2"',
          },
        },
      ),
    );
    const response = await host.fetch('/api/v1/spaces/1/memories');
    expect(response.status).toBe(201);
    expect(response.headers.get('ETag')).toBe('"v2"');
    expect(response.headers.get('Content-Length')).toBeNull();
  });

  it('sends an unchanged shown text back as stored', async () => {
    const { host, calls } = installed(() => jsonAnswer({}));
    await host.fetch('/api/v1/spaces/1/memories/2', {
      method: 'PUT',
      body: JSON.stringify({ title: 'First title', body: 'Novum a me' }),
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      title: 'Titulus primus',
      body: 'Novum a me',
    });
  });

  it('passes a body that is not JSON through as it is', async () => {
    const { host, calls } = installed(() => jsonAnswer({}));
    const form = new FormData();
    await host.fetch('/api/v1/upload', { method: 'POST', body: form });
    await host.fetch('/api/v1/text', { method: 'POST', body: 'First title' });
    expect(calls[0]?.init?.body).toBe(form);
    expect(calls[1]?.init?.body).toBe('First title');
  });

  it('shows the stored text when the table cannot be loaded, and tries again later', async () => {
    let attempts = 0;
    const { host } = installed(() => jsonAnswer({ title: 'Titulus primus' }), {
      load: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('offline');
        return table;
      },
    });
    const first = await host.fetch('/api/v1/spaces/1/memories');
    expect(await first.json()).toEqual({ title: 'Titulus primus' });
    const second = await host.fetch('/api/v1/spaces/1/memories');
    expect(await second.json()).toEqual({ title: 'First title' });
  });

  it('follows a change of the interface language without a reload', async () => {
    let language = 'en';
    const { host } = installed(() => jsonAnswer({ title: 'Titulus primus' }), {
      language: () => language,
    });
    expect(await (await host.fetch('/api/v1/x')).json()).toEqual({
      title: 'First title',
    });
    language = 'de';
    expect(await (await host.fetch('/api/v1/x')).json()).toEqual({
      title: 'Titulus primus',
    });
  });
});
