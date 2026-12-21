# Sources

All sources were accessed on 13 November 2026. Apple's HIG pages carry their own change logs, so check the dates there before relying on a value. Apple material is paraphrased in this repository and remains © Apple Inc.

## Apple

| ID | Source | Notes |
|---|---|---|
| S1 | Apple. *Human Interface Guidelines: Design principles.* https://developer.apple.com/design/human-interface-guidelines/design-principles | Reintroduced 8 June 2026. The eight principles. |
| S2 | Apple. *Principles of great design*, WWDC26 session 250. https://developer.apple.com/videos/play/wwdc2026/250/ | Session walking through the eight principles with examples. |
| S3 | Apple. *Human Interface Guidelines: Layout.* https://developer.apple.com/design/human-interface-guidelines/layout | Safe areas, margins, 44 × 44 pt, screen sizes, tvOS and watchOS specifics. |
| S4 | Apple. *Human Interface Guidelines: Typography.* https://developer.apple.com/design/human-interface-guidelines/typography | Default and minimum sizes, Dynamic Type tables, tracking tables. |
| S5 | Apple. *Human Interface Guidelines: Color.* https://developer.apple.com/design/human-interface-guidelines/color | Updated 16 December 2025 for Liquid Glass. |
| S6 | Apple. *Human Interface Guidelines: Accessibility.* https://developer.apple.com/design/human-interface-guidelines/accessibility | Contrast table, control sizes, padding, Reduce Motion practices. |
| S7 | Apple. *Human Interface Guidelines: Motion.* https://developer.apple.com/design/human-interface-guidelines/motion | Updated 9 September 2025. |
| S8 | Apple. *Human Interface Guidelines: Materials.* https://developer.apple.com/design/human-interface-guidelines/materials | Liquid Glass regular and clear variants; 35% dimming. |
| S9 | Apple. *Human Interface Guidelines: Writing.* https://developer.apple.com/design/human-interface-guidelines/writing | Updated 16 December 2025. |
| S10 | Apple. *Liquid Glass* (Technology Overviews). https://developer.apple.com/documentation/technologyoverviews/liquid-glass | Hierarchy, harmony, consistency. Also the WWDC26 keynote note on uniform macOS window radii, reported by Six Colors: https://sixcolors.com/post/2026/06/wwdc-2026-no-tahoe-yes-golden-gate/ |
| S11 | Apple. *Animate with springs*, WWDC23 session 10158. https://developer.apple.com/videos/play/wwdc2023/10158/ | Duration-and-bounce spring model. |
| S12 | Apple (M. Stern). *Essential Design Principles*, WWDC17 session 802. https://developer.apple.com/videos/play/wwdc2017/802/ | Wayfinding, feedback, visibility, consistency, mental model, proximity, grouping, mapping, affordance, progressive disclosure, 80/20, symmetry. |
| S24 | Apple. *Craft clear names for features and labels in your app*, WWDC26 session 290. https://developer.apple.com/videos/play/wwdc2026/290 | Naming criteria. |
| S34 | Apple. *Human Interface Guidelines: Icons.* https://developer.apple.com/design/human-interface-guidelines/icons | Accessed 17 December 2026 and read in full. Optical centring of asymmetric icons: "can look unbalanced when you center them geometrically instead of optically". |
| S40 | Apple. *Human Interface Guidelines: Progress indicators.* https://developer.apple.com/design/human-interface-guidelines/progress-indicators | Accessed 17 December 2026 and read in full. Determinate where possible; report advancement accurately ("Showing 90 percent completion in five seconds and the last 10 percent in 5 minutes … can even feel deceptive"). |
| S43 | Apple. *Human Interface Guidelines: Loading.* https://developer.apple.com/design/human-interface-guidelines/loading | Accessed 17 December 2026 and read in full. Show something as soon as possible; determinate when the duration is known. |
| S46 | Apple. *Human Interface Guidelines: Images.* https://developer.apple.com/design/human-interface-guidelines/images | Accessed 17 December 2026 and read in full. High-resolution displays "demand images with more pixels"; provide high-resolution assets for every bitmap. |

## Standards

