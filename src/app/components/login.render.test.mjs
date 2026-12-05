import assert from 'node:assert/strict';
import { createRequire, Module } from 'node:module';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const root = process.cwd();
function resolveFixtureImport(base, request) {
  const candidate = resolve(base, request);
  for (const value of [candidate, ...(['.js', '.ts', '.tsx'].some(ext => candidate.endsWith(ext)) ? [] : ['.tsx', '.ts', '.jsx', '.js'].map(ext => candidate + ext))]) {
    if (existsSync(value) && statSync(value).isFile()) return value;
  }
  return candidate;
}
const result = await build({
  stdin: {
    contents: `export { Login, staffAccounts, clientAccounts } from './src/app/components/Login.tsx';`,
    sourcefile: join(root, 'login-fixture.tsx'),
    resolveDir: root,
    loader: 'tsx',
  },
  plugins: [{ name: 'login-relative-imports', setup(build) {
    build.onResolve({ filter: /^\.\.?\// }, args => ({ path: resolveFixtureImport(args.resolveDir || root, args.path) }));
  } }],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  external: ['*'],
  jsx: 'automatic',
  define: { 'import.meta.env.DEV': 'true' },
});
const fixture = new Module(join(root, 'login-fixture.cjs'));
fixture.paths = require.resolve.paths('react');
fixture._compile(result.outputFiles[0].text, join(root, 'login-fixture.cjs'));

test('development Login renders real Client access without a Demo client shortcut', () => {
  const { Login, staffAccounts, clientAccounts } = fixture.exports;
  const markup = renderToStaticMarkup(React.createElement(Login, { onLogin() {} }));
  assert.equal(staffAccounts.length, 8);
  assert.equal(clientAccounts[0].role, 'client');
  assert.match(markup, /Sign In/);
  assert.match(markup, /Employee\? Access staff sign in/);
  assert.doesNotMatch(markup, /Demo Client Access|Enter Demo Client Portal|B\.E\. Aerospace/);
  assert.match(markup, /Password/);
});
