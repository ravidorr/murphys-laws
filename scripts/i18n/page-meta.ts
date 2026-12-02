import { CRANES_LAW_PAGE, ORIGIN_STORY_SNIPPET, SODS_LAW_VS_MURPHYS_SNIPPET } from '../../web/src/utils/constants.ts';

/**
 * The English page title and meta description of every page in `shared/content`, as `CONTENT_PAGES` in
 * `web/scripts/ssg.ts` defines them (the three snippets come from the same constants ssg.ts reads). Once the
 * plumbing PR moves them into the page front matter, read them from there instead. `page-meta.test.ts` fails when
 * this list and `ssg.ts` drift apart.
 */
export interface PageMeta {
  slug: string;
  file: string;
  title: string;
  description: string;
}

export const PAGE_META: readonly PageMeta[] = [
  { slug: 'about', file: 'about.md', title: "About Murphy's Law Archive", description: "Learn about Murphy's Law Archive - preserving and celebrating the world's favorite truism about inevitable mishaps since the late 1990s." },
  { slug: 'privacy', file: 'privacy.md', title: 'Privacy Policy', description: "Privacy Policy for Murphy's Law Archive - what information we collect, how we use it, and how we protect your trust." },
  { slug: 'terms', file: 'terms.md', title: 'Terms of Service', description: "Terms of Service for Murphy's Law Archive - usage guidelines and legal agreements for our community." },
  { slug: 'origin-story', file: 'origin-story.md', title: ORIGIN_STORY_SNIPPET.title, description: ORIGIN_STORY_SNIPPET.description },
  { slug: 'contact', file: 'contact.md', title: "Contact Murphy's Law Archive", description: "Get in touch with Murphy's Law Archive - share a law, report an issue, or just say hello." },
  { slug: 'examples', file: 'examples.md', title: "Murphy's Law Examples", description: "Real-life Murphy's Law examples from tech, work and travel: proof that anything that can go wrong, will go wrong." },
  { slug: 'why-murphys-law-feels-true', file: 'why-murphys-law-feels-true.md', title: 'Why the Universe Hates Your Toast (And Other Lies We Tell Ourselves)', description: "Why Murphy's Law feels true: negativity bias, the availability heuristic, and confirmation bias. Design for the inevitable instead of taking the universe's pranks personally." },
  { slug: 'murphys-law-project-management', file: 'murphys-law-project-management.md', title: 'Project Management vs. The Universe: A Survival Guide', description: "Plan for failure, tame scope creep, and assume you are being misunderstood. A survival guide to applying Murphy's Law in project management." },
  { slug: 'developers', file: 'developers.md', title: 'Developers', description: "REST API, MCP server, TypeScript SDK, CLI, and machine-readable feeds for Murphy's Law Archive." },
  { slug: 'best-murphys-laws', file: 'best-murphys-laws.md', title: "Best Murphy's Laws", description: "A curated starting point for the best Murphy's Laws." },
  { slug: 'funniest-murphys-laws', file: 'funniest-murphys-laws.md', title: "Funniest Murphy's Laws", description: "Funny Murphy's Laws that capture familiar failures." },
  { slug: 'murphys-laws-about-work', file: 'murphys-laws-about-work.md', title: "Murphy's Laws About Work", description: "Murphy's Laws for work, offices, meetings, and projects." },
  { slug: 'murphys-laws-about-technology', file: 'murphys-laws-about-technology.md', title: "Murphy's Laws About Technology", description: "Murphy's Laws about technology, software, and systems." },
  { slug: 'murphys-law-vs-sods-law', file: 'murphys-law-vs-sods-law.md', title: SODS_LAW_VS_MURPHYS_SNIPPET.title, description: SODS_LAW_VS_MURPHYS_SNIPPET.description },
  { slug: 'cranes-law', file: 'cranes-law.md', title: CRANES_LAW_PAGE.title, description: CRANES_LAW_PAGE.description },
  { slug: 'examples/work', file: 'examples-work.md', title: "Murphy's Law Work Examples", description: "Workplace Murphy's Law examples with linked laws and practical risk-reduction notes." },
  { slug: 'examples/travel', file: 'examples-travel.md', title: "Murphy's Law Travel Examples", description: "Travel Murphy's Law examples with linked laws and practical risk-reduction notes." },
  { slug: 'examples/tech', file: 'examples-tech.md', title: "Murphy's Law Technology Examples", description: "Technology Murphy's Law examples with linked laws and practical risk-reduction notes." },
  { slug: 'examples/everyday-life', file: 'examples-everyday-life.md', title: "Everyday Murphy's Law Examples", description: "Everyday Murphy's Law examples with linked laws and practical risk-reduction notes." },
];
