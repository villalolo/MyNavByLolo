const test=require('node:test'),assert=require('node:assert/strict');
const {calculateFuelPlan,calculateAvailablePassengerWeightKg,formatAvailablePassengerWeightKg,FUEL_DENSITY_KG_PER_L}=require('../js/fuel-plan.mjs');
const {buildCalculationWorksheet,renderCalculationWorksheet}=require('../js/calculation-worksheet.mjs');
const base={outboundTimeHours:0.92,returnTimeHours:1.17,fuelConsumptionLph:20,fuelReserveL:15,taxiFuelReserveL:2.5};
const plan=includeReturnFuel=>calculateFuelPlan({...base,includeReturnFuel});
const previousRoundTrip=(base.outboundTimeHours*base.fuelConsumptionLph+base.returnTimeHours*base.fuelConsumptionLph+15+2.5)*1.05;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
test('one-way total retains the exact prior formula',()=>assert.equal(plan(false).fuelDepartureL,(base.outboundTimeHours*base.fuelConsumptionLph+15+2.5)*1.05));
test('round trip increases previous total by exactly three liters',()=>close(plan(true).fuelDepartureL-previousRoundTrip,3));
test('departure taxi remains configured and is not replaced or doubled',()=>{
    const a=plan(true),b=calculateFuelPlan({...base,taxiFuelReserveL:7,includeReturnFuel:true});close(b.fuelDepartureL-a.fuelDepartureL,(7-2.5)*1.05);
});
for(const mode of [false,true]) test(`15 L safety reserve is counted once with return ${mode}`,()=>{
    const a=plan(mode),b=calculateFuelPlan({...base,fuelReserveL:0,includeReturnFuel:mode});close(a.fuelDepartureL-b.fuelDepartureL,15*1.05);
});
test('return taxi is zero for one-way',()=>assert.equal(plan(false).returnTaxiFuelL,0));
test('return taxi is three liters for round-trip',()=>assert.equal(plan(true).returnTaxiFuelL,3));
test('return taxi adds the existing density times three to fuel mass',()=>close(plan(true).fuelMassKg-previousRoundTrip*FUEL_DENSITY_KG_PER_L,2.1));
test('available payload falls by 2.1 kg versus previous round-trip calculation',()=>{
    const context={aircraftSelected:true,maxTakeoffWeightKg:472.5,emptyWeightKg:285};
    const old=calculateAvailablePassengerWeightKg({...context,fuelPlan:{fuelMassKg:previousRoundTrip*0.7}});
    close(old-calculateAvailablePassengerWeightKg({...context,fuelPlan:plan(true)}),2.1);
});
test('turning return off restores the original one-way quantity',()=>{
    close(plan(true).fuelDepartureL-plan(false).fuelDepartureL,base.returnTimeHours*base.fuelConsumptionLph*1.05+3);
    assert.equal(plan(false).returnTaxiFuelL,0);
});
function worksheet(includeReturnFuel=true,changes={}) {
    const p=plan(includeReturnFuel);
    const availableWeightKg=calculateAvailablePassengerWeightKg({aircraftSelected:true,maxTakeoffWeightKg:472.5,emptyWeightKg:285,fuelPlan:p});
    const options={name:'Test',waypoints:[],speedKt:80,distanceUnit:'NM',speedUnit:'kt',fuelConsumptionLph:20,
        fuelContext:{...base,includeReturnFuel,plan:p},massContext:{maxTakeoffWeightKg:472.5,emptyWeightKg:285,availableWeightKg,availableWeightText:formatAvailablePassengerWeightKg(availableWeightKg)},...changes};
    const doc={createElement(tag){return {tag,children:[],dataset:{},ownerDocument:doc,appendChild(n){this.children.push(n);return n},replaceChildren(){this.children=[]}}}};
    const root=doc.createElement('article');const model=buildCalculationWorksheet(options,()=> '--:--');renderCalculationWorksheet(root,model);
    const rows=new Map();const walk=node=>{if(node.tag==='tr'&&node.children[0]?.tag==='th'&&node.children.length===3)rows.set(node.children[0].textContent,node.children.map(c=>c.textContent));node.children.forEach(walk)};walk(root);
    return {rows,model,root};
}
test('worksheet fuel total matches the authoritative result',()=>assert.equal(worksheet().rows.get('TOTAL CARBURANT REQUIS')[2],`${plan(true).fuelDepartureL.toFixed(1)} L`));
test('worksheet explicitly separates departure taxi, return taxi and single safety reserve',()=>{
    const r=worksheet().rows;assert.equal(r.get('Roulage départ')[2],'2.5 L');assert.equal(r.get('Roulage retour')[2],'3.0 L');assert.equal(r.get('Réserve sécurité')[2],'15.0 L');
    assert.match(r.get('TOTAL CARBURANT REQUIS')[1],/× 1.05 \+ 3$/);assert.equal(worksheet(false).rows.get('Roulage retour')[2],'0.0 L');
});
test('mass reminder uses current MTOW and empty weight',()=>{
    const r=worksheet().rows;assert.equal(r.get('Masse maxi au décollage')[2],'472.5 kg');assert.equal(r.get('Poids à vide de l’avion')[2],'285.0 kg');
});
test('mass reminder uses authoritative planned liters and fuel mass',()=>{
    const r=worksheet().rows;assert.equal(r.get('Carburant retenu')[2],`${plan(true).fuelDepartureL.toFixed(1)} L`);assert.equal(r.get('Masse du carburant')[2],`${plan(true).fuelMassKg.toFixed(1)} kg`);
});
test('mass reminder retains provided payload instead of independently calculating it',()=>{
    const massContext={maxTakeoffWeightKg:472.5,emptyWeightKg:285,availableWeightKg:123.456,availableWeightText:'123.5 kg'};
    const result=worksheet(true,{massContext});assert.equal(result.model.massContext,massContext);assert.equal(result.rows.get('Disponible équipage + bagages')[2],'123.5 kg');
});
test('mass audit detects divergence from the application display',()=>{
    const massContext={availableWeightKg:123.456,availableWeightText:'999 kg'};
    assert.equal(worksheet(true,{massContext}).model.checks.find(c=>c.label==='disponible équipage + bagages').ok,false);
});
test('missing mass data remains explicitly unavailable',()=>assert.equal(worksheet(true,{massContext:null}).rows.get('Disponible équipage + bagages')[2],'Indisponible'));
test('zero and negative available payload remain unaltered',()=>{
    for(const v of [0,-3.1234])assert.equal(worksheet(true,{massContext:{availableWeightKg:v,availableWeightText:formatAvailablePassengerWeightKg(v)}}).rows.get('Disponible équipage + bagages')[2],formatAvailablePassengerWeightKg(v));
});