| ID | Source | Notes |
|---|---|---|
| S13 | W3C. *Web Content Accessibility Guidelines (WCAG) 2.2.* https://www.w3.org/TR/WCAG/ | SC 1.4.3, 1.4.11, 1.4.12, 2.3.1, 2.4.7, 2.4.11, 2.5.5, 2.5.8. |
| S14 | W3C. *Understanding SC 2.5.8: Target Size (Minimum).* https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html | 24 × 24 CSS px and its exceptions. |
| S15 | W3C. *Understanding SC 1.4.12: Text Spacing.* https://www.w3.org/WAI/WCAG22/Understanding/text-spacing | 1.5 / 2 / 0.12 / 0.16 user overrides. |
| S31 | W3C. *Understanding SC 2.4.6: Headings and Labels.* https://www.w3.org/WAI/WCAG22/Understanding/headings-and-labels.html | Accessed 17 December 2026 and read in full. "Headings and labels describe topic or purpose"; labels present "must be accurate and sufficiently clear or descriptive". |
| S32 | W3C. *Technique F84: using a non-specific link such as "click here" or "more".* https://www.w3.org/WAI/WCAG22/Techniques/failures/F84 | Accessed 17 December 2026 and read in full. A failure of SC 2.4.9 (AAA). SC 2.4.4 (AA) can pass such a link in context, so Itten reports it as information. |
| S33 | W3C. *Understanding SC 2.4.7: Focus Visible.* https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html | Accessed 17 December 2026 and read in full. A focus indicator is "pixels that are changed to visually indicate" focus; a text field's caret is an example; failure F78 is an outline styled away. |
| S48 | W3C. *Understanding SC 2.4.13: Focus Appearance.* https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html | Accessed 17 December 2026 and read in full. The indicator's area is at least a 2 CSS px perimeter of the unfocused component (4w + 4h for a rectangle, 4w + 4h − (16 − 4π)r rounded), at "a contrast ratio of at least 3:1 between the same pixels in the focused and unfocused states"; antialiased pixels can be ignored; the browser's unmodified indicator is excepted. Level AAA. |
| S47 | MDN. *Using responsive images in HTML.* https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Responsive_images | Accessed 17 December 2026 and read in full. "a small raster image starts to look grainy when displayed larger than its original size". |

## Research and practice

