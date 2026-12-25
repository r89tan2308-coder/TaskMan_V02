import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const getArgValue = (name) => {
  const exactIndex = args.indexOf(name);
  if (exactIndex >= 0) return args[exactIndex + 1];
  const prefix = `${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  return inline ? inline.slice(prefix.length) : undefined;
};

const repoRoot = path.resolve(getArgValue('--repo') ?? process.cwd());
const requestedPath = getArgValue('--path');
const mode = args.includes('--history') ? 'history' : requestedPath ? 'path' : 'current';

const legacyAuthName = ['cl', 'erk'].join('');
const oldVersionName = ['TaskMan', '[_ -]?', 'V0', '1'].join('');
const oldVersionShort = ['\\bV0', '1\\b'].join('');
const hostedPlatformName = ['Ver', 'cel'].join('');
const oldPaaSName = ['Rail', 'way'].join('');
const relationalDatabaseName = ['Postgre', 'SQL'].join('');
const oldBackendHost = ['on', 'render', '.com'].join('');
const oldProductionDocName = ['PRODUCTION', 'INFO'].join('_');
const oldApiVariableName = ['VITE', 'API', 'URL'].join('_');
const tokenLead = ['s', 'k'].join('');

const sensitiveNames = [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'CLAUDE_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  `${legacyAuthName.toUpperCase()}_SECRET_KEY`,
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_ACCESS_TOKEN',
  'DATABASE_URL',
  'JWT_SECRET',
  'AUTH_SECRET',
  'GITHUB_TOKEN',
  'NETLIFY_AUTH_TOKEN',
  'NETLIFY_TOKEN',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  `${hostedPlatformName.toUpperCase()}_TOKEN`,
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'PRIVATE_KEY',
  'CLIENT_SECRET',
  'API_SECRET',
  'API_KEY',
  'SECRET_KEY',
  'ACCESS_TOKEN',
  'REFRESH_TOKEN',
  'AUTH_TOKEN',
  'PASSWORD',
  'authToken',
  '_authToken',
  'accessToken',
  'refreshToken',
  'clientSecret',
  'privateKey',
  'apiKey',
  'secretKey'
];

const assignmentPattern = new RegExp(
  `["']?\\b(?:VITE_)?(?:${sensitiveNames.join('|')})\\b["']?\\s*[:=]\\s*` +
  `(?:"([^"\\r\\n]{8,})"|'([^'\\r\\n]{8,})'|([A-Za-z0-9_./+=:@-]{8,}))`,
  'i'
);

const rules = [
  {
    id: 'legacy-auth-secret-token',
    severity: 'critical',
    pattern: new RegExp(`\\b${tokenLead}_(?:test|live)_[A-Za-z0-9_-]{12,}\\b`, 'i')
  },
  {
    id: 'generic-provider-secret-token',
    severity: 'critical',
    pattern: new RegExp(`\\b${tokenLead}-[A-Za-z0-9_-]{20,}\\b`, 'i')
  },
  {
    id: 'github-token',
    severity: 'critical',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/i
  },
  { id: 'aws-access-key', severity: 'critical', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'google-api-key', severity: 'critical', pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { id: 'slack-token', severity: 'critical', pattern: /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/i },
  { id: 'supabase-secret-token', severity: 'critical', pattern: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/ },
  { id: 'netlify-token', severity: 'critical', pattern: /\bnfp_[A-Za-z0-9_-]{20,}\b/ },
  { id: 'npm-token', severity: 'critical', pattern: /\bnpm_[A-Za-z0-9]{20,}\b/ },
  { id: 'gitlab-token', severity: 'critical', pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'private-key', severity: 'critical', pattern: /-----BEGIN (?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED) )?PRIVATE KEY-----/ },
  {
    id: 'bearer-token',
    severity: 'critical',
    pattern: /["']?Authorization["']?\s*:\s*["']?Bearer\s+[A-Za-z0-9._~-]{12,}/i
  },
  { id: 'sensitive-assignment', severity: 'high', pattern: assignmentPattern, valueGroups: [1, 2, 3] },
  {
    id: 'legacy-auth-reference',
    severity: 'high',
    pattern: new RegExp(`(?:${legacyAuthName}|${legacyAuthName.toUpperCase()}_|@${legacyAuthName}/)`, 'i')
  },
  {
    id: 'legacy-project-reference',
    severity: 'high',
    pattern: new RegExp(`(?:${oldVersionName}|${oldVersionShort}|${oldProductionDocName})`, 'i')
  },
  {
    id: 'legacy-deployment-reference',
    severity: 'high',
    pattern: new RegExp(
      `(?:${oldBackendHost.replace('.', '\\.')}|${oldApiVariableName}|${oldPaaSName}|${hostedPlatformName}|${relationalDatabaseName})`,
      'i'
    )
  },
  {
    id: 'email-address',
    severity: 'medium',
    pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i
  },
  {
    id: 'windows-user-path',
    severity: 'medium',
    pattern: /\b[A-Z]:\\Users\\[^\\\s]+/i
  },
  {
    id: 'unix-home-path',
    severity: 'medium',
    pattern: /(?:^|[\s"'])\/(?:home|Users)\/[^/\s]+/i
  }
];

const safeEmailPaths = [/^src\/assets\/instrument\/fonts\/[^/]+-LICENSE\.txt$/i];
const placeholderPattern = /^(?:example|placeholder|replace[_-]?me|your[_-]|dummy|test[_-]?only|\[redacted\]|<[^>]+>)/i;
const skippedBinaryExtensions = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.eot',
  '.pdf', '.zip', '.gz', '.p12', '.pfx'
]);

const normalizePath = (filePath) => filePath.replaceAll('\\', '/').replace(/^\.\//, '');
const isSafeEmailPath = (filePath) => safeEmailPaths.some((pattern) => pattern.test(filePath));
const isPlaceholder = (rule, match) => {
  if (!rule.valueGroups) return false;
  const value = rule.valueGroups.map((group) => match[group]).find(Boolean) ?? '';
  return placeholderPattern.test(value);
};
const isExplicitlySafeControl = (rule, filePath, lineText) =>
  rule.id === 'legacy-deployment-reference' &&
  filePath === '.gitignore' &&
  lineText.trim() === `.${hostedPlatformName.toLowerCase()}/`;

const findings = [];
const historicalReferenceRules = new Set([
  'legacy-auth-reference', 'legacy-project-reference', 'legacy-deployment-reference'
]);
/** Findings contain locations and rule IDs only, never the matching text. */
export const detectTextFindings = (text, context) => {
  const detected = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((lineText, index) => {
    for (const rule of rules) {
      if (rule.id === 'email-address' && isSafeEmailPath(context.filePath)) continue;
      if (isExplicitlySafeControl(rule, context.filePath, lineText)) continue;
      for (const match of lineText.matchAll(new RegExp(rule.pattern.source, `${rule.pattern.flags}g`))) {
        if (isPlaceholder(rule, match)) continue;
        detected.push({
          ...context,
          rule: rule.id,
          // Names in old documentation describe past architecture, not a credential.
          // Credential rules remain blocking independently of reference findings.
          severity: context.scope === 'history' && historicalReferenceRules.has(rule.id) ? 'info' : rule.severity,
          line: context.line ?? index + 1
        });
        break;
      }
    }
  });
  return detected;
};

const scanText = (text, context) => {
  findings.push(...detectTextFindings(text, context));
};

const riskyPathRule = (filePath) => {
  const normalized = normalizePath(filePath);
  if (/^\.env(?:\..+)?$/i.test(path.posix.basename(normalized)) && !/\.env\.example$/i.test(normalized)) {
    return 'tracked-environment-file';
  }
  if (/(^|\/)\.claude\/settings\.local\.json$/i.test(normalized)) return 'tracked-local-agent-config';
  if (/(^|\/)(?:\.codex|\.cursor|\.codex-remote-attachments)(?:\/|$)/i.test(normalized)) {
    return 'tracked-local-agent-artifact';
  }
  if (/(^|\/)(?:credentials|service-account)[^/]*\.json$/i.test(normalized)) return 'tracked-credentials-file';
  if (/\.(?:pem|key|p12|pfx)$/i.test(normalized)) return 'tracked-private-key-file';
  if (/\.(?:db|sqlite|sqlite3|log|err)$/i.test(normalized)) return 'tracked-local-data-file';
  if (/(^|\/)(?:backups?|exports?)(?:\/|$)/i.test(normalized)) return 'tracked-user-export';
  if (/\.(?:backup|export)\.json$/i.test(normalized)) return 'tracked-user-export';
  return undefined;
};

const scanPathName = (filePath, scope, commit) => {
  const rule = riskyPathRule(filePath);
  if (rule) {
    findings.push({ scope, rule, severity: 'high', filePath: normalizePath(filePath), line: 0, commit });
  }
};

const isProbablyText = (filePath, buffer) => {
  if (skippedBinaryExtensions.has(path.extname(filePath).toLowerCase())) return false;
  return !buffer.subarray(0, 8192).includes(0);
};

export const checkGitResult = (result, command, allowedExitCodes = [0]) => {
  if (result.error || result.signal || !allowedExitCodes.includes(result.status)) {
    const failureCode = result.error?.code ?? result.signal ?? result.status ?? 'unknown';
    throw new Error(`Git command failed without exposing captured output: git ${command} (${failureCode})`);
  }
  return result;
};

const git = (gitArgs, options = {}) => {
  const result = spawnSync('git', gitArgs, {
    cwd: repoRoot,
    encoding: options.encoding ?? 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  return checkGitResult(result, gitArgs[0], options.allowedExitCodes);
};

const trackedFiles = () => {
  const result = git(['ls-files', '-z', '-c', '-o', '--exclude-standard']);
  return result.stdout.split('\0').filter(Boolean).map(normalizePath);
};

const scanCurrentTree = () => {
  for (const filePath of trackedFiles()) {
    scanPathName(filePath, 'current');
    const absolutePath = path.join(repoRoot, filePath);
    if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) continue;
    const buffer = readFileSync(absolutePath);
    if (!isProbablyText(filePath, buffer)) continue;
    scanText(buffer.toString('utf8'), { scope: 'current', filePath });
  }
};

const walkFiles = (directory) => {
  const output = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walkFiles(absolute));
    else if (entry.isFile()) output.push(absolute);
  }
  return output;
};

const scanDirectory = (relativeDirectory) => {
  const absoluteDirectory = path.resolve(repoRoot, relativeDirectory);
  if (!existsSync(absoluteDirectory)) throw new Error(`Scan path does not exist: ${relativeDirectory}`);
  for (const absolutePath of walkFiles(absoluteDirectory)) {
    const filePath = normalizePath(path.relative(repoRoot, absolutePath));
    scanPathName(filePath, 'bundle');
    const buffer = readFileSync(absolutePath);
    if (!isProbablyText(filePath, buffer)) continue;
    scanText(buffer.toString('utf8'), { scope: 'bundle', filePath });
  }
};

const parseHistoryGrepLine = (line) => {
  const match = line.match(/^([^:]+):(.+?):(\d+):(.*)$/);
  if (!match) return undefined;
  return { commit: match[1], filePath: normalizePath(match[2]), line: Number(match[3]), text: match[4] };
};

const scanHistory = () => {
  const revisions = git(['rev-list', '--all', '--reflog']).stdout.split(/\r?\n/).filter(Boolean);
  const commits = [...new Set(revisions)];
  for (const commit of commits) {
    const treeResult = git(['ls-tree', '-r', '--name-only', '-z', commit]);
    for (const filePath of treeResult.stdout.split('\0').filter(Boolean)) {
      scanPathName(filePath, 'history', commit);
    }

    // Inspect every text line. A separate prefilter can silently omit new rules,
    // prefixed variable names or lowercase HTTP/configuration fields.
    const grepResult = git(['grep', '-I', '-n', '-e', '', commit, '--', '.'], { allowedExitCodes: [0, 1] });
    for (const rawLine of grepResult.stdout.split(/\r?\n/)) {
      const candidate = parseHistoryGrepLine(rawLine);
      if (!candidate) continue;
      scanText(candidate.text, {
        scope: 'history',
        filePath: candidate.filePath,
        commit: candidate.commit,
        line: candidate.line
      });
    }

    const message = git(['show', '-s', '--format=%B', commit]).stdout;
    scanText(message, { scope: 'history', filePath: '[commit-message]', commit });
  }
};

const runCli = () => {
  if (mode === 'history') scanHistory();
  else if (mode === 'path') scanDirectory(requestedPath);
  else scanCurrentTree();

  const dedupe = new Map();
  for (const finding of findings) {
    const key = mode === 'history'
      ? `${finding.rule}|${finding.filePath}`
      : `${finding.rule}|${finding.filePath}|${finding.line}`;
    if (!dedupe.has(key)) dedupe.set(key, { ...finding, commits: new Set() });
    if (finding.commit) dedupe.get(key).commits.add(finding.commit);
  }

  for (const finding of [...dedupe.values()].sort((a, b) =>
    `${a.severity}|${a.filePath}|${a.rule}`.localeCompare(`${b.severity}|${b.filePath}|${b.rule}`)
  )) {
    const commitInfo = finding.commits.size
      ? ` commits=${finding.commits.size} sample=${[...finding.commits].slice(0, 3).map((sha) => sha.slice(0, 12)).join(',')}`
      : '';
    const lineInfo = finding.line ? ` line=${finding.line}` : '';
    console.error(
      `SECURITY_FINDING severity=${finding.severity} rule=${finding.rule} scope=${finding.scope}` +
      ` path=${finding.filePath}${lineInfo}${commitInfo} value=[REDACTED]`
    );
  }

  const blockingCount = [...dedupe.values()].filter((finding) => finding.severity !== 'info').length;
  const informationalCount = dedupe.size - blockingCount;
  if (blockingCount > 0) {
    console.error(`Security scan failed: ${blockingCount} blocking, ${informationalCount} informational redacted finding group(s).`);
    process.exitCode = 1;
    return;
  }

  if (informationalCount > 0) {
    console.log(`Security scan passed: mode=${mode}; 0 blocking, ${informationalCount} informational redacted finding group(s).`);
    return;
  }
  console.log(`Security scan clean: mode=${mode}.`);
};

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    runCli();
  } catch (error) {
    console.error(`Security scan failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  }
}
