# pipeline-graph

Draws a `src-bundle` on the canonical bundle bus as an ordered flow diagram recovered directly from the bundle's hypergraph:

- **Step order**: topological stages computed dynamically from `precedes` and `feeds_into` edges (falling back to `state_change` edges when a bundle has no explicit `precedes` / `feeds_into` predicates). Keeps zero copy of step names or execution order.
- **Containment phases**: non-overlapping phase enclosures around steps from `containment` edges (`phase_contains_steps` and other containment predicates), reversible when folded or unfolded in the bundles drawer. Prompt sections (`system_type === "prompt_section"` / `prompt_contains_sections`) stay scoped to prompt artifacts rather than being drawn as pipeline step stages.
- **Who does each one**: actor cards plus per-step actor and governor pills recovered from `carries_out` and `governs` edges, along with optional `i2t:calls` function targets and `i2t:input_kind` front-door tags.
- **Layout switches**: `wrapped` (balanced multi-column wrapping of long sequential chains), `horizontal` (`left → right`), and `vertical` (`top ↓ bottom`), plus toggles for callable subtitles, side-lane artifacts, wire display, and edge labels.
- **Bundle projections & OSC sync**: records derived coordinates and promotes dragged node adjustments to a versioned `pipeline-graph` projection in the bundle; syncs hover and click focus over `/bundle/*/select` and `/bundle/*/focus`.
