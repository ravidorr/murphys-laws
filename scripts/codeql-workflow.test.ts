import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

const workflowPath = path.join(rootDirectory, '.github/workflows/codeql.yml');
const workflowsUsingPathsFilter = [
  'android-ci.yml',
  'backend-ci.yml',
  'cli-ci.yml',
  'ios-ci.yml',
  'mcp-ci.yml',
  'sdk-ci.yml',
  'web-ci.yml',
];
const readOnlyWorkflows = [
  'dependency-audit.yml',
  'deploy.yml',
];
const oidcPublishingWorkflows = [
  'mcp-registry-publish.yml',
];

test('CodeQL workflow contract', () => {
  const workflow = readFileSync(workflowPath, 'utf8');

  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /branches:\s*\[main\]/);
  assert.match(workflow, /cron: '17 4 \* \* 1'/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /security-events: write/);
  assert.match(workflow, /actions/);
  assert.match(workflow, /javascript-typescript/);
  assert.match(workflow, /python/);
  assert.match(workflow, /ruby/);
  assert.match(workflow, /languages: java-kotlin/);
  assert.match(workflow, /languages: swift/);
  assert.match(workflow, /build-mode: manual/);
  assert.match(workflow, /uses: \.\/\.github\/actions\/npm-ci/);
  assert.match(workflow, /design:export:android/);
  assert.match(workflow, /\.\/gradlew clean assembleDebug/);
  assert.match(workflow, /xcodebuild build/);
});

type PathsFilterStep = { uses?: string; with?: { filters?: string } };
type Workflow = { jobs: { changes: { steps: PathsFilterStep[] } } };

function loadFilters(workflowName: string): Record<string, string[]> {
  const workflow = yaml.load(
    readFileSync(path.join(rootDirectory, '.github/workflows', workflowName), 'utf8'),
  ) as Workflow;
  const step = workflow.jobs.changes.steps.find((candidate) => candidate.uses?.startsWith('dorny/paths-filter@'));
  const filters = yaml.load(step?.with?.filters ?? '') as Record<string, unknown[]>;
  return Object.fromEntries(
    Object.entries(filters).map(([name, rules]) => [name, (rules as unknown[]).flat() as string[]]),
  );
}

// path.matchesGlob ignores dotfiles under '**' where paths-filter (dot: true) does not; no case below relies on that.
const matches = (rules: string[], file: string): boolean => rules.some((rule) => path.posix.matchesGlob(file, rule));

// Every changed-file list below maps to the platforms whose build reads one of those files, except the deliberate
// exclusion of the root package.json and package-lock.json.
const nativePathCases: Array<{ files: string[]; android: boolean; ios: boolean }> = [
  { files: ['shared/modules/law-seo.ts'], android: false, ios: false },
  { files: ['shared/i18n/alternates.ts', 'shared/content-i18n/de/about.md'], android: false, ios: false },
  { files: ['shared/docs/GUIDE.md', 'shared/data/murphys-laws/1.json'], android: false, ios: false },
  // Both apps bundle these pages (ios/project.yml Content group, Gradle copySharedContent).
  { files: ['shared/content/about.md', 'shared/content/metadata.json'], android: true, ios: true },
  { files: ['web/src/app.ts', 'backend/src/server/api-server.ts', 'sdk/src/index.ts'], android: false, ios: false },
  // The jobs do read the root package.json (npm ci, tsx), but nearly every PR bumps its version, so it stays out on purpose.
  { files: ['package.json', 'package-lock.json'], android: false, ios: false },
  { files: ['.github/workflows/web-ci.yml', 'CHANGELOG.md'], android: false, ios: false },
  { files: ['android/app/build.gradle.kts'], android: true, ios: false },
  { files: ['ios/MurphysLaws/App.swift'], android: false, ios: true },
  { files: ['shared/DESIGN.md'], android: true, ios: true },
  { files: ['shared/design-tokens/export-ios-tokens.ts'], android: true, ios: true },
  { files: ['web/DESIGN.md'], android: true, ios: true },
  { files: ['web/styles/partials/variables.css'], android: true, ios: true },
  { files: ['.github/actions/npm-ci/action.yml', '.nvmrc'], android: true, ios: true },
  { files: ['web/styles/partials/layout.css'], android: false, ios: false },
];

test('native CI and CodeQL start only for files the iOS and Android builds read', () => {
  const codeql = loadFilters('codeql.yml');
  const iosCi = loadFilters('ios-ci.yml');
  const androidCi = loadFilters('android-ci.yml');

  for (const { files, android, ios } of nativePathCases) {
    for (const file of files) {
      assert.equal(matches(codeql.android ?? [], file), android, `CodeQL java-kotlin for ${file}`);
      assert.equal(matches(codeql.ios ?? [], file), ios, `CodeQL swift for ${file}`);
      assert.equal(matches(androidCi.relevant ?? [], file), android || file === '.github/workflows/android-ci.yml', `Android CI for ${file}`);
      assert.equal(matches(iosCi.relevant ?? [], file), ios || file === '.github/workflows/ios-ci.yml', `iOS CI for ${file}`);
    }
  }
});

