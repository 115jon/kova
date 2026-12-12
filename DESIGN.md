# Kova design system: Flint, second cut

Warm paper, borderless cream cards, white for the app itself. Flint ink and one teal. Archivo at normal width, weight 500, tight tracking. Everything you press is a pill; containers are 18px. Motion is quiet and plays once. Loading never spins.

Everything lives in `src/web/styles.css`. Use its classes and tokens; never raw hex, never a new one-off style for colour, type, radius or borders. Layout-only inline styles are fine. Where this file and `styles.css` disagree, `styles.css` wins and this file gets fixed.

- Stylesheet: `src/web/styles.css`. The `.home-*` rules in it are the round 1 landing and are being replaced; do not use them in new work.
- Motion hook: `src/web/lib/motion.ts` (`useReveal`, `Reveal`).
- Loading components: `src/web/components/ui/` (`Skeleton`, `ProgressBar`, `StepIndicator`, `RouteProgress`, `PendingButton`). Read each file for its props; the class and attribute contracts below are what the CSS needs.
- Reference study and screenshots: `design/reference/NOTES.md`.

## 1. Principles

1. **Three surfaces, by tone alone.** Paper is the page, cream is a card, white is the app. Cards have no border and no shadow.
2. **White means "this is the app".** Fields, modals, menus and `.tile` are white. A white `.tile` sits on a cream card or on the wash, never on bare paper.
3. **Everything you press is a pill.** Buttons, tabs, nav items, segmented controls, search fields, badges. Containers are 18px, floating dialogs 24px, fields and tiles 12px.
4. **Medium, never bold.** Headings and controls are weight 500. Hierarchy comes from size and from ink against grey. 600 is for large numerals only. 700 does not exist.
5. **Teal means identity or work in progress.** Sign in, approve, continue as; and the bar or dot that says Kova is working. Nowhere else.
6. **One colour moment.** `.wash` appears once, behind the landing showcase panel. No other gradient, glow, blur or glass anywhere.
7. **Show the product.** Imagery is live HTML mockups built from the dashboard's own classes, tagged "Example". No photos, illustrations, video or screenshots.
8. **Quiet motion, once.** Entrances play one time. Only things that mean "working" loop. Nothing rotates.

## 2. Colour

Semantic tokens only (`--color-*`). Both themes are defined; never hard-code a scheme. In the dark theme "white" is the lightest surface (`--color-paper` resolves to a lighter ink than the card), so the same rules hold.

### Surfaces: which one, when

| Token | Light value | Use for | Never for |
| --- | --- | --- | --- |
| `--color-bg` | `#fdfcf9` warm paper | Page ground: dashboard shell, sidebar, auth page, landing, footer | Cards, fields |
| `--color-surface` | `#f5f2ec` cream | Every `.card`, `.public-card`, `.notice-card`, `.skeleton-card`, the landing closing band | A card inside a card |
| `--color-paper` | `#ffffff` | `.input`, `.select`, `.tile`, `.modal-box`, `.menu`, `.palette`, the `.segmented` thumb, logo wells | Page ground; a resting block on bare paper |
| `--color-surface-raised` | ink at 6% | Ghost button, hover fill, selected tab and nav item, icon wells, `.tag`, `.badge-neutral`, `code`, `.code-block` | Large areas |
| `--color-surface-raised-strong` | ink at 10% | Hover of anything already raised | Resting fills |
| `--color-surface-inverse` + `--color-text-inverse` | ink / chalk | Letter-mark `.app-logo` | Buttons (use `.btn-primary`) |
| `--color-hero*` | ink in both themes | Terminal lines, code cards, the landing nav dock | Dashboard panels |

Nesting is at most three deep: paper, then card, then tile. Inside a tile, group with a hairline or a raised fill, not another surface.

### Lines, text, status

| Token | Use |
| --- | --- |
| `--color-border` | Hairlines inside a card: between rows, under `.panel-header`, above `.panel-footer` |
| `--color-border-strong` | Field borders only |
| `--color-border-float` | Border of floating surfaces (transparent on paper, hairline on ink) |
| `--color-text` / `-secondary` / `-tertiary` / `-placeholder` | Titles and values / body copy / labels and meta / placeholders |
| `--color-btn-primary-bg` + `-fg` | Ink button, switch "on", checkbox tick |
| `--color-success-*`, `--color-danger-*`, `--color-warning-*` | Status only. Text on a soft tint uses the matching `-on-soft` token |
| `--color-skeleton`, `--color-skeleton-sheen`, `--color-track` | Skeleton block, its band of light, a progress track |

### Teal

Tokens: `--color-accent` (fills, dots, bars), `--color-accent-solid` + `--color-on-accent` (the teal button), `--color-accent-text` (text), `--color-accent-soft` (tint), `--color-focus`.

**Allowed:**
- `.btn-accent`, once per view, for an identity action: Sign in, Approve, Continue as, Accept invitation.
- The focus ring, caret and text selection. The logo.
- `.badge-info` and `.alert-info` when the message is about the viewer's own identity: "This device", "You", "Signed in as".
- Work in progress: the route bar, the work bar, an indeterminate `.progress`, `.live-dot`, the current `.step` tile.
- Landing only: one `<em>` phrase in a `.text-display-xl` or `.text-display` heading, the `.wash`, and token highlights on ink code panels (`--color-hero-accent`).

**Not allowed:** links, active nav or tabs, icon wells, avatars, empty-state icons, labels, borders, hover states, generic "info" messages, charts, determinate progress fills (those are green: done), a second button on the same view.

If a view has no identity action and nothing in flight, it has no teal.

## 3. Type

