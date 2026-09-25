export function timerConfiguration(waypoints, configuration = {}) {
    return {
        timerIntervalMinutes: [1, 2, 5].includes(configuration.timerIntervalMinutes)
            ? configuration.timerIntervalMinutes : 0,
        timerStartWaypointId: waypoints.some(wp => wp.id === configuration.timerStartWaypointId)
            ? configuration.timerStartWaypointId : waypoints[0]?.id ?? null
    };
}

// Read CODEX-008 outbound VS and canonical inbound distance. Do not use its
// cumulative time: an untimed earlier impossible leg must not poison this timer.
export function routeTimeMarkers(waypoints, configuration) {
    const { timerIntervalMinutes: interval, timerStartWaypointId } = timerConfiguration(waypoints, configuration);
    if (!interval) return [];
    const markers = [];
    let elapsed = 0, event = 1;
    for (let i = waypoints.findIndex(wp => wp.id === timerStartWaypointId); i >= 0 && i < waypoints.length - 1; i++) {
        const a = waypoints[i], b = waypoints[i + 1];
        if (![a.x, a.y, b.x, b.y, a.groundSpeedKt, b.legDistance].every(Number.isFinite) ||
            a.groundSpeedKt <= 0 || b.legDistance < 0 || a.windTriangleAchievable === false) break;
        const duration = b.legDistance / a.groundSpeedKt * 60;
        if (!Number.isFinite(duration)) break;
        const end = elapsed + duration;
        const tolerance = 1e-9;
        if (duration > 0) {
            while (event * interval <= end + tolerance) {
                const elapsedMinutes = event++ * interval;
                const fractionAlongLeg = Math.abs(elapsedMinutes - end) <= tolerance
                    ? 1 : Math.max(0, Math.min(1, (elapsedMinutes - elapsed) / duration));
                markers.push({ elapsedMinutes, legIndex: i, fractionAlongLeg,
                    x: a.x + (b.x - a.x) * fractionAlongLeg,
                    y: a.y + (b.y - a.y) * fractionAlongLeg });
            }
        }
        elapsed = end;
    }
    return markers;
}

export function timerTickGeometry(marker, waypoints, zoom, emphasized = false) {
    const a = waypoints[marker.legIndex], b = waypoints[marker.legIndex + 1];
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (!length) return null;
    const nx = -dy / length, ny = dx / length;
    const x = marker.x * zoom, y = marker.y * zoom;
    // Prefer below/left of the segment, away from the existing top-right names.
    const side = ny < 0 || (ny === 0 && nx > 0) ? -1 : 1;
    const halfLength = emphasized ? 10 : 5;
    return { x1: x - nx * halfLength, y1: y - ny * halfLength,
        x2: x + nx * halfLength, y2: y + ny * halfLength,
        labelX: x + side * nx * 18, labelY: y + side * ny * 18,
        labelAnchor: side * nx > 0.01 ? "start" : side * nx < -0.01 ? "end" : "middle" };
}
