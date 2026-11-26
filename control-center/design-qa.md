# Design QA

**Current source visual truth:** `C:\Users\eu\AppData\Local\Temp\codex-clipboard-7c4b42fc-aab4-4c49-8a97-58400421a587.png` (461 × 318 px; light ivory theme). The earlier layout reference was `C:\Users\eu\AppData\Local\Temp\codex-clipboard-1c3ac305-d1d0-429e-adfc-41244f2ebb7f.png`.

**Implementation:** `http://127.0.0.1:5173/`, overview page in SIMULATION mode with a live simulated device. An initial browser capture was visible at 568 × 907 px; it is not saved as a file. A post-fix screenshot could not be captured, so there is no implementation screenshot path.

**Comparison status:** No implementation screenshot could be captured for the current theme. Screenshot capture from the in-app browser failed, so a same-size side-by-side comparison against the 461 × 318 source was not possible. The page accessibility snapshot confirms the overview rendered, but does not verify its colors or visual layout.

## Findings

- [P2] Small viewport sidebar initially covered most of the dashboard.
  - Location: `apps/web/src/App.tsx`, initial `collapsed` state.
  - Evidence: the first 568 × 907 capture showed the sidebar open over the narrow viewport, leaving the dashboard content clipped.
  - Impact: the main status and signal panels were difficult to inspect on a narrow screen.
  - Fix made: initialize the sidebar as collapsed when the viewport is 850 px wide or less. The updated page's accessibility snapshot still showed the dashboard content and navigation, but the browser could not capture a visual after this change.

## Required fidelity surfaces

- **Typography:** Retains the app's existing sans-serif and monospace typography. Pixel-level comparison is blocked.
- **Spacing and layout:** Reorganized into status and articulation panels above a real-time signals panel. Desktop proportions and post-fix narrow-screen appearance are not visually verified.
- **Colors and tokens:** Changed the default theme to warm ivory with muted drafting-blue borders, text, and chart axes, plus restrained green status accents. Pixel-level comparison is blocked.
- **Image and asset fidelity:** Reuses the app's two-joint digital twin and icon set. The supplied reference depicts a different, multi-joint arm, so the implementation preserves this project's real hardware representation.
- **Copy and content:** Uses the project's actual two servo angles, IR sensor, cycle state, connection, and telemetry. It does not imply current or temperature sensors that the project does not provide.

## Implementation checklist

- [x] Adjust overview layout and styling to the reference composition.
- [x] Make the navigation start collapsed on narrow viewports.
- [x] Build the web bundle directly with Vite.
- [x] Type-check the changed web source files.
- [ ] Capture the page with the ivory theme at a matching viewport and compare it side by side with the source.
- [ ] Verify the narrow viewport visually after the responsive fix.

## Build note

The direct Vite production build succeeded, and the changed web source passed a targeted TypeScript check. The repository's full `npm run build` remains blocked by a Vite type mismatch between the root and web-workspace installations in `apps/web/vite.config.ts`. `npm ci` also reports that the cloned lockfile is out of sync with `package.json`; dependencies were installed without changing the lockfile. Tests were not run.

**final result: blocked** — the browser could not produce a screenshot of the current theme for visual comparison.
