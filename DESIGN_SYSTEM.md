# Chatself — Premium Design System v6

> **Benchmark:** Linear · Raycast · Arc Browser · Notion  
> **Feel:** Funded startup ready for App Store & Play Store

---

## 1. Design Philosophy

Chatself is a **personal knowledge vault** — content comes first, chrome stays invisible. Every pixel either aids comprehension or gets cut. We borrow from:

- **Linear** — razor-sharp type, dark-first surfaces, zero decorative noise
- **Raycast** — keyboard-speed interactions, tight information density
- **Arc Browser** — generous spacing, restrained color, confident iconography
- **Notion** — typography clarity, breathing room, editorial hierarchy

### Core Principles
| Principle | Expression |
|-----------|-----------|
| Content-first | Surfaces recede; content pops |
| Speed | Every animation < 200ms; UI responds in < 50ms |
| Consistency | One spacing scale, one type scale, everywhere |
| Depth | Shadows + borders create z-layers, not flat blocks |
| Restraint | Color used to communicate, not decorate |

---

## 2. Color Palette

### Primary — Deep Emerald
| Token | Hex | Usage |
|-------|-----|-------|
| `--green` | `#059669` | CTAs, active states, send button |
| `--green-l` | `#10b981` | Hover states, highlights |
| `--green-bg` | `#ecfdf5` | Selected backgrounds, tinted surfaces |
| `--green-dark` | `#047857` | Pressed states |
| `--green-deep` | `#065f46` | Gradient endpoint, deep emphasis |
| `--green-glass` | `rgba(5,150,105,0.10)` | Focus rings, transparent overlays |
| `--green-shadow` | `rgba(5,150,105,0.22)` | Button glows |

### Secondary — Graphite Slate
| Token | Hex | Usage |
|-------|-----|-------|
| `--text` | `#111317` / `#f1f2f4` | Primary body text |
| `--text2` | `#374151` / `#b0b4bc` | Secondary text |
| `--text3` | `#6b7280` | Muted labels, timestamps |
| `--text4` | `#9ca3af` / `#4b5563` | Placeholders, disabled |

### Accent — Premium Cyan/Blue
| Token | Hex | Usage |
|-------|-----|-------|
| `--accent` | `#0284c7` | Links, tag chips |
| `--accent2` | `#38bdf8` | Dark mode links |
| `--accent-bg` | `#f0f9ff` | Tag backgrounds |

### Semantic
| Token | Light | Dark | Usage |
|-------|-------|------|-------|
| `--red` | `#dc2626` | `#f87171` | Errors, delete |
| `--amber` | `#d97706` | `#fbbf24` | Warnings, starred |
| `--blue` | `#2563eb` | `#60a5fa` | Files, info |
| `--purple` | `#7c3aed` | `#a78bfa` | Videos, AI |

### Surface Scale — Light Mode
```
--bg:      #f8f9fb   ← Page background
--bg2:     #ffffff   ← Cards, panels
--bg3:     #f1f3f6   ← Hover states, inputs
--bg4:     #e8eaee   ← Active pressed states
--border:  #e5e7eb   ← Dividers, card edges
--border2: #d1d5db   ← Stronger borders
```

### Surface Scale — Dark Mode
```
--bg:      #0c0d10   ← Page background (deepest)
--bg2:     #131417   ← Base cards
--bg3:     #1a1c21   ← Elevated surfaces
--bg4:     #222428   ← Hover states
--border:  #1e2026   ← Subtle dividers
--border2: #272a32   ← Visible borders
```

---

## 3. Typography System

### Font Family
```
'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif
```
Inter at optical sizes 14–32, with `font-feature-settings: "cv02","cv03","cv04","cv11"` for refined letter forms.

