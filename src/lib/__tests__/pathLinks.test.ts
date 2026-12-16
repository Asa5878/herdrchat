import {
  base64Bytes,
  filePathFromHref,
  findFileLinks,
  findPaths,
  remoteCacheName,
  remoteFileKind,
  wholePath,
} from '../pathLinks';

describe('findPaths', () => {
  it('finds absolute, home and relative file paths with their line suffix', () => {
    expect(findPaths('Open /tmp/report.pdf now.')).toEqual([
      { start: 5, end: 20, text: '/tmp/report.pdf', path: '/tmp/report.pdf' },
    ]);
    expect(findPaths('见 ~/notes.md，谢谢')).toEqual([
      { start: 2, end: 12, text: '~/notes.md', path: '~/notes.md' },
    ]);
    expect(findPaths('fails in src/app.ts:12:3')).toEqual([
      { start: 9, end: 24, text: 'src/app.ts:12:3', path: 'src/app.ts' },
    ]);
    expect(findPaths('see (/tmp/a.png).')[0]).toMatchObject({ text: '/tmp/a.png' });
    expect(findPaths('./notes.md')[0]).toMatchObject({ path: './notes.md' });
  });

  it('leaves links, code-shaped prose and ordinary words alone', () => {
    expect(findPaths('see https://herdr.dev/docs/keys for more')).toEqual([]);
    expect(findPaths('read /tmp/a.png` first')).toEqual([]);
    expect(findPaths('yes/no and/or 24/7 either')).toEqual([]);
    expect(findPaths('notes.md alone is not a path')).toEqual([]);
    expect(findPaths('`/tmp/a.png` in code is the renderer’s call')).toEqual([]);
  });
});

describe('wholePath', () => {
  it('accepts a code span that is one path', () => {
    expect(wholePath('/tmp/a.png')).toMatchObject({ path: '/tmp/a.png' });
    expect(wholePath('src/app.ts:12')).toMatchObject({ text: 'src/app.ts:12', path: 'src/app.ts' });
  });

  it('rejects prose and bare file names', () => {
    expect(wholePath('npm run test')).toBeNull();
    expect(wholePath('notes.md')).toBeNull();
    expect(wholePath('/tmp/a.png --flag')).toBeNull();
  });
});

describe('findFileLinks', () => {
  it('finds a bare host path, a file URL and a markdown target', () => {
    expect(findFileLinks('完整路径是 /srv/notes.md')).toEqual([
      { start: 6, end: 19, text: '/srv/notes.md', path: '/srv/notes.md' },
    ]);
    expect(findFileLinks('see file:///srv/a%20b.png now')).toEqual([
      { start: 4, end: 25, text: 'file:///srv/a%20b.png', path: '/srv/a b.png' },
    ]);
    // A path the agent wrote with its line number: the file is what opens.
    expect(findFileLinks('src/app.ts:12')[0]).toBeUndefined();
    expect(findFileLinks('/srv/app.ts:12')[0]).toMatchObject({ path: '/srv/app.ts' });
  });

  it('reports a file URL once, not again as a bare path', () => {
    const links = findFileLinks('file:///srv/a.png and /srv/b.png');
    expect(links.map((link) => link.path)).toEqual(['/srv/a.png', '/srv/b.png']);
  });

  it('leaves relative paths alone: they are not fetchable without the host home', () => {
    expect(findFileLinks('in ~/notes.md or ./notes.md')).toEqual([]);
  });
});

describe('filePathFromHref', () => {
  it('takes file URLs and absolute paths, rejects web addresses', () => {
    expect(filePathFromHref('file:///srv/a.png')).toBe('/srv/a.png');
    expect(filePathFromHref('/srv/a.png')).toBe('/srv/a.png');
    expect(filePathFromHref('https://x.dev/a.png')).toBeNull();
    expect(filePathFromHref('docs/readme.md')).toBeNull();
  });
});

describe('remoteFileKind', () => {
  it('knows pictures, markdown, text and everything else', () => {
    expect(remoteFileKind('/srv/a.JPG')).toBe('image');
    expect(remoteFileKind('/srv/notes.md')).toBe('markdown');
    expect(remoteFileKind('/srv/app.ts')).toBe('text');
    expect(remoteFileKind('/srv/Makefile')).toBe('text');
    expect(remoteFileKind('/srv/archive.zip')).toBe('binary');
    expect(remoteFileKind('/srv/noext')).toBe('binary');
  });
});

describe('the phone copy', () => {
  it('names it stably, keeping the file name readable', () => {
    expect(remoteCacheName('/srv/notes.md')).toBe(remoteCacheName('/srv/notes.md'));
    expect(remoteCacheName('/srv/notes.md')).toMatch(/^[0-9a-f]{8}-notes\.md$/);
    expect(remoteCacheName('/srv/notes.md')).not.toBe(remoteCacheName('/srv/notes.mdx'));
  });

  it('sizes a base64 string without decoding it', () => {
    expect(base64Bytes('AAAA')).toBe(3);
    expect(base64Bytes('AAA=')).toBe(2);
    expect(base64Bytes('AA==')).toBe(1);
    expect(base64Bytes('')).toBe(0);
  });
});
