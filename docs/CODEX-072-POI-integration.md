# CODEX-072 — POI subsystem and integration contract

## Integrated application behavior

POIs are independent WGS84 visual landmarks. The main **POI** domain mounts the local catalogue panel. The server registers `/api/pois` and serves the POI modules and stylesheet; the ignored runtime catalogue is `nav/poi/pois.json`. The panel supports search/category filtering, global/category/individual visibility, CRUD, selection, JSON import/export, and **Centrer sur la carte**. Its corridor display is optional and defaults to 20 km on each side.

The ROUTE PDF layer is a page-sized HTML overlay in `#mapContainer`; its coordinates are calibrated map units multiplied by PDF zoom. ROUTE satellite uses `geoToScreen()` and the satellite viewport dimensions. AROME PDF uses the active AROME transform and zoom in the map-sized POI layer between route and wind layers. AROME satellite uses its own geographic map projection and screen-sized overlay. Every PDF projection round-trips through `pdfToGeographic()` and omits extrapolated or mismatched points. The corridor filters display only; it never edits or deletes records. POI CRUD, visibility, selection, and corridor changes redraw markers without requesting GRIB or refreshing satellite tiles.

## Architecture and record format

- `js/poi-model.mjs` owns validation, the stable category catalogue, creation/update helpers, collection schema, and local filtering.
- A record is `{ id, name, category, latitude, longitude, description, visible, createdAt, updatedAt }`. Coordinates are decimal WGS84 degrees. IDs use stable UUIDs by default; edits preserve ID and creation time.
- Categories have stable IDs and French labels: `cathedral`, `church`, `castle`, `historic-monument`, `factory`, `industrial-complex`, `chimney`, `silo`, `roundabout`, `interchange`, `bridge`, `railway-junction`, `lake`, `reservoir`, `dam`, `terrain-feature`, and `other`. Each also supplies a distinct map glyph. Categories are catalogue entries, not separate tables.
- `js/poi-store.cjs` stores `{ format: "mynavai-pois", version: 1, pois: [...] }` in `nav/poi/pois.json` beneath the supplied application root. `/nav/poi/` is ignored by Git before the API enables writes.
- Writes validate the full collection, take an exclusive lock file, write and fsync a unique temporary file, and atomically rename it. Lock contention times out with an explicit error. No stale lock is removed automatically, avoiding unsafe lock theft after a slow/crashed writer; an operator can remove a confirmed abandoned `pois.json.lock` while the application is stopped. Store operations serialize within one process and lock across store instances/processes.
- Reads reject a corrupt or invalid catalogue instead of replacing it with an empty one. Deletes occur only through the explicit API operation.

## API registration

`js/server/poi-api.cjs` exports `createPoiApiRouter()` and `registerPoiApi()`. The returned handler has signature `async handle(req, res)`, returns `true` when it handled the request and `false` otherwise, and defaults to `/api/pois`. It uses the existing native HTTP request/response types and does not launch a server.

Register it once inside the existing `createServer({ root })` setup, passing that instance's `root`. In the request callback, invoke the handler only after the existing Host, Origin, fetch-site, and path-safety checks, and before the API route branches:

```js
const { registerPoiApi } = require("./js/server/poi-api.cjs");
const poiApi = registerPoiApi({ root });
// Inside the existing async callback, after its local-request/path checks:
if (await poiApi.handle(req, res)) return;
```

The API provides `GET /api/pois`, `GET /api/pois/:id`, `POST /api/pois`, `PUT /api/pois/:id`, `DELETE /api/pois/:id`, `GET /api/pois/export`, and `POST /api/pois/import`. List queries accept `category`, `visible=true|false`, and the complete `south`, `west`, `north`, `east` WGS84 bounding box (including antimeridian-crossing boxes). Import preserves IDs, adds only unseen IDs, and reports duplicates in `skipped`; malformed input and duplicates inside a single imported collection are rejected. Request bodies are bounded and API paths cannot select storage filenames or filesystem paths.

The static-file allowlist serves `/js/poi-model.mjs`, `/js/poi-view.mjs`, `/js/poi-overlay.mjs`, `/js/poi-corridor.mjs`, `/js/poi-projection.mjs`, and `/css/poi.css` with JavaScript and CSS MIME types.

## Menu and panel