### Type Scale
| Role | Size | Weight | Letter-spacing | Usage |
|------|------|--------|----------------|-------|
| H1 / App name | 30px | 900 | -0.9px | Auth titles |
| H2 / Page title | 19px | 800 | -0.5px | Home header |
| H3 / Section title | 17px | 800 | -0.3px | Modal titles |
| H4 / Card title | 15px | 700 | -0.2px | Topic names |
| Body | 14.5px | 500 | 0 | Bubble text, content |
| Label | 13px | 600 | 0 | File names, captions |
| Caption | 11–12px | 600–700 | 0 | Timestamps, badges |
| Micro | 10–11px | 700–800 | 0.3–1.4px | Section labels, UPPERCASE tags |

---

## 4. Spacing System

Based on 4px grid:
```
4px  — xs  — icon gaps, micro padding
8px  — sm  — inline spacing, tight padding
12px — md  — component padding, gaps
14px — base— standard horizontal padding
16px — lg  — section padding, modal padding
20px — xl  — hero spacing
24px — 2xl — large section gaps
32px — 3xl — empty state padding
```

---

## 5. Border Radius System

```
--r-sm: 10px  — inputs, buttons, small cards
--r:    14px  — topic avatars, list cards
--r-lg: 18px  — chat bubbles, bottom sheets
--r-xl: 24px  — modals, bottom sheets (top corners)
28px         — logo icons, large avatars
50%          — circular buttons, send btn, FAB
```

---

## 6. Shadow System

```
--shadow-xs: 0 1px 2px rgba(15,23,42,0.04)
--shadow-sm: 0 1px 3px rgba(15,23,42,0.06), 0 1px 2px rgba(15,23,42,0.04)
--shadow-md: 0 4px 12px rgba(15,23,42,0.08)
--shadow-lg: 0 8px 28px rgba(15,23,42,0.12)
--shadow-xl: 0 20px 56px rgba(15,23,42,0.16)
```

Dark mode shadows use `rgba(0,0,0,0.35–0.64)` for richness.

**Green glow shadows** (for CTAs):
```
0 3px 14px rgba(5,150,105,0.22)   — normal
0 6px 18px rgba(5,150,105,0.28)   — hover
0 12px 32px rgba(5,150,105,0.32)  — active CTA
```

---

## 7. Component Design Rules

### Buttons
- **Primary (`.btn-primary`):** Emerald gradient `#059669 → #065f46`, white text, 14px 700, border-radius 12px, green glow shadow. `hover: translateY(-1.5px)`, `active: translateY(0)`.
- **Cancel (`.btn-cancel`):** Transparent bg, border `var(--border)`, muted text. Subtle hover darkening.
- **Icon (`.btn-icon`):** 36×36px circle, transparent bg, `var(--text3)` icon. Hover: `var(--bg3)`. No shadow.
- **Send:** 36×36px circle, emerald gradient, white icon. Spring animation on hover (`scale(1.08)`).
- **FAB:** 52px circle, emerald gradient, rotates 90° on hover. Fixed position.

### Chat Bubbles
- Align right (self), max-width 84%.
- Background: `var(--bubble)` + 1px border `var(--border)`.
- Border-radius: `18px` with `border-bottom-right-radius: 4px` for message tail.
- Starred: 3px left border `var(--gold)`.
- Pinned: 3px left border `var(--green)`.
- Selected: emerald outline + tinted bg.
- Animation: `bubbleIn` 180ms — scale(0.94)→scale(1) + translateY(6px)→0.

### Bottom Sheets (Modals)
- `border-radius: 24px 24px 0 0`.
- Handle: 34×4px pill, `var(--border2)`, centered.
- Backdrop: `rgba(0,0,0,0.52)` with `fadeIn`.
- Slide up animation: `slideUp 220ms cubic-bezier(.4,0,.2,1)`.
- Safe-area padding bottom.

### Search Bar
- Background: `var(--bg3)`, border `var(--border)`, radius 12px.
- Focus: emerald border + 3px emerald glass ring.
- No shadow at rest; only focus ring on active.

### Tags
- `.tag-chip`: `var(--accent-bg)`, `var(--accent)` text, `rgba(2,132,199,0.20)` border, 8px radius.
- `.tag-pill` (filter bar): active state gets emerald fill with white text + glow shadow.

