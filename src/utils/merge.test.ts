// Run with `npm test` (Node's built-in runner; Node 22.18+ strips the TypeScript types).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeSecretContent,
  parseVariablesFromFile,
  setVariableInContent,
  removeVariableFromContent,
} from './secretParser.ts';
import { mergeLinks } from './linkMerge.ts';

const content = (r: ReturnType<typeof mergeSecretContent>) => {
  assert.ok('content' in r, `expected merge, got conflicts ${JSON.stringify(r)}`);
  return r.content;
};

test('env: one side unchanged takes the other side wholesale', () => {
  const base = 'A=1\nB=2\n';
  assert.equal(content(mergeSecretContent(base, base, 'A=1\n', '.env')), 'A=1\n');
  assert.equal(content(mergeSecretContent(base, 'A=1\nB=3\n', base, '.env')), 'A=1\nB=3\n');
});

test('env: local deletion survives a concurrent remote addition', () => {
  const merged = content(mergeSecretContent('A=1\nB=2\n', 'A=1\n', 'A=1\nB=2\nC=3\n', '.env'));
  assert.equal(merged, 'A=1\nC=3\n');
});

test('env: both sides changing the same key is a conflict', () => {
  assert.deepEqual(mergeSecretContent('A=1\n', 'A=2\n', 'A=3\n', '.env'), { conflicts: ['A'] });
});

test('env: without a base, additions merge and differing values conflict', () => {
  assert.equal(
    content(mergeSecretContent(null, 'A=1\n', 'A=1\nB=2\n', '.env.local')),
    'A=1\nB=2\n',
  );
  assert.deepEqual(mergeSecretContent(null, 'A=1\n', 'A=2\n', '.env'), { conflicts: ['A'] });
});

test('json: merges nested keys outside Values too', () => {
  const base = JSON.stringify({ Values: { A: '1' }, Host: { Port: 1 } });
  const local = JSON.stringify({ Values: { A: '2' }, Host: { Port: 1 } });
  const remote = JSON.stringify({ Values: { A: '1' }, Host: { Port: 2 } });
  const merged: unknown = JSON.parse(
    content(mergeSecretContent(base, local, remote, 'api/local.settings.json')),
  );
  assert.deepEqual(merged, { Values: { A: '2' }, Host: { Port: 2 } });
});

test('unknown formats changed on both sides conflict instead of overwriting', () => {
  assert.ok('conflicts' in mergeSecretContent('x', 'y', 'z', 'config/serversettings.xml'));
});

test('editing invalid JSON throws instead of wiping the file', () => {
  assert.throws(() => setVariableInContent('{ // comment\n}', 'a.json', 'K', 'v'));
  assert.throws(() => removeVariableFromContent('{ oops', 'a.json', 'K'));
});

test('env values with spaces or # are quoted and CRLF is kept', () => {
  assert.equal(setVariableInContent('A=1\r\n', '.env', 'B', 'x #y'), 'A=1\r\nB="x #y"\r\n');
});

const pemEnv = 'A=1\nKEY="-----BEGIN-----\nabc==\n-----END-----"\nB=2\n';

test('env: multi-line quoted values parse as one value, not stray keys', () => {
  assert.deepEqual(parseVariablesFromFile(pemEnv, '.env'), {
    A: '1',
    KEY: '-----BEGIN-----\nabc==\n-----END-----',
    B: '2',
  });
});

test('env: replacing or removing a multi-line value leaves no orphan lines', () => {
  assert.equal(setVariableInContent(pemEnv, '.env', 'KEY', 'x\ny'), 'A=1\nKEY="x\ny"\nB=2\n');
  assert.equal(removeVariableFromContent(pemEnv, '.env', 'KEY'), 'A=1\nB=2\n');
  assert.equal(setVariableInContent('A=1\r\n', '.env', 'K', 'x\ny'), 'A=1\r\nK="x\r\ny"\r\n');
});

test('env: merging other keys keeps a multi-line value intact', () => {
  const local = pemEnv.replace('B=2', 'B=3');
  const remote = pemEnv.replace('A=1', 'A=9');
  assert.equal(
    content(mergeSecretContent(pemEnv, local, remote, '.env')),
    'A=9\nKEY="-----BEGIN-----\nabc==\n-----END-----"\nB=3\n',
  );
});

test('env: export prefix survives an edit', () => {
  assert.equal(setVariableInContent('export A=1\n', '.env', 'A', '2'), 'export A=2\n');
});

test('env: a value with every quote character is refused instead of written broken', () => {
  assert.throws(() => setVariableInContent('', '.env', 'K', 'a"b\'c`d'));
  assert.equal(setVariableInContent('', '.env', 'K', 'a"b\'c'), 'K=`a"b\'c`\n');
});

const link = (id: string, title = id) => ({ id, title, url: `https://${id}.example` });

test('links: deletion on one side wins over an untouched other side', () => {
  const base = [link('a'), link('b')];
  const { links, conflicts } = mergeLinks([link('a')], base, base);
  assert.deepEqual(
    links.map((l) => l.id),
    ['a'],
  );
  assert.equal(conflicts.length, 0);
});

test('links: both sides editing the same link conflict until resolved', () => {
  const base = [link('a')];
  const local = [link('a', 'Local')];
  const remote = [link('a', 'Server')];
  assert.equal(mergeLinks(local, remote, base).conflicts.length, 1);
  assert.equal(mergeLinks(local, remote, base, { a: 'remote' }).links[0].title, 'Server');
  assert.equal(mergeLinks(local, remote, base, { a: 'both' }).links.length, 2);
});
