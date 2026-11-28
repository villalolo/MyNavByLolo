2026-11-28 08:33 | nav-advisor | START | Task C brief: Quitter button (POST /api/shutdown + window.close) sent to nav-coder | nav-coder
2026-11-28 08:33 | nav-advisor | DECISION | User rule: every UI change gets a preview-pane visual + console check before DONE | -
2026-11-28 08:33 | nav-coder | START | Task C: Quitter button, POST /api/shutdown with job guard, tests, browser check | -
2026-11-28 08:38 | nav-coder | DONE | Task C: Quitter button + POST /api/shutdown (409 job guard, onShutdown), 12 new tests pass, suite 693/12 known drift/5 skip, preview-pane + Chrome checks OK (server exit 0) | nav-advisor review
2026-11-28 08:47 | nav-advisor | START | Task D brief: quit dialog with Sauver / Quitter sans sauver | nav-coder
2026-11-28 08:47 | nav-coder | START | Task D: quit dialog, currentRouteDocument refactor, dirty detection, tests, preview check | -
2026-11-28 08:56 | nav-coder | DONE | Task D: quit dialog (Sauver et quitter / Quitter sans sauver / Annuler), dirty rule on route document; suite 717/700/12 known drift/5 skip; preview-pane checks OK, test route removed | nav-advisor review
2026-11-28 08:45 | map-startup | START | Startup map speed: show a 100% JPEG of the PDF chart while PDF.js tiles render | -
2026-11-28 09:05 | map-startup | DECISION | Browser-generated JPEG, cached server-side in runtime/map-preview/ per startup background, invalidated by PDF size/mtime, page/scale and filter signature; hidden when live filter differs | -
2026-11-28 09:22 | map-startup | DONE | CODEX-092 startup JPEG preview: chart visible 0.6 s vs 8.9 s, tiles unchanged; 8 new tests, suite 719 pass / 12 known drift; preview-pane checks OK (alignment, zoom/pan, filter, satellite, console) | nav-advisor review
2026-11-28 09:44 | nav-advisor | START | Tasks E (test drift) + F (quick wins) sent to AG1 | AG1
2026-11-28 09:44 | AG1 | START | Task E: fix 12 drifting tests (test files only) | -
2026-11-28 09:46 | AG1 | DONE | Task E: test drift fixed (notam-cache clock, routes harness currentCalculationModel, sidebar regex); suite 725/720/0 fail/5 skip | nav-advisor review
2026-11-28 09:46 | AG1 | START | Task F: F1 TAF/METAR trend wording, F2 POI engine-failure field, F3 Fb/Fv per leg in CALCULS | -
2026-11-28 09:54 | AG1 | DONE | Task F: F1 trends (4717a1b), F2 POI engine-failure-field (ee0d8ca), F3 Fb/Fv CALCULS (8764e18); suite 732/727/0 fail/5 skip; pane + Playwright visual OK, no console errors | nav-advisor review
2026-11-28 09:55 | AG1 | DONE | Task F fix: CODEX entry renumbered 092 → 094 (092 = AG2 startup preview, 093 reserved for Task G) | nav-advisor
2026-11-28 10:05 | nav-advisor | START | Task H POI corridor fix sent to AG1 | AG1
2026-11-28 10:05 | AG1 | START | Task H: POI corridor tolerant of extrapolated route points, 5 km default, N/M count | -
2026-11-28 10:16 | AG1 | DONE | Task H: corridor accepts extrapolated route points (approximate message), 5 km default, N/M count, readable status; no 2nd bug on inside routes; suite 0 fail | nav-advisor review
