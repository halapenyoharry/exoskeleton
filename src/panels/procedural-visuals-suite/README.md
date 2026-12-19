# Procedural visuals suite (deprecated)

Deprecated 2026-12-16 in favour of the procedural image panel
(`src/panels/procedural-image/`, registry id `procedural-image`).

The five panels here (`procedural-visuals-control`, `procedural-visuals-manifold`,
`procedural-visuals-balls`, `procedural-visuals-fountain`,
`procedural-visuals-recursive`) are no longer offered: not in the ⊞ menu, the +
picker or the Everything preset, and the "Procedural Lab" preset opens the
procedural image panel instead. They stay registered (`deprecated: true` in
`src/persistence/default-layout.ts`), so a saved workspace that already holds one
still restores it and it still works.

Do not move or delete files in this folder yet: the procedural image panel
imports `manifold-scene.ts` and other pieces from it. Only the procedural image
panel is maintained.
