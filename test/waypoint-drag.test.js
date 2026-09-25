const test = require('node:test');
const assert = require('node:assert/strict');
const { installWaypointDragging, previewWaypointDrag } = require('../js/waypoint-drag.mjs');
const { canvasPointToPdf } = require('../js/viewport-render.mjs');

function fixture(zoom = 1) {
    const listeners = {}, hostListeners = {}, frames = new Map();
    let sequence = 0, capture = null, commits = 0, redraws = 0, active = true;
    const point = {id:'stable',name:'Waypoint',x:100,y:200,altitude:65,altitudeReference:'FL'};
    const points = [point, {id:'end',x:300,y:400}];
    const previews = [];
    const surface = {style:{cursor:'',userSelect:''}, addEventListener:(name,fn)=>listeners[name]=fn,
        setPointerCapture:id=>capture=id, hasPointerCapture:id=>capture===id,
        releasePointerCapture:()=>capture=null};
    const host = {addEventListener:(name,fn)=>hostListeners[name]=fn,
        requestAnimationFrame:fn=>{frames.set(++sequence,fn);return sequence;},
        cancelAnimationFrame:id=>frames.delete(id)};
    // Simulate a scrolled viewer and a nonzero CODEX-001 tile origin.
    const region = {left:250,top:480};
    const rect = {left:40+region.left,top:60+region.top};
    installWaypointDragging({surface,host,getWaypoints:()=>points,getZoom:()=>zoom,
        toPdf:e=>canvasPointToPdf(e.clientX-rect.left,e.clientY-rect.top,region,zoom),
        getBounds:()=>({width:2863,height:1871}), enabled:()=>active,
        preview:(...args)=>previews.push(args),redraw:()=>redraws++,commit:()=>commits++});
    const send = (name,dx=0,dy=0,extra={}) => {
        const event={pointerId:1,pointerType:'mouse',button:0,isPrimary:true,
            clientX:40+100*zoom+dx,clientY:60+200*zoom+dy,
            preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};
        listeners[name](event);return event;
    };
    return {point,points,previews,send,surface,hostListeners,region,rect,
        flush(){for(const [id,fn] of frames){frames.delete(id);fn();}},
        disable(){active=false;},get commits(){return commits;},get capture(){return capture;},get redraws(){return redraws;}};
}

for (const zoom of [0.5,1,5]) test(`direct drag at zoom ${zoom} preserves offset and canonical identity, commits once`, () => {
    const f=fixture(zoom), before={...f.point};
    assert.ok(f.send('pointerdown',6).stopped); // Near marker edge, no delay.
    assert.equal(f.capture,1);
    f.send('pointermove',8);f.flush();
    assert.equal(f.previews.length,0);
    f.send('pointermove',26,15);f.send('pointermove',36,20);f.flush();
    assert.equal(f.previews.length,1); // Coalesced frames; no calculation/mutation during movement.
    assert.deepEqual(f.point,before);assert.equal(f.commits,0);
    assert.deepEqual(f.previews[0],['stable',{x:100+30/zoom,y:200+20/zoom}]);
    f.send('pointerup',46,25);
    assert.deepEqual(f.point,{...before,x:100+40/zoom,y:200+25/zoom});
    assert.equal(f.commits,1);assert.equal(f.capture,null);
    assert.equal(f.surface.style.cursor,'');
    assert.ok(f.send('click',46,25).stopped);
    assert.deepEqual(f.points.map(p=>p.id),['stable','end']);
});

test('click/jitter never moves or creates; following empty map remains unowned',()=>{
    const f=fixture(); f.send('pointerdown',7);f.send('pointermove',8);f.send('pointerup',8);
    assert.equal(f.point.x,100);assert.equal(f.commits,0);assert.ok(f.send('click',8).stopped);
    assert.equal(f.send('pointerdown',50).stopped,undefined);
    assert.equal(f.send('pointerup',50).stopped,undefined);
    assert.equal(f.send('click',50).stopped,undefined);
});

for(const cancel of ['pointercancel','lostpointercapture','blur','Escape']) test(`${cancel} rolls preview back without commit`,()=>{
    const f=fixture();f.send('pointerdown');f.send('pointermove',20);f.flush();
    if(cancel==='blur') f.hostListeners.blur();
    else if(cancel==='Escape') f.hostListeners.keydown({key:'Escape'});
    else f.send(cancel);
    assert.equal(f.commits,0);assert.equal(f.point.x,100);assert.equal(f.redraws,1);assert.equal(f.capture,null);
});

test('calibration/modal disablement, stale identity, secondary mouse and other pointers cannot commit',()=>{
    const f=fixture();assert.equal(f.send('pointerdown',0,0,{button:2}).stopped,undefined);
    f.send('pointerdown');f.send('pointermove',30,0,{pointerId:2});f.flush();assert.equal(f.previews.length,0);
    f.points[0]={...f.point};f.send('pointermove',30);f.send('pointerup',30);assert.equal(f.commits,0);
    f.disable();assert.equal(f.send('pointerdown').stopped,undefined);
});

test('tile replacement during capture preserves coordinates and out-of-map release clamps',()=>{
    const f=fixture(5);f.send('pointerdown');
    f.region.left+=400;f.rect.left+=400;f.region.top+=250;f.rect.top+=250;
    f.send('pointermove',25,50);f.flush();
    assert.deepEqual(f.previews[0][1],{x:105,y:210});
    f.send('pointerup',-10000,10000);assert.equal(f.point.x,0);assert.equal(f.point.y,1871);
});

test('SVG preview updates marker, label and reverse-ordered route only',()=>{
    const node=tag=>({tagName:tag,attrs:{'data-waypoint-id':'b'},getAttribute(k){return this.attrs[k];},setAttribute(k,v){this.attrs[k]=v;}});
    const circle=node('circle'),label=node('text'),line=node('polyline');
    const points=[{id:'c',x:300,y:400},{id:'b',x:100,y:200},{id:'a',x:10,y:20}];
    previewWaypointDrag({querySelectorAll:()=>[circle,label],querySelector:()=>line},points,'b',{x:120,y:230},5);
    assert.equal(circle.attrs.cx,600);assert.equal(circle.attrs.cy,1150);
    assert.equal(label.attrs.x,610);assert.equal(label.attrs.y,1140);
    assert.equal(line.attrs.points,'1500,2000 600,1150 50,100');
    assert.equal(points[1].x,100);
});
