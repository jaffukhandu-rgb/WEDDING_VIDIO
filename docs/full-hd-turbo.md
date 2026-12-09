# Full HD Turbo — controlled integration

The server still defaults to the original 540×960, 30 FPS screenshot path. The
new route selection is internal to both existing render endpoints; no API key,
published template, database, audio policy or customer form changes are needed.

**Do not enable on a public deployment until full acceptance testing is complete.**

- `WEDDING_FULL_HD_TURBO=1`: opt in to 1080×1920 at 30 FPS for both endpoints.
  The original CSS viewport remains 540×960; native device scale factor is 2.
- `WEDDING_TURBO_APPROVED_HASHES`: comma-separated SHA-256 hashes of individually
  tested templates. For customers, hash the exact stored master HTML; for admin
  raw exports, hash the exact prepared HTML being exported. An empty list
  means Full HD reference rendering only. Do not approve untested templates.
- Unsupported or failed hybrid jobs fall back to the Full HD reference method,
  using a fresh browser and encoder. There is no silent 540p downgrade.
- Hybrid uses the existing FFmpeg and Playwright installation, not the Python lab.
- The feature flag controls the whole renderer instance. Use a separate local
  test instance or a staging environment, not a public rollout.
- GET /api/health reports renderOutput. Successful MP4 responses expose
  X-Render-Mode, X-Render-Width, X-Render-Height and X-Render-Duration.

## Acceptance checklist

Run `npm test` and `npm run build` with the actual project installed.
First confirm disabled-flag legacy exports. On a staging instance with the flag
enabled and no approved hashes, check Full HD reference exports. Only after
comparing the complete hybrid and reference output of a specific template in
the isolated lab should its exact source hash be approved for further staging
tests. Check every scene, movable stickers at multiple positions, blank and
long guest names, uploaded photos, Arabic text, short/long music, frame count,
source duration, failed hybrid recovery, request cancellation and actual speed.
Use the same source footage, host, resolution and FPS when benchmarking.
Do not approve a template based only on its initial scene.

Rollback: unset WEDDING_FULL_HD_TURBO (or set it to 0), unset the approval list,
and restart the renderer. No migration, template edit or asset deletion is required.
