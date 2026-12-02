import { formatLaw } from '../format.js';
import { UsageError } from '../parse-args.js';
import type { CommandContext, CommandOutput } from './search.js';

export async function runGet(ctx: CommandContext): Promise<CommandOutput> {
  const raw = ctx.args.positionals[0];
  if (!raw) {
    throw new UsageError('get requires a law id or slug argument');
  }
  // All digits is an id; anything else must be a slug such as greys-law (never all digits)
  const isId = /^\d+$/.test(raw);
  const isSlug = !isId && /^[a-z0-9]+(-[a-z0-9]+)*$/i.test(raw);
  if (isId ? !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0 : !isSlug) {
    throw new UsageError(`get expects a positive integer id or a slug such as greys-law, got ${raw}`);
  }
  const law = await ctx.client.getLaw(isId ? Number(raw) : raw.toLowerCase());
  if (ctx.json) {
    return { exitCode: 0, stdout: JSON.stringify(law, null, 2) };
  }
  return { exitCode: 0, stdout: formatLaw(law, ctx.colors) };
}