| ID | Source | Notes |
|---|---|---|
| S16 | A. Somers (Myndex). *APCA: Why APCA* and the Bronze Simple Mode levels. https://www.github.com/Myndex/SAPC-APCA/blob/master/documentation/WhyAPCA.md | Perceptual contrast. Not yet normative. |
| S17 | M. Butterick. *Practical Typography: Summary of key rules.* https://practicaltypography.com/summary-of-key-rules.html | Measure, leading, all-caps tracking, typographic characters. |
| S18 | J. Nielsen. *Response Times: The 3 Important Limits.* Nielsen Norman Group (1993, updated 2014). https://www.nngroup.com/articles/response-times-3-important-limits/ | 0.1 / 1 / 10 s, following R. B. Miller (1968). |
| S19 | J. Yablonski. *Laws of UX*, 2nd ed. O'Reilly, 2024. Also W. J. Doherty & A. J. Thadani, "The Economic Value of Rapid Response Time", IBM, 1982. | Fitts, Hick, Jakob, proximity, Doherty threshold. |
| S20 | Google. *Material Design: Spacing methods* and target sizes. https://material.io/design/layout/spacing-methods.html | 8 dp / 4 dp grids; 48 dp targets. |
| S21 | P. Hebert. *The Math Behind Nesting Rounded Corners.* Cloud Four. https://cloudfour.com/thinks/the-math-behind-nesting-rounded-corners/ ; Apple, SwiftUI `concentricCornerRadii`. https://developer.apple.com/documentation/swiftui/geometryproxy/concentriccornerradii | Concentric radii. |
| S25 | Google. Android Developers, the Compose guide to window size classes. https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes | Accessed 15 December 2026; the page shows no date. Its table: compact width is "width < 600dp", "99.96% of phones in portrait"; medium 600 to 840 dp; expanded 840 to 1200 dp. The classes map to Material Design's compact, medium and expanded breakpoints. Itten loads a width under 600 px as a phone. |
| S26 | Wikipedia. *Wikipedia:Signs of AI writing.* https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing | Accessed 17 December 2026 and read in full. (revision 1391963909). Descriptive, "not prescriptive": Itten takes from it only text that is unfinished or meant for someone else (template blanks, chatbot replies, Markdown shown as text), never its signs of style. |
| S27 | GOV.UK. *A to Z style guide.* https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/style-guides/a-to-z-style-guide/ | Accessed 17 December 2026 and read in full. Words to avoid ("Plain English is mandatory"), metaphors ("lead to slower comprehension"), and block capitals ("quite hard to read"). Words it allows in some senses are left out. |
| S28 | GOV.UK. *Write effective links.* https://guidance.publishing.service.gov.uk/writing-to-gov-uk-standards/writing-guidelines/add-links/ | Accessed 17 December 2026 and read in full. "avoid generic text like 'click here' or 'more'". |
| S29 | M. Butterick. *Practical Typography: All caps.* https://practicaltypography.com/all-caps.html | Accessed 17 December 2026 and read in full. Capitals are "harder to read"; "Fine for less than one line". |
| S30 | Government Digital Service. *Prototyping tips*, Design in government blog, 19 March 2015. https://designnotes.blog.gov.uk/2015/03/19/prototyping-tips/ | Accessed 17 December 2026 and read in full. "Don't use Lorem Ipsum or funny/lazy names for things in prototypes that will be user facing." About prototypes; the one source found for lorem ipsum. |
| S35 | Google. *Material Design (2): Understanding typography.* https://m2.material.io/design/typography/understanding-typography.html | Accessed 17 December 2026 and read in full. Round and pointed capitals are drawn with a slight overshoot to look the same size. |
| S36 | Google. *Material Design 3: Typography, applying type.* https://m3.material.io/styles/typography/applying-type | Accessed 17 December 2026 and read in full. Tabular figures in tables and changing values, "to prevent layout shifting". |
| S37 | M. Butterick. *Practical Typography: Alternate figures.* https://practicaltypography.com/alternate-figures.html | Accessed 17 December 2026 and read in full. Tabular figures for columns; proportional figures in body text. |
| S38 | Google. *Material Design (2): Elevation*, and *Light and shadows*. https://m2.material.io/design/environment/elevation.html ; https://m2.material.io/design/environment/light-shadows.html ; Material Design 3, *Applying elevation*: https://m3.material.io/styles/elevation/applying-elevation | Accessed 17 December 2026 and read in full. Shadow size and softness express distance; "they must be used consistently"; "a handful of levels". |
| S39 | Google. *Material Design (2): Speed.* https://m2.material.io/design/motion/speed.html | Accessed 17 December 2026 and read in full. Durations scale with the area a transition covers. |
| S41 | K. Tankala. *Skeleton Screens 101.* Nielsen Norman Group, 2023. https://www.nngroup.com/articles/skeleton-screens/ | Accessed 17 December 2026 and read in full. Skeletons for full-page loads; spinners for a single module. |
| S42 | K. Kaplan. *Designing Empty States in Complex Applications.* Nielsen Norman Group, 2021. https://www.nngroup.com/articles/empty-state-interface-design/ ; Google, *Material Design (2): Empty states*: https://m2.material.io/design/communication/empty-states.html | Accessed 17 December 2026 and read in full. Empty states, including no results and first use, are designed, "not an afterthought". |
| S44 | Google. *Material Design (2): Offline states.* https://m2.material.io/design/communication/offline-states.html | Accessed 17 December 2026 and read in full. Say whether the app is offline, and what still works. |
| S45 | Google. *Material Design (2): States.* https://m2.material.io/design/interaction/states.html | Accessed 17 December 2026 and read in full. Error and disabled states. |

## Related repositories

| ID | Source | Notes |
|---|---|---|
| S22 | ehmo. *platform-design-skills.* https://github.com/ehmo/platform-design-skills | Agent-oriented rules from the HIG, Material Design 3 and WCAG 2.2. |
