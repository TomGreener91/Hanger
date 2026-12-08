---
name: Hangar
description: Dark, dense developer-operations desktop app; navy panels lit by an indigo-to-violet signal.
colors:
  primary: '#3f32f1'
  accent: '#be02f8'
  primary-fg: '#9a92ff'
  accent-fg: '#dc8cff'
  success: '#05e560'
  warning: '#fbbf24'
  danger: '#f87171'
  bg-console: '#081014'
  bg-base: '#0e1b22'
  bg-subtle: '#12222b'
  surface: '#182d38'
  surface-hover: '#1f3947'
  border: '#274758'
  border-strong: '#4a7388'
  text-strong: '#ffffff'
  text-main: '#bedae5'
  text-muted: 'color-mix(in oklab, #bedae5 70%, transparent)'
  text-subtle: 'color-mix(in oklab, #bedae5 68%, transparent)'
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '1.25rem'
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: '-0.025em'
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '1.125rem'
    fontWeight: 700
    lineHeight: 1.56
    letterSpacing: '0.025em'
  title-small:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '0.875rem'
    fontWeight: 600
    lineHeight: 1.43
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '0.8125rem'
    fontWeight: 400
    lineHeight: 1.33
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '0.8125rem'
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: '0.05em'
  badge:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
    fontSize: '10px'
    fontWeight: 500
    lineHeight: 1.4
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace"
    fontSize: '0.8125rem'
    fontWeight: 400
    lineHeight: 1.33
rounded:
  sm: '4px'
  md: '6px'
  lg: '8px'
  xl: '12px'
  full: '9999px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  xl: '24px'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.text-strong}'
    typography: '{typography.label}'
    rounded: '{rounded.lg}'
    padding: '6px 14px'
  button-solid:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.text-strong}'
    rounded: '{rounded.lg}'
    padding: '6px 12px'
  button-secondary:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text-main}'
    rounded: '{rounded.lg}'
    padding: '6px 12px'
  button-secondary-hover:
    backgroundColor: '{colors.surface-hover}'
    textColor: '{colors.text-strong}'
  button-danger:
    backgroundColor: '{colors.danger}'
    textColor: '{colors.text-strong}'
    rounded: '{rounded.lg}'
    padding: '4px 12px'
  input:
    backgroundColor: '{colors.bg-base}'
    textColor: '{colors.text-strong}'
    typography: '{typography.body}'
    rounded: '{rounded.lg}'
    padding: '8px 12px'
  card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text-main}'
    rounded: '{rounded.xl}'
  nav-item-active:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text-strong}'
    rounded: '{rounded.lg}'
    padding: '8px 12px'
  nav-item-idle:
    textColor: '{colors.text-main}'
    rounded: '{rounded.lg}'
    padding: '8px 12px'
  badge:
    typography: '{typography.badge}'
    rounded: '{rounded.sm}'
    padding: '2px 8px'
  brand-tile:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.text-strong}'
    rounded: '{rounded.sm}'
    size: '24px'
---

# Design System: Hangar

## Overview

**Creative North Star: "The Night Hangar"**

Hangar is a quiet, dark workshop. The shell is layered navy, like a hangar after hours, and colour arrives only where something needs attention. The indigo-to-violet gradient is the floodlight: it marks the brand and the main action. Status colours report the state of a file, and almost everything else stays navy and mist.

The app is dense on purpose. Developers come to it between other tools, so text runs small (13px body) and panels sit edge to edge beside one full-height sidebar. Paths, keys and values are shown in monospace so they can be read and copied exactly. The system is dark only, and a site-wide redesign is deferred (see PRODUCT.md). Until then this file records the incumbent system, and new work should extend it rather than restyle it.

**Key Characteristics:**

- Dark only: five navy steps from console black to hover navy carry all the depth.
- One brand gradient (indigo to violet), saved for the mark and primary actions.
- Compact type: system sans at 13px for body, and monospace for anything the user might copy.
- Status is colour-coded and always has a text label.
- Gently rounded corners (8px on controls, 12px on cards) with hairline navy borders.

## Colors

A cold, low-light navy field with two saturated brand hues and a small set of status colours.

### Primary

- **Hangar Indigo** (primary): fills for the primary button gradient start, the solid button, "server ahead" badges, the active-state dot for local-only keys and the selection highlight. Never used for text; it fails contrast on navy.
- **Indigo Glow** (primary-fg): the text, icon and focus-ring form of Hangar Indigo. It is the focus ring on every control, the link colour in rendered READMEs and the icon tint in the sidebar.

### Secondary

- **Signal Violet** (accent): the gradient end on the primary button and brand tile, and the fill for "local ahead" and "not on server" states (things to push).
- **Violet Glow** (accent-fg): the text form of Signal Violet for those same states.

### Tertiary

- **Clear Green** (success): "In sync", copy confirmations and healthy-share indicators.
- **Caution Amber** (warning): "Both changed", the one sync state that needs a human decision.
- **Alert Coral** (danger): destructive buttons, errors and failed operations. It is not a sync state.

### Neutral

