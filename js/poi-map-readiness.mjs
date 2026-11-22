// Buffer synchronous panel callbacks until the map and calibration exist.
// A keyed queue coalesces startup changes while retaining live updates later.
export function createPoiMapReadiness() {
    let ready = false;
    const pending = new Map();
    return {
        run(key, update) {
            if (typeof update !== "function") throw new TypeError("Mise à jour POI requise");
            if (ready) return update();
            pending.set(key, update);
        },
        markReady() {
            if (ready) return;
            ready = true;
            const updates = [...pending.values()];
            pending.clear();
            for (const update of updates) update();
        },
        get isReady() { return ready; }
    };
}