Archivo variable (`--font-sans`) and IBM Plex Mono (`--font-mono`), both at normal width. Sentence case everywhere; no uppercase labels, no letter-spaced capitals. Body tracking is `-0.005em`; mono tracking is 0.

| Role | Class or element | Size | Weight | Tracking / leading | Colour |
| --- | --- | --- | --- | --- | --- |
| Display XL (landing h1) | `.text-display-xl` | `clamp(38px, …, 60px)` | 500 | -0.035em / 1.1 | ink; one `<em>` in teal |
| Display (landing h2) | `.text-display` | `clamp(28px, …, 36px)` | 500 | -0.035em / 1.2 | ink |
| Title (landing card h3) | `.text-title` | 24px | 500 | -0.025em / 1.2 | ink |
| Page title | `.page-title` | 28px | 500 | -0.035em / 1.15 | ink |
| h2: modal, auth card | `.text-h2`, `.modal-title` | 20px | 500 | -0.025em / 1.25 | ink |
| h3: panel, empty state | `.text-h3`, `.panel-title`, `.empty-state-title` | 16px | 500 | -0.015em / 1.35 | ink |
| Lead (landing) | `.text-lead` | 18px (16px under 640) | 500 | 1.4 | secondary |
| Body (landing cards) | `.text-body` | 16px | 500 | 1.5 | secondary |
| Page subtitle | `.page-subtitle` | 16px | 400 | 1.5, max 60ch | secondary |
| UI | body default, `.btn`, `.input`, table cells, `.kv-label` | 14px | 400; 500 for controls and labels | 1.45 | ink or secondary |
| Small | `.text-sm`, `.form-label` (500), `.form-hint`, `.progress-counter` | 13px | 400 or 500 | 1.4 | per role |
| Label | `.text-overline`, `th`, `.badge`, `.tag` | 12px | 500 | 0 / 1.2 | tertiary or status |
| Stat (dashboard) | `.stat-value` | 28px | 500, tabular | -0.025em / 1 | ink |
| Numeral (landing facts) | `.text-numeral` | `clamp(34px, …, 44px)` | 600, tabular | -0.025em / 1 | success green |
| Mono | `.text-mono`, `.mono-chip`, `.code-block`, `.input-mono` | 13px | 400 or 500 | 0 / 1.5 | ink |

- Headings get `text-wrap: balance` from the base rule; paragraphs get `pretty`. Do not add `<br>` to shape a heading.
- Mono is for things a person copies or compares: keys, ids, URLs, codes, event names, log timestamps. Never for labels or headings.
- Numbers in tables take `.tabular` or `.cell-num`. Keep running copy under 65ch.
- Emphasis inside copy is `.text-strong` (ink, 500). There is no bold.

## 4. Spacing

4px base, `--space-1` (4) to `--space-32` (128). Page inset is `--gutter`.

**App**
- Inside a control: 8 to 16px. Label to field: 6px (`.form-group`). Field to field: `--space-4`.
- Card padding `--space-6` (24px; 20px on phones). `.panel-header` is 56px tall; `.list-row` 64px min; `.kv-row` 48px min; table header 44px, rows 52px.
- Between cards on a page: `--space-6`. `.page-header` to content: `--space-8`. Content top padding: `--space-10`.
- Vertical rhythm with `.stack-sm` (8), `.stack` (16), `.stack-lg` (24); rows with `.row` and `.row-between`. Do not invent margins.

**Landing**
- Each section is `.section` (block padding `--section-y`: 48px on a phone, 112px at 1440).
- Four measures: `.wrap` 1024px, `.wrap-panel` 896px (hero, showcase panel, flow explorer), `.wrap-read` 672px (FAQ), `.wrap-head` 576px (headings and leads).
- Section head: `.tag`, 20px, `h2.text-display`, 16px, `p.text-lead`. Head to content: 40px on a phone, 48 to 56px on desktop.
- Card padding 28 to 40px (24px on a phone). Grid gap 24px (16 to 20px on a phone).
- More space above a heading than below it.

## 5. Radius and elevation

| Token | Value | Use |
| --- | --- | --- |
| `--radius-xs` | 6px | `.tag`, `code`, `kbd`, `.mono-chip`, `.step-tile` |
| `--radius-sm` | 8px | `.skeleton` blocks, small focus targets |
| `--radius-md` | 12px | `.input`, `.select`, `.tile`, `.menu-item`, `.alert`, `.code-block`, `.app-logo`, `.avatar-square` |
| `--radius-lg` | 18px | `.card`, `.tile-lg`, `.tile-panel`, `.menu`, `.palette`, `.skeleton-card` |
| `--radius-xl` | 24px | `.modal-box`, `.public-card`, `.notice-card`, the landing nav dock |
| `--radius-pill` | 999px | Everything you press, plus `.badge`, `.icon-tile`, `.avatar`, progress tracks, search fields |

| Shadow | Use |
| --- | --- |
| none | Every card. Cards are separated from paper by tone |
| `--shadow-card` | `.tile` and the `.segmented` thumb: a 1px ring, no blur |
| `--shadow-pop` | Floating surfaces: modal, menu, command palette |
| `--shadow-dock` | The landing nav dock |
| `--shadow-panel` | `.tile-panel` on the wash (tinted by the wash) |

A resting surface never has a visible border and never has a blurred shadow.

## 6. Components

