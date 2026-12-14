import { findPaths, wholePath } from '../pathLinks';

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
