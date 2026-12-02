import { run } from './cli.ts';

// The command-line entry point: a thin shell around `run`, which cli.test.ts covers.
run(process.argv.slice(2), { out: console.log, err: console.error, env: process.env }).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  },
);