**Buttons**: `.btn` plus one variant. 36px, pill, weight 500.
- `.btn-accent`: the identity action. One per view.
- `.btn-primary` (ink): the main non-identity action. Create application, Save changes, Add member.
- `.btn-secondary` (ghost pill, ink tint, no border): alternatives and Cancel.
- `.btn-subtle`: tertiary and icon buttons in toolbars and rows.
- `.btn-danger`: destructive; soft at rest, solid on hover.
- Sizes: `.btn-sm` (32px) in tables and panel headers; `.btn-lg` (48px) on landing and auth pages only; `.btn-icon` round; `.btn-block` full width.
- A trailing arrow icon takes `.btn-arrow` (it leans 2px on hover). Landing and auth only.
- Order: the main action is last (right) in a footer; one filled button per group.
- Async buttons use `PendingButton`; see section 12. Never `disabled` alone, never an icon that turns.

**Field**: `.form-group` > `.form-label` + `.input` or `.select` + `.form-hint` or `.form-error`. White, 40px, 12px radius, `--color-border-strong`. Errors set `aria-invalid="true"` and show `.form-error` with a 14px icon. `.input-mono` for keys and URLs. Search and toolbar fields are pills: `.input-pill`, or any `.input` inside `.input-icon`. Two columns with `.form-row`. `.switch` is ink when on.

**Card**: `.card` (padded), or `.card card-flush` holding `.panel-header` (`.panel-title` + actions), then `.list-row`s, `.kv-row`s or a `.data-table`, then an optional `.panel-footer`. Rows are divided by hairlines. `.card-link` for a clickable card (it lifts 2px). Never a card in a card.

**Tile**: `.tile` is the white piece of the app inside a card: a secret shown once, a device code, a snippet to copy, a preview, a landing mock. `.tile-lg` for 18px and 24px padding, `.tile-flush` to hold rows, `.tile-panel` only on the wash. Do not wrap ordinary rows or forms in a tile; they already sit on the card.

**Tag**: `.tag` is a small 6px label that is not a status: "Example", a version, a count, a landing section chip.

**Badge**: `.badge` plus a tone is a status pill: 24px, 12px/500, optional 14px leading icon, one or two words. `.badge-neutral` roles and types; `.badge-success` active, verified, delivered; `.badge-warning` pending, invited, expiring; `.badge-danger` revoked, banned, failed; `.badge-info` the viewer's own identity only.

**Dots**: `.dot` (6px) plus `.dot-success|danger|warning|accent` says where a value comes from, or leads a status line on a phone. `.live-dot` (8px, pinging) means something is waiting or streaming right now; see section 12.

**Icon well, avatar, logo**: `.icon-tile` is round and neutral; `.tone-success|danger|warning` only for status. `.avatar` is round; `.avatar-square` (12px) for organizations. `.app-logo` is the 12px letter mark or contained logo. Icons are 16px in controls, 14px in `.btn-sm` and badges.

**Table**: `.card card-flush` > `.table-scroll` > `table.data-table.is-stackable`. Header labels are 12px sentence case. First column `.cell-primary`; times `.cell-meta`; numbers `.cell-num`; row actions `.cell-actions` with `.btn btn-subtle btn-sm btn-icon`. Clickable rows get `tr.is-clickable` and `tabIndex={0}`. Under 640px rows stack; badges take `.cell-inline`; give ambiguous cells `data-label`.

**Tabs**: `.tabs` > `.tab[aria-selected]`. Pills; the selected tab takes the ink tint. No underline, no sliding indicator. `.segmented` > `.segmented-option[aria-pressed]` for 2 to 4 exclusive views inside a panel: a pill track with a white thumb.

**Menu**: `.popover-anchor` > trigger + `.menu.menu-below|menu-above|menu-end` > `.menu-label`, `.menu-item`, `.menu-separator`. White, 18px, 6px padding, items 12px.

**Modal**: the existing `Modal` component. White, 24px, `--shadow-pop`; a bottom sheet on phones. `.modal-title` states the action ("Revoke this session?"), `.modal-subtitle` the consequence, `.modal-footer` has Cancel (`.btn-secondary`) then the action. Use one only when the task needs protected focus; otherwise edit inline.

**Empty state**: `.empty-state` inside the flush card where the rows would be: `.empty-state-icon`, `.empty-state-title` (what is missing), `.empty-state-body` (what adding one does), one `.btn btn-primary`. No illustration.

**Alert**: `.alert` + `.alert-danger|success|warning|info`, a leading 16px icon, a soft tint. No border, no side stripe.

**Code**: inline `code` or `.mono-chip` on the ink tint; `.code-block` for multi-line; an ink panel (`--color-hero*`) for terminal lines and setup snippets on the landing page.

**Link**: `.link` is ink with a quiet underline. Never teal.

**Page header**: `.page-header` > `.page-header-main` (`.page-title`, optional `.page-subtitle`) + `.page-header-actions`. No eyebrow above the title.

## 7. Dashboard shell

`.dashboard-shell` > `.dashboard-sidebar` + `.dashboard-main` (`.dashboard-topbar`, `.dashboard-content` > `.dashboard-content-inner`).

- The sidebar is the same paper as the page with a right hairline. `.sidebar-brand` holds `<KovaLogo size={24} variant="full" />`.
- `.nav-item` is a 36px pill; active is the ink tint with ink text and icon. No teal, no weight change.
- `.sidebar-group-label` uses `.text-overline`.
- The topbar is one hairline with no fill: `.dashboard-search` (a pill), theme and account at the right. The work bar (`.progress.work-bar`) hangs on its bottom edge.
- `RouteProgress` mounts once in `routes/__root.tsx`, above everything.
- Content max-width is 1120px. One column.

## 8. List page pattern

