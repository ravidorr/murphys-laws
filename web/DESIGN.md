---
version: alpha
name: "Murphy's Law Archive"
description: "Design tokens and component contracts for murphys-laws.com. Derived from web/styles/partials/variables.css; the Markdown body below is authored."
colors:
  bg: "#ffffff"
  fg: "#111827"
  muted-fg: "#4b5563"
  primary: "#030213"
  text-high-contrast: "#000000"
  surface: "#ffffff"
  surface-border: "#d1d5db"
  link: "#0d5ea1"
  link-visited: "#6d28d9"
  link-hover: "#084b83"
  btn-primary-bg: "#0d5ea1"
  btn-primary-fg: "#ffffff"
  success: "#15803d"
  success-bg: "#dcfce7"
  success-border: "#86efac"
  success-text: "#166534"
  success-dark: "#0b3d22"
  error: "#b91c1c"
  error-bg: "#fee2e2"
  error-border: "#fca5a5"
  error-text: "#991b1b"
  error-dark: "#5e0010"
  favorite-color: "#c2185b"
  favorite-bg: "#fce4ec"
  favorite-border: "#f48fb1"
  warning-bg: "#fff8e1"
  warning-text: "#5a4300"
  risk-low: "#15803d"
  risk-medium: "#ffa500"
  risk-high: "#b91c1c"
  orange-bg: "#ffe9d6"
  orange-text: "#6a2e00"
  dark-bg: "#f0d6d6"
  dark-text: "#2b0000"
  important: "#b91c1c"
  white: "#ffffff"
  highlight: "#fef08a"
  tooltip-bg: "#1f2937"
  tooltip-fg: "#f9fafb"
  tooltip-bg-inverse: "#ffffff"
  tooltip-fg-inverse: "#1f2937"
  brand-social-x: "#000000"
  brand-social-facebook: "#1877f2"
  brand-social-linkedin: "#0a66c2"
  brand-social-reddit: "#ff4500"
  brand-social-whatsapp: "#25d366"
  brand-social-email: "#4b5563"
  brand-social-icon-fg: "#ffffff"
  gradient-blue: "#2563eb"
  gradient-dark-1: "#2d2d2d"
  gradient-dark-2: "#1a1a1a"
  dark-bg-primary: "#0b0b11"
  dark-fg-primary: "#e9eaee"
  dark-muted-fg: "#9ca3af"
  dark-primary: "#6366f1"
  dark-text-high-contrast: "#ffffff"
  dark-surface: "#15151d"
  dark-surface-border: "#4b5563"
  dark-link: "#9ecbff"
  dark-link-visited: "#b8a6ff"
  dark-link-hover: "#cfe5ff"
  dark-success-bg: "#103424"
  dark-success-fg: "#c9f1dd"
  dark-warning-bg: "#3b2f07"
  dark-warning-fg: "#ffe29a"
  dark-orange-bg: "#402214"
  dark-orange-fg: "#ffd9bf"
  dark-error-bg: "#3c151d"
  dark-error-fg: "#ffc4cc"
  dark-dark-bg: "#2a1b1b"
  dark-dark-fg: "#f0d6d6"
  dark-favorite-color: "#f06292"
  dark-favorite-bg: "#3c1525"
  border: "#00000040"
  border-high-contrast-dark: "#ffffff80"
  control-border: "#0000002e"
  control-surface: "#00000006"
  dark-accent: "#a5b4fc"
  dark-border: "#ffffff40"
  dark-border-hover: "#ffffff59"
  dark-border-muted: "#ffffff38"
  dark-border-strong: "#ffffff52"
  dark-error: "#f87171"
  dark-success: "#4ade80"
  highlight-fg: "#111827"
  overlay-scrim: "#00000099"
  shadow-blue: "#0d5ea14d"
  shadow-blue-dark: "#0d5ea166"
  shadow-blue-transparent: "#0d5ea100"
  shadow-dark: "#0000004d"
  shadow-high-contrast-light: "#00000040"
  shadow-high-contrast-medium: "#00000059"
  shadow-light: "#00000026"
  shadow-medium: "#00000033"
  shadow-subtle: "#0000001a"
  shadow-white-faint: "#ffffff14"
  shadow-white-inset: "#ffffff1a"
  shadow-white-outline: "#ffffff24"
  shadow-white-subtle: "#ffffff0f"
typography:
  display:
    fontFamily: "Work Sans, system-ui"
    fontSize: "48px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  h1:
    fontFamily: "Work Sans, system-ui"
    fontSize: "36px"
    fontWeight: 700
    lineHeight: 1.25
  h2:
    fontFamily: "Work Sans, system-ui"
    fontSize: "30px"
    fontWeight: 600
    lineHeight: 1.25
  h3:
    fontFamily: "Work Sans, system-ui"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.375
  h4:
    fontFamily: "Work Sans, system-ui"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.375
  body-lg:
    fontFamily: "Work Sans, system-ui"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1.5
  body-md:
    fontFamily: "Work Sans, system-ui"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Work Sans, system-ui"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: "Work Sans, system-ui"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.25
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "12px"
  full: "9999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  "16": "64px"
