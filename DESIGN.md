# irid.ai Design System (Tactical Operator)

## Brand Principles
- **Precision**: Pixel-perfect alignment, monospace fonts for data, and sharp bounding boxes.
- **Trust & Security**: Clean white surfaces, distinct semantic colors, and absence of generic SaaS fluff.
- **Intelligence**: High density, structured information architecture, and real-time operational awareness.
- **Calmness**: Low-contrast UI borders, subtle gradients only where meaningful, minimizing visual noise.

## 1. Color Palette

### Base Surfaces (White/Slate)
- **Background**: `#FEFEFE` (Application base)
- **Surface Base**: `#F8FAFC` (Sidebar and subdued regions)
- **Surface Elevated**: `#FFFFFF` (Modals and dropdowns)
- **Surface Card**: `#FFFFFF` (Interactive cards)
- **Surface Hover**: `#EEF6F6`
- **Authentication Background**: `#FEFEFE` (White page background)
- **Authentication Card**: `#FFF9F0` (Subtle cream, login and sign-up card only)

### Text
- **On-Surface**: `#0F172A` (Primary text)
- **On-Surface-Variant**: `#475569` (Secondary text)
- **On-Surface-Muted**: `#64748B` (Disabled, low priority)

### Accents & Status
- **Primary (Cobalt)**: `#2563EB` (Actionable elements, active states)
- **Primary Soft**: `rgba(37, 99, 235, 0.15)`
- **Secondary (Teal)**: `#0F766E` (Secondary actions and supporting accents)
- **Success/Match/Live (Emerald)**: `#10B981`
- **Error/Spoof (Crimson)**: `#E11D48`
- **Warning/Uncertain (Amber)**: `#F59E0B`
- **Info**: `#3B82F6`

### Borders
- **Subtle**: `rgba(255, 255, 255, 0.08)`
- **Hover**: `rgba(255, 255, 255, 0.16)`

## 2. Typography
- **UI Font**: `Inter`, system-ui, sans-serif
- **Data Font**: `Roboto Mono`, `JetBrains Mono`, monospace (used for similarity scores, liveness scores, IDs).
- **Hierarchy**:
  - Display: 32px, 700
  - Headline: 24px, 600
  - Body (Large): 16px, 400
  - Body (Small): 14px, 400
  - Label: 12px, 600
  - Data: 13px monospace

## 3. Spacing & Grid
- **Scale**: `4px` (xs), `8px` (sm), `16px` (md), `24px` (lg), `32px` (xl).
- **Layout**: Dense information architecture. Minimal padding on data grids to allow more rows to be visible.
- **Application Shell**: Fixed role-aware sidebar on desktop, fixed header with current route and session state, accessible drawer navigation on mobile, and a compact footer for operational/privacy context.

## 4. Components & Elevation
- **Cards**: Flat with subtle 1px border. No drop shadows for flat elements.
- **Elevation**: Level 2 (`0 4px 12px rgba(0,0,0,0.5)`) for tooltips/dropdowns. Level 3 (`0 10px 30px rgba(0,0,0,0.6)`) for Modals.
- **Corners**: `4px` (sm) for small inputs, `8px` (md) for buttons/cards, `12px` (lg) for larger containers.

## 5. Biometric Visualizations
- **Bounding Boxes**: Use corner brackets (L-shapes at the corners) instead of full rectangular borders for a HUD/precision feel.
- **Labels**: Rendered as attached tags to the bounding boxes with monospace text for scores. 

## 6. Motion
- **Duration**: Fast (150ms) for UI interactions.
- **Easing**: Ease-out for appearing elements, ease-in for disappearing.
- **Animations**: Subtle glow pulses for scanning states, never decorative bouncy animations.