1. `.page-header`: the title is the plural noun ("Applications"); the subtitle is one sentence saying what the thing is; the create action is `.btn btn-primary` in `.page-header-actions`.
2. Optional toolbar on bare paper, `--space-4` above the card: search in `.input-icon`, filters as `.select`, views as `.segmented`. No card around it.
3. One `.card card-flush` holding the `.data-table` or `.list-row`s. Empty is `.empty-state` in the same card. Loading is the skeleton in section 12.
4. Count or pagination in `.panel-footer`: `.text-sm text-tertiary` on the left, `.btn btn-secondary btn-sm` on the right.
5. New rows that arrive while the page is open (audit events, sessions) take `.row-enter` once.

Stats (`.stat-grid` of `.card stat-card`) appear on the overview page only, never above a list.

## 9. Detail page pattern

1. `.back-link` to the list, then `.page-header`: the title is the record's name with one status `.badge` beside it; the subtitle is its id in a `.mono-chip`; secondary and destructive actions in `.page-header-actions`.
2. `.tabs` when there are more than three sections.
3. One column of `.card card-flush` sections, `--space-6` apart, each a `.panel-header` plus `.kv-row`s (`.kv-label` left, `.kv-value` right, `.text-mono` for keys and URLs) or a form in `.panel-body`.
4. A value shown once (a new secret, a signing key) is a `.tile` inside the card with a `.code-block` and a "Copy" `.btn btn-secondary btn-sm`.
5. The danger zone is the last card: `.panel-title text-danger`, one sentence, `.btn btn-danger`.

A two-column split (`minmax(0, 2fr) minmax(0, 1fr)`) is allowed only when the right column is short metadata.

## 10. Auth card pattern

Every signed-out page (sign in, sign up, reset, approve, invitation, OAuth continue, error) uses one frame:

- `.app-auth-shell.is-kova` (paper) > `.app-auth-brand` (the lockup alone, top left, links home) + `main.app-auth-stage` (400px, centred).
- One card: the SDK card, or `.card public-card` for pages Kova draws itself. Cream, 24px radius, 28px padding, no border, no shadow, no logo inside.
- Order inside the card: `h1.text-h2` naming the action ("Approve this sign-in?"), one sentence of context, the facts as `.public-facts` > `.kv-row`s or a `.tile` holding the code, then the actions.
- Fields are white with a 12px radius. Provider buttons are ghost pills.
- The identity action is `.btn btn-accent btn-lg btn-block`. The alternative is `.btn btn-secondary btn-lg btn-block` or a `.link`. One teal button.
- A device or approval code is large mono inside a `.tile`, centred.
- Waiting on another device: `.live-dot` plus one sentence. A multi-step act (passkey registration, device approval) shows `StepIndicator`, never a spinner.
- Errors: `.app-auth-alert` (SDK pages) or `.alert alert-danger`, above the card content.
- Below the card: at most one `.app-auth-aside` line ("Wrong account? Sign out").
- An application's own hosted page keeps that application's colours and logo. Only the card shape is Kova's.
- Pages rendered by the worker and the SDK cannot import `styles.css`. They copy the values from sections 2 and 5 as literals (card `#f5f2ec`, page `#fdfcf9`, field `#ffffff`, card 24px, field 12px, buttons pill) and the keyframes from section 12 by the same names.

## 11. Motion

### Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--ease-ui` | `cubic-bezier(.4, 0, .2, 1)` | Colour and background changes |
| `--ease-out` | `cubic-bezier(.23, 1, .32, 1)` | Press, menus, modals |
| `--ease-enter` | `cubic-bezier(.22, .61, .36, 1)` | Fades and hover lift |
| `--ease-settle` | `cubic-bezier(.22, 1, .36, 1)` | Things that grow, pop, drop or draw |
| `--ease-rise` | `cubic-bezier(.16, 1, .3, 1)` | Things that rise into place |
| `--ease-route` | `cubic-bezier(.25, .6, .3, 1)` | The route bar trickle |
| `--ease-drawer` | `cubic-bezier(.32, .72, 0, 1)` | Phone sheet and sidebar drawer |

### Interaction (already in the classes; do not restate it)

| What | Duration and easing |
| --- | --- |
| Hover colour | 150ms `--ease-ui` |
| Press | 120ms `--ease-out`, `scale(0.97)` on buttons, `0.98` on rows and tabs |
| `.btn-arrow` lean | 200ms `--ease-out`, 2px |
| `.card-link` lift | 240ms `--ease-enter`, `translateY(-2px)` |
| Menu open | 180ms `--ease-out`, from `scale(0.96)` |
| Modal open / close | 220ms `--ease-out` from `scale(0.96)` / 120ms |
| Sidebar drawer | 260ms `--ease-drawer` |
| Tabs, routes, command palette | Instant |

### One-shot entrances

| Class | Does | Duration and easing | Where |
| --- | --- | --- | --- |
| `.reveal-fade` | opacity 0 to 1 | 560ms `--ease-enter` | Landing |
| `.reveal-up` | fade plus `translateY(16px)` to rest | 560ms fade, 700ms `--ease-rise` move | Landing |
| `.reveal-pop` | fade plus `scale(0.86)` to 1 | 560ms fade, 620ms `--ease-settle` scale | Landing |
| `.reveal-grow-x` / `.reveal-grow-y` | `scaleX(0)` / `scaleY(0)` to 1, from the left / bottom | 800ms `--ease-settle` | Landing bars |
| `.reveal-draw` | SVG path draws (`pathLength="1"`) | 1800ms `--ease-settle` | Landing flow line |
| `.fade-in` | opacity 0 to 1 | 420ms `--ease-enter` | Real content replacing a skeleton |
| `.row-enter` | drops from `translateY(-100%)` | 1000ms `--ease-settle` | A row that just arrived |
| `.skeleton-group > *` | rise 20px and fade | 700ms `--ease-rise`, 60ms apart | Skeleton entrance |