components:
  btn-primary:
    backgroundColor: "{colors.btn-primary-bg}"
    textColor: "{colors.btn-primary-fg}"
    rounded: "{rounded.lg}"
    typography: "{typography.body-md}"
    height: "44px"
  btn-outline:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    typography: "{typography.body-md}"
    height: "44px"
  icon-button:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    width: "44px"
    height: "44px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
  section-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    typography: "{typography.body-md}"
    height: "44px"
  select:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    typography: "{typography.body-md}"
    height: "44px"
  checkbox:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.sm}"
    width: "20px"
    height: "20px"
  slider:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.full}"
    typography: "{typography.body-md}"
    height: "44px"
  modal:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
  nav-dropdown:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
  brand-badge:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.white}"
    rounded: "{rounded.md}"
    width: "44px"
    height: "44px"
  blockquote:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
  pagination:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
  calc-ok:
    backgroundColor: "{colors.success-bg}"
    textColor: "{colors.success-text}"
  calc-warn:
    backgroundColor: "{colors.warning-bg}"
    textColor: "{colors.warning-text}"
  calc-orange:
    backgroundColor: "{colors.orange-bg}"
    textColor: "{colors.orange-text}"
  calc-danger:
    backgroundColor: "{colors.error-bg}"
    textColor: "{colors.error-text}"
  calc-dark:
    backgroundColor: "{colors.dark-bg}"
    textColor: "{colors.dark-text}"
  rank:
    textColor: "{colors.text-high-contrast}"
    typography: "{typography.body-md}"
    width: "24px"
  notification:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-sm}"
  header:
    textColor: "{colors.fg}"
    typography: "{typography.body-md}"
  footer:
    textColor: "{colors.muted-fg}"
    typography: "{typography.body-sm}"
  breadcrumb:
    textColor: "{colors.muted-fg}"
    typography: "{typography.body-sm}"
  search-autocomplete:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-md}"
  tooltip:
    backgroundColor: "{colors.tooltip-bg}"
    textColor: "{colors.tooltip-fg}"
    rounded: "{rounded.md}"
    typography: "{typography.caption}"
  tooltip-inverse:
    backgroundColor: "{colors.tooltip-bg-inverse}"
    textColor: "{colors.tooltip-fg-inverse}"
    rounded: "{rounded.md}"
    typography: "{typography.caption}"
  social-share-button:
    backgroundColor: "{colors.brand-social-email}"
    textColor: "{colors.brand-social-icon-fg}"
    rounded: "{rounded.full}"
    typography: "{typography.caption}"
  calculator-result:
    backgroundColor: "{colors.orange-bg}"
    textColor: "{colors.orange-text}"
    rounded: "{rounded.xl}"
    typography: "{typography.display}"
  bottom-navigation:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted-fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.caption}"
  form-input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    typography: "{typography.body-md}"
  law-card-mini:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-md}"
  category-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-md}"
  corollary-list:
    textColor: "{colors.fg}"
    typography: "{typography.body-md}"
  corollary-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-md}"
  parent-banner:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-sm}"
  proof-point:
    textColor: "{colors.fg}"
    typography: "{typography.body-sm}"
  message:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.fg}"
    rounded: "{rounded.xl}"
    typography: "{typography.body-sm}"
  vote-group:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.fg}"
    rounded: "{rounded.lg}"
    height: "44px"
---
# Murphy's Law Archive - Design System

## Overview

Murphy's Law Archive is an archive, not an app. The product celebrates
the history of a truism; the visual system should feel like a tidy
reference work with a dry sense of humor rather than a trendy SaaS
dashboard. Typography carries most of the personality; chrome stays
quiet. Color is used to reinforce meaning (success, error, favorite,
calculator state) and almost never for decoration.

Tone: archive, academic, dry humor. Density: comfortable but not airy.
Accessibility is non-negotiable; the token values in this file are tuned
for WCAG 2.1 AA contrast in both light and dark modes.

## Colors

The palette is neutral-first. A single deep blue carries interaction.
Semantic palettes (success, error, warning, orange, dark, favorite)
are used by the calculators and form feedback surfaces. All light-mode
tokens are paired with a dark-mode counterpart (prefixed `dark-`)
activated via `prefers-color-scheme: dark` or `:root[data-theme="dark"]`.

- Neutral surfaces: `bg`, `fg`, `muted-fg`, `text-high-contrast`,
  `surface`, and `surface-border`.
- Links: `link`, `link-visited`, and `link-hover` are the light-mode
  counterparts to the dark link tokens.
- Brand: `primary` for brand badge, `btn-primary-bg` / `btn-primary-fg`
  for primary calls-to-action. `btn-primary-bg` is tuned darker than a
  default Tailwind blue to pass WCAG AA on white.
- Semantic: `success`, `error`, `favorite-color`, `important`, plus
  paired `-bg` / `-text` / `-border` tokens for badges and callouts.
- Third-party social brands: `brand-social-*` tokens are external brand
  values, but they still belong here because every platform must render
  the same X, Facebook, LinkedIn, Reddit, WhatsApp, and email actions.
