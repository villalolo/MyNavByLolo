// Browser print inspection using the existing isolated Chrome harness.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const filename = path.join(__dirname, "manual-map-print.cjs");
let harness = fs.readFileSync(filename, "utf8");
const start = harness.indexOf("        console.log('Loaded test return route');");
const end = harness.indexOf("    } finally {", start);
if (start < 0 || end < 0) throw new Error("Print harness changed");
const check = async function () {
    const saved = JSON.parse(fs.readFileSync(path.join(process.cwd(), "nav/saved-routes/Bezier-Candi.json"), "utf8"));
    saved.waypoints[0].name = "LFMU";
    saved.waypoints.at(-1).name = "LFNG";
    await evaluate(`window.printFixture=${JSON.stringify(saved)};
        { const original=window.fetch; window.fetch=(url,options)=>String(url).endsWith('/api/routes/Navlog-typography.json')
            ? Promise.resolve(Response.json(window.printFixture)) : original(url,options); }
        savedRoutes.add(new Option(printFixture.name,'Navlog-typography.json'));
        savedRoutes.value='Navlog-typography.json'; loadRoute.click();`);
    await until(`!loadRoute.disabled && document.getElementById('status').textContent.includes('chargée')`);
    await until(`window.MyNavAISiaDiagnostics.status().effectiveDate === '2026-09-03'`);
    await evaluate(`window.print=()=>{}; printNavigation.click()`);
    await until(`document.querySelectorAll('.navigationLegRow').length === ${saved.waypoints.length - 1}`);
    await page.send("Emulation.setEmulatedMedia", { media: "print" });
    const result = await evaluate(`(() => {
        const rows=[...document.querySelectorAll('.navigationLegRow')];
        const radios=rows.map(row=>row.cells[6]);
        const endpointRadios=[...document.querySelectorAll('.navigationWaypointRow')].map(row=>row.cells[4].textContent);
        const altitudes=[...document.querySelectorAll('.navigationPrintTable .navigationAltitudeCell')];
        const combined=radios.find(cell=>cell.textContent.includes('TWR 118.200 / 118.775') && cell.textContent.includes('SIV 125.900'));
        const style=combined && getComputedStyle(combined);
        const altitudeStyle=getComputedStyle(altitudes.find(cell=>cell.tagName==='TD'));
        const badCells=[...radios,...altitudes.filter(cell=>cell.tagName==='TD')].filter(cell=>cell.textContent).filter(cell=>{
            const rect=cell.getBoundingClientRect();
            const range=document.createRange(); range.selectNodeContents(cell);
            const text=range.getBoundingClientRect();
            return text.left<rect.left-1 || text.right>rect.right+1 || text.top<rect.top-1 || text.bottom>rect.bottom+1;
        }).map(cell=>cell.textContent);
        const table=document.querySelector('.navigationPrintTable').getBoundingClientRect();
        const page=document.getElementById('navigationPrintSheet').getBoundingClientRect();
        return {combined:combined?.textContent,radioFont:style?.fontSize,radioWeight:style?.fontWeight,
            radioWhiteSpace:style?.whiteSpace,altitudeFont:altitudeStyle.fontSize,altitudeWeight:altitudeStyle.fontWeight,
            badCells,table:{left:table.left,right:table.right,bottom:table.bottom},
            page:{left:page.left,right:page.right,bottom:page.bottom},
            radio:radios.map(cell=>cell.textContent),endpointRadios,altitude:altitudes.map(cell=>cell.textContent)};
    })()`);
    console.log(JSON.stringify({radio:result.radio,altitude:result.altitude}));
    assert.equal(result.combined, "TWR 118.200 / 118.775\nSIV 125.900");
    assert.equal(result.radioWhiteSpace, "pre-line");
    assert.equal(result.radioWeight, "700");
    assert.equal(result.altitudeWeight, "700");
    assert.equal(result.altitudeFont,result.radioFont);
    assert.ok(result.endpointRadios[0].includes("TWR 120.175"));
    assert.ok(result.endpointRadios[0].includes("RWY "));
    assert.equal(result.endpointRadios.at(-1),"A/A 120.605\nRWY 14/32");
    assert.deepEqual(result.badCells, []);
    assert.ok(result.table.left>=result.page.left-1 && result.table.right<=result.page.right+1);
    const pdf = await page.send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false });
    const bytes=Buffer.from(pdf.data,"base64");
    fs.writeFileSync(path.join(output,"beziers-navlog-typography.pdf"),bytes);
    const pageCount=(bytes.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length;
    assert.equal(pageCount,1);
    const screenshot=await page.send("Page.captureScreenshot", { format:"png", captureBeyondViewport:true });
    fs.writeFileSync(path.join(output,"beziers-navlog-typography.png"),Buffer.from(screenshot.data,"base64"));
    console.log(JSON.stringify({output,pageCount,radioFont:result.radioFont,altitudeFont:result.altitudeFont,
        radioWeight:result.radioWeight,altitudeWeight:result.altitudeWeight,combined:result.combined,
        badCells:result.badCells,endpoints:[result.endpointRadios[0],result.endpointRadios.at(-1)]}));
};
const body = check.toString().slice(check.toString().indexOf("{") + 1, -1);
harness = harness.slice(0, start) + body + harness.slice(end);
const runner = new Module(filename, module);
runner.filename = filename;
runner.paths = module.paths;
runner._compile(harness, filename);