**How reveal works.** `useReveal` (or the `Reveal` wrapper) puts `data-reveal="armed"` on a group only if it starts below the fold, then removes the armed state once when the group scrolls in. Under `[data-reveal="armed"]` the classes hold their start state; when it clears they transition to rest. `.reveal-fade`, `.reveal-up` and `.reveal-pop` work on the group itself or on its children; `.reveal-grow-*` and `.reveal-draw` are children only. Order children with `--i` (90ms steps; 70ms for grow):

```tsx
<Reveal className="card">
  <h3 className="text-title reveal-fade">Passkeys</h3>
  <div className="tile reveal-up" style={{ "--i": 1 } as React.CSSProperties}>…</div>
</Reveal>
```

### The play-once rule

- An entrance plays once per mount. It does not replay on re-render, refetch, tab change, theme change or scrolling back up.
- Anything visible when the page loads does not animate in. No script means nothing is ever hidden.
- Reveal is for the landing page and long public pages. The dashboard and auth pages have no scroll reveals.
- Only these loop, and each means "working" or "live": `shimmer` (skeleton), `sweep` (pending button, avatar upload), `slide-band` (indeterminate bar), `ping` (`.live-dot`), `breathe` (current step). On the landing page two more loops are allowed: `.float` on initials chips (5px, 7s, staggered with a negative `animation-delay`) and the audit stack (a new row with `.row-enter` every 3200ms).
- Nothing rotates. Nothing bounces. No count-up numbers, no scroll-scrubbed effects, no parallax.
- Animate `transform` and `opacity` only. Do not write new keyframes; if a need is not covered here, ask.

### Reduced motion

`prefers-reduced-motion: reduce` is handled in the stylesheet; components must not add motion that bypasses it. Reveals render in their end state. The shimmer, sweep and ping stop (a skeleton is a flat block; a pending button dims to 72% and still changes its label). Indeterminate bars hold a static 40% fill. The route bar holds at 40% then fills. Rises and drops become a 180ms fade. Presses and lifts do not move.

## 12. Loading states

**Never a spinner.** No rotating icon, no `Loader2`, no `.spin` (it no longer rotates and exists only until its call sites are moved), no centred loader, no full-page overlay, no lone "Loading…" text. The one motif is a band of light crossing the thing that is working.

### Which one

| Situation | Use | Notes |
| --- | --- | --- |
| Moving to a route that waits on data | `RouteProgress` | Global; already mounted. The old page stays until the new one is ready. Add nothing per page |
| A page or panel loading for the first time, nothing to show yet | `Skeleton` | Mirrors the final layout. Static text (titles, table headers, buttons) renders for real |
| Data already on screen is refreshing (refetch, next page, filter) | Work bar | Keep the rows. Do not swap them for a skeleton, do not dim them |
| A person pressed a button and waits for it | `PendingButton` | The label changes to the action in progress |
| A save with no button, or one that outlives its dialog (a switch, a key rotation, a test delivery) | Work bar | `.progress.work-bar[data-indeterminate]` under the topbar |
| The amount or the time is known (n of m, a countdown, an upload) | `ProgressBar`, determinate | Always with a text counter beside it |
| The amount is unknown and it is inside a card | `ProgressBar`, indeterminate | Rare; prefer the work bar |
| A process with named stages the person watches (passkey registration, device approval, setting up an application) | `StepIndicator` | 2 to 5 steps |
| Waiting on someone else, or a live stream | `.live-dot` + one sentence | "Waiting for approval on your other device" |

A mutation never shows a skeleton. A first load never shows only the route bar once the page has rendered. If two would apply, use the one closest to what the person touched.

### Contracts

**PendingButton**: sets `aria-busy="true"` and `disabled`, and swaps the label without changing the width.

```html
<button class="btn btn-primary" aria-busy="true" disabled>
  <span class="btn-swap">
    <span aria-hidden="true">Save changes</span>
    <span>Saving</span>
  </span>
</button>
```

At rest the second span carries `aria-hidden="true"` instead. Works on every variant and size. Pending labels are in section 15.

**Skeleton**: `.skeleton` plus a shape, sized to what it stands in for.

| Class | Stands in for |
| --- | --- |
| `.skeleton-text` (10px) / `.skeleton-line` (14px) / `.skeleton-title` (22px) | Meta / a line of UI text / a title. Set `width` inline |
| `.skeleton-avatar` | A 36px icon well or avatar |
| `.skeleton-pill` | A badge (72 by 24px) |
| `.skeleton-block` | A chart or preview; set `height` inline |
| `.skeleton-lines` | Stacked lines; the last is 62% wide |
| `.skeleton-row` | A whole `.list-row`: avatar, two lines, a pill |
| `.skeleton-card` | A cream card: a title and lines |
| `.skeleton-group` | The wrapper: its children rise in 60ms apart. Give it `aria-busy="true"`; skeleton elements are `aria-hidden="true"` |

`.skeleton-rows` is the old shape and still shimmers; replace it when you touch its page.

**ProgressBar**: `.progress` > `.progress-track` > `.progress-fill` (`style="--progress: 66%"`), then `.progress-counter`. `role="progressbar"` with `aria-valuenow/min/max`. 8px; `data-size="sm"` is 6px. `data-indeterminate` slides a third-width teal band.

| `data-tone` | Use |
| --- | --- |
| (none, green) | An amount done: "3 of 3 delivered" |
| `neutral` | A countdown: time left on a device code or an invitation |
| `warning` | The same countdown in its last fifth |
| `danger` | A failed run: "2 of 5 failed" |
| `accent` | The bar inside `StepIndicator`; nowhere else |