- Calculator states: `calc-ok` / `calc-warn` / `calc-orange` / `calc-danger`
  / `calc-dark` map to the semantic palette.

Tokens that rely on runtime alpha or `color-mix()` (borders, shadows,
hover layers) are intentionally not represented as YAML tokens because
DESIGN.md requires literal `#HEX` values. Treat them as implementation
details of the CSS, not as part of the design contract. See
`web/styles/partials/variables.css` and `theme.css` for the actual
definitions.

## Typography

The web uses a single family, **Work Sans**, with a system-font fallback
stack. The type scale is a Major Third (1.25) progression from 12 px
caption to 48 px display. Weights run 400 / 500 / 600 / 700 / 800;
600 is the default for headings. Line heights are tight on display
copy (1.1-1.25) and relaxed on body (1.5).

The `typography` tokens in the YAML front matter are semantic levels
(`display`, `h1`..`h4`, `body-lg`..`body-sm`, `caption`) composed
from the atomic `--text-*`, `--font-*`, and `--leading-*` primitives
in `variables.css`.

Translated pages keep Work Sans for Latin text and add per-script system
fallbacks, scoped by the page language, because Work Sans has no CJK or
Cyrillic glyphs: `:root:lang(zh-Hans)`, `:root:lang(ja)` and
`:root:lang(ru)` extend `--font-sans` with the platform fonts for that
script (no web font is downloaded for them). Chinese and Japanese lines
use `line-break: strict` and `overflow-wrap: anywhere`, since the text has
no spaces to break at. The language comes from `shared/i18n/locales.ts`.

## Layout

Spacing follows a 4 px base unit: `space-1` (4 px) through `space-16`
(64 px). The scale is not linear - it skips through Fibonacci-adjacent
steps (1, 2, 3, 4, 5, 6, 8, 10, 12, 16) to keep composition rhythmic.

Layouts are content-first, single-column on mobile, with a centered
max-width on desktop. The header uses a sticky translucent surface
(`color-mix` over `bg`); the footer uses a lightly tinted surface
(`color-mix` over `bg` at ~90%).

The prerendered home page and the app's home page share one geometry. The static
home skeleton written by `web/scripts/ssg.ts` must keep the same container, the
same Search the Archive card (the shared `ARCHIVE_SEARCH_HTML` string) and the same
Law of the Day zone (reserved height, title, card structure) as `views/home.ts`,
because the Law of the Day is the page's largest contentful paint and an inline
script paints it into the prerendered zone before the app loads. If the app's quote
were larger or placed higher than the early one, the LCP would jump to the
moment the app renders. A unit test compares the two skeletons and
`web/e2e/prerender-law-of-day.spec.ts` checks the quote's box in both renderings;
change the home layout in both places and keep those checks passing.

## Elevation & Depth

Elevation is the combination of a `color-mix` surface tint and a
stacked `box-shadow` (inset highlight plus outer drop). It is not
tokenized; the three tiers below live directly in
`web/styles/partials/theme.css` and `components.css`, not in YAML:

- Resting cards: subtle ~8 px blur at low alpha over a lightly tinted
  surface (`color-mix(in oklab, var(--bg) 88%, white 12%)` in dark
  mode, `var(--bg)` in light mode).
- Floating surfaces (dropdowns, modals): 20-24 px blur at higher alpha
  over the same tinted surface, with a 1 px inset highlight.
- High-contrast mode: elevations collapse to 2 px solid borders via
  `prefers-contrast: more` or `:root[data-contrast="more"]`; shadows
  are effectively dropped.

## Shapes

Corner radii use a five-level scale, exposed as the `rounded` tokens
in the YAML front matter: `sm` 4 px, `md` 6 px, `lg` 8 px, `xl` 12 px,
`full` 9999 px (pill). Checkboxes use `sm`; the brand badge uses `md`;
buttons, icon buttons, inputs, selects, and pagination use `lg`; cards,
dropdowns, and modals use `xl`. There is no "none" level: zero radius is
reserved for deliberate structural joins inside compound components.

All interactive controls have a minimum 44 px hit area. Standard icons are
24 px, button icons and checkboxes are 20 px, and the square brand badge is
44 px. These values are the `--component-*` variables in `variables.css`
and generate the native `DS.Component` namespaces.

A control's accessible name must contain its visible text (WCAG 2.5.3, Label in
Name). A control that shows a count or a word therefore does not take an
`aria-label` that leaves it out: a vote button carries its label as visually
hidden text before the visible count, and a link whose label would repeat its
visible text has no `aria-label` at all. `web/e2e/accessibility.spec.ts` checks
this with the WCAG 2.2 AA rules, including the 24 px target size (2.5.8), at
375 px and at desktop width in both colour schemes.

## Components

The `components` section in the YAML front matter assigns color, shape,
typography, and size tokens to the shipped primitives:

