# Maintained frontend sources

Edit the feature fragments listed in `manifest.json` or the DOM-free `evidence-coordinator.mjs`. Run `node tools/build-frontend.mjs` from the project root, then `node tools/build-frontend.mjs --check`. `app.js` is generated; it is shipped so launchers never need a build step. Feature fragments currently share one lexical scope and depend on manifest order. Do not add import/export syntax to fragments. Keep pure, independently testable logic in explicitly bundled modules, with matching tests. The server exposes only the existing generated script, not this directory. Preserve data and authorization boundaries. See V13.2-START-HERE.md.

V13.3 adds `21-workspace-preferences.js`; see V13.3-START-HERE.md for its presentation-only scope and the shared graph and infrastructure interaction refinements.

V13.4 adds the pure `diagnostic-engine.mjs`, bundled before workspace fragments. Diagnostic rendering stays in `02-activity-archive.js` with log identity maintained by the existing live core. No separate runtime service or new network requests.

V13.5 adds the pure `pipeline-intelligence.mjs`, bundled before workspace fragments; analysis and recorded comparison do not write data or schedule checks. See V13.5-START-HERE.md.

V13.6 adds the pure `recovery-engine.mjs`, bundled before the feature fragments, with advisory local/remote recovery interpretation. See V13.6-START-HERE.md.