**Work bar**: `<div class="progress work-bar" data-indeterminate>` inside `.dashboard-topbar`, shown while any background mutation is in flight. 2px. Name the job in its `aria-label` ("Saving settings").

**RouteProgress**: `.route-progress[data-state="running"|"done"]` > `.route-progress-bar`. 2px, fixed to the top of the window, teal. Trickles to 85% over 14s, then fills in 200ms and fades in 300ms.

**StepIndicator**: `.steps` > `.steps-head` (`.steps-count` "Step 2 of 3" + `.progress[data-size="sm"][data-tone="accent"]`) + `ol.steps-list` > `li.step[data-state="done"|"current"|"queued"|"failed"]` > `.step-tile` + `.step-text` (`.step-label`, optional `.step-detail`). Done draws a check in 240ms (an SVG path with `pathLength="1"`); current is a teal tile with a dot that fades in and out; queued is a grey dot. Mark the current step `aria-current="step"`.

**Live dot**: `<span class="live-dot" aria-hidden="true">` beside the sentence. Teal by default; `data-tone="success"` for a healthy live stream; `data-tone="warning"` when it is about to time out.

### Skeleton for a list page

1. Render the real `.page-header` and toolbar. Disable the toolbar controls; do not skeleton them.
2. Render the real `.card card-flush` and, for a table, the real `<thead>`.
3. In the body, render 6 placeholder rows (fewer if the page size is smaller):
   - `.list-row` lists: six `.skeleton-row`.
   - Tables: six `<tr aria-hidden="true">` at the normal 52px row height, one skeleton per cell: `.skeleton skeleton-line` at 55% width for the primary cell, 40% for meta cells, `.skeleton skeleton-pill` for a badge cell, nothing in the actions cell.
4. Put `aria-busy="true"` on the card. When data arrives, the rows replace the placeholders with `.fade-in` on the `<tbody>` or row wrapper. Nothing else on the page moves.

### Skeleton for a detail page

1. Render the real `.back-link`.
2. Wrap the rest in `.skeleton-group[aria-busy="true"]`. Its direct children, in order:
   - the header: `.skeleton skeleton-title` at 240px over `.skeleton skeleton-line` at 160px;
   - the tab row, if the page has one: three `.skeleton skeleton-pill`;
   - one `.skeleton-card` per real section, same order and roughly the same height (a title plus one `.skeleton-lines` of as many lines as the section has rows, capped at 5).
3. Overview stats: the real `.stat-grid` with each `.card stat-card` holding `.skeleton skeleton-line` at 80px over `.skeleton skeleton-title` at 56px.
4. When data arrives, replace the group with the real page and put `.fade-in` on the content wrapper.

The skeleton must occupy the same boxes as the loaded page. If the layout jumps when data lands, the skeleton is wrong.

## 13. Landing media

All landing imagery is live HTML and CSS built from the classes in this file. Ship no video, no GIF, no Lottie, no canvas, no screenshot, no photo, no illustration, no device frame and no browser chrome.

### Rules

- Mocks live in `src/web/components/home/mocks/`, one component each. They take no props and no data; they render fixed sample content.
- Build them from the real classes (`.badge`, `.kv-row`, `.list-row`, `.btn`, `.progress`, `.steps`), so they cannot drift from the product.
- **Framing**: a mock is a white `.tile` on a cream `.card`, or the one large `.tile tile-flush tile-panel` on the `.wash`. Every mock carries a `.tag` reading "Example" in its header row or top-right corner.
- Decorative mocks are `aria-hidden="true"` and hold nothing focusable (`tabIndex={-1}` or plain `<span>`s in place of buttons). The claim they illustrate is in the copy beside them.
- **Playing**: a mock is static until it scrolls in, then plays once through `Reveal`: rows `.reveal-fade` or `.reveal-up` with `--i`, bars `.reveal-grow-x`, the flow line `.reveal-draw`. Tabs change on click only; nothing auto-rotates.
- Sample values must be real formats. Any number shown as a fact (a code lifetime, a key count) must be traceable to the code or a spec; if it is not, cut it. Read the SDK package name from `packages/kova-react/package.json`.
- Dark theme comes free because mocks use tokens. Do not hard-code colours in a mock.
- Inline SVG for icons (16 to 18px) and for the flow line. No image files except the logo.

### Sections

