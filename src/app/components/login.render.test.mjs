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
    contents: `export { Login, staffAccounts, clientAccounts, validateClientRegistration, formatRegistrationAddress } from './src/app/components/Login.tsx';`,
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

const { validateClientRegistration, formatRegistrationAddress } = fixture.exports;
const registration = {
  companyName: 'Example Manufacturing', industry: 'Manufacturing', addressStreet: ' Unit 2, 12 Peñafrancia Street ',
  addressBarangay: ' San Isidro ', addressCity: ' Quezon City ', addressProvince: ' Metro Manila ', addressZip: '0123',
  representativeFirstName: 'Anne-Marie', representativeMiddleName: 'O’Neil', representativeLastName: 'de la Cruz',
  phone: '09171234567', username: 'alex.example',
};
const validate = (fields = {}) => validateClientRegistration({ ...registration, ...fields }, 'alex@example.invalid', 'Valid-Canvas123', 'Valid-Canvas123');

test('registration keeps name, email and password confirmation validation', () => {
  assert.deepEqual(validate(), {});
  assert.equal(validateClientRegistration(registration, 'alex@example.invalid', 'ValidPass123', 'DifferentPass123').confirmPassword, 'Passwords do not match.');
  assert.equal(validateClientRegistration(registration, 'not-an-email', 'short', 'short').email, 'Enter a valid email address.');
  assert.equal(validate({ representativeFirstName: '' }).representativeFirstName, 'First name is required.');
  assert.equal(validate({ representativeLastName: '' }).representativeLastName, 'Last name is required.');
  assert.deepEqual(validate({ representativeMiddleName: '' }), {});
});

test('all five address fields are required and ZIP preserves leading zeros', () => {
  for (const field of ['addressStreet', 'addressBarangay', 'addressCity', 'addressProvince', 'addressZip']) {
    assert.match(validate({ [field]: '  ' })[field], /is required/);
  }
  for (const addressZip of ['123', '12345', '1e03', '12 3', '12a4']) {
    assert.match(validate({ addressZip }).addressZip, /must be four digits/);
  }
  assert.equal(formatRegistrationAddress(registration), 'Unit 2, 12 Peñafrancia Street, San Isidro, Quezon City, Metro Manila 0123');
});

test('combined address accepts 255 Unicode characters including separators and rejects 256 without truncating', () => {
  const fixedLength = [...formatRegistrationAddress({ ...registration, addressStreet: '' })].length;
  const addressStreet = '\u{20000}'.repeat(255 - fixedLength);
  const exact = { ...registration, addressStreet };
  assert.equal([...formatRegistrationAddress(exact)].length, 255);
  assert.deepEqual(validate({ addressStreet }), {});
  assert.match(validate({ addressStreet: `${addressStreet}X` }).companyAddress, /255 characters or fewer/);
  assert.equal([...formatRegistrationAddress({ ...exact, addressStreet: `${addressStreet}X` })].length, 256);
});
