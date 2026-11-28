import { POI_CATEGORIES, POI_CATEGORY_IDS, filterPois } from "./poi-model.mjs";
import { DEFAULT_POI_CORRIDOR_KM } from "./poi-corridor.mjs";

const PREF_KEY = "mynavai.poi-display.v1";
export function mountPoiView({ root, apiBase = "/api/pois", fetchImpl = globalThis.fetch, storage = globalThis.localStorage,
    onDisplayFiltersChange = () => {}, onPOIsChange = () => {}, onSelectionChange = () => {},
    onCorridorChange = () => {}, onCenter = () => {} } = {}) {
    if (!root || typeof root.replaceChildren !== "function") throw new TypeError("Conteneur du panneau POI requis");
    if (typeof fetchImpl !== "function") throw new TypeError("API Fetch indisponible");
    const readPrefs = () => {
        try {
            const saved = JSON.parse(storage?.getItem(PREF_KEY) || "{}");
            return { globallyVisible: saved.globallyVisible !== false,
                categoryVisibility: Object.fromEntries(POI_CATEGORY_IDS.map(id => [id, saved.categoryVisibility?.[id] !== false])),
                corridorEnabled: saved.corridorEnabled === true,
                corridorKm: Number.isFinite(saved.corridorKm) && saved.corridorKm >= 1 && saved.corridorKm <= 200 ? saved.corridorKm : DEFAULT_POI_CORRIDOR_KM };
        } catch { return { globallyVisible: true, categoryVisibility: Object.fromEntries(POI_CATEGORY_IDS.map(id => [id, true])), corridorEnabled: false, corridorKm: DEFAULT_POI_CORRIDOR_KM }; }
    };
    let prefs = readPrefs(), pois = [], selectedId = null, editingId = null;
    root.classList.add("poiPanel");
    root.innerHTML = `
      <header class="poiHeader"><div><h2>Repères visuels</h2><p>Points d’intérêt indépendants des routes</p></div><button type="button" data-action="add">Ajouter</button></header>
      <div class="poiToolbar"><input type="search" data-role="search" placeholder="Rechercher un nom" aria-label="Rechercher un POI par nom">
        <select data-role="filter-category" aria-label="Filtrer par catégorie"><option value="all">Toutes les catégories</option></select>
        <label class="poiGlobalToggle"><input type="checkbox" data-role="global-visibility"> Afficher sur la carte</label></div>
      <fieldset class="poiCategoryFilters"><legend>Catégories visibles sur la carte</legend><div data-role="category-toggles"></div></fieldset>
      <div class="poiCorridorControls"><label><input type="checkbox" data-role="corridor-enabled"> POI proches de la navigation</label>
        <label>Couloir (km de chaque côté)<input type="number" data-role="corridor-width" min="1" max="200" step="1"></label>
        <span class="poiCorridorCount" data-role="corridor-count" role="status" aria-live="polite"></span></div>
      <p class="poiStatus" data-role="map-status" role="status" aria-live="polite"></p>
      <p class="poiStatus" data-role="status" role="status" aria-live="polite"></p>
      <ul class="poiList" data-role="list"></ul>
      <section class="poiDetails" data-role="details" aria-live="polite"><p>Sélectionnez un repère pour voir ses détails.</p></section>
      <form class="poiForm" data-role="form" hidden>
        <h3 data-role="form-title">Nouveau repère</h3>
        <label>Nom<input name="name" maxlength="100" required></label>
        <label>Catégorie<select name="category" required></select></label>
        <div class="poiCoordinates"><label>Latitude<input name="latitude" type="number" min="-90" max="90" step="any" required></label>
          <label>Longitude<input name="longitude" type="number" min="-180" max="180" step="any" required></label></div>
        <label>Description<textarea name="description" maxlength="1000" rows="3"></textarea></label>
        <label><input name="visible" type="checkbox" checked> Afficher sur la carte</label>
        <div class="poiFormActions"><button type="submit">Enregistrer</button><button type="button" data-action="cancel">Annuler</button></div>
      </form>
      <footer class="poiTransfer"><button type="button" data-action="export">Exporter JSON</button>
        <label class="poiImportButton">Importer JSON<input type="file" data-role="import" accept="application/json,.json"></label></footer>`;

    const $ = selector => root.querySelector(selector), list = $('[data-role="list"]'), details = $('[data-role="details"]'), form = $('[data-role="form"]');
    const status = message => { $('[data-role="status"]').textContent = message || ""; };
    function persistPrefs() { try { storage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {} }
    function announceDisplayFilters() { onDisplayFiltersChange({ globallyVisible: prefs.globallyVisible, categoryVisibility: { ...prefs.categoryVisibility } }); }
    function optionMarkup(value, label) { const option = document.createElement("option"); option.value = value; option.textContent = label; return option; }
    for (const category of POI_CATEGORIES) {
        $('[data-role="filter-category"]').append(optionMarkup(category.id, category.label));
        form.elements.category.append(optionMarkup(category.id, category.label));
        const label = document.createElement("label"), checkbox = document.createElement("input");
        checkbox.type = "checkbox"; checkbox.dataset.category = category.id; checkbox.checked = prefs.categoryVisibility[category.id];
        label.append(checkbox, document.createTextNode(` ${category.label}`)); $('[data-role="category-toggles"]').append(label);
    }
    $('[data-role="global-visibility"]').checked = prefs.globallyVisible;

    async function request(path = "", options = {}) {
        let response;
        try { response = await fetchImpl(`${apiBase}${path}`, { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers } }); }
        catch { throw new Error("Catalogue POI local indisponible"); }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || `Erreur HTTP ${response.status}`);
        return data;
    }
    const categoryLabel = id => POI_CATEGORIES.find(item => item.id === id)?.label || "Autre";
    function showDetails(poi) {
        details.replaceChildren();
        if (!poi) { details.innerHTML = "<p>Sélectionnez un repère pour voir ses détails.</p>"; return; }
        const title = document.createElement("h3"); title.textContent = poi.name; details.append(title);
        const line = (label, value) => { const p = document.createElement("p"), strong = document.createElement("strong"); strong.textContent = `${label} : `; p.append(strong, document.createTextNode(value)); details.append(p); };
        line("Catégorie", categoryLabel(poi.category));
        line("Latitude", `${poi.latitude}°`); line("Longitude", `${poi.longitude}°`);
        if (poi.description) line("Description", poi.description);
        line("Carte", poi.visible ? "Affiché" : "Masqué individuellement");
        const center = document.createElement("button"); center.type = "button"; center.dataset.action = "center";
        center.textContent = "Centrer sur la carte"; details.append(center);
    }
    function renderList() {
        const matched = filterPois(pois, { query: $('[data-role="search"]').value, category: $('[data-role="filter-category"]').value });
        list.replaceChildren();
        if (!matched.length) { const empty = document.createElement("li"); empty.className = "poiEmpty"; empty.textContent = pois.length ? "Aucun repère correspondant." : "Aucun repère enregistré."; list.append(empty); }
        for (const poi of matched) {
            const item = document.createElement("li"), select = document.createElement("button"), name = document.createElement("strong"), meta = document.createElement("span");
            item.className = `poiListItem${poi.id === selectedId ? " isSelected" : ""}`; select.type = "button"; select.className = "poiSelect";
            select.dataset.action = "select"; select.dataset.id = poi.id; name.textContent = poi.name;
            meta.textContent = `${categoryLabel(poi.category)}${poi.description ? ` · ${poi.description}` : ""}`; select.append(name, meta); item.append(select);
            const visibility = document.createElement("input"); visibility.type = "checkbox"; visibility.checked = poi.visible; visibility.dataset.action = "visibility"; visibility.dataset.id = poi.id;
            visibility.setAttribute("aria-label", `Afficher ${poi.name} sur la carte`); item.append(visibility);
            const edit = document.createElement("button"); edit.type = "button"; edit.dataset.action = "edit"; edit.dataset.id = poi.id; edit.textContent = "Modifier"; item.append(edit);
            const remove = document.createElement("button"); remove.type = "button"; remove.dataset.action = "delete"; remove.dataset.id = poi.id; remove.textContent = "Supprimer"; item.append(remove);
            list.append(item);
        }
    }
    async function refresh() {
        const result = await request(); pois = Array.isArray(result.pois) ? result.pois : [];
        if (!pois.some(poi => poi.id === selectedId)) selectedId = null;
        renderList(); showDetails(pois.find(poi => poi.id === selectedId)); onPOIsChange(pois.slice());
    }
    function openForm(poi = null, coordinates = null) {
        editingId = poi?.id ?? null; form.reset();
        form.elements.name.value = poi?.name ?? ""; form.elements.category.value = poi?.category ?? POI_CATEGORIES[0].id;
        form.elements.latitude.value = coordinates?.latitude ?? poi?.latitude ?? "";
        form.elements.longitude.value = coordinates?.longitude ?? poi?.longitude ?? "";
        form.elements.description.value = poi?.description ?? ""; form.elements.visible.checked = poi?.visible ?? true;
        $('[data-role="form-title"]').textContent = editingId ? "Modifier le repère" : "Nouveau repère";
        form.hidden = false; form.elements.name.focus();
    }
    root.addEventListener("click", async event => {
        const button = event.target.closest("button[data-action]"); if (!button || !root.contains(button)) return;
        const action = button.dataset.action, id = button.dataset.id;
        try {
            if (action === "add") openForm();
            else if (action === "cancel") { form.hidden = true; editingId = null; }
            else if (action === "select") { selectedId = id; renderList(); showDetails(pois.find(poi => poi.id === id)); onSelectionChange(selectedId); }
            else if (action === "center") {
                const poi = pois.find(item => item.id === selectedId);
                if (!poi) return;
                await onCenter(poi);
            }
            else if (action === "edit") openForm(pois.find(poi => poi.id === id));
            else if (action === "delete") {
                const poi = pois.find(item => item.id === id);
                if (globalThis.confirm && !confirm(`Supprimer le repère « ${poi?.name || ""} » ?`)) return;
                await request(`/${encodeURIComponent(id)}`, { method: "DELETE" }); if (selectedId === id) selectedId = null;
                await refresh(); status("Repère supprimé.");
            } else if (action === "export") {
                const data = await request("/export"), blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
                const url = URL.createObjectURL(blob), anchor = document.createElement("a"); anchor.href = url; anchor.download = "mynavai-pois.json";
                anchor.click(); URL.revokeObjectURL(url); status("Export JSON prêt.");
            }
        } catch (error) { status(error.message); }
    });
    const corridorEnabled = $('[data-role="corridor-enabled"]'), corridorWidth = $('[data-role="corridor-width"]');
    corridorEnabled.checked = prefs.corridorEnabled; corridorWidth.value = String(prefs.corridorKm);
    const announceCorridor = () => onCorridorChange({ enabled: prefs.corridorEnabled, corridorKm: prefs.corridorKm });
    root.addEventListener("change", async event => {
        const target = event.target;
        try {
            if (target.matches('[data-role="global-visibility"]')) { prefs.globallyVisible = target.checked; persistPrefs(); announceDisplayFilters(); }
            else if (target.matches("[data-category]")) { prefs.categoryVisibility[target.dataset.category] = target.checked; persistPrefs(); announceDisplayFilters(); }
            else if (target === corridorEnabled || target === corridorWidth) {
                const width = Number(corridorWidth.value);
                if (!Number.isFinite(width) || width < 1 || width > 200) throw new Error("Le couloir doit être compris entre 1 et 200 km.");
                prefs.corridorEnabled = corridorEnabled.checked; prefs.corridorKm = width; persistPrefs(); announceCorridor();
            }
            else if (target.matches('[data-action="visibility"]')) {
                const poi = pois.find(item => item.id === target.dataset.id);
                await request(`/${encodeURIComponent(poi.id)}`, { method: "PUT", body: JSON.stringify({ ...poi, visible: target.checked }) });
                await refresh(); status("Visibilité mise à jour.");
            } else if (target.matches('[data-role="import"]') && target.files?.[0]) {
                const file = target.files[0];
                try {
                    const data = JSON.parse(await file.text()), outcome = await request("/import", { method: "POST", body: JSON.stringify(data) });
                    await refresh(); status(`${outcome.imported} repère(s) importé(s), ${outcome.skipped.length} doublon(s) ignoré(s).`);
                } finally { target.value = ""; }
            }
        } catch (error) { status(error.message); }
    });
    root.addEventListener("input", event => { if (event.target.matches('[data-role="search"]')) renderList(); });
    $('[data-role="filter-category"]').addEventListener("change", renderList);
    form.addEventListener("submit", async event => {
        event.preventDefault(); status("");
        const payload = { name: form.elements.name.value, category: form.elements.category.value,
            latitude: Number(form.elements.latitude.value), longitude: Number(form.elements.longitude.value),
            description: form.elements.description.value, visible: form.elements.visible.checked };
        try {
            const id = editingId;
            const saved = await request(id ? `/${encodeURIComponent(id)}` : "", { method: id ? "PUT" : "POST", body: JSON.stringify(payload) });
            form.hidden = true; editingId = null; selectedId = saved.id; await refresh(); status("Repère enregistré.");
        } catch (error) { status(error.message); }
    });

    const ready = refresh().catch(error => status(error.message));
    announceDisplayFilters();
    announceCorridor();
    return { ready, refresh, getPOIs: () => pois.slice(),
        async movePOIPosition(id, coordinates) {
            const poi = pois.find(item => item.id === id);
            const latitude = coordinates?.latitude, longitude = coordinates?.longitude;
            if (!poi || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
                Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
                throw new RangeError("CoordonnÃ©es gÃ©ographiques POI invalides");
            await request(`/${encodeURIComponent(id)}`, { method: "PUT",
                body: JSON.stringify({ ...poi, latitude, longitude }) });
            await refresh();
            status("Position du repÃ¨re mise Ã  jour.");
            return pois.find(item => item.id === id) || null;
        },
        openCreateForm(coordinates) {
            if (!coordinates || !Number.isFinite(coordinates.latitude) || !Number.isFinite(coordinates.longitude) ||
                Math.abs(coordinates.latitude) > 90 || Math.abs(coordinates.longitude) > 180)
                throw new RangeError("Coordonnées géographiques POI invalides");
            openForm(null, { latitude: coordinates.latitude, longitude: coordinates.longitude });
        },
        getDisplayFilters: () => ({ globallyVisible: prefs.globallyVisible, categoryVisibility: { ...prefs.categoryVisibility } }),
        getCorridorFilter: () => ({ enabled: prefs.corridorEnabled, corridorKm: prefs.corridorKm }),
        selectPOI(id) { const poi = pois.find(item => item.id === id); if (!poi) return false; selectedId = id; renderList(); showDetails(poi); onSelectionChange(id); return true; },
        setPOIs(next) { pois = Array.isArray(next) ? next.slice() : []; renderList(); onPOIsChange(pois.slice()); },
        setGlobalVisible(value) { prefs.globallyVisible = Boolean(value); $('[data-role="global-visibility"]').checked = prefs.globallyVisible; persistPrefs(); announceDisplayFilters(); },
        setCategoryVisibility(next) { prefs.categoryVisibility = { ...prefs.categoryVisibility, ...next }; for (const input of root.querySelectorAll("[data-category]")) input.checked = prefs.categoryVisibility[input.dataset.category] !== false; persistPrefs(); announceDisplayFilters(); },
        setCorridorFilter({ enabled = prefs.corridorEnabled, corridorKm = prefs.corridorKm } = {}) {
            if (!Number.isFinite(corridorKm) || corridorKm < 1 || corridorKm > 200) throw new RangeError("Couloir POI invalide");
            prefs.corridorEnabled = Boolean(enabled); prefs.corridorKm = corridorKm;
            corridorEnabled.checked = prefs.corridorEnabled; corridorWidth.value = String(corridorKm); persistPrefs(); announceCorridor();
        },
        setMapMessage(message) { $('[data-role="map-status"]').textContent = message || ""; },
        setCorridorCount(text) { $('[data-role="corridor-count"]').textContent = text || ""; },
        dispose() { root.replaceChildren(); root.classList.remove("poiPanel"); } };
}
