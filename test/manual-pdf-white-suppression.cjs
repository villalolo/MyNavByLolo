"use strict";
// Test-only full-page render comparison. Does not touch app filters or saved data.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createServer } = require("../server.js");
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function connect(url) {
  const ws = new WebSocket(url); await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
  let id=0;const pending=new Map();ws.onmessage=e=>{const d=JSON.parse(e.data);if(!d.id)return;const p=pending.get(d.id);pending.delete(d.id);d.error?p.reject(new Error(JSON.stringify(d.error))):p.resolve(d.result);};
  return {close:()=>ws.close(),send(method,params={}){return new Promise((resolve,reject)=>{pending.set(++id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}};
}
(async()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),"mynavai-white-mask-"));
  const server=createServer();await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const chrome=spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",["--headless=new","--no-first-run","--no-default-browser-check","--disable-gpu","--remote-debugging-port=0",`--user-data-dir=${path.join(output,"chrome")}`,"about:blank"],{windowsHide:true,stdio:"ignore"});
  let browser;const clients=[];
  try{
    const portFile=path.join(output,"chrome","DevToolsActivePort");for(let i=0;i<100&&!fs.existsSync(portFile);i++)await delay(100);
    const port=fs.readFileSync(portFile,"utf8").split("\n")[0],version=await(await fetch(`http://127.0.0.1:${port}/json/version`)).json();browser=await connect(version.webSocketDebuggerUrl);
    const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json(),page=await connect(targets.find(t=>t.type==="page").webSocketDebuggerUrl);clients.push(page);
    const evaluate=async expression=>{const r=await page.send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw new Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    const until=async expression=>{for(let i=0;i<1200;i++){if(await evaluate(expression))return;await delay(100);}throw new Error("Timed out: "+expression);};
    await page.send("Emulation.setDeviceMetricsOverride",{width:1600,height:1200,deviceScaleFactor:1,mobile:false});
    await page.send("Page.navigate",{url:`http://127.0.0.1:${server.address().port}`});
    await until(`document.getElementById('zoomIndicator')?.textContent.includes('100%') && document.getElementById('status')?.textContent.includes('prÃªte')`);
    await until(`window.MyNavAIPdfDiagnostics && document.getElementById('mapContainer').style.width`);
    await evaluate(`(() => { viewer.scrollLeft=850; viewer.scrollTop=950; pdfDisplayFilters.open=true;
      document.querySelector('#pdfFillColors').closest('details').open=true;
      document.querySelector('#pdfStrokeColors').closest('details').open=true;
      document.querySelector('#pdfTextColors').closest('details').open=true;
      pdfDisplayFilters.open=false; })()`);
    await delay(400); await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`);
    const files=[];
    const capture=async name=>{await page.send("Page.captureScreenshot",{format:"png"}).then(r=>fs.writeFileSync(path.join(output,name+".png"),Buffer.from(r.data,"base64")));files.push(name+".png");};
    const start=Date.now();
    await capture("baseline");
    const white=await evaluate(`pdfFillColors.querySelector('input[data-color="#FFFFFF"]')?.checked`);
    if(white!==true) throw new Error("Expected the discovered #FFFFFF fill control to start enabled");
    await evaluate(`pdfFillColors.querySelector('input[data-color="#FFFFFF"]').click()`);
    await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`); await capture("white-fill-off");
    for(const [kind,color] of [["fill","#0065B7"],["fill","#FF2E37"],["stroke","#FFFFFF"],["text","#FFFFFF"]]){
      const selector=kind==="fill"?"pdfFillColors":kind==="stroke"?"pdfStrokeColors":"pdfTextColors";
      const found=await evaluate(`${selector}.querySelector('input[data-color="${color}"]') !== null`);
      if(!found) throw new Error(`Missing ${kind} color ${color}`);
      await evaluate(`${selector}.querySelector('input[data-color="${color}"]').click()`);
      await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`); await capture(`${kind}-${color.slice(1)}`);
      await evaluate(`${selector}.querySelector('input[data-color="${color}"]').click()`);
      await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`);
    }
    await evaluate(`pdfFillColors.querySelector('input[data-color="#FFFFFF"]').click()`);
    await evaluate(`window.MyNavAIPdfDiagnostics.waitForTiles()`); await capture("restored");
    fs.writeFileSync(path.join(output,"results.json"),JSON.stringify({output,renderMs:Date.now()-start,files},null,2));
    console.log(JSON.stringify({output,renderMs:Date.now()-start,files}));
  }finally{if(browser){try{await browser.send("Browser.close");}catch{}browser.close();}for(const c of clients)c.close();chrome.kill();await new Promise(r=>{server.close(r);server.closeAllConnections();});}
})().catch(e=>{console.error(e);process.exitCode=1;});
