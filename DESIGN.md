# DESIGN.md — อีซูซุ ตั้งเซียฮวด Design System

## Visual Direction
**Architectural Showroom Authority** — Precision automotive retail that balances Isuzu's high-energy red performance heritage with อีซูซุ ตั้งเซียฮวด's local institutional trust. Crisp architectural light surfaces (`#FFFFFF` / `#F7F7F8`) give vehicle photography and pricing tables maximum legibility under bright outdoor/mobile viewing, anchored by deep obsidian contrast bands (`#111318`) for the hero showcase, footer, and high-impact showroom moments, and accented by Tang Sia Huat's signature Deep Navy (`#0F2440`) and restrained Metallic Champagne Gold (`#C69B4B`) for heritage and trust markers.

## Color System
| Role | Token | Hex | Usage |
|---|---|---|---|
| Primary Action | `brand-red` | `#E11D24` | Primary CTAs, active nav indicator, key badges |
| Primary Bright | `brand-red-bright` | `#ED1C24` | High-emphasis promotional highlights |
| Primary Hover | `brand-red-hover` | `#C4161D` | Hover/pressed state for red buttons |
| Dealer Secondary | `brand-navy` | `#0F2440` | Trust strips, institutional badges, secondary emphasis |
| Heritage Accent | `brand-gold` | `#C69B4B` | Subtle divider lines, milestone/award accents (sparingly) |
| LINE Action | `brand-line` | `#06C755` | LINE OA contact buttons only |
| Light Ground | `surface-white` | `#FFFFFF` | Primary cards, navbar, clean catalog ground |
| Canvas Ground | `surface-canvas` | `#F7F7F8` | Alternating light sections, form backdrops |
| Dark Contrast | `surface-obsidian` | `#111318` | Hero, TopBar, Footer, dark showcase bands |
| Dark Elevated | `surface-graphite` | `#1A1D24` | Cards/controls inside dark bands |
| Primary Ink | `ink-primary` | `#111318` | Headings & primary copy on light ground |
| Secondary Ink | `ink-secondary` | `#474D59` | Body descriptions on light ground (≥4.5:1) |
| Inverse Ink | `ink-inverse` | `#F8F9FA` | Headings & copy on obsidian/navy ground |
| Inverse Muted | `ink-inverse-muted` | `#B8C0CC` | Secondary copy on dark ground (tinted cool-slate) |

## Typography
Loaded via `next/font/google` with CSS variables on `<html>`:
- **Headings (`--font-kanit`):** `Kanit` (600, 700) — bold geometric Thai display voice, `text-wrap: balance`, tight display tracking (`-0.02em`).
- **Body (`--font-noto-sans-thai`):** `Noto Sans Thai` (400, 500, 600, 700) — high-legibility Thai UI & editorial body copy, generous line-height (`1.65`), 65–75ch measure.
- **Numbers & Prices (`--font-inter`):** `Inter` (400, 500, 600, 700) with `font-variant-numeric: tabular-nums` — crisp alignment for vehicle prices, down payments, interest rates, and phone numbers.

## Component Grammar
- **Buttons:** `rounded-lg` (8px), min-height `44px` for touch comfort. Variants: `primary` (solid `#E11D24`), `secondary` (outlined `#0F2440` or `#111318`), `navy` (solid `#0F2440`), `line` (solid `#06C755`), `ghost`. Clear `focus-visible` ring (`2px solid #E11D24`, `offset 2px`).
- **Cards:** `rounded-xl` (12px) or `rounded-2xl` (16px), `1px solid #E5E7EB`, soft multi-layered elevation (`shadow-card`), studio radial-gradient backdrop (`from-[#F2F3F5] via-[#FAFAFB] to-[#FFFFFF]`) behind car cutouts. Never nest cards inside cards; never use one-sided colored border bars.
- **Section Headings:** Direct, confident headings without eyebrows/kickers above them. Generous top spacing (`pt-16 lg:pt-24`), tighter gap between heading and subtitle.
- **Icons:** `lucide-react` exclusively (consistent 1.75px stroke); never use raw emojis as UI icons.
- **Motion:** Framer Motion `MotionReveal` using exponential ease-out `[0.16, 1, 0.3, 1]` and `useReducedMotion()` support. Content remains accessible if reduced motion is enabled.
- **Browser Surfaces:** Themed `::selection` (Isuzu Red tint), custom scrollbar, `caret-color`, `text-underline-offset`, and `tabular-nums` utility.

## Layout & Navigation Shell
1. **TopBar:** Obsidian `#111318` slim utility strip with live Asia/Bangkok Open/Closed badge, clickable hotline, and LINE OA quick link.
2. **Navbar:** Sticky white translucent header (`h-16 lg:h-[72px]`), dealer logo mark + wordmark, 8 clear routes, solid red CTA ("รับข้อเสนอ / จองทดลองขับ"), and full-screen mobile drawer.
3. **MobileStickyBar:** Fixed bottom 3-action bar (`lg:hidden`) with safe-area padding: โทร / LINE / จองทดลองขับ.
4. **FloatingWidgets:** Desktop-only floating Call + LINE stack (bottom-right) and PDPA Cookie Consent banner (bottom-left/full-width) persisted in `localStorage`.
5. **Footer:** Quick-action conversion strip + obsidian 4-column footer with branch summary, sitemap, social channels, authorized dealer statement, and copyright.
