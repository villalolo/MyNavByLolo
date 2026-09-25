export const APPEND_WAYPOINT = "";

// Return calculations must not overwrite the normal route's derived fields.
// Waypoint metadata and UUIDs travel with each point; only the view is reversed.
export function effectiveRouteOrder(waypoints, reverseRoute = false) {
    return reverseRoute ? waypoints.toReversed().map(wp => ({ ...wp })) : [...waypoints];
}

export function waypointInsertionChoices(waypoints) {
    return [
        { value: APPEND_WAYPOINT, label: "À la fin de la route" },
        ...waypoints.map(waypoint => ({ value: waypoint.id, label: `Avant ${waypoint.name}` }))
    ];
}

export function insertWaypoint(waypoints, waypoint, targetId, reverseRoute = false) {
    if (targetId === APPEND_WAYPOINT) {
        if (reverseRoute) waypoints.unshift(waypoint);
        else waypoints.push(waypoint);
        return true;
    }
    const index = waypoints.findIndex(existing => existing.id === targetId);
    if (index < 0) return false;
    waypoints.splice(index + (reverseRoute ? 1 : 0), 0, waypoint);
    return true;
}