The POI tab is mounted once with `mountPoiView()` and fetches only the local API. It supports CRUD, search, category filtering, independent visibility preferences, JSON import/export, and centering the selected POI on the current ROUTE map. Import skips existing IDs and reports the count.

The display callback supplies `{ globallyVisible, categoryVisibility }`; `onPOIsChange(pois)` publishes the current collection after initial load and CRUD/import changes. Combine these preferences with each record's `visible` property when refreshing the overlay; a category toggle must not change an individual's stored visibility. `getDisplayFilters()`, `getPOIs()`, `selectPOI(id)`, `setGlobalVisible()`, and `setCategoryVisibility()` support the application integration.

## Geographic overlay integration

`createPoiOverlay({ element, onSelect })` from `js/poi-overlay.mjs` exposes `setPOIs(pois)`, `setProjection((latitude, longitude) => ({x, y}) | null)`, `setViewport(width, height)`, `setVisible(enabled)`, `setCategoryVisibility(map)`, `render()`, and `dispose()`. It mounts only visible, in-bounds POIs; it removes markers outside the viewport; it never reads or writes route waypoints. Marker click can call `panel.selectPOI(id)` to show name, category, description, and coordinates in the panel. Keep the overlay in a POI-specific SVG/HTML layer above each base map; `css/poi.css` supplies its compact markers and sidebar styling.

Projection and refresh hooks used by the application:

- **ROUTE/PDF and AROME/PDF:** use the existing `geographicToMap()` inverse calibration helper from `js/arome.mjs` with the active geographic transform. Convert its map-unit result into map-content CSS pixels using the active PDF zoom; the page-sized overlay scrolls with its map. Round-trip-check with existing `pdfToGeographic()` and omit points outside the calibrated control quadrilateral; POI code does not add calibration.
- **ROUTE satellite and AROME satellite:** use the existing geographic map instance's `geoToScreen(latitude, longitude)` projection. The CODEX-070 geographic map's `onViewChange` supplies `geoToScreen`, viewport width, and viewport height; use those values directly when the overlay is viewport-sized.
- Re-render after map pan, zoom, resize, calibration change, background switch, and POI add/edit/delete/visibility changes. Keep the POI host in the same positioning/scrolling context as the projection coordinates. In AROME satellite mode, use the AROME map instance, not the hidden ROUTE map instance.
- For route corridor display, derive WGS84 route coordinates through the existing calibration/geographic route helpers, call `filterPoisNearRoute(pois, route, { corridorKm: 20 })`, then pass the result to the overlay. `corridorKm` measures either side of each route segment. The geographic calculation uses spherical great-circle segment distance and is independent of imagery and route persistence.

Global, category, and individual visibility are applied as separate gates: `global && categoryVisibility[poi.category] !== false && poi.visible`. Do not delete hidden records. Category and global preferences are stored only in the panel's separate browser localStorage key.

## Import/export and offline behavior

The portable JSON format is `mynavai-pois` version 1, containing only validated POI records. Existing local data is not overwritten during import: conflicting IDs are returned as skipped entries. The panel downloads the full local collection and reads imports from a user-selected JSON file. No geocoder, online landmark catalogue, photo download, or cloud service is used.

## Tests and limitations

`test/poi.test.js` uses fresh temporary roots for storage/API tests. It covers model validation and WGS84 endpoints, CRUD/restart persistence, stable IDs, atomic files, concurrent independent store instances, corrupt storage, category/name/visibility filtering, geographic bbox queries including the antimeridian, JSON schema/duplicate handling, marker projection/clipping/visibility/disposal, route segment/end-point/corridor behavior, and API validation/error responses.

Run focused tests directly with `node test/poi.test.js`; this environment may deny `node --test` worker spawning (`EPERM`). Marker geometry uses the host map's overlay coordinate space. V1 categories are fixed in code; additions require a stable catalogue entry and glyph. Browser acceptance is tracked separately from the automated module/API tests.

## Required `CODEX.md` additions during final integration

Document that POIs are independent WGS84 visual landmarks, summarize the local JSON record/lock/atomic-write behavior and `/api/pois` contract, name the POI tab/panel and its independent visibility preferences, specify the four geographic projection/viewport integration paths above, explain the default 20 km great-circle corridor helper, and describe local JSON transfer plus the temp-directory test coverage. Update this focused document if actual mounting details or projection coordinate spaces change during integration.
