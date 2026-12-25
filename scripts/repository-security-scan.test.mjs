import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkGitResult, detectTextFindings } from './repository-security-scan.mjs';

// Never use real credentials, even as fixtures. Keep generated values out of test output.
const syntheticValue = ['SYNTHETIC', 'NOT', 'A', 'REAL', 'CREDENTIAL', '0123456789'].join('_');
const context = { scope: 'current', filePath: 'synthetic-fixture.txt' };
const detectedRules = (text) => detectTextFindings(text, context).map((finding) => finding.rule);

for (const name of ['NETLIFY_AUTH_TOKEN', 'CLIENT_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_OPENAI_API_KEY', 'VITE_SUPABASE_SECRET_KEY', '_authToken']) {
  test(`detects quoted configuration field ${name}`, () => {
    const findings = detectTextFindings(JSON.stringify({ [name]: syntheticValue }), context);
    assert.equal(findings.some((finding) => finding.rule === 'sensitive-assignment'), true);
    assert.equal(JSON.stringify(findings).includes(syntheticValue), false);
    assert.deepEqual(Object.keys(findings[0]).sort(), ['filePath', 'line', 'rule', 'scope', 'severity']);
  });
}

test('detects single-quoted and lowercase prefixed assignments', () => {
  const key = 'vite_netlify_auth_token';
  assert.equal(detectedRules(`'${key}': '${syntheticValue}'`).includes('sensitive-assignment'), true);
});

test('checks later assignments when the first value is an allowed placeholder', () => {
  const key = 'PASSWORD';
  assert.equal(detectedRules(`${key}=example-placeholder ${key}=${syntheticValue}`).includes('sensitive-assignment'), true);
});

test('continues allowing empty values and explicit placeholders', () => {
  const key = 'CLIENT_SECRET';
  for (const value of ['', '[REDACTED]', '<replace-me>', 'example-placeholder']) {
    assert.equal(detectedRules(JSON.stringify({ [key]: value })).includes('sensitive-assignment'), false);
  }
});

test('detects an authorization header stored as JSON without printing its value', () => {
  const field = 'authorization';
  const findings = detectTextFindings(JSON.stringify({ [field]: `bearer ${syntheticValue}` }), context);
  assert.equal(findings.some((finding) => finding.rule === 'bearer-token'), true);
  assert.equal(JSON.stringify(findings).includes(syntheticValue), false);
});

for (const family of ['', 'RSA', 'EC', 'DSA', 'OPENSSH', 'ENCRYPTED']) {
  test(`detects the ${family || 'generic'} private-key header`, () => {
    const header = ['-----BEGIN', family, 'PRIVATE KEY-----'].filter(Boolean).join(' ');
    assert.equal(detectedRules(header).includes('private-key'), true);
  });
}

const tokenLead = ['s', 'k'].join('');
const tokenCases = [
  [`${tokenLead}-ant-api03-`, 'generic-provider-secret-token'],
  [`${tokenLead}-proj-`, 'generic-provider-secret-token'],
  [`${tokenLead}-svcacct-`, 'generic-provider-secret-token'],
  ['ghp_', 'github-token'], ['gho_', 'github-token'], ['ghu_', 'github-token'],
  ['ghs_', 'github-token'], ['ghr_', 'github-token'], ['github_pat_', 'github-token'],
  ['sb_secret_', 'supabase-secret-token'], ['nfp_', 'netlify-token'],
  ['npm_', 'npm-token'], ['glpat-', 'gitlab-token']
];
for (const [prefix, rule] of tokenCases) {
  test(`detects synthetic provider shape ${prefix}`, () => {
    const findings = detectTextFindings(prefix + 'x'.repeat(40), context);
    assert.equal(findings.some((finding) => finding.rule === rule), true);
    assert.equal(JSON.stringify(findings).includes('x'.repeat(40)), false);
  });
}

test('detects temporary cloud access-key IDs', () => {
  const prefix = ['AS', 'IA'].join('');
  assert.equal(detectedRules(prefix + '0'.repeat(16)).includes('aws-access-key'), true);
});

test('recognizes the short old-version name using word boundaries', () => {
  const oldName = ['V0', '1'].join('');
  assert.equal(detectedRules(`Old version ${oldName}`).includes('legacy-project-reference'), true);
  assert.equal(detectedRules(`suffix${oldName}suffix`).includes('legacy-project-reference'), false);
});

test('accepts only success or no-match for a history text read', () => {
  for (const status of [0, 1]) {
    const result = { status, stdout: '', stderr: '' };
    assert.equal(checkGitResult(result, 'grep', [0, 1]), result);
  }
});

for (const failure of [
  { status: 2 }, { status: 128 }, { status: null },
  { status: 0, error: { code: 'ENOBUFS', message: syntheticValue } },
  { status: null, error: { code: 'ENOENT', message: syntheticValue } },
  { status: null, signal: 'SIGTERM' }
]) {
  test(`rejects incomplete history reads (${failure.error?.code ?? failure.signal ?? failure.status})`, () => {
    assert.throws(() => checkGitResult({ ...failure, stdout: syntheticValue, stderr: syntheticValue }, 'grep', [0, 1]), (error) => {
      assert.equal(error.message.includes(syntheticValue), false);
      return /Git command failed/.test(error.message);
    });
  });
}

