# Translated pages

Translated content pages, one directory per locale listed in `shared/i18n/locales.ts` (`shared/content-i18n/<code>/<file>.md`). The directory is outside `shared/content/` on purpose: the mobile apps copy that one.

The file name equals `source_file`, the English file it translates. Front matter:

```yaml
---
locale: es
slug: examples
source_file: examples.md
source_hash: <sha256 of the whitespace-normalised English prose>
source_version: 1.2.0
translated_by: <string>
reviewed_by: pending | <name>
reviewed_on: <YYYY-MM-DD or empty>
title: <translated page title>
description: <translated meta description>
---
```

- `source_hash` comes from `hashSourceText` in `shared/i18n/source-hash.ts`. It ignores whitespace, link URLs and the `{{ARCHIVE_SIZE}}` placeholder, so a reflow does not make a translation stale.
- A page is indexable only when its locale is `live` and `reviewed_by` names a reviewer. Otherwise it builds with `noindex`, with no sitemap entry and no hreflang alternate.
- `npm run check:translations` fails a stale translation (the English source changed). A pull request that cannot update the translation yet lists `"<code>/<file>": "YYYY-MM-DD"` in `stale-allowlist.json`; the check fails once an entry is older than 30 days, so a stale page cannot stay allowlisted (only CI enforces this: the build serves an allowlisted page whatever its age). A stale page that is not allowlisted is withdrawn by the build: it falls back to English and leaves the sitemap and hreflang. The build never reads the clock.
- `{{ARCHIVE_SIZE}}` becomes the archive size as a number formatted for the locale (the English pages put "N laws" there), so the translation writes the noun itself: `{{ARCHIVE_SIZE}} leyes`.
- To add a language: one entry in `shared/i18n/locales.ts`, a directory here, and its glossary and interface strings. No route, nginx or build code changes.
