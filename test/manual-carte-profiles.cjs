// Real Chrome acceptance for Carte placement and saved PDF filter profiles.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const filename = path.join(__dirname, "manual-map-print.cjs");
let harness = fs.readFileSync(filename, "utf8");
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf("    } finally {", start);
if (start < 0 || end < 0) throw new Error("Map browser harness changed");
const check = async function () {
    await until(`window.MyNavAIPdfDiagnostics && document.getElementById('status').textContent.includes('prÃªte')`);
    await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`);
    const names = await evaluate(`(() => {
        const name='Carte UI '+Date.now(); window.carteProfileNames=[name,name+' 2']; return window.carteProfileNames;
    })()`);
    const before = await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop], zoom:zoomIndicator.textContent})`);
    const placement = await evaluate(`(() => {
        document.querySelector('[data-domain="carte"]').click();
        return {panel:!cartePanel.hidden, map:!mapContainer.hidden, weather:weatherView.hidden,
          calibration:cartePanel.contains(calibrateBtn), filters:cartePanel.contains(pdfDisplayFilters),
          topHasFilters:toolbar.contains(pdfDisplayFilters), centerTop:toolbar.contains(centerRoute)};
    })()`);
    assert.deepEqual(placement, {panel:true,map:true,weather:true,calibration:true,filters:true,topHasFilters:false,centerTop:true});
    assert.deepEqual(await evaluate(`({scroll:[viewer.scrollLeft,viewer.scrollTop], zoom:zoomIndicator.textContent})`), before);
    await evaluate(`(() => {
        pdfDisplayFilters.open=true; pdfFilterImages.checked=false; pdfFilterImages.dispatchEvent(new Event('change'));
        pdfSubVectorBlue.checked=false; pdfSubVectorBlue.dispatchEvent(new Event('change'));
        const fill=document.querySelector('#pdfFillColors input'); if (fill) { fill.checked=false; fill.dispatchEvent(new Event('change')); }
        pdfFilterProfileName.value=window.carteProfileNames[0]; savePdfFilterProfile.click();
    })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('sauvegardé')`);
    await evaluate(`(() => { pdfFilterImages.checked=true; pdfFilterImages.dispatchEvent(new Event('change')); pdfSubVectorBlue.checked=true; pdfSubVectorBlue.dispatchEvent(new Event('change')); })()`);
    await evaluate(`(() => { savedPdfFilterProfiles.value=[...savedPdfFilterProfiles.options].find(o=>o.textContent===window.carteProfileNames[0]).value; loadPdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('chargé')`);
    assert.deepEqual(await evaluate(`[pdfFilterImages.checked,pdfSubVectorBlue.checked]`), [false,false]);
    await evaluate(`(() => { pdfFilterText.checked=false; pdfFilterText.dispatchEvent(new Event('change')); updatePdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('mis à jour')`);
    await evaluate(`(() => { pdfFilterText.checked=true; pdfFilterText.dispatchEvent(new Event('change')); loadPdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('chargé')`);
    assert.equal(await evaluate(`pdfFilterText.checked`), false);
    await evaluate(`(() => { pdfFilterProfileName.value=window.carteProfileNames[1]; savePdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('sauvegardé')`);
    assert.equal(await evaluate(`savedPdfFilterProfiles.options.length`), 3);
    const liveBeforeDelete = await evaluate(`[pdfFilterImages.checked,pdfSubVectorBlue.checked,pdfFilterText.checked]`);
    await evaluate(`(() => { savedPdfFilterProfiles.value=[...savedPdfFilterProfiles.options].find(o=>o.textContent===window.carteProfileNames[0]).value; deletePdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('supprimé')`);
    assert.deepEqual(await evaluate(`[pdfFilterImages.checked,pdfSubVectorBlue.checked,pdfFilterText.checked]`), liveBeforeDelete);
    assert.equal(await evaluate(`savedPdfFilterProfiles.options.length`), 2);
    await evaluate(`(() => { savedPdfFilterProfiles.value=[...savedPdfFilterProfiles.options].find(o=>o.textContent===window.carteProfileNames[1]).value; deletePdfFilterProfile.click(); })()`);
    await until(`pdfFilterProfileStatus.textContent.includes('supprimé')`);
    console.log(JSON.stringify({ placement, profiles: "save/load/update/save-as/delete passed", mapState: "unchanged" }));
};
const body = check.toString().slice(check.toString().indexOf("{") + 1, -1);
harness = harness.slice(0, start) + body + harness.slice(end);
const runner = new Module(filename, module);
runner.filename = filename;
runner.paths = module.paths;
runner._compile(harness, filename);