### Topic Avatars
- 50×50px, `border-radius: 14px`.
- Background: custom color per topic.
- Shadow: `var(--shadow-xs)`.

---

## 8. Dark Mode Rules

1. Dark is the **primary** experience — test and design dark first.
2. Background goes to `#0c0d10`, never pure black.
3. Cards use `#131417` — visible but not garish.
4. Borders are subtle: `#1e2026`.
5. Green becomes `#10b981` (brighter, still readable on dark).
6. Text levels: `#f1f2f4` / `#b0b4bc` / `#6b7280` / `#4b5563`.
7. Shadows increase opacity: use `rgba(0,0,0,0.40–0.64)`.
8. All transparent overlays: multiply saturation by 1.4.

---

## 9. Animation Guidelines

### Timing Functions
```
--t:        0.14s cubic-bezier(.4,0,.2,1)     — standard micro interaction
--t-spring: 0.3s  cubic-bezier(.34,1.56,.64,1) — playful spring (FAB, bounce)
--t-slow:   0.3s  cubic-bezier(.4,0,.2,1)      — theme transitions, larger moves
```

### What Gets Animated
| Element | Animation | Duration |
|---------|-----------|----------|
| Chat bubble enter | `bubbleIn` scale+translate | 180ms |
| Modal open | `slideUp` | 220ms |
| FAB hover | scale(1.10) + rotate(90°) | 300ms spring |
| Toast enter | `toastIn` scale+translate | 200ms spring |
| Send button | scale(1.08) on hover | 120ms |
| Page transitions | opacity fade | 140ms |
| Theme switch | background/color | 180ms |

### What NOT to Animate
- Layout shifts
- Icon size changes
- Scroll position
- Text content changes

---

## 10. Design Tokens — Full Reference

```css
/* Motion */
--t:        0.14s cubic-bezier(.4,0,.2,1);
--t-spring: 0.3s  cubic-bezier(.34,1.56,.64,1);
--t-slow:   0.3s  cubic-bezier(.4,0,.2,1);

/* Radius */
--r:    14px;
--r-sm: 10px;
--r-lg: 18px;
--r-xl: 24px;

/* Typography */
font-family: 'Inter', -apple-system, sans-serif;
font-feature-settings: "cv02","cv03","cv04","cv11";
-webkit-font-smoothing: antialiased;
```

See `src/App.css` `:root` block for the complete token set.

---

## 11. Tailwind Theme Configuration

```js
// tailwind.config.js (if migrating)
module.exports = {
  theme: {
    extend: {
      colors: {
        green: {
          DEFAULT: '#059669',
          light:   '#10b981',
          dark:    '#065f46',
          deep:    '#047857',
          50:      '#ecfdf5',
        },
        accent: { DEFAULT: '#0284c7', light: '#38bdf8', bg: '#f0f9ff' },
        surface: {
          1: '#f8f9fb', 2: '#ffffff', 3: '#f1f3f6', 4: '#e8eaee',
        },
        dark: {
          1: '#0c0d10', 2: '#131417', 3: '#1a1c21', 4: '#222428',
        },
        border: { DEFAULT: '#e5e7eb', strong: '#d1d5db' },
      },
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
        mono: ['Fira Code', 'Cascadia Code', 'Consolas', 'monospace'],
      },
      fontSize: {
        'app-title': ['30px', { lineHeight: '1.1', letterSpacing: '-0.9px', fontWeight: '900' }],
        'page-h':    ['19px', { lineHeight: '1.2', letterSpacing: '-0.5px', fontWeight: '800' }],
        'card-h':    ['14.5px', { lineHeight: '1.4', fontWeight: '700' }],
        'body':      ['14.5px', { lineHeight: '1.58', fontWeight: '500' }],
        'label':     ['13px',   { lineHeight: '1.4', fontWeight: '600' }],
        'caption':   ['11px',   { lineHeight: '1.4', fontWeight: '600' }],
        'micro':     ['10px',   { fontWeight: '800', letterSpacing: '1.2px' }],
      },
      borderRadius: {
        sm: '10px', DEFAULT: '14px', lg: '18px', xl: '24px', '2xl': '28px',
      },
      boxShadow: {
        xs: '0 1px 2px rgba(15,23,42,0.04)',
        sm: '0 1px 3px rgba(15,23,42,0.06)',
        md: '0 4px 12px rgba(15,23,42,0.08)',
        lg: '0 8px 28px rgba(15,23,42,0.12)',
        xl: '0 20px 56px rgba(15,23,42,0.16)',
        green: '0 4px 18px rgba(5,150,105,0.24)',
        'green-lg': '0 8px 28px rgba(5,150,105,0.30)',
      },
      animation: {
        'bubble-in': 'bubbleIn 0.18s ease both',
        'slide-up':  'slideUp 0.22s cubic-bezier(.4,0,.2,1)',
        'toast-in':  'toastIn 0.2s cubic-bezier(.34,1.56,.64,1)',
        'fade':      'fadeIn 0.14s ease',
        'spin-fast': 'spin 0.7s linear infinite',
        'shimmer':   'shimmer 1.5s linear infinite',
        'pulse-dot': 'auraPulse 2s infinite',
      },
    }
  }
}
```

