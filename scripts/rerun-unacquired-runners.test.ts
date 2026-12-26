import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { githubRequest, rerunUnacquiredRunners } from './rerun-unacquired-runners.mjs';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (name: string) =>
  yaml.load(readFileSync(path.join(rootDirectory, '.github/workflows', name), 'utf8')) as Record<string, any>;

const env = {
  GITHUB_REPOSITORY: 'owner/repo',
  RUN_ID: '10',
  RUN_ATTEMPT: '1',
  RUN_NUMBER: '5',
  WORKFLOW_ID: '7',
  HEAD_BRANCH: 'fix/a&b',
};
const LOST = 'The job was not acquired by Runner of type hosted even after multiple attempts';

type FakeJob = { id: number; name: string; conclusion: string; runner_id: number; annotations?: string[] };

async function run(jobs: FakeJob[], runNumbers = [5]) {
  const calls: string[] = [];
  const request = async (method: string, route: string) => {
    calls.push(`${method} ${route}`);
    if (route.includes('/attempts/')) return { jobs };
    const annotated = /check-runs\/(\d+)\//.exec(route);
    if (annotated) {
      const job = jobs.find((candidate) => candidate.id === Number(annotated[1]));
      return (job?.annotations ?? []).map((message) => ({ message }));
    }
    if (route.includes('/workflows/')) return { workflow_runs: runNumbers.map((run_number) => ({ run_number })) };
    return {};
  };
  const rerun = await rerunUnacquiredRunners({ env, request, log: () => {} });
  return { rerun, calls, posts: calls.filter((call) => call.startsWith('POST')) };
}

const lostJob = { id: 1, name: 'Analyze (swift)', conclusion: 'cancelled', runner_id: 0, annotations: [LOST] };

test('re-runs the failed jobs when a cancelled job never got a runner', async () => {
  const { rerun, calls, posts } = await run([lostJob, { id: 2, name: 'ok', conclusion: 'success', runner_id: 9 }]);

  assert.equal(rerun, true);
  assert.deepEqual(posts, ['POST /repos/owner/repo/actions/runs/10/rerun-failed-jobs']);
  assert.equal(calls[0], 'GET /repos/owner/repo/actions/runs/10/attempts/1/jobs?per_page=100');
  assert.ok(calls.includes('GET /repos/owner/repo/actions/workflows/7/runs?branch=fix%2Fa%26b&per_page=20'));
});

test('re-runs when the gate job failed only because the build was lost', async () => {
  const gate = { id: 2, name: 'ios-ci-gate', conclusion: 'failure', runner_id: 9 };

  assert.equal((await run([lostJob, gate])).rerun, true);
});

test('leaves a real failure alone', async () => {
  for (const job of [
    { id: 1, name: 'build', conclusion: 'failure', runner_id: 9, annotations: [LOST] },
    { id: 1, name: 'build', conclusion: 'cancelled', runner_id: 0, annotations: ['Canceling since a higher priority run exists'] },
    { id: 1, name: 'changes', conclusion: 'skipped', runner_id: 0 },
  ]) {
    const { rerun, posts } = await run([job]);
    assert.equal(rerun, false, `${job.conclusion} on runner ${job.runner_id}`);
    assert.deepEqual(posts, []);
  }
});

test('warns, without re-running, about a job without a runner that carries another message', async () => {
  const lines: string[] = [];
  const request = async (_method: string, route: string) =>
    route.includes('/attempts/') ? { jobs: [{ ...lostJob, annotations: undefined }] } : [{ message: 'Runner lost' }];

  assert.equal(await rerunUnacquiredRunners({ env, request, log: (line: string) => lines.push(line) }), false);
  assert.deepEqual(lines, ['::warning::Not re-running, unrecognized jobs without a runner: Analyze (swift): Runner lost']);
});

test('does not re-run once a newer run exists on the branch', async () => {
  const { rerun, posts } = await run([lostJob], [6, 5]);

  assert.equal(rerun, false);
  assert.deepEqual(posts, []);
});

test('fails loudly on a missing input', async () => {
  await assert.rejects(
    rerunUnacquiredRunners({ env: { ...env, RUN_ID: '' }, request: async () => ({}), log: () => {} }),
    /RUN_ID is not set/,
  );
});

test('the GitHub request authenticates, parses JSON and rejects an error response', async () => {
  const seen: Array<{ url: string; authorization: string }> = [];
  const respond = (status: number, body: string) =>
    githubRequest({
      apiUrl: 'https://api.test',
      token: 'test-token',
      fetchImpl: async (url: string, init: { headers: { authorization: string } }) => {
        seen.push({ url, authorization: init.headers.authorization });
        return new Response(body, { status });
      },
    });

  assert.deepEqual(await respond(200, '{"a":1}')('GET', '/x'), { a: 1 });
  assert.deepEqual(await respond(201, '')('POST', '/x'), {});
  await assert.rejects(respond(403, 'nope')('GET', '/x'), /GET \/x failed with 403: nope/);
  assert.deepEqual(seen[0], { url: 'https://api.test/x', authorization: 'Bearer test-token' });
});

test('the workflow watches CodeQL and iOS CI by their real names, within the attempt cap', () => {
  const workflow = readWorkflow('rerun-unacquired-runners.yml');
  // js-yaml keeps "on" a string key.
  assert.deepEqual(workflow.on.workflow_run.workflows, [readWorkflow('codeql.yml').name, readWorkflow('ios-ci.yml').name]);
  assert.deepEqual(workflow.on.workflow_run.types, ['completed']);
  assert.deepEqual(workflow.permissions, { actions: 'write', checks: 'read', contents: 'read' });
  assert.equal(
    workflow.jobs.rerun.if,
    "github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.run_attempt < 3",
  );
  const [checkout] = workflow.jobs.rerun.steps;
  assert.equal(checkout.with, undefined, 'must not check out the head of the run that triggered it');
});
