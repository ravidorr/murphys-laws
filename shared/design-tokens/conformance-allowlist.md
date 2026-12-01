# Design conformance allowlist

The conformance gate intentionally excludes only these narrow sources:

- `web/styles/partials/variables.css`: authoritative token definitions.
- `web/styles/partials/print.css`: print-only color, type, and pagination behavior.
- `android/**/SocialIcons.kt`: third-party vector path geometry.
- Generated `Tokens.swift`, `Tokens.kt`, `math-formula.css`, asset catalogs,
  and Android resource values: authoritative exporter output, not hand-authored
  presentation.
- `DesignSystemComponents.swift`: the canonical SwiftUI component and
  presentation-token definitions consumed as `DS.*` throughout iOS.
- Native safe-area, system-navigation, and vector/asset geometry.
- Browser-generated PDF document geometry and pagination.
- `Constants.Performance` and equivalent non-visual timing or cache limits.
- `backend/scripts/render-daily-report.ts` and `backend/scripts/report-charts.ts`: multipart operational
  email HTML and its table-cell charts (inline `style` on table cells only; no external stylesheets).
- `shared/modules/email-layout.ts`: the subscription emails' shared layout (inline `style` and one
  `<style>` block for dark mode, because Gmail and Outlook ignore stylesheets). It is the only module with
  inline styles; the email templates build their content through its helpers. Its colors are generated from
  `web/styles/partials/variables.css` (`npm run design:export:email`), and `design:check` fails when they drift.
- `web/dist/assets/polyfills-legacy-*.js`: generated core-js output from the legacy (nomodule)
  build for older browsers such as the Kindle browser. It is skipped for the inline CSS scan only;
  the legacy entry chunk with application code is scanned in full.

No application source is allowlisted for React, JSX/TSX, inline CSS, stylesheet
injection, raw component sizing, or UI emoji.