const scanner = fileURLToPath(new URL('./repository-security-scan.mjs', import.meta.url));
const git = (directory, args) => {
  const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' });
  checkGitResult(result, args[0]);
  return result.stdout.trim();
};
const runScanner = (directory, mode) => spawnSync(process.execPath, [scanner, mode, '--repo', directory], { encoding: 'utf8' });
const withRepository = (run) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskman-scan-test-'));
  try {
    git(directory, ['init', '--quiet']);
    git(directory, ['config', 'user.name', 'Synthetic Security Test']);
    git(directory, ['config', 'user.email', ['security-test', 'example.invalid'].join('@')]);
    run(directory);
  } finally {
    const resolvedDirectory = path.resolve(directory);
    assert.equal(path.dirname(resolvedDirectory), path.resolve(tmpdir()));
    assert.match(path.basename(resolvedDirectory), /^taskman-scan-test-/);
    rmSync(resolvedDirectory, { recursive: true, force: true });
  }
};

for (const [label, makeLine, expectedRule] of [
  ['lowercase assignment', () => `${'netlify_auth_token'}=${syntheticValue}`, 'sensitive-assignment'],
  ['service role assignment', () => `${'SUPABASE_SERVICE_ROLE_KEY'}=${syntheticValue}`, 'sensitive-assignment'],
  ['quoted configuration', () => JSON.stringify({ ['NETLIFY_AUTH_TOKEN']: syntheticValue }), 'sensitive-assignment'],
  ['lowercase header', () => `${'authorization'}: bearer ${syntheticValue}`, 'bearer-token']
]) {
  test(`history inspects ${label} after it is removed from the working tree`, () => withRepository((directory) => {
    const fixturePath = path.join(directory, 'synthetic-fixture.txt');
    writeFileSync(fixturePath, makeLine());
    git(directory, ['add', 'synthetic-fixture.txt']);
    git(directory, ['commit', '--quiet', '-m', 'Synthetic historical fixture']);
    const historicalCommit = git(directory, ['rev-parse', 'HEAD']);
    writeFileSync(fixturePath, 'No credentials in the current version.\n');
    git(directory, ['add', 'synthetic-fixture.txt']);
    git(directory, ['commit', '--quiet', '-m', 'Remove synthetic fixture value']);

    const current = runScanner(directory, '--current');
    assert.equal(current.status, 0);
    const historical = runScanner(directory, '--history');
    assert.equal(historical.status, 1);
    assert.equal(historical.stderr.includes(`rule=${expectedRule}`), true);
    assert.equal(historical.stderr.includes('path=synthetic-fixture.txt'), true);
    assert.equal(historical.stderr.includes(historicalCommit.slice(0, 12)), true);
    assert.equal(historical.stderr.includes('value=[REDACTED]'), true);
    assert.equal((historical.stdout + historical.stderr).includes(syntheticValue), false);
    assert.equal(historical.stdout.includes('Security scan clean'), false);
  }));
}

test('history accepts an empty committed tree', () => withRepository((directory) => {
  git(directory, ['commit', '--quiet', '--allow-empty', '-m', 'Empty fixture']);
  const result = runScanner(directory, '--history');
  assert.equal(result.status, 0);
  assert.equal(result.stdout.includes('Security scan clean'), true);
}));

const retiredService = ['Cl', 'erk'].join('');
test('retired service names remain blocking in current code and bundles', () => {
  for (const scope of ['current', 'bundle']) {
    const findings = detectTextFindings(`Uses ${retiredService}.`, { scope, filePath: 'README.md' });
    assert.equal(findings.find((finding) => finding.rule === 'legacy-auth-reference')?.severity, 'high');
  }
});

test('historical architecture references are informational without weakening credential detection', () => {
  const historicalContext = { scope: 'history', filePath: 'README.md' };
  for (const text of [retiredService, ['V0', '1'].join(''), ['Postgre', 'SQL'].join('')]) {
    const findings = detectTextFindings(text, historicalContext);
    assert.equal(findings.length > 0, true);
    assert.equal(findings.every((finding) => finding.severity === 'info'), true);
  }
  const value = `${tokenLead}_test_${syntheticValue}`;
  const findings = detectTextFindings(`${retiredService}: ${value}`, historicalContext);
  assert.equal(findings.some((finding) => finding.rule === 'legacy-auth-secret-token' && finding.severity === 'critical'), true);
  assert.equal(JSON.stringify(findings).includes(value), false);
});

test('history reports retired service names and passes, current tree still fails', () => withRepository((directory) => {
  writeFileSync(path.join(directory, 'README.md'), `Past integration: ${retiredService}.\n`);
  git(directory, ['add', 'README.md']);
  git(directory, ['commit', '--quiet', '-m', 'Synthetic architecture documentation']);
  const current = runScanner(directory, '--current');
  assert.equal(current.status, 1);
  const history = runScanner(directory, '--history');
  assert.equal(history.status, 0);
  assert.equal(history.stderr.includes('severity=info rule=legacy-auth-reference'), true);
  assert.equal(history.stdout.includes('0 blocking, 1 informational'), true);
  assert.equal(history.stdout.includes('Security scan clean'), false);
}));

test('a historical secret still fails alongside informational service references', () => withRepository((directory) => {
  const value = `${tokenLead}_test_${syntheticValue}`;
  writeFileSync(path.join(directory, 'README.md'), `${retiredService}: ${value}\n`);
  git(directory, ['add', 'README.md']);
  git(directory, ['commit', '--quiet', '-m', 'Synthetic credential fixture']);
  const history = runScanner(directory, '--history');
  assert.equal(history.status, 1);
  assert.equal(history.stderr.includes('severity=critical rule=legacy-auth-secret-token'), true);
  assert.equal(history.stderr.includes('1 blocking, 1 informational'), true);
  assert.equal((history.stdout + history.stderr).includes(value), false);
}));
