import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSharedContextFiles } from './context-files.js';

test('shared context prioritizes project documentation and entry points', () => {
  const selected = selectSharedContextFiles([
    { path: 'src/z-last.ts', size: 1200 },
    { path: 'README.md', size: 1000 },
    { path: 'package.json', size: 500 },
    { path: 'src/index.ts', size: 900 },
    { path: 'tsconfig.json', size: 300 },
    { path: 'node_modules/pkg/index.js', size: 300 },
    { path: 'dist/app.js', size: 300 },
    { path: '.env', size: 100 },
    { path: 'private/key.pem', size: 100 },
    { path: 'assets/logo.png', size: 300 },
    { path: 'src/big.ts', size: 25000 },
  ]);
  assert.deepEqual(selected.slice(0, 4), ['README.md', 'package.json', 'tsconfig.json', 'src/index.ts']);
  assert.equal(selected.some(path => path.includes('node_modules') || path.startsWith('dist/')), false);
  assert.equal(selected.includes('.env'), false);
  assert.equal(selected.includes('private/key.pem'), false);
  assert.equal(selected.includes('assets/logo.png'), false);
  assert.equal(selected.includes('src/big.ts'), false);
});

test('shared context obeys file count and total size budgets', () => {
  const tree = Array.from({ length: 20 }, (_, index) => ({
    path: 'src/file-' + index + '.ts',
    size: 8000,
  }));
  const selected = selectSharedContextFiles(tree, 5, 20000);
  assert.equal(selected.length, 2);
});

test('shared context ignores unsupported, generated and lock files', () => {
  const selected = selectSharedContextFiles([
    { path: 'src/app.min.js', size: 500 },
    { path: 'src/app.js.map', size: 500 },
    { path: 'yarn.lock', size: 500 },
    { path: 'image.svg', size: 500 },
    { path: 'src/app.js', size: 500 },
  ]);
  assert.deepEqual(selected, ['src/app.js']);
});
