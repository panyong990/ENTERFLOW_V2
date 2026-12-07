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
    contents: `export { Login, staffAccounts, clientAccounts, validateClientRegistration } from './src/app/components/Login.tsx';`,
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
  assert.doesNotMatch(markup, /Forgot password\?/);
});

test('client registration validation requires matching confirmation without changing the registration contract', () => {
  const { validateClientRegistration } = fixture.exports;
  const registration = { companyName: 'Example Manufacturing', companyAddress: '12 Rue de l’Église, Québec', representativeFirstName: 'Anne-Marie', representativeMiddleName: 'O’Neil', representativeLastName: 'de la Cruz', phone: '', username: 'alex.example' };
  assert.deepEqual(validateClientRegistration(registration, 'alex@example.invalid', 'ValidPass123', 'ValidPass123'), {});
  assert.equal(validateClientRegistration(registration, 'alex@example.invalid', 'ValidPass123', 'DifferentPass123').confirmPassword, 'Passwords do not match.');
  assert.equal(validateClientRegistration(registration, 'not-an-email', 'short', 'short').email, 'Enter a valid email address.');
  assert.equal(validateClientRegistration({ ...registration, companyAddress: '' }, 'alex@example.invalid', 'ValidPass123', 'ValidPass123').companyAddress, 'Company address is required.');
  assert.equal(validateClientRegistration({ ...registration, representativeFirstName: '' }, 'alex@example.invalid', 'ValidPass123', 'ValidPass123').representativeFirstName, 'First name is required.');
  assert.equal(validateClientRegistration({ ...registration, representativeLastName: '' }, 'alex@example.invalid', 'ValidPass123', 'ValidPass123').representativeLastName, 'Last name is required.');
  assert.deepEqual(validateClientRegistration({ ...registration, representativeMiddleName: '' }, 'alex@example.invalid', 'ValidPass123', 'ValidPass123'), {});
});
