const test = require('node:test');
const assert = require('node:assert/strict');
const { utcLabel, formatDataAge, forecastTimeLabel, downloadProgressLabel } = require('../js/arome.mjs');

test('AROME data age uses the model run time with compact minute/hour/day units',()=>{
    const now=Date.parse('2026-10-10T12:00:00Z');
    assert.equal(formatDataAge('2026-10-10T11:25:00Z',now),'35 min');
    assert.equal(formatDataAge('2026-10-10T07:00:00Z',now),'5 h');
    assert.equal(formatDataAge('2026-10-08T15:00:00Z',now),'1 j 21 h');
    assert.equal(formatDataAge('2026-10-09T12:00:00Z',now),'1 j');
    assert.equal(formatDataAge('2026-10-08T11:00:00Z',now),'2 j 1 h');
    assert.equal(formatDataAge('2026-10-10T12:30:00Z',now),'0 min');
    assert.equal(formatDataAge('invalid',now),'—');
});

test('AROME UTC labels use fixed uppercase English months and retain forecast lead time',()=>{
    assert.equal(utcLabel('2026-10-08T15:00:00Z'),'08 OCT 2026 15:00 UTC');
    const months=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    for(let month=0;month<12;month++) {
        const date=new Date(Date.UTC(2026,month,1,0,5));
        assert.equal(utcLabel(date),`01 ${months[month]} 2026 00:05 UTC`);
    }
    assert.equal(forecastTimeLabel('2026-10-08T12:00:00Z',6),'H+6 · 08 OCT 2026 18:00 UTC');
});

test('download progress uses decimal MB, real percentages, and marked estimates without exceeding 100 percent',()=>{
    assert.equal(downloadProgressLabel({downloadedBytes:126_000_000,totalBytes:494_000_000,totalEstimated:false}),
        'Téléchargement du GRIB… 126 / 494 MB (26 %)');
    assert.equal(downloadProgressLabel({downloadedBytes:20_000_000,totalBytes:20_000_000,totalEstimated:false}),
        'Téléchargement du GRIB… 20 / 20 MB (100 %)');
    assert.equal(downloadProgressLabel({downloadedBytes:126_000_000,totalBytes:600_000_000,totalEstimated:true}),
        'Téléchargement du GRIB… 126 / ~600 MB (21 %)');
    assert.equal(downloadProgressLabel({downloadedBytes:600_000_000,totalBytes:600_000_000,totalEstimated:true}),
        'Téléchargement du GRIB… 600 / ~600 MB (100 %)');
    assert.equal(downloadProgressLabel({downloadedBytes:615_000_000,totalBytes:600_000_000,totalEstimated:true}),
        'Téléchargement du GRIB… 615 / ~600 MB');
});