---

## 12. Figma Style Guide

### Auto Layout
- All components use 8px grid base.
- Frames: `clip content: false` unless scroll container.
- Spacing: use `Gap` not manual spacing.

### Component Organization
```
Chatself/
├── Foundations/
│   ├── Colors       (all design tokens as styles)
│   ├── Typography   (all text styles)
│   ├── Shadows      (all effect styles)
│   └── Icons        (as SVG components)
├── Components/
│   ├── Bubbles/     (text, image, link, file, audio, video)
│   ├── Navigation/  (bottom nav, header, breadcrumbs)
│   ├── Inputs/      (search, textarea, modals)
│   ├── Cards/       (topic item, stat card, settings row)
│   ├── Buttons/     (primary, cancel, icon, send, FAB)
│   ├── Modals/      (bottom sheet, overlay)
│   └── Feedback/    (toast, skeleton, loading spinner)
├── Patterns/
│   ├── Home Screen
│   ├── Topic View
│   ├── Profile
│   ├── Auth
│   └── Empty States
└── Specs/
    ├── Spacing scale
    ├── Motion guide
    └── Dark/Light comparison
```

### Naming Convention
- Layers: `ComponentName/Variant/State` (e.g. `Button/Primary/Hover`)
- Colors: match CSS token names exactly
- No unnamed rectangles or frames

### Variants
Every component has: `Light/Default`, `Light/Hover`, `Light/Active`, `Dark/Default`, `Dark/Hover`, `Dark/Active`.

---

## Bug Fix Summary

| # | Bug | Fix |
|---|-----|-----|
| 1 | Link preview stuck loading | Multi-proxy with 6s timeout; always sets `linkPreviewDone: true` |
| 2 | Audio upload not working | Added MP3/M4A/WAV/OGG MIME detection; Cloudinary `raw` upload type; custom player UI |
| 3 | Audio sharing broken | SW `share_target` uses `*/*` accept; audio saved as `type: "audio"` consistently |
| 4 | Google Search triggered | `contextmenu` + `selectstart` suppressed globally; long press uses custom timer |
| 5 | Extra keyboard toolbar | Removed via `-webkit-appearance: none`; input bar uses `dvh` layout |
| 6 | Long press menu broken | Custom 500ms timer → bottom sheet context menu, no browser interference |
| 7 | Multi-file not grouped | `doUploadBatch` uploads in parallel, saves same `groupId` + `groupCount` |
| 8 | Chatself icon missing | New emerald SVG favicon; manifest uses SVG icons |
| 9 | Mobile not full screen | `100dvh` everywhere; `viewport-fit=cover`; safe-area env() insets |
| 10 | Real-time refresh | Firebase `onSnapshot` used for all reads; no manual refresh required |
