# TODO for Murphy's Laws Project

This document outlines additional tasks and potential improvements for the Murphy's Laws project.

## Privacy

- [ ] **Decide how AdSense is served in the EEA, UK and Switzerland:** since 2024 Google requires a Google-certified consent management platform with the IAB TCF to serve personalized ads there (support.google.com/adsense/answer/13554116); without one, traffic may get only non-personalized or limited ads. The site's own consent bar is not certified, so those visitors see reduced ads whatever they accept. Google's own certified CMP (Funding Choices, "Privacy & messaging" in AdSense) would fix it but loads a Google script before the visitor chooses, which the consent-before-tracking rule forbids; either accept the revenue effect or change the rule for that script.

## Security

- [ ] **Re-enable HTTP/2 once nginx is patched:** it is off in `nginx.conf` since 2026-11-20 because of CVE-2026-123007 and CVE-2026-123633
  (production runs Ubuntu's nginx 1.24.0, which has no fix yet; upstream fixed them in 1.30.7 and 1.31.9). Turn it back on only when
  the installed package revision from `apt policy nginx` is at or past the one a Ubuntu USN for these CVEs names (Ubuntu keeps the
  version string 1.24.0, so `nginx -v` cannot show it), or `nginx -v` reports 1.30.7 / 1.31.9 or newer (nginx.org build). Then put
  `http2` back on both `listen 443 ssl` lines of `nginx.conf` and on the two of `backend/config/nginx-murphys-laws-enhanced.conf`,
  drop the comment above the first one, and flip the test in `web/tests/nginx-performance.test.ts` and the paragraph in
  `shared/docs/DEPLOYMENT.md` back. The comment in `web/index.html` on the held-back app bundle assumes HTTP/2; check the Law of the
  Day paint time (LCP) again with HTTP/2 off.
- [ ] **Renew `/.well-known/security.txt` before 2027-11-06:** the `Expires` date in `nginx.conf` must be moved forward. A test in `nginx-scanner-defense.test.ts` fails 30 days before it passes.
- [ ] **Renew the WebMCP origin-trial token before 2027-03-23:** the token in `web/index.html` expires on 2027-03-30, and the tools
  disappear for visitors then. `web/tests/origin-trial-token.test.ts` warns from 2027-02-13 and fails from 2027-03-23. Register again at
  <https://developer.chrome.com/origintrials/> for `https://murphys-laws.com` with subdomain matching on and third-party matching off.

- [ ] **Finish the `/books` page (issue #442):** the page ships with four titles, and four things are open. (1) Confirm the Kindle edition (`B00MWD7XSK`) is the 2003 Perigee book, and that its cover (the print edition's) is the same. (2) The covers load from `covers.openlibrary.org` and are not gated by the consent bar, which has only analytics and advertising categories; the privacy page names Open Library. Decide whether to gate them or keep the request open. (3) Add a `footer.books` string to `chrome.en.json` and translate it with the next chrome batch: the footer link is English in every language until then. (4) Check in Associates Central that the disclosure may read "we earn" instead of Amazon's "I earn", the commission rate for Kindle items, and the date by which a qualified sale is needed (the issue says the account is withdrawn about 2027-05-28, 180 days after approval).

- [ ] **Fill the "Posters on Amazon" list on `/posters`:** `AMAZON_POSTERS` in `web/src/utils/posters.ts` is empty, so the section and its disclosure are not rendered. Widen the Amazon sentence in `shared/content/privacy.md` (it names only the books page) when the list is filled. Add each poster's ASIN, title and seller once checked on its Amazon page (the link and disclosure are built for it). Also add a `footer.posters` string to `chrome.en.json` with the next chrome batch: the footer link is English in every language until then (it has no `data-i18n` attribute).

## Accessibility

- [ ] **Bring the remaining small targets to the design contract's 44px (issue #453, item 6):** at 375px the targets under 44px that are not inline text links are the breadcrumb links (17px), the law-card category chips (19px, up to 28 on `/browse`) and the law-card "read" links (18px), and the Law of the Day distribution links (28px). All pass WCAG 2.2's 24px minimum or its spacing exception, so none fails an audit. Growing them to 44px changes the page layout (taller breadcrumb row, taller chips, so fewer cards per screen), which is a design decision. The skip link (42px) is shown only on focus.

- [ ] **Check the subscription pages' brand link label (issue #453, item 6):** `backend/src/controllers/subscriptions.controller.ts` renders a brand link with `aria-label="Murphy's Law Archive Home"` over a visible brand name and tagline; check it with axe's `label-content-name-mismatch` as the web app's header was. These server-rendered pages were not part of the audited routes.

## Translations

- [ ] **Translate the two new definition sentences and the closing paragraph of `murphys-law-vs-sods-law` before 2027-01-02 (issue #453, item 2):** the eight translations of that page are allowlisted as stale in `shared/content-i18n/stale-allowlist.json` (dated 2026-12-03); `check:translations` fails every build once an entry is 30 days old. Send the page to the translation service, re-import it, have the native readers confirm it (the closing paragraph that replaced the "Keep exploring" list was hand-written in all eight, so a re-import overwrites it with the translation service's text, and the pages still carry the native-review credit for the older text; the re-import drops `native_reviewed_by`/`native_reviewed_on`), and remove the eight entries.
- [ ] **Translate the two new `privacy.md` sentences into the eight languages before 2027-01-05 (PR #509):** the eight translations are allowlisted in `stale-allowlist.json` since 2026-12-06 and the check fails after 30 days; the daily email section says the server keeps the random Pendo visitor ID until the address is confirmed and uses it once to record the confirmation, and the Pendo paragraph names the confirmation page as the one place the server, not the browser, sends an event; a third new paragraph, **Open Library** (covers on `/books`, issue #442), names covers.openlibrary.org and the affiliate links to Amazon. The English text is live; the translations in `shared/content-i18n/<code>/privacy.md` still lack all three and need native review after translating.
- [ ] **Have native readers check the origin story photo's alt text and caption:** `web/scripts/content-figure-text.ts` holds the eight translations, written without a translation service, so no native reader has seen them yet. Check them, and say so here when done. Add an entry for each new language there too: the page shows the English text for a language without one.
- [ ] **Re-importing a translation (issue #451):** a returned file overwrites `shared/content-i18n/<code>/`, which drops `native_reviewed_by` and `native_reviewed_on`, so `check:translations` fails for the live locale until a native reader has read the page again. The few mechanical edits made after the first import (no em dashes, no punctuation after a closing quote in a heading, straight quotes around the French cookie names, as the markdown lint requires) must also be repeated or the file corrected at the source. The same goes for the native-reader corrections of 2026-12-04 to the language-suggestion strings and the French language menu label in each `chrome.json`.

- [ ] **Move the rest of the English interface text into `shared/content-i18n/chrome.en.json` (issue #451, phase 3 follow-up):** the header, the footer links, the theme labels, the language switcher, the page-title pattern and the language hub are done. Still English-only in code: the home, browse, category, categories, favorites, calculator, submit and contact views, search suggestions and empty or error states, the 404 page, breadcrumbs, the back-to-top and install prompts, the consent bar, the update toast, and the footer licence sentence (it holds links and two images, so it needs a placeholder-with-markup design). The batch has been exported and imported, so each string added now is missing in eight locales (`chrome.sources.json` makes it show up) and needs a second, smaller translation round.
- [ ] **Decide whether the language card should wait for the cookie bar instead of being dropped (issue #451):** a first-time visitor sees only the cookie bar, so a German visitor meets the card on a later page view, once the bar has been answered. Show it after the cookie bar is answered only if the first-visit numbers (language menu clicks vs. suggestion clicks) say the lost first visit matters.
- [ ] **Check the update toast's week rule against real use:** it shows when the tab has been open for a week or the new version has been waiting for a week, counted from the first time the browser noticed it, because the build does not publish its date. If a visitor on an old version still hits broken pages after a deploy, publish a build date (or version) with the build and use it instead.

## Law URLs

- [ ] **Decide what a removed law's old address should answer:** `/law/82`, `/law/238` and `/law/2144` answered 200 until 2026-12-03 and now 404 (about 20 requests each in the 10 December report window, mostly Meta's crawler and AWS/Hetzner browsers, a few real referrals from `/law/82#main-content`). Checked read-only on production on 2026-12-10: 238 is a `rejected` row with empty text; 82 and 2144 have no row, and neither was in the 2026-11-25 backup, so the 200s came from stale prerendered pages (see the item below), not from live laws. `backend/scripts/merge-laws-sql.ts` records no kept-law id, so whether either was a merged duplicate is unknown and there is no redirect target. The 12 December report added `/law/249`, `/law/929`, `/law/2160`, `/law/2227`, `/law/2371` and `/law/2372` (2 requests each, mostly Meta's crawler; each answered 200 until 2026-11-30 or 2026-12-03, and `/api/v1/laws/<id>` is 404). The 14 December report added `/law/255`, `/law/1736`, `/law/1919` and `/law/1920` (2 to 3 requests each, mostly Meta's crawler, plus Baidu, Sogou, Bytespider and MJ12bot; `/law/<id>`, `/api/v1/laws/<id>` and the sitemap all say 404). The 16 December report added `/law/329`, `/law/2001`, `/law/2171` (2 to 4 requests each; `/law/2144`, `/law/2371`, `/law/238`, `/law/1736` and `/law/1919` repeated), again mostly Meta's crawler. Either record the kept id when laws are merged and 301 the old id to it, or accept 404 (or 410) for removed laws.
- [ ] **Share the slug address from the Android app:** `HomeScreen.kt` and `LawDetailScreen.kt` build the share link as
  `/law/<id>`, which the 301 resolves, but the app's `Law` model carries no `slug`. Add the field (DTO, mapper, model) and
  share `/law/<slug>`; do it where the Android toolchain runs, then drop this item.

## Performance

- [ ] **Give the backend's injected law page the app's markup:** `backend/src/services/html-injection.service.ts` (around line 129) still writes
  the old law card (`law-text` quote without `lod-quote-large`, the `law-meta` block, the plain breadcrumb) for a law added after the last static
  build, so such a page keeps the late, larger largest contentful paint that `buildStaticLawDetailContent` no longer has (issue #453, item 5).
  Mirror the classes and structure the build now writes, and the parity test in `web/tests/law-prerender-parity.test.ts`, or rebuild the
  law pages more often.
- [ ] **Serve `/manifest.webmanifest` with its real type:** the server sends the manifest as `application/octet-stream`
  (`/etc/nginx/mime.types` has no `webmanifest` entry), so it is not compressed either (`gzip_types` lists
  `application/manifest+json`). Add a new `location = /manifest.webmanifest` with `types { application/manifest+json webmanifest; }`,
  and repeat `add_header Cache-Control "no-cache";` in it: an exact-match location wins over the regex rule that sets that header today, and
  its `add_header` is not inherited, so leaving it out would silently undo the manifest's revalidation. Update the location model in
  `web/tests/nginx-performance.test.ts` too. Do not put `types` in the existing regex location: it would strip the `text/plain` and
  `text/xml` mapping from `robots.txt` and the sitemaps (a `types` block replaces the whole inherited map).
- [ ] **Revalidate the prerendered pages:** send `Cache-Control: no-cache` for them, so a deploy shows up on the next visit (they send no
  `Cache-Control` today, so browsers decide how long to keep them), and decide the same for `ads.txt`, `llms.txt`, `llms-full.txt` and
  `social/home.webp`, which send none either.
- [ ] **Revisit the web Sentry `tracesSampleRate` after the 2026-11-19 performance report:** `web/src/main.ts` samples 100% of
  transactions (it was 10%) so the 2026-11-15 and 2026-11-19 reports have enough real-user samples. Lower it again if quota
  or noise is a concern, and update `web/tests/sentry-sampling.test.ts` and the comment beside the option with it (the
  backend's `initSentry` has its own rate, still 10%).

## Site data

- [ ] **Let a visitor add a corollary to a law that is already published:** the submit form only creates a new law
  together with its corollaries, so the "submit a law" link in the corollaries section of a law page opens that form. Attaching one to an
  existing law needs a parent field on the submit API, the same moderation path as the other corollaries, and a rule
  for who may do it (published laws were left out of the first version on purpose).

- [ ] **Remove `backend/murphys-production.db` from the git history:** the public repository still holds the file
  committed on 2025-11-16 (1,229 contact addresses in `attributions.contact_value` and the vote identifiers). It is
  untracked now, but only a history rewrite and a force-push remove it, which is the owner's decision.

- [ ] **Stop serving prerendered pages for laws that are no longer published:** `web/dist/law/<slug>/` directories of laws
  that were unpublished after a build still answer 200 with `index, follow` from the deploy's staging copy, while
  `/api/v1/laws/<id>` returns 404 and the sitemap omits them (the old `/law/<id>` examples, `/law/1719` and `/848`, now
  go to the backend and 404). Likely cause, not yet confirmed: the deploy uploads `web/dist` into `~/deploy/murphys-laws`
  without deleting, and `rsync -a --delete` then copies the stale staging files into the web root, so removing them from
  the web root alone would not last. Fix the deploy so staging mirrors the build, then decide whether a removed law
  should answer 410 or 404.
- [ ] **Decide on `/public-api-get-software`:** 6 requests in two days from two addresses with a desktop Chrome user
  agent (13 November 404 report). It matches no known exploit or route, so it was left as a plain 404; block it only if
  more of that sweep shows up.

## Design Review Findings (Jan 2026)

The following items were identified during comprehensive UX, UI, Accessibility, Microcopy, and SEO skill reviews but not yet implemented.

### UX Improvements
- [ ] **Consolidate Browse Page Sidebars:** "Top Voted", "Trending Now", and "Recently Added" sections show similar laws. Consolidate into single "Popular" section or convert to sort options only.
- [ ] **Expand Search Field on Desktop:** Currently collapsed behind icon. Consider showing expanded search input on desktop widths for better discoverability.
- [ ] **Simplify Home Page:** Home page has Law of Day + 2 calculators + submit form. Consider removing calculators from home page (they have dedicated pages) to focus on content discovery.

### UI Improvements
- [ ] **Implement 12-Column Grid System:** Current layout lacks consistent grid. Define explicit 12-column grid with 24px gutters for more precise layouts.
- [ ] **Standardize Section Spacing:** Some areas feel cramped while others have excessive whitespace. Audit and standardize using the new spacing scale.

### Accessibility Improvements
- [ ] **Add Skip Links for Calculator Sections:** Long home page could benefit from skip links to jump to specific calculators.

### SEO Improvements
- [ ] **"What is Murphy's Law?" Section:** Add a dedicated section or expand the home page description to target featured snippet for "What is Murphy's Law?" queries.

### Microcopy Improvements
- [ ] **Review Error States:** Audit all error messages for consistency and helpfulness. Ensure they follow pattern: What happened + Why + What to do next.
- [ ] **Empty State Improvements:** Review empty states (no search results, no favorites) for tone and helpfulness.
- [ ] **Button Label Audit:** Review all button labels for action clarity (e.g., "Submit" vs "Submit Your Law").

---

## SEO Recommendations (External / Manual)
- [ ] **Link Reclamation:** Identify broken links on high-authority sites (e.g., .edu domains) that mention 'Murphy\'s Law' and reach out to suggest our archive as a replacement reference.
- [ ] **Calculator Outreach:** Pitch the 'Buttered Toast Landing Calculator' to physics and science education blogs as a fun, interactive teaching tool to generate fresh backlinks.

## SEO Recommendations (Content & Technical)
- [ ] **Law Page H1 for Generic Titles:** About 1,892 laws are titled "Murphy's Law" or "Corollary", so their visible H1 is identical. The head title and schema now come from the law text. Decide whether the H1 should too, or retitle the laws in the database. (Corollary cards, the "Corollary of" banner and the corollary breadcrumb already name such laws from their text via `lawDisplayTitle`; the H1 of every law page, corollaries included, is still the stored title.)
- [ ] **Long Article Titles:** `/why-murphys-law-feels-true` and `/murphys-law-project-management` have titles over 60 characters (editorial pun headlines) that search results will truncate.
- [ ] **Small Category Pages:** `/category/murphys-marine-corps-laws` and `/category/murphys-sport-laws` stay under 150 words because they hold few laws. Merge or enrich them.
- [ ] **Internal Linking Improvements:** (Every law page is now linked from other pages in the static HTML; the rest is still open.) Add "related categories" links on category pages, cross-link calculators from relevant law pages, and add "See also" sections to content pages.
- [ ] **Visual Content:** Add historical photos (Edward Murphy, Dr. John Stapp, rocket sled experiments), infographics showing Murphy's Law variations, and embedded video explaining the origin story.
- [ ] **Glossary/Index Page:** Create a page listing all law authors/attributions with links, targeting long-tail "who said [law name]" queries.
- [ ] **User Stories Section:** Implement user-submitted stories with moderation for fresh user-generated content and social proof.

## User Engagement (Require Backend Work)
- [ ] **Email Notifications:** Allow users to subscribe to new laws in specific categories. (The daily Law of the Day email shipped; per-category subscriptions have not.)
- [ ] **Comments/Discussions:** Allow users to comment on laws (requires moderation system).
- [ ] **Law Collections:** Create curated "featured collections" (e.g., "Top 10 for Developers", "Classic Murphy's Laws").

## Content Strategy (Future Enhancements)
- [ ] **Content-Rich Category Pages:** Enhance category landing pages with more descriptive text, unique images, and curated content beyond just a list of laws. This might require adding 'long_description' to the `categories` table.
- [ ] **User Generated Content Moderation Interface:** Develop an admin interface to review, approve, edit, or reject submitted laws. This would build upon the existing `status` column in the `laws` table.
- [ ] **Law Tags:** Add a tagging system beyond categories for better discoverability.

## Mobile Apps (iOS / Android)
- [ ] **WhatsApp Share (Android):** Add WhatsApp share button to Android app. Requires updating `SocialShareHelper.kt`, `SocialIcons.kt`, and `LawDetailScreen.kt`.
- [ ] **WhatsApp Share (iOS):** iOS uses native `ShareLink` which already shows WhatsApp if installed. Consider adding a dedicated WhatsApp button for consistency with other platforms.

## Technical / Performance
- [ ] **Code Splitting:** Lazy load calculator code to reduce initial bundle size.
- [ ] **Prefetching:** Prefetch related laws on hover for faster navigation.
- [ ] **Find the source of `GET /category/null`:** `meta-webindexer` (and a Chrome-compatible variant of it) requested it 9 times from Nov 28 to Dec 2, 2026, always with one of our own category pages as the referrer (nurses, mothers, computer, war, love, miscellaneous). The served HTML, JSON-LD and `/api/v1/categories` hold no null slug, and the link builders in `web/src` and `web/scripts/ssg.ts` guard a missing slug, so the link is probably built client-side by a page the crawler renders. Find it, fix it at the source, and add a redirect only if copies are already indexed.

## Kindle / E-ink Browser
- [ ] **Verify the Kindle baseline on a device:** `web/DESIGN.md` records no Kindle engine version, and the modern CSS listed in #203 (`color-mix()`, `:is()`, `:where()`, `:has()`, `@layer`, `@container`, `inset`, `aspect-ratio`, nesting) is unverified. Identify the engine and test these on a Kindle, then update the baseline section. From #203.
- [ ] **Old-engine regression check:** Add a regression check for old engines, for example a stylelint or browserslist compatibility rule or a Playwright run on an old engine, so layouts that rely only on flex `gap` or other modern CSS are caught. From #203.
- [ ] **Revisit hidden "Script error." events:** The window `error` handler in `web/src/main.ts` skips the banner for opaque cross-origin "Script error." events (`isOpaqueScriptError()` in `web/src/utils/error-handler.ts`). Revisit if a real first-party error ever turns up behind one.