- Core: button, outline button, icon button, and icon.
- Forms: form field, input, select, checkbox, and slider.
- Consent: the consent bar and the privacy choices dialog (`web/src/components/consent-banner.ts`, `web/styles/partials/consent.css`). The bar is fixed to the bottom of the viewport with Accept all, Analytics only, Reject all and Manage choices as 44px buttons of one style (the choices are identical on purpose); the dialog is a native modal `dialog` with one labelled checkbox per group. Tokens only (`--bg`, `--fg`, `--border`, `--muted-fg`, `--overlay-scrim`, `--shadow-light`, `--rounded-xl`, `--text-sm`, `--font-semibold`, `--component-control-min-size`, `--component-icon-size`), so dark mode follows the theme.
- Language switcher (`web/src/components/language-switcher.ts`, `web/styles/partials/language-switcher.css`): in the footer, on a page that has a translation, a labelled `nav` list of plain links, one per language, each with its own `lang` and `hreflang` and the current one marked with `aria-current="page"`. 44px targets, tokens only (`--muted-fg`, `--fg`, `--text-sm`, `--font-semibold`, `--space-1`, `--space-3`, `--space-4`, `--component-control-min-size`). A link goes to the real URL of the page in that language; nothing redirects by browser language.
- Language menu (`web/src/components/locale-menu.ts`, `web/styles/partials/locale-menu.css`): in the header, between the download button and the theme toggle, on every page of a build that has a live language. An icon-only 44px globe button styled exactly like the theme toggle (same tokens, so light, dark and high contrast follow it), named "Language: <current language in its own script>", that discloses a panel of plain links (a `button` with `aria-expanded` and `aria-controls`, no menu roles): English and every live language, each link to the same page in that language or to that language's hub when the page has no translation there, with its own `lang` and `hreflang`. Rows are 44px. The current language is `aria-current="page"` and told by a blue tint, a 4px bar at the start of the row, bold text and a check mark; hover is a neutral tint only; keyboard focus is a 3px ring inside the row. Escape returns focus to the button, and only one header popup (main menu, download, language) is open at a time. Nothing is rendered when there is nothing to switch to. Enter or Space toggle with focus staying on the button, Tab walks the links, ArrowUp, ArrowDown, Home and End are shortcuts, and Escape closes. Tokens only (`--bg`, `--fg`, `--border`, `--btn-primary-bg`, `--dark-link` and `--shadow-white-subtle`/`--shadow-dark` in dark mode, `--rounded-lg`, `--rounded-xl`, `--shadow-subtle`, `--space-1` to `--space-3`, `--text-sm`, `--leading-normal`, `--font-bold`, `--component-control-min-size`, `--component-icon-button-size`, `--component-icon-size`, `--component-button-icon-size`); the dark panel mixes `--bg` with white exactly as the download menu does.
- Language suggestion (`web/src/components/language-suggest.ts`, `web/styles/partials/language-suggest.css`): on an English page, a small dismissible card that offers the page in the language the browser prefers, when that is a live language. It is a `section` named by the translated "Language suggestion" label, in a zero-height slot right under the sticky header, positioned absolutely, so it overlays the top of the page and scrolls away with it (it is not a bar in the flow and moves no content). It holds one polite `role="status"` paragraph (empty at insertion and filled one frame later, so it is announced), one plain link styled as a button ("Read in <language>", with its own `lang` and `hreflang`) and a 44px icon-only close button; Escape closes it, and focus that lands on something the card covers retires it. The link goes to the same page in that language, or to that language's hub when the page has no translation there, and the message says which. The strings are not in the page: the build writes `/locale-suggest.json` and the app fetches it only for a visitor who would see the card. It only suggests: nothing redirects, and the static HTML is unchanged. The first language in `navigator.languages` that maps to a live language wins (any region of es, id, fr, ja, ru and de; pt-* is pt; only Simplified Chinese, zh-CN, zh-SG and zh-Hans, is zh, and every other zh is skipped and the scan goes on; English and everything else is skipped). Following the link records the choice (`murphys-law-locale`); closing it records the language closed (`murphys-law-locale-suggest-dismissed`), and neither shows the card again for that language. It never shows to a crawler or a headless browser, and not while a page is only being prerendered. Tokens only, no inline styles; dark mode and high contrast follow the theme.
- One notice at a time (`web/src/utils/notices.ts`): the consent bar, the install prompt, the "Update Available" toast and the language suggestion never share the screen. Priority: consent bar, then install prompt, then update toast, then language suggestion. A higher one takes the screen at once, and a lower one leaves (the language suggestion for that page view only, with nothing remembered; the update toast goes back in line). The update toast waits for the notice in front of it to close and then for 5 seconds of quiet; the install prompt is dropped when the consent bar, the privacy dialog or another install prompt is showing, and keeps its one chance for the next qualifying action. The language suggestion shows only in a page view that has not shown any other notice, so a first-time visitor, who sees the consent bar, gets it on a later page view once the bar has been answered. The "Privacy choices" dialog, which a footer link can open at any time, takes the screen from every notice but the consent bar and holds the others back until it closes. Left out on purpose: the toasts that answer something the visitor just did (copied, voted, an error), the error banner (it must always show) and the other modals the visitor opens themselves (the privacy choices dialog is the exception, above).
- Update toast (`web/src/components/update-notification.ts`, `web/styles/partials/update-notification.css`, `web/src/utils/update-policy.ts`): the "Update Available" card, fixed at the bottom centre (400px wide, the full width less 1rem on a phone, above the safe area) with a primary "Refresh" and a secondary "Later". It shows only when the tab has been open for a week or the new version has been waiting for a week (counted from the first time the browser noticed it), because a new version is otherwise picked up on the next visit; there is no "Ready for Offline" toast. Only the title and message are a polite `role="status"` region, filled one frame after the toast is in the page; "Later" moves focus to the main landmark when it had it ("Refresh" reloads the page). Colours are the tokens that flip in dark mode, as for the consent bar: `--bg`, `--fg`, `--muted-fg`, `--border` and `--shadow-medium`, with the icon and the focus ring in `--dark-link` on the dark theme (the site blue is under 3:1 there). It slides in over 300 ms, and not under `prefers-reduced-motion: reduce`; high contrast gets a 2px `--fg` border and forced colors the system colors. Tokens only.
- Cards: card, law-card-mini, category-card, and proof-point.
- Corollaries: corollary-list, corollary-card, and parent-banner. The list is
  the Corollaries section on a law page, one corollary-card per corollary (a
  linked title, the text, and the vote group; the static site shows plain
  vote counts), under the law card and above
  Related laws. A corollary titled just "Corollary" is named from its text. The
  parent-banner is the "Corollary of" link under the law card and above the "In
  context" section on a corollary's own page. All three render from `web/src/utils/corollaries.ts`, so the app and the
  static site share one structure.
