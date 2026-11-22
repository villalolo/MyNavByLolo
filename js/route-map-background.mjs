// Keep the selected route-map background separate from the PDF element's
// current visibility: that element is intentionally hidden while satellite is active.
export function updateRouteMapBackground({ satelliteRequested, routeDomainActive, calibrated,
    pdfElement, satelliteElement, viewer, onRestorePdf = () => {} }) {
    const wasSatelliteVisible = !satelliteElement.hidden;
    const showSatellite = Boolean(satelliteRequested && routeDomainActive && calibrated);

    satelliteElement.hidden = !showSatellite;
    if (showSatellite) {
        pdfElement.hidden = true;
        viewer.classList.add('satelliteActive');
    } else {
        viewer.classList.remove('satelliteActive');
        if (routeDomainActive) pdfElement.hidden = false;
        if (wasSatelliteVisible && routeDomainActive) onRestorePdf();
    }
    return showSatellite;
}
