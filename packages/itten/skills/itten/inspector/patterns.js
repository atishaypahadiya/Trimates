// The text patterns content.js matches, each with the rule and the source it
// rests on (reference/SOURCES.md; each source was read in full before it was
// cited). A pattern is here only if its source says to avoid it, not as a
// matter of preference, and does not itself carve out common uses of it.
// Patterns a source offers only as signs, or as one style among others, are
// left out: "AI vocabulary", negative parallelisms, em dashes, puffery,
// clichés, weasel words, dummy names. A project adds its own to the system
// file's voice list.
//
// re: a regular expression (case-insensitive unless flags say otherwise),
// tried on each sentence; whole: a selector, and then the pattern is tried on
// each such element's whole text instead; caps: text set in capitals across
// more than one line.

// placeholder-text: warnings (WRT-12).
export const PLACEHOLDERS = [
  { id: 'lorem-ipsum', re: String.raw`\blorem ipsum\b|\bdolor sit amet\b|\bconsectetur adipiscing\b`, what: 'Lorem ipsum',
    why: 'Placeholder text, never the page\'s own words (WRT-12; S30).' },
  { id: 'unfilled-template', re: String.raw`\[(?:[Yy]our|[Ii]nsert|[Aa]dd|[Ee]nter) [^\]\n]{1,40}\]|\bINSERT_[A-Z0-9_]+\b|\b20\d\d-(?:XX|xx)-(?:XX|xx)\b`, flags: 'u', what: 'An unfilled template blank',
    why: 'A blank left for words that were never filled in (WRT-12; S26).' },
  { id: 'type-as-label', whole: 'button, [role="button"], input[type="button"], input[type="submit"]', re: String.raw`^button$`, what: 'A button labelled "Button"',
    why: 'A label must describe its purpose; the name of the element describes none (WRT-12; WCAG 2.4.6, S31).' },
  { id: 'type-as-link', whole: 'a[href], [role="link"]', re: String.raw`^link$`, what: 'A link labelled "Link"',
    why: 'A label must describe its purpose; the name of the element describes none (WRT-12; WCAG 2.4.6, S31).' },
  { id: 'type-as-heading', whole: 'h1, h2, h3, h4, h5, h6, [role="heading"]', re: String.raw`^(heading|subheading|title|subtitle)$`, what: 'A heading that says "Heading" or "Title"',
    why: 'A heading must describe its topic; the name of the element describes none (WRT-12; WCAG 2.4.6, S31).' },
];

// writing-pattern: information (a project's voice list gives warnings).
export const WRITING = [
  { id: 'chatbot-reply', re: String.raw`\bas an AI language model\b|\bas a large language model\b|\bas of my last (?:knowledge|training) (?:update|cutoff)\b|\bI hope this helps\b|contentReference\[oaicite`, what: 'A chatbot\'s reply left in the page',
    why: 'Words written to the person who asked, not to the reader (WRT-14; S26).' },
  { id: 'markdown-left', re: String.raw`\*\*[^*\n]{1,80}\*\*|^#{1,6} \S|\x60\x60\x60`, flags: 'mu', what: 'Markdown shown as text',
    why: 'Markup the page shows instead of applying (WRT-14; S26).' },
  { id: 'generic-link', whole: 'a[href], [role="link"]', re: String.raw`^(?:click here|more|read more)[.!]?$`, what: 'A link whose text names no destination',
    why: 'Links read out of context say nothing (WRT-03; WCAG F84, S32; S28).' },
  { id: 'formal-words', re: String.raw`\b(?:facilitat(?:e|es|ed|ing)|utili[sz](?:e|es|ed|ing)|liais(?:e|es|ed|ing)|empower(?:s|ed|ing)?|streamlin(?:e|es|ed|ing)|overarching|(?:dis)?incentivi[sz](?:e|es|ed|ing))\b`, what: 'A word plain English replaces',
    why: 'GOV.UK lists it among the words to avoid: it confuses readers (WRT-02; S27).' },
  { id: 'metaphor', re: String.raw`\b(?:going forward|moving forward|in order to|one-stop shop|ring[- ]fenc(?:e|ed|ing))\b`, what: 'A metaphor or filler phrase',
    why: 'It does not say what it means, or adds nothing (WRT-02; S27).' },
  { id: 'block-capitals', caps: true, what: 'Text in capitals across more than one line',
    why: 'Capitals are hard to read beyond a short label (WRT-13; S27, S29).' },
];