- Corollaries in the submit form: corollary-fieldset and corollary-field. The
  fieldset is the optional "Corollaries" group on the submit form; each
  corollary-field is one box (name, text, a 1000-character counter and a 44 px
  remove button), up to five, with an "N of 5 added" counter and a hint that
  moves corollary-labeled bullets from the law text into boxes. They are built
  by `web/src/components/submit-law.ts` from `submit-law-section.html`.
- Feedback: calculator result, message, notification, and vote group.
- Origin research: the "Origin and history" and "Sources" sections of a law
  page. Each is a standard section card. "Origin and history" shows for a law
  with a status, summary, earliest source, or caveat; "Sources" shows for a law
  with at least one source that has a label. The status badge
  (`.origin-status--documented`, `--disputed`, `--unknown`) uses the success,
  orange, and warning tokens and their dark counterparts, and always carries
  text, so color is never the only signal. A law with an origin section drops
  its "Source status" line or card, because the badge says it, and the section
  always links to "Send us a source". In the app, that link (or the "Report an
  issue" link of the "Source status" card when there is no origin section)
  becomes the "Suggest a source" prompt: an outline button that opens a short
  form in place (a note of 10 to 2000 characters, an optional link and email,
  a hidden spam-trap field), sent to the moderators with the law named. It is
  built by `web/src/components/suggest-source.ts` from `suggest-source.html`,
  spaced with margins rather than flex gap, and only the section on screen gets
  it. The static pages keep the links. The line under the editorial note says
  "Reviewed <date>" only when a person reviewed the note; text an assistant
  wrote and no person has checked says "Written <date> by an assistant; not yet
  checked by a person" instead, and the origin section carries the same line
  under its badge (small text, no new style). The data decides which wording
  shows. Both sections and both lines render from
  `web/src/utils/law-enrichment.ts`, so the app and the static site share one
  structure.
- Navigation: brand badge, breadcrumb, and pagination.
- Back to top: a floating 44 px circular icon button (`.back-to-top`, bottom
  right) that appears after 600 px of scroll. It uses the primary button
  tokens, scrolls smoothly unless `prefers-reduced-motion: reduce` is set, hides
  while the consent bar, install prompt or update toast is shown, and is not mounted on
  Kindle (e-ink) or printed.

Dark-mode overrides are handled in `theme.css`; every component is
theme-aware and uses semantic `dark-*` counterparts. Breadcrumb and
pagination are web navigation patterns. Native apps use platform navigation,
search, sheets, safe-area behavior, and system focus treatment.

### States

Every interactive component defines default, hover, focus-visible, pressed,
disabled, and loading states. Form and feedback components additionally define
success and error states. State changes use semantic attributes and predefined
classes on web, and native control state on iOS and Android; presentation never
depends on inline values or presentation data in domain models.

Whole-item links (the law text on `law-card-mini`, the category card) are not
underlined at rest; hover and keyboard focus underline them. Do not add a
resting underline to them, except that high-contrast mode (`theme.css`)
underlines links, the law text included.

Buttons and inputs use a visible blue focus ring. Hover transitions use
150-200 ms; pressed states dim rather than move. Under
`prefers-reduced-motion: reduce`, non-essential transitions and animations
are removed.

## Card System

Cards use one canonical shell plus explicit variants. Keep old class names as
compatibility aliases while migrating markup; do not create new one-off card
selectors.

### Base Contract

Use `card` for the outer surface. Use these regions inside it:

- `card-header` for the title and summary area. Header dividers are full-width.
- `card-title` for the title text only. It should not add its own divider.
- `card-body` for normal padded content.
- `card-body--flush` when the body contains full-width rows, such as law lists.
- `card-footer` for full-width action or metadata rows.

### Variants

Use a variant class with `card` so the surface intent is explicit:

- `card--section`: homepage widgets, Law of the Day, submit modules, advanced
  search, and law-detail supporting sections. Legacy alias: `section-card`.
- `card--content`: long-form Markdown/content pages with wider reading spacing.
  Legacy alias: `content-card`.
- `card--law-list`: stacked law-list widgets such as Top Voted, Trending Now,
  and Recently Added. Legacy alias: `law-list-card`. The child rows remain
  `law-card-mini` and are not standalone card shells. Law-list widgets use the
  same elevated surface treatment as section cards while keeping their body
  flush for full-width row dividers.
- `card--category`: category tiles. Use `category-card--rich` for the current
  grouped category cards and `category-card--compact` only for older compact
  directory tiles. Legacy alias: `category-card`.
- `card--empty`: empty states such as 404 and empty favorites.

### Rules

- Do not use broad selectors like `.card .card-title` for variant-specific
  behavior. Target the variant instead.
- Do not add a second card system with parallel header/body/footer names.
  `section-header`, `section-body`, and `section-footer` may remain for
  semantic sections, but their visual behavior must map to card regions.
- Runtime and SSG markup must use the same card shell for the same page type.
- Dark mode, high-contrast mode, and print styles should target the canonical
  variants first, with legacy aliases only for compatibility.

## Kindle browser baseline

The e-ink Kindle browser is a supported legacy target. The page must stay readable and usable
there, without animation and without ads. This section records what the repository and issue #203
establish; nothing here is a measured engine version.

### Engine and user agents

- No browser engine version has been identified or verified on a device (issue #203 lists this as
  open). Do not assume a Chromium or WebKit version for Kindle. The only version signals in the
  repository are the user agent samples below.
- `isKindleBrowser()` in `web/src/utils/legacy-display.ts` matches `/Kindle(\/| Build\/)/i`:
  - `Kindle/` is the older e-ink Kindle browser, whose user agent ends in `Kindle/3.0+`.
  - `Kindle Build/` is the newer Silk-based e-ink Kindle such as the Scribe, with a user agent like
    `Android 9; Kindle Build/1.0 ... Silk/80`.
- Colour Fire tablets (`KF<model> Build/` with `Silk`) are deliberately not matched, so they keep
  ads, analytics and the full header.
- The `@vitejs/plugin-legacy` build targets in `web/vite.config.ts` (`defaults`, `chrome >= 49`,
  `safari >= 10`, `android >= 5`) only decide how much the legacy bundle is transpiled. They are not
  the Kindle baseline and say nothing about the Kindle engine.

### Old-engine regression check

`npm run lint` (`lint:css`) runs `plugin/no-unsupported-browser-features` (`stylelint-no-unsupported-browser-features`,
config in `web/.stylelintrc.json`) as an error, against the target `chrome 80`. That target is a conservative lint
target, not a measured Kindle engine: it is the newest version signal above (`Silk/80` on the Scribe), it makes flex
`gap` (Chrome 84) fail, and it says nothing about the older `Kindle/3.0` browser. The check is not device
verification; the device item in `TODO.md` stays open. The browser list lives in the rule options on purpose: a
default `browserslist` would also steer other tools.

- Fix a flagged rule with a fallback (for flex rows, margins), or disable the one rule with
  `/* stylelint-disable-next-line plugin/no-unsupported-browser-features -- <feature>: <reason> */` above it. Never
  disable the whole file.
- Existing flex `gap` rules (90, one of them inside a `:has()` rule) and `:has()` / `:dir()` / `:where()` / `display: contents` rules (29) carry such a comment. The flex gap ones are
  unfixed debt (`TODO.md`, "Flex gap fallbacks"); new flex `gap` fails lint.
- Features ignored for the whole check, because they only enhance: `prefers-color-scheme`, `prefers-reduced-motion`,
  `css-focus-visible`, `css-appearance`, `css-masks`, `css-clip-path`, `css-sticky`, `css-hyphens`,
  `css-container-query-units`, `multicolumn`, `css-overflow`, `text-decoration`, and `css-logical-props` (partial
  support only). `ignorePartialSupport` is off, so `:is()`, `:where()` and `display: contents` are checked.
- Ignored for another reason: `css-media-range-syntax` (`stylelint-config-standard` requires range notation, so
  `(width <= 600px)` cannot become `max-width`; the build keeps it, so an engine without range queries drops the
  query; unverified on a device) and `css-not-sel-list` (the plugin flags `:not([attr="x"])` wrongly, and the
  standard config forbids chained `:not()`; selector lists in `:not()` in `theme.css` and `print.css` are
  Chrome 88+ and also unchecked).

### Unsupported or unreliable features

- Flex `gap` is ignored (issue #203). Spacing that depends only on `gap` disappears and adjacent
  words, pills and buttons collide.
- Range media queries such as `(width > 600px)` are not safe: per the comment in
  `web/styles/partials/layout.css`, the build turns a `width >` range into `not (max-width)`, which
  old Kindle browsers drop. That rewrite was not re-verified here.
- Modern JavaScript syntax and built-ins are not available natively; the transpiled legacy bundle
  and core-js polyfills cover them.
- Several DOM methods are missing (`replaceChildren`, `append`, `replaceWith`, `after`,
  `toggleAttribute`); `web/src/utils/legacy-polyfills.ts` installs fallbacks before anything renders.
- `AbortSignal.timeout` is missing; request code must use `createTimeoutSignal()` from
  `web/src/utils/timeout-signal.ts` instead of calling it directly.
- Not verified: issue #203 flags `color-mix()`, `:is()`, `:where()`, `:has()`, `@layer`,
  `@container`, `inset`, `aspect-ratio` and CSS nesting as possibly unsupported. `color-mix()` is
  still used outside the proof-point pills, for example in `web/styles/partials/calculator.css`.
  Treat these as unsupported until checked on a device.
- Opaque cross-origin "Script error." events occurred on Kindle and are ignored by the error
  banner.

### How the code handles it

- `applyLegacyDisplayClass()` adds `legacy-display` to `<html>` at startup in `web/src/main.ts`.
  CSS keyed on `.legacy-display` stops the "M" badge animation and its shadow, makes the header
  static instead of sticky, hides the header download, language and theme buttons, and keeps a short search
  box (`web/styles/partials/layout.css`, `theme.css`).
- Layout uses explicit margins instead of flex `gap` (for example `.not-found-actions`, the header
  search button and headings), so spacing holds where `gap` is ignored (#203).
- Google ads and Google analytics are not loaded on Kindle (`shouldLoadThirdParty()` in
  `web/src/utils/third-party.ts`) and the footer ad shell is hidden (`web/src/components/footer.ts`).
  The Novus by Pendo agent is not guarded by `isKindleBrowser()`, so it still loads on Kindle.
- The static header includes primary navigation links so it works without JavaScript, and the
  prerendered Law of the Day is a real law. If the first render throws, the router restores the
  prerendered page and reports the error to Sentry.
- The service worker does not precache the legacy bundles.

### Rules for new UI

- Do not rely on flex `gap` alone for spacing that must hold on Kindle; add margins or whitespace.
- Do not use range media queries inside `.legacy-display` rules.
- Do not add a new DOM method or modern CSS feature to a core layout without a fallback.
- An automated old-engine regression check does not exist yet; it is tracked in `TODO.md`.

## Performance targets

Product-facing Web Vitals goals for the public PWA (home and browse):

- **Largest Contentful Paint (LCP):** at or below **2500 ms** (Lighthouse "good"
  threshold). Treat regressions above this as user-visible performance debt even
  when CI passes.
- **Cumulative Layout Shift (CLS):** at or below **0.1**.

Continuous integration runs Lighthouse against production-like preview servers on
GitHub-hosted runners. CI uses the median of three runs per URL and allows up to
**3000 ms LCP** to absorb runner variance; see `lighthouserc.json` at the
repository root. The stricter **2500 ms** target above remains the design
contract for the shipped experience.

## Do's and Don'ts

- Do keep type doing the heavy lifting. Chrome should be quiet.
- Do use Work Sans through `--font-sans` and monospace text through
  `--font-mono`.
- Do use semantic color tokens (`success-*`, `error-*`, etc.) - never
  raw hex in components.
- Do use a real icon library: 24 px by default and 20 px inside buttons.
- Do keep every interactive target at least 44 by 44 px.
- Do keep contrast at WCAG AA or better. The token values already pass;
  reach for them, not "close enough" shades.
- Don't introduce Material Design 3 components or styles. Stitch will
  default to MD3; steer it with this DESIGN.md and discard MD3-specific
  output.
- Don't ship emojis in UI copy - ESLint and markdownlint both reject
  them repo-wide.
- Don't use React, ReactDOM, JSX, TSX, Babel-in-browser, or React tooling.
  Web UI is semantic HTML rendered by vanilla TypeScript DOM helpers.
- Don't use inline CSS: no `style` attributes, `<style>` elements,
  JavaScript `.style` mutations, CSS-in-JS, injected stylesheets, or inline
  custom properties. Put all CSS in external partials and express runtime
  state with semantic elements, attributes, and predefined classes.
- Don't leave raw third-party brand colors in platform code. Add or use
  a `brand-social-*` token so web, iOS, and Android stay aligned.
- Don't edit the YAML front matter by hand. It is regenerated from
  `variables.css` by `npm run design:sync` from the repo root.

## Workflow

This DESIGN.md is the single source of truth for agents (Cursor,
Claude, Stitch, Figma). The authoritative values live in
`web/styles/partials/variables.css`. The sync script
`shared/design-tokens/sync-design-tokens.ts` parses that file and regenerates
the YAML front matter above; it does not touch this Markdown body.

- **Change a concrete token value:** edit `variables.css`, then run
  `npm run design:sync`. CI enforces no drift via
  `npm run design:check` in `ci:web`.
- **Change a typography level or component assignment:** edit the semantic
  contract in `sync-design-tokens.ts` and re-run `design:sync`.
- **Change a radius, font-family, or component metric value:** edit its CSS
  variable; the sync and native exporters parse it directly.
- **Generate iOS tokens:** run `npm run design:export:ios` from the repository
  root. From `ios/`, `generate-xcode-project.sh` targets that root script with
  `npm --prefix ..`; do not target the `web` workspace.
- **Use Stitch for ideation:** seed Stitch with this file. Keep
  generated mockups in `web/.stitch/` (gitignored). Do not ship
  Stitch-generated HTML/CSS; translate mockups by hand into the
  vanilla-TS components under `web/src/components/`.
- **Validate:** `npm run design:check` runs
  `design:sync --check` for drift and the repository-native DESIGN.md linter
  for structural correctness, WCAG contrast, and cross-platform exporter
  wiring.

## Unavoidable Platform Exceptions

These are the only approved non-token design values. Anything else must
use an existing token or add a new token/component contract before it
ships.

- **PWA browser chrome metadata**
  - Used in: `web/index.html` `meta[name="theme-color"]`.
  - Value pattern: literal light/dark hex values.
  - Why unavoidable: browser UI metadata cannot read CSS custom
    properties reliably across install surfaces.
  - Status: permanent platform exception; keep values synchronized with
    `bg` and `dark-bg-primary`.
  - Coverage: `web/tests/design-token-leftovers.test.ts` verifies the
    critical CSS tokens that sit beside this metadata.
- **Print-only black and white**
  - Used in: `web/styles/partials/print.css`.
  - Value pattern: print media black/white foregrounds and backgrounds.
  - Why unavoidable: hardcopy output needs predictable ink behavior
    independent of the interactive theme palette.
  - Status: permanent print exception.
  - Coverage: stylelint plus this documented exception.
- **High-contrast forced outlines**
  - Used in: `web/styles/partials/theme.css` high-contrast media and
    `[data-contrast="more"]` overrides.
  - Value pattern: raw maximum-contrast black/white outlines.
  - Why unavoidable: WCAG non-text contrast affordances must remain
    legible even if brand tokens shift.
  - Status: permanent accessibility exception.
  - Coverage: design lint and accessibility-oriented CSS tests.
- **Runtime alpha and vector internals**
  - Used in: shadows, overlays, `color-mix()` surfaces, data-URI select
    arrows, and vector path fills inside platform assets.
  - Value pattern: alpha channels or asset-internal fill values derived
    at render time.
  - Why unavoidable: DESIGN.md YAML accepts literal hex tokens, while
    these values are compositing instructions or embedded asset data.
  - Status: allowed only when the base color is tokenized or the value
    is isolated inside an asset.
  - Coverage: design-token leftover tests block stale app-facing colors
    from returning outside token definitions.

### First dogfood: install-prompt (2026-04-24)

First redesign driven by Stitch, on the PWA install prompt
(`web/src/components/install-prompt.ts`). Roughly one hour from prep to
open PR. Six mockups generated (generic and iOS, light and dark, two
iterations for the generic variant).

What Stitch got right: the action hierarchy. The shipping component
laid out Install / Not now / Never show again as three equal
rectangles in a row. Stitch promoted Install to a full-width primary,
demoted Not now to secondary, and rendered Never show again as a
text-only tertiary on the same row. That change alone is the entire
visual argument for keeping Stitch in the workflow. Microcopy also
improved: "Preserve the documentation of inevitable failure for
offline consultation." and "Add this archive to your home screen for
immediate reference." are on-brand in a way the shipping copy was not.
The tinted rounded icon plate was a small, cheap win.

What Stitch got wrong: almost everything below the pixel layer. Every
mockup came back as Tailwind plus Material Design 3 token names
(`surface`, `on-surface`, `primary-container`, `surface-tint`),
Material Symbols Outlined font icons (`book_4`, `ios_share`), a second
Google Fonts link, and a flattened `primary: #000000` in dark mode
that would have failed WCAG contrast. None of that shipped.
DESIGN.md's token palette was in the context but Stitch did not
consume it; it treated the file as style guidance and re-derived an
MD3 theme underneath. Translation was entirely hand-work: decision.md
first, then CSS, then markup, then a small `box-shadow: none` override
for the new tertiary to defeat theme.css's inset-shadow-as-border on
`button` in dark mode.

Test contract held. No class rename, no DOM restructure that broke a
selector, no a11y attribute lost. All 76 `install-prompt.test.ts`
tests and all 2624 web tests passed without a single edit to the test
file. design:check stayed at 0 errors, 0 warnings.

Verdict: use Stitch again, but only as an ideation partner. It is
good at hierarchy and on-brand microcopy and bad at respecting tokens
that are not in its default MD3 library. Keep mockups in
`web/.stitch/` (gitignored). Never paste Stitch HTML/CSS. Budget the
translation time; it is the real cost.