| # | Section | What it shows for Kova |
| --- | --- | --- |
| 0 | Nav dock | Sticky, 12px from the top: an ink pill bar (`--color-hero`, 52px, `--radius-xl`, `--shadow-dock`), auto width, centred. Lockup, links (Features, How it works, Self-host, Docs, FAQ), "Sign in", one `.btn btn-accent btn-sm` "Open dashboard". Phone: full width with a menu button |
| 1 | Hero | `.wrap-panel`, centred. An announcement pill, `h1.text-display-xl` with one `<em>` phrase, a `.text-lead` naming passkeys, the hosted sign-in and the React SDK, a copy pill (mono install command plus "Copy", which shows a check for 1.6s), a ghost pill "Read the quickstart", one reassurance line |
| 2 | Showcase | The `.wash`, full bleed. Three pill tabs: "Sign in", "Approve a device", "Audit log". One `.tile-panel` at 896px: the hosted sign-in card with a passkey button; the approval card with a code, the requesting app and Approve / Deny; five audit rows with badges |
| 3 | Standards row | "Built on open standards": WebAuthn passkeys, OAuth 2.0 device grant, signed webhooks, HTTP-only sessions. Text with small glyphs. No logos, no marquee |
| 4 | Fact cards | Three cream cards: a `.text-numeral`, two lines of explanation, a hairline, a footer with scope on the left and `.dot dot-success` plus the source on the right. Facts with a source only |
| 5 | Three steps | Three cream cards, each a number badge (paper pill, "01") and one paragraph whose first sentence is ink. Create an application; wrap your app in the provider; users sign in on the hosted page. Then one teal pill |
| 6 | Capabilities bento | Five cards on a 5-column grid (rows: 5, 2 + 3, 3 + 2; one column on a phone), each a `.text-title`, two lines and one mock: **Passkeys** (a user's passkeys with a "This device" badge and an "Add passkey" pill); **Device-code login** (an ink terminal line, the code, a `neutral` countdown bar); **Orgs and roles** (member rows with role badges, `.float` initials chips); **Webhooks** (event name in mono, a "Signed" badge, "3 of 3 delivered" bar, Retry / View pills); **Audit log** (event rows dropping in with `.row-enter` every 3200ms, three visible) |
| 7 | Hosted sign-in block | Two columns: copy on the left ("One hosted sign-in for every app"); an ink code card with the provider setup on the right |
| 8 | Flow explorer | Three selectable tiles (Passkey sign-in, Device code, Invitation). A horizontal SVG step line with labelled nodes (Browser, Kova, Your app) that draws once with `.reveal-draw`. A three-value strip of real protocol values for the selected flow |
| 9 | Six facts | Text only, three columns, no cards, no icons: an ink lead-in sentence, then grey explanation |
| 10 | Comparison | Four columns: row label, "Hosted auth services", "Building it yourself", Kova (ink, with a check). Rows grouped under cream 12px label bars. Categories only, no vendor names, one disclaimer line. Stacked cards on a phone |
| 11 | Self-host card | One 512px card: "Self-hosted", key-value rows for what you need, a teal pill "Read the deploy guide", a check list. No price toggle |
| 12 | FAQ | `.wrap-read`: cream rows, 4px apart, 48px tall, 16px/500 question, a chevron that turns 180deg in 200ms (the one rotation allowed: it is a state, not a loader) |
| 13 | Closing band | One `.wrap` cream card, 80px padding: `h2.text-display`, a lead, the copy pill, one teal button |
| 14 | Footer | Lockup and one line on the left; three link columns (Product, Developers, Project); a hairline; one 12px line |

There is no customer logo strip, no testimonial, no pricing table and no results chart. Kova has none of those; do not invent them.

## 14. Email

Email clients ignore most CSS, so email has its own literal version of the brand. Source: `src/worker/email.ts` (one shell, five templates). The values live in its `T` map; change them there, not per template.

**Build rules**
- Layout is nested `<table role="presentation" cellspacing="0" cellpadding="0" border="0">`. No flex, no grid, no `position`.
- Every style is inline on the element. The only `<style>` block holds the dark-theme overrides (`.k-*` classes under `prefers-color-scheme: dark`, each `!important`).
- Hex colours only. No CSS variables, no `color-mix`, no alpha colours, no gradients, no shadows, no SVG, no background images, no motion. The wash never appears in email.
- Fonts: the Archivo and Plex Mono stacks with system fallbacks. The email must look right in the fallback.
- The mark is the PNG at `public/email/kova-mark.png` (96px source shown at 32px, with `width="32" height="32"` attributes and `alt=""`). It is an ink tile with the chalk K and teal leg, so it reads on light and dark grounds. Beside it, "Kova" as live text.
- One column, `max-width: 480px`, centred, 16px side padding on the outer cell. A hidden preheader line first.
- Escape every dynamic value.

**Tokens**

| Role | Light | Dark (`.k-*`) |
| --- | --- | --- |
| Page | `#fdfcf9` | `#101316` |
| Card (cream, no border) | `#f5f2ec` | `#1c2125` |
| Tile (code box) | `#ffffff`, 1px `#e6e1d6` | `#252a2e`, 1px `#353b40` |
| Rule | `#e6e1d6` | `#353b40` |
| Ink (heading, strong, code) | `#15191c` | `#eee9e0` |
| Body | `#57534b` | `#bdb7ab` |
| Muted (notes, footer) | `#6a655b` | `#969084` |
| Button | `#026f8e` fill, `#ffffff` label | same |
| Link | `#026f8e` | `#56bfdc` |

**Recipes**

| Part | Spec |
| --- | --- |
| Header | Mark 32px + "Kova" 19px/600, -0.02em, ink. 20px below it. Outside the card |
| Card | Cream, `border-radius: 18px`, padding `36px 32px 32px`, no border |
| Heading | `h1`, 24px/500, line-height 1.2, -0.025em, ink, 12px below |
| Paragraph | 16px/400, line-height 1.55, body colour, 24px below. Emphasis is 500 in ink |
| Button | A one-cell table: `bgcolor` and `background` on the `<td>`, `border-radius: 999px` on the `<td>` and the `<a>`; the `<a>` is `display: inline-block`, padding `15px 28px`, 16px/500, line-height 1. Left aligned. 28px below. Square corners in clients that drop radius are fine; add no VML |
| Code (one-time code) | A full-width white tile cell, `border-radius: 12px`, padding `20px 12px`, centred mono 34px/500, letter-spacing 0.18em, ink |
| Fallback link | 13px muted line "Button not working? Paste this link into your browser:", then the URL as a link with `word-break: break-all` |
| Note | 13px muted, line-height 1.6, a 1px rule above with 20px padding. Says when the link or code expires and what to do if the person did not ask for it |
| Footer | 12px muted, centred, outside the card: who sent it and why they got it. Nothing else |

One button per email, and it is teal: every Kova email is an identity action (verify, reset, sign in, accept, confirm). No second button, no social links, no marketing, no images besides the mark.

## 15. Copy voice

Plain, specific, second person. Say what the thing does and what happens next.

- Buttons name the action and its object: "Create application", "Revoke session", "Copy key". Not "Submit", "OK", "Confirm".
- Pending labels are the same verb in progress, with no ellipsis: "Saving", "Creating", "Approving", "Revoking", "Sending".
- Counters are "n of m" plus the noun or state: "2 of 5 delivered", "Step 2 of 3", "4 min left".
- Waiting lines say who or what is being waited on: "Waiting for approval on your other device". Never "Please wait", never "Loading…".
- Titles are nouns or questions, sentence case, no full stop on labels.
- Errors say what failed and what to do: "That code has expired. Run the login command again."
- Empty states: "No webhooks yet" / "Add an endpoint and Kova will send it signed events."
- Use the product's words: application, publishable key, organization, session, device code, passkey. Not "project", "token", "workspace".
- Landing mocks are tagged "Example". Landing claims are facts with a source, never superlatives.
- Email subjects say what the email is for ("Confirm your email address", "Your sign-in code"). The body is a heading, one or two sentences, the button or code, and the expiry note.
- No exclamation marks, no "simply", "seamless", "powerful", "secure by default". No emoji.

## 16. Do / Don't

| Do | Don't |
| --- | --- |
| `.card` on paper, `.tile` on the card | A border or shadow on a card; a card in a card; a tile on bare paper |
| `<button class="btn btn-accent">Approve sign-in</button>` once per view | Teal on links, tabs, nav, wells, badges or a second button |
| Pills for buttons, tabs, nav, badges, search | Square or 8px buttons; underlined tabs |
| Weight 500 headings, `.text-strong` for emphasis | `font-weight: 600` or `700` on text; uppercase labels |
| `PendingButton` with "Saving" | A spinner, `.spin`, a rotating icon, `disabled` with no label change |
| A skeleton shaped like the page, in `aria-busy` | A centred loader, "Loading…", a skeleton for a mutation |
| `ProgressBar` with "2 of 5 delivered" beside it | A bar with no counter; a made-up percentage |
| `Reveal` once, below the fold, on the landing page | Scroll reveals in the dashboard; replaying on re-render; new keyframes |
| HTML mocks tagged "Example" | Screenshots, video, illustrations, device frames, fake logos or numbers |
| `.wash` once, behind the showcase panel | Any other gradient, glow, blur or glass |
| `var(--color-text-secondary)`, `var(--radius-lg)` | Hex values, `text-gray-500`, `rounded-xl`, new font sizes |
| Mono for `pk_live_…`, URLs, codes | Mono for headings or labels |
| Email: tables, inline hex styles, the PNG mark | Email: flex, CSS variables, SVG, shadows, two buttons |

## 17. Remaining work, by builder

Each row is one builder brief. Every builder runs `tsc` and the tests before reporting, and adds no new colours, sizes, radii or keyframes.

| Builder | Files | Do | Done when |
| --- | --- | --- | --- |
| Primitives (in progress) | `src/web/lib/motion.ts`, `src/web/components/ui/*` | `useReveal`, `Reveal`, `Skeleton`, `ProgressBar`, `StepIndicator`, `RouteProgress`, `PendingButton` to the contracts in sections 11 and 12 | Each renders the exact classes and attributes listed; reduced motion needs no JS branch beyond not arming reveals |
| Shell | `src/web/routes/__root.tsx` | Mount `RouteProgress`; add the work bar to `.dashboard-topbar`, shown while any mutation is in flight; section 7 | Route changes show the bar; a save shows the work bar; no teal on nav |
| Spinners | every `.spin`, `Loader2` or rotating icon in `src/web`, `src/web/hosted/hosted-theme.ts`, `src/worker/routes/hosted-device-view.ts`, `packages/kova-react` | Replace each using the table in section 12. Worker and SDK code copy the `sweep` and `shimmer` keyframes and literal values (section 10, last bullet) | A search for `spin`, `Loader` and `rotate(` finds no loader; then delete `.spin` from `styles.css` |
| List pages | `routes/index.tsx`, `applications`, `users`, `organizations`, `sessions`, `api-keys`, `oauth-apps`, `webhooks`, `audit-logs` | Section 8; the list skeleton; `PendingButton` on every async button; `.row-enter` for live rows | No layout jump between skeleton and data at 390px and 1440px |
| Detail pages | `applications_.$appId`, `applications_.$appId_.users_.$userId`, `users_.$userId`, `organizations_.$orgId`, `settings` | Section 9; the detail skeleton; secrets in a `.tile`; the application appearance preview keeps the application's colours | Same check; one filled button per group |
| Auth pages | `AuthPage`, `approve.$challengeId`, `oauth.continue`, `accept-invitation.$invitationId`, `auth-error`, `reset-password`, `AccountChooser`; `src/web/lib/app-sign-in.ts` and its test | Section 10. Sync the `FLINT` literals to the section 2 values (card cream, page paper, fields white, 24px card, 12px fields, pill buttons). `StepIndicator` for passkey and device approval; `.live-dot` while waiting | One teal button per page; the test passes with the new literals |
| Modals | `Modal`, `ConfirmModal`, `ConfirmItsYouModal`, `AvatarUpload` | Section 6 modal recipe; `PendingButton` in footers; section 15 copy | No spinner; Cancel then action |
| Landing (designer, not a builder) | `LandingPage.tsx`, `src/web/components/home/mocks/*`, the `.home-*` block in `styles.css` | Section 13 | Checked at 390px and 1440px, light and dark, reduced motion on |
| Email | `src/worker/email.ts`, `public/email/kova-mark.png` | Section 14 across all five templates through the shared shell and `T` map | Rendered light and dark; one button each; no style outside the inline attributes and the `.k-*` block |
