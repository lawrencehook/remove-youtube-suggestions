# Agent Notes (`remove-youtube-suggestions`)

Code-level constraints for agents working in this repo:

- **`src/content-script/main.css`:** Most hide rules share a single comma-separated `display: none !important` selector list. **Never nest `:has()` inside `:has()`** — invalid CSS drops the entire rule block. Use flat descendant selectors inside `:has(...)`.
- **Members-only vs. paid movies:** YouTube reuses `badge-shape.ytBadgeShapeCommerce` for both Members-only videos and paid movies ("Buy or rent"). Target Members-only via `.ytBadgeShapeIcon` (locale-independent) rather than bare `.ytBadgeShapeCommerce`.
- **Analytics:** Extension analytics use lightweight GA4 Measurement Protocol rather than bundling a third-party analytics SDK.