- **Console Black** (bg-console): the script console and code blocks, the deepest well in the app.
- **Night Navy** (bg-base): the app background, sidebar and text-input fill.
- **Deep Navy** (bg-subtle): dialog headers and secondary bands that sit one step above the base.
- **Panel Navy** (surface): cards, the active nav item and secondary buttons.
- **Lifted Navy** (surface-hover): the hover state of anything on a surface.
- **Rivet Line** (border): hairline dividers, card and header borders.
- **Control Edge** (border-strong): borders of form controls, which need 3:1 against their fill.
- **White** (text-strong): headings, active labels and text on brand fills.
- **Mist** (text-main): default body text.
- **Faded Mist** (text-muted, text-subtle): secondary text, path subtitles, section labels and placeholders.

### Named Rules

**The Glow-For-Text Rule.** Hangar Indigo and Signal Violet are fills only. Any text, icon or focus ring in those hues uses the glow variant (primary-fg, accent-fg), which passes AA on every navy surface.

**The Floodlight Rule.** The indigo-to-violet gradient belongs to the brand mark and to one primary-action button per screen (or dialog); repeated or always-visible actions such as Sync Bookmarks use the secondary style. It is never a background for cards, headers or page sections.

**The Status Vocabulary Rule.** Sync state colours are fixed: green means in sync, amber means both changed, violet means local is ahead (push), indigo means the server is ahead (pull), and mist means missing locally. A status is always a coloured badge or dot plus a text label, never colour alone. These per-file states live on the Secrets tab. Project-level status (sidebar rows, project cards) uses icons, not dots: the Secrets tab icon (Boxes) and the Git tab icon (branch), each with its count and shown only when there is something to do. Secrets is indigo for anything to push or pull, amber when a file changed on both sides and red when the check failed. Git is sky (--color-git). A team project not cloned here gets a cloud. A clean project shows nothing, and screen readers get the state as text.

## Typography

**Display Font:** none. The app has no display tier.
**Body Font:** the platform system sans (Segoe UI on Windows), with -apple-system, Roboto, Helvetica and Arial fallbacks.
**Label/Mono Font:** the platform monospace (Consolas on Windows) for paths, keys, values, branch names and script output.

**Character:** native and unbranded. It reads like a well-made Windows tool rather than a website, which keeps attention on the data.

### Hierarchy

- **Headline** (700, 20px, 1.4, tight tracking): page titles in page headers.
- **Title** (700, 18px, 1.56, slightly wide tracking): section headings inside a page.
- **Title Small** (600, 14px, 1.43): card titles, dialog titles and the brand wordmark.
- **Body** (400, 13px, 1.4): nearly all UI text, including buttons, inputs, nav items and table rows.
- **Label** (600, 13px, 0.05em tracking, uppercase): section labels over groups of controls.
- **Badge** (500, 10px): status and type badges only.
- **Mono** (400, 13px): file paths under page titles, variable keys and values, the console.

### Named Rules

**The Monospace-Is-Data Rule.** If a user might copy it, compare it or type it into a terminal, it is set in monospace. Interface chrome never is.

## Layout

The window is a fixed shell (minimum 900×600, default 1200×800). There is no top bar. A full-height 240px sidebar holds the brand row (52px), All Projects with a needs-sync count, then the developer's working set rather than the team catalogue: "Recent on this computer": the 8 clones opened most recently on this machine, newest first (so the open project sits at the top), topped up alphabetically when fewer were opened. Each row ends with the project status icons (see the Status Vocabulary Rule). Under the open project, the Secrets tab repeats its files-to-sync count in the same colour as the row icon, and the Git tab its uncommitted count (or ↓n to pull) in sky. "Show all n" swaps it for every clone with a filter box. Up to 8 clones show without the toggle. Each row has a status dot, and the open project's section tabs nest under it; a team-only project appears under "Open project" only while it is open. Below them, "Browse team projects (n)" opens the Projects page filtered to projects not cloned here, then New Project, and Settings with the version at the foot. The content pane fills the rest. The page body never scrolls; each pane scrolls on its own with a thin 6px scrollbar.

Pages open with a header band (16px × 24px padding, hairline bottom border) holding the title and a monospace path subtitle on the left and actions on the right; no icon tile or underline beside the title. The Projects page title row carries a count pill on the left and the page-level actions on the right (needs-sync status, Check All, Sync All, New Project). Below it, search, the link filter and one view-options strip (layout, a themed grouping menu, Select); search takes its own line below 1280px wide. Spacing follows a 4px base: 4 and 8px inside controls, 12px between related items, 16px between groups and 24px for page padding. Dialogs are centred, capped at 85% of the viewport height, and scroll internally.

## Elevation & Depth

Depth is mostly tonal. Surfaces step up from Console Black through Night Navy, Deep Navy and Panel Navy to Lifted Navy on hover, separated by Rivet Line borders. Shadows are rare and each has one job.

### Shadow Vocabulary

