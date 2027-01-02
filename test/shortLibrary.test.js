const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createShortLibrary, latestNight } = require('../src/lib/shortLibrary');

const at = s => new Date(s).getTime();

test('跨過半夜算同一場，隔了半天的是上一場，太久以前的不列', () => {
  const clips = ['2027-01-01T14:00', '2027-01-01T23:36', '2027-01-02T00:39', '2027-01-02T01:07'].map(s => ({ name: s, at: at(s) }));
  assert.deepEqual(latestNight(clips, at('2027-01-02T02:00')).map(c => c.name), ['2027-01-02T01:07', '2027-01-02T00:39', '2027-01-01T23:36']);
  assert.deepEqual(latestNight(clips, at('2027-01-05T02:00')), []);
  assert.deepEqual(latestNight([], 0), []);
});

test('清單只認自己剪的檔案，會帶上原因；刪除是丟資源回收筒，不能指到別的地方', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'short-library-')), directory = path.join(root, 'clips');
  try {
    await fs.mkdir(directory);
    for (const n of ['Short-20270102T000000-aaaa1111.mp4', '.Short-x.partial.mp4', '家人.mp4']) await fs.writeFile(path.join(directory, n), 'x');
    const store = new Map(), trashed = [], opened = [];
    const lib = createShortLibrary({ directory, thumbs: path.join(root, 'thumbs'), settings: { get: k => store.get(k), set: (k, v) => store.set(k, v) },
      shell: { trashItem: async f => { trashed.push(f); await fs.rm(f); }, openPath: async f => { opened.push(f); return ''; }, showItemInFolder() {} },
      thumb: async (_f, out) => fs.writeFile(out, 'jpg') });
    const name = 'Short-20270102T000000-aaaa1111.mp4';
    lib.remember(path.join(directory, name), '雙殺');
    const [clip, ...rest] = await lib.list();
    assert.deepEqual([clip.name, clip.label, rest.length], [name, '雙殺', 0]);
    assert.match(clip.image, /^data:image\/jpeg;base64,/);
    for (const bad of ['../Short-a.mp4', '家人.mp4', null, 'Short-a.mp4/../x.mp4']) {
      assert.deepEqual([await lib.open(bad), await lib.show(bad), await lib.discard(bad)], [false, false, false]);
    }
    assert.equal(await lib.open(name), true);
    assert.equal(await lib.discard(name), true);
    assert.deepEqual([trashed.length, opened.length, await lib.count()], [1, 1, 0]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
