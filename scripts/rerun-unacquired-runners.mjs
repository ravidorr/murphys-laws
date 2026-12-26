// Re-runs the failed jobs of a workflow run when GitHub never assigned a hosted runner to one of them.
// Used by .github/workflows/rerun-unacquired-runners.yml, which only calls it for failed runs under the attempt cap.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The annotation GitHub puts on a job it gave up on. Such a job ran no step, so nothing in the repository caused it.
const UNACQUIRED = /was not acquired by Runner of type hosted/;

export async function rerunUnacquiredRunners({ env, request, log }) {
  const required = (name) => {
    if (!env[name]) throw new Error(`${name} is not set`);
    return env[name];
  };
  const repo = `/repos/${required('GITHUB_REPOSITORY')}`;
  const runId = required('RUN_ID');
  const attempt = required('RUN_ATTEMPT');
  const runNumber = Number(required('RUN_NUMBER'));
  const workflowId = required('WORKFLOW_ID');
  const branch = encodeURIComponent(required('HEAD_BRANCH'));

  const { jobs } = await request('GET', `${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
  // A lost job is reported as "cancelled" (or "failure"), with no runner.
  const candidates = jobs.filter((job) => ['failure', 'cancelled'].includes(job.conclusion) && !job.runner_id);

  const lost = [];
  const unmatched = [];
  for (const job of candidates) {
    const annotations = await request('GET', `${repo}/check-runs/${job.id}/annotations?per_page=100`);
    if (annotations.some((annotation) => UNACQUIRED.test(annotation.message))) lost.push(job.name);
    else unmatched.push(`${job.name}: ${annotations.map((annotation) => annotation.message).join('; ') || 'no annotation'}`);
  }
  if (lost.length === 0) {
    // A job with no runner and another message may mean GitHub reworded it: say so instead of looking fine.
    if (unmatched.length > 0) log(`::warning::Not re-running, unrecognized jobs without a runner: ${unmatched.join(' | ').replace(/[\r\n]+/g, ' ')}`);
    else log('No job was left without a runner; leaving the run as it is.');
    return false;
  }

  // A re-run joins the run's concurrency group again, where cancel-in-progress would cancel a newer commit's run.
  const { workflow_runs: runs } = await request('GET', `${repo}/actions/workflows/${workflowId}/runs?branch=${branch}&per_page=20`);
  if (runs.some((run) => run.run_number > runNumber)) {
    log(`A newer run exists on this branch; not re-running ${lost.join(', ')}.`);
    return false;
  }

  await request('POST', `${repo}/actions/runs/${runId}/rerun-failed-jobs`);
  log(`Re-running the failed jobs: no runner was assigned to ${lost.join(', ')}.`);
  return true;
}

export function githubRequest({ apiUrl, token, fetchImpl = fetch }) {
  return async (method, route) => {
    const response = await fetchImpl(`${apiUrl}${route}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`${method} ${route} failed with ${response.status}: ${body}`);
    return body ? JSON.parse(body) : {};
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const request = githubRequest({
    apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    token: process.env.GITHUB_TOKEN,
  });
  // No top-level await: tsx loads this file for the tests as CommonJS. A rejection still exits non-zero.
  rerunUnacquiredRunners({ env: process.env, request, log: console.log });
}