test('each workflow also starts on its own file, and CodeQL, iOS CI and Android CI share one path list', () => {
  const codeql = loadFilters('codeql.yml');
  const iosCi = loadFilters('ios-ci.yml');
  const androidCi = loadFilters('android-ci.yml');
  const shared = (rules: string[], own: string[]) =>
    rules.filter((rule) => !own.includes(rule)).sort();

  assert.ok(matches(codeql.android ?? [], '.github/workflows/codeql.yml'));
  assert.ok(matches(codeql.ios ?? [], '.github/workflows/codeql.yml'));
  assert.ok(matches(iosCi.relevant ?? [], '.github/workflows/ios-ci.yml'));
  assert.ok(matches(androidCi.relevant ?? [], '.github/workflows/android-ci.yml'));
  assert.deepEqual(
    shared(codeql.ios ?? [], ['ios/**', '.github/workflows/codeql.yml']),
    shared(iosCi.relevant ?? [], ['ios/**', '.github/workflows/ios-ci.yml']),
  );
  assert.deepEqual(
    shared(codeql.android ?? [], ['android/**', '.github/workflows/codeql.yml']),
    shared(androidCi.relevant ?? [], ['android/**', '.github/workflows/android-ci.yml']),
  );
  // Nothing may bring all of shared/ back.
  for (const rules of [...Object.values(codeql), ...Object.values(iosCi), ...Object.values(androidCi)]) {
    assert.ok(!rules.includes('shared/**'));
  }
});

type Job = { if?: string; needs?: string | string[]; name?: string; outputs?: Record<string, string>; steps?: Array<{ id?: string }> };

function loadJobs(workflowName: string): Record<string, Job> {
  const workflow = yaml.load(
    readFileSync(path.join(rootDirectory, '.github/workflows', workflowName), 'utf8'),
  ) as { jobs: Record<string, Job> };
  return workflow.jobs;
}

test('CodeQL runs the Kotlin and Swift analyses unless their own filter output is an explicit false', () => {
  const jobs = loadJobs('codeql.yml');

  assert.equal(jobs.changes?.if, "github.event_name == 'pull_request'");
  assert.equal(jobs.changes?.outputs?.android, '${{ steps.filter.outputs.android }}');
  assert.equal(jobs.changes?.outputs?.ios, '${{ steps.filter.outputs.ios }}');
  assert.ok(jobs.changes?.steps?.some((step) => step.id === 'filter'));
  // Empty outputs (changes skipped on push and schedule) must run the analysis: fail open.
  assert.equal(jobs.kotlin?.needs, 'changes');
  assert.equal(jobs.kotlin?.if, "${{ !cancelled() && needs.changes.outputs.android != 'false' }}");
  assert.equal(jobs.swift?.needs, 'changes');
  assert.equal(jobs.swift?.if, "${{ !cancelled() && needs.changes.outputs.ios != 'false' }}");
});

test('iOS CI and Android CI keep the gate jobs that branch protection requires, and skip the build when nothing relevant changed', () => {
  for (const [workflowName, gateName] of [
    ['ios-ci.yml', 'ios-ci-gate'],
    ['android-ci.yml', 'android-ci-gate'],
  ] as const) {
    const jobs = loadJobs(workflowName);
    assert.equal(jobs.changes?.outputs?.relevant, '${{ steps.filter.outputs.relevant }}', workflowName);
    assert.equal(jobs['build-and-test']?.if, "needs.changes.outputs.relevant == 'true'", workflowName);
    // The gate must still report when the build is skipped, or the required check would never complete.
    assert.equal(jobs['ci-gate']?.name, gateName, workflowName);
    assert.equal(jobs['ci-gate']?.if, 'always()', workflowName);
    assert.deepEqual(jobs['ci-gate']?.needs, ['changes', 'build-and-test'], workflowName);
  }
});

test('a workflow file or the Node version starts only what it belongs to', () => {
  const codeql = loadFilters('codeql.yml');
  const iosCi = loadFilters('ios-ci.yml');
  const androidCi = loadFilters('android-ci.yml');

  assert.ok(!matches(iosCi.relevant ?? [], '.github/workflows/android-ci.yml'));
  assert.ok(!matches(iosCi.relevant ?? [], '.github/workflows/codeql.yml'));
  assert.ok(!matches(androidCi.relevant ?? [], '.github/workflows/ios-ci.yml'));
  assert.ok(!matches(androidCi.relevant ?? [], '.github/workflows/codeql.yml'));
  assert.ok(!matches(codeql.ios ?? [], '.github/workflows/ios-ci.yml'));
  assert.ok(!matches(codeql.android ?? [], '.github/workflows/android-ci.yml'));
  // Near misses of listed paths stay out.
  for (const file of ['shared/DESIGN.md.bak', 'shared/design-tokens-old/x.ts', 'shared/content-i18n/de/about.md']) {
    assert.ok(!matches(codeql.ios ?? [], file), file);
    assert.ok(!matches(iosCi.relevant ?? [], file), file);
    assert.ok(!matches(androidCi.relevant ?? [], file), file);
  }
});

test('workflows use only the GITHUB_TOKEN permissions they need', () => {
  for (const workflowName of workflowsUsingPathsFilter) {
    const workflow = readFileSync(path.join(rootDirectory, '.github/workflows', workflowName), 'utf8');
    assert.match(workflow, /^permissions:\n  contents: read\n  pull-requests: read\n\n/m);
  }

  for (const workflowName of readOnlyWorkflows) {
    const workflow = readFileSync(path.join(rootDirectory, '.github/workflows', workflowName), 'utf8');
    assert.match(workflow, /^permissions:\n  contents: read\n\njobs:/m);
  }

  for (const workflowName of oidcPublishingWorkflows) {
    const workflow = readFileSync(path.join(rootDirectory, '.github/workflows', workflowName), 'utf8');
    assert.match(
      workflow,
      /^permissions:\n  contents: read\n  id-token: write\n\njobs:/m,
    );
  }
});
