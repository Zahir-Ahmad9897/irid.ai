# Design decisions

## Three candidate directions

1. **Examination ledger.** Use the reading rhythm of an examination register, with ruled rows, a clear title and narrow columns for marks, targets and status. Treat each course file as a record with the state and revision in a fixed position.
2. **Calibration bench.** Use paired value and threshold readouts, small reference marks and a bold readout reserved for the measurement under review. Put camera readiness, signal quality and review state in a disciplined side band.
3. **Accreditation folio.** Use the hierarchy of a bound evidence file, with section indexes, document headers and margin notes for origin and approval. Arrange published files and supporting material like a review packet.

Choose **Examination ledger**. It gives attendance, marks, attainment, timetable slots and identity directories a shared reading pattern familiar to university operators. The calibration bench is stronger for camera measurements than for long academic forms. The accreditation folio makes evidence easy to inspect, but its document framing gives routine teacher actions less space.

## Proposed foundation

- **Type.** Source Sans 3 for text at weights 400, 600 and 700, and IBM Plex Mono at 400 for marks, percentages, IDs and times. Use tabular lining figures for comparisons. Target 32/40 px for page titles, 24/32 for major sections, 18/24 for subsections, 16/24 for standard reading, 14/20 for controls and tables, and 12/16 for metadata. Evaluate approved local font assets and their licensing in Phase 1 before making a font change.
- **Palette.** Start with warm paper `#F7F4ED`, white register surfaces and ink `#20251F`. In dark mode use a nearly black warm canvas `#191B18`, a raised surface `#242722` and paper text `#F3EFE5`. Prototype brass `#76530F` on light and `#D5B16A` on dark for primary actions, focus and key emphasis. Use labeled green, ochre and red status treatments. Validate each applied pair, including borders and focus against selected rows, before shipping tokens. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)
- **Density.** Target 32 px compact rows for read-only desktop registers, 40 px default rows for operator tables and 48 px comfortable rows for touch-first lists and review. Keep at least 24 px targets and 44 px touch primary actions, even in compact data views.
- **Four recurring details.** Ruled registers with a strong header rule. Compact text-and-icon state stamps for draft, approved and reopened records. Margin annotations beside provenance and review metadata when available. Aligned result and target pairs such as `57.5% / target 60%` with the sampled denominator where present.
- **Hierarchy.** Put the first permitted action beside the workspace title or working record. Group other actions lower and keep irreversible actions away from the primary path. Use short, named groups for long OBE forms. Keep all underlying routes, permissions and submit behavior intact.
- **States.** Use measured feedback such as “Ready for review” or “3 records pending” when the record supports it. Distinguish missing from zero in the UI and align similarity output with the available acceptance threshold.

## Phase 1 foundation decisions

- Use warm paper and dark ink with a separate brass focus token. CSS owns the theme, typography, spacing, corner radii, elevation, motion and control heights. Tailwind utilities reference those tokens. The dark theme uses a light brass fill with dark text for standard primary buttons. Existing filled utilities use a darker companion fill because their call sites use light text. Status text and solid danger or success fills likewise have separate tokens.
- Serve upright Source Sans 3 and IBM Plex Mono locally, with SIL Open Font License 1.1 notices in `frontend/public/fonts/`. Source Sans 3 is an Adobe variable WOFF2 (release commit `87b37a2`). IBM Plex Mono uses the regular complete WOFF2. System fallbacks cover scripts outside the bundled faces. Numeric register cells align by logical end and use tabular lining figures. [Source Sans upstream](https://github.com/adobe-fonts/source-sans/tree/87b37a2daaed80fcb8e8ccb0085c4d72ddade12e) · [IBM Plex Mono upstream](https://github.com/IBM/plex/tree/master/packages/plex-mono)
- Show 32, 40 and 48 px register rows. A scroll region is keyboard-focusable, with its own accessible name and a sticky ruled header. Controls use a 44 px minimum height. The state stamp pairs text with an icon. Field errors are associated with their control.
- Use a native modal dialog for the existing shared modal entry points. Opening moves focus to the close button and makes the background inert. Escape, the close button and a backdrop click request dismissal through the existing callback. Closing restores focus to the trigger when it is still mounted. Tabs use manual activation, with logical arrow movement, Home and End, a single tab stop and disabled-tab skipping.
- Adopt primitives through the shared data grid, notification surfaces, confirmation dialog and loading placeholders. The PageHeader, tabs and state stamp appear in the foundation specimen and are available to later shell and workflow passes. The specimen has a separate local build entry. It uses synthetic examples and the regular frontend bundle has no specimen route.

### Acceptance evidence

- Text on supported token surfaces meets 4.5:1. Control outlines and keyboard focus rings meet 3:1 on their specified backgrounds. See [A11Y.md](A11Y.md).
- In a browser, labeled controls and inline errors associate correctly, the specimen reflows at 320 px, and reduced-motion preferences suppress visible animation. Keyboard users can switch tabs, close a modal and restore focus, and launch and dismiss a toast. See [VERIFICATION.md](VERIFICATION.md).
- Shared consumers retain the data, callbacks and authorization flows already owned by their routes. The synthetic frontend run exercises render and keyboard behavior. It uses no biometric, session or account data from a live service.

## Phase 2 app shell

Use the existing role and entitlement filters for the desktop rail. Keep account controls accessible below the scrollable links. Use the ledger page-title scale on signed-in screens. Closing the drawer on a switch to desktop releases the main landmark and restores page scrolling.

## Phase 3 · Authentication sheet pattern

Options: (a) keep the Phase 1 rounded card with an icon tile, (b) a two-column split with a marketing panel, (c) a single ruled register sheet. Chose (c): it matches the Examination ledger direction, has no decorative content, and holds at 320 px without a second layout. The sheet has a 4 px ink top rule, a mono kicker naming the operation, a 2 px rule under the title and 1 px rules between sections (form, alternative method, footer). The other public auth pages (signup, two-factor, recovery, verification, invitation) will reuse the same `auth-sheet` classes so each one reads as a page of the same register.

## Rebrand · SSMS logo (2026-11-29)

The product is renamed from irid.ai to **SSMS · Smart Security & Management System**. The logo is the owner-supplied circular badge (`frontend/public/ssms-logo.png`, also `docs/assets/ssms-logo.png`). `BrandMark.jsx` renders it in the sidebar, the public header and the landing preview, and the same file serves as the favicon.

The rename covers what people see: page titles, wordmarks, footers, email subjects, the authenticator-app issuer, the API docs title, and export file names. Internal identifiers keep the `iridai` prefix on purpose: database and role names, the JWT audience `iridai-api`, the Postgres tenant setting, the vector-ID namespace, the Qdrant collection, and browser storage keys. Renaming those would sign people out, drop saved drafts, and change idempotency keys for existing enrollments.