- **Primary glow** (`box-shadow: 0 4px 6px -1px rgb(63 50 241 / 0.3), 0 2px 4px -2px rgb(63 50 241 / 0.3)`): under the gradient primary button and the brand tile (a smaller `shadow-sm` there), so they read as lit.
- **Active nudge** (`box-shadow: 0 1px 2px 0 rgb(0 0 0 / 0.05)`): the active nav item.
- **Dialog float** (`box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25)`): modal dialogs, over an 80% black backdrop with a light blur.

### Named Rules

**The Tonal Stack Rule.** To raise something, move it one navy step up and give it a Rivet Line border. Reach for a shadow only when it floats (dialogs) or carries the brand light (primary actions).

## Shapes

Corners are gently rounded and scale with the size of the object: 4px for badges and the brand tile, 6px for icon buttons, 8px for buttons, inputs and nav items, 12px for cards and dialogs, and fully round for pills and status dots. Borders are 1px hairlines. The brand mark itself is a rounded tile (radius about 20% of its size) holding a white barrel-vault hangar whose doorway is cut out as an H.

## Components

### Buttons

Compact and confident. Every variant shares the base: 8px radius, 12px semibold label, 6px gap for an icon, a 2px Indigo Glow focus ring, and 50% opacity with a not-allowed cursor when disabled.

- **Primary:** the indigo-to-violet gradient (left to right), white label, 6px × 14px padding, primary glow. It dims slightly on hover and presses in to 98% when active (motion-safe only).
- **Solid:** flat Hangar Indigo at rest, 80% on hover. For secondary confirmations inside dialogs.
- **Secondary:** Panel Navy with a Rivet Line border and Mist label. Hover lifts it to Lifted Navy and white text. The default for most actions.
- **Danger:** Alert Coral at 80%, full on hover, with a white label. Only for destructive actions.
- **Icon button:** a bare 6px-padded glyph in Faded Mist with a 6px radius. Hover gives it a Lifted Navy fill and white glyph. Delete icons hover to a 10% Alert Coral fill with a coral glyph instead.

### Chips

- **Style:** status and type badges are 10px medium text in a 4px-radius tag (fully round when it carries an icon). The fill is the state colour at 15–20%, the border is the state colour at 30–40%, and the text is the glow or full state colour.
- **State:** follows the Status Vocabulary Rule. Per-variable states use a 6px dot plus label instead of a badge.

### Cards / Containers

- **Corner Style:** 12px.
- **Background:** Panel Navy.
- **Shadow Strategy:** none at rest (see the Tonal Stack Rule).
- **Border:** 1px Rivet Line.
- **Internal Padding:** 16px by default (12px for compact list cards, 20px for settings groups), with 12px between rows.
- **Clickable cards:** the border warms to Hangar Indigo at 50% on hover.

### Inputs / Fields

- **Style:** Night Navy fill, 1px Control Edge border, 8px radius, 8px × 12px padding, 12px white text and Faded Mist placeholder.
- **Focus:** the border turns Hangar Indigo with a 1px Indigo Glow ring.
- **Error / Disabled:** errors appear as 11px Alert Coral text under the field. Disabled fields follow the 50% opacity rule.

### Navigation

- **Sidebar items:** full-width rows with 8px × 12px padding, an 8px radius and a 16px icon. Idle items are Mist and get a half-strength Panel Navy fill with white text on hover. The active item is Panel Navy with white semibold text and the active nudge.
- **Top bar:** Night Navy with a hairline bottom border. A breadcrumb runs brand tile and wordmark → slash → project name in a bordered chip with a "Project" badge.

### Brand Mark

The 24px gradient tile at the top of the sidebar holds the small cut of the Hangar mark in white, next to the wordmark "Hangar" (14px bold, tight tracking). The masters are `public/icon.svg` (48px and up) and `public/icon-small.svg` (16–32px). The tile and the app icon use the same indigo-to-violet gradient as the primary button.

### Dialogs

Native modal dialogs. Each is a card with the dialog float shadow, a Deep Navy header band (title in Title Small, optional muted subtitle) and a body that scrolls within 85% of the viewport height. They enter with a 150ms fade and zoom from 95%, which is dropped under reduced motion.

## Do's and Don'ts

### Do:

- **Do** use primary-fg (#9a92ff) or accent-fg (#dc8cff) whenever indigo or violet appears as text, an icon or a focus ring.
- **Do** give every form-control border the Control Edge colour (#4a7388) so it holds 3:1 against its fill.
- **Do** show every sync state as a colour plus a text label, using the fixed status vocabulary.
- **Do** keep interactive targets at 24px or more and give every control the 2px Indigo Glow focus ring.
- **Do** set paths, keys, values and console output in monospace.
- **Do** wrap decorative motion so it stops under `prefers-reduced-motion`. Spinners may stay.

### Don't:

- **Don't** add a light theme. The app is dark only.
- **Don't** introduce new brand hues or restyle surfaces ahead of the planned redesign. Extend the existing tokens.
- **Don't** use the indigo-to-violet gradient as a background for cards, headers or page sections.
- **Don't** put Hangar Indigo (#3f32f1) or Signal Violet (#be02f8) on text.
- **Don't** use Alert Coral for sync states. It means destructive or failed.
- **Don't** bring back the old key-icon tile or the "CD" monogram. The Hangar mark is the only logo.
