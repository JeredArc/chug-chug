// Smoke test against a real RESTHeart server: two browsers add, edit and delete
// entries and must converge. Only touches entries with the test amounts below,
// and deletes them again at the end.
// Usage (from the repo root, after npm install in tests/):
//   RH_URL=https://restheart.example.com RH_USER=myuser RH_PASSWORD=... node tests/real-server.js
// The app is served from a local mock (port 8765 by default); the browsers talk to RH_URL.
const {chromium}=require('playwright');
const {spawn}=require('child_process');
const path=require('path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const SRV=(process.env.RH_URL||'').replace(/\/+$/,''), USER=process.env.RH_USER, PW=process.env.RH_PASSWORD;
if(!SRV||!USER||!PW){console.error('Set RH_URL, RH_USER and RH_PASSWORD.');process.exit(2);}
const PORT=Number(process.env.PORT||8765);
const AUTH='Basic '+Buffer.from(USER+':'+PW).toString('base64');
const COLL=`${SRV}/${encodeURIComponent(USER)}/entries`;
const TEST_AMOUNTS=[9.87,8.76,7.65]; // unlikely real amounts, so real entries are never touched
const list=async()=>(await (await fetch(`${COLL}?pagesize=1000`,{headers:{authorization:AUTH}})).json());
const testDocs=async()=>(await list()).filter(d=>TEST_AMOUNTS.includes(d.amount));
let fails=0;
const check=(name,cond,info='')=>{console.log(cond?'ok  ':'FAIL',name,info);if(!cond)fails++;};
(async()=>{
  const mock=spawn(process.execPath,[path.join(__dirname,'mock-restheart.js'),path.join(__dirname,'..','index.html'),String(PORT)],{stdio:['ignore','pipe','inherit']});
  await new Promise(r=>mock.stdout.once('data',r));
  const proxy=process.env.HTTPS_PROXY||process.env.https_proxy;
  const b=await chromium.launch(proxy?{proxy:{server:proxy,bypass:'localhost'}}:{});
  check('no leftover test entries', (await testDocs()).length===0);
  const mk=async()=>{const c=await b.newContext({timezoneId:'Europe/Vienna'});const p=await c.newPage();
    p.on('dialog',d=>d.accept()); p.on('pageerror',e=>console.log('PAGEERR',e.message));
    await p.goto(`http://localhost:${PORT}/`);
    await p.fill('#settingsServer',SRV); await p.fill('#settingsUsername',USER); await p.fill('#settingsPassword',PW);
    await p.click('#settingsSave'); return p;};
  const typeAmount=async(p,a)=>{
    await p.evaluate(v=>{app.currentAmount=v;app.cursorIndex=CONFIG.formatAmount(v).length;app.updateAmountDisplay();},a);};
  const shown=p=>p.$$eval('.entry',els=>els.map(e=>+e.dataset.entryAmount).filter(a=>[9.87,8.76,7.65].includes(a)).sort());
  const A=await mk(), B=await mk(); await sleep(2500);
  await typeAmount(A,9.87); await A.click('#submitDrunk');
  await typeAmount(B,8.76); await B.click('#submitFilled');
  await sleep(7000);
  check('both adds on server', JSON.stringify((await testDocs()).map(d=>d.amount).sort())==='[8.76,9.87]');
  check('A and B show both', JSON.stringify(await shown(A))==='[8.76,9.87]' && JSON.stringify(await shown(B))==='[8.76,9.87]');
  await B.evaluate(()=>[...document.querySelectorAll('.entry')].find(x=>x.dataset.entryAmount==='9.87').click());
  await typeAmount(B,7.65); await B.click('#submitDrunk');
  await sleep(7000);
  check('edit on server', JSON.stringify((await testDocs()).map(d=>d.amount).sort())==='[7.65,8.76]');
  check('edit on A', JSON.stringify(await shown(A))==='[7.65,8.76]');
  for (const a of [7.65,8.76]) { await A.evaluate(v=>{[...document.querySelectorAll('.entry')].find(x=>+x.dataset.entryAmount===v).click();document.getElementById('deleteEntry').click();},a); await sleep(300); }
  await sleep(7000);
  check('deletes on server', (await testDocs()).length===0);
  check('deletes on B', (await shown(B)).length===0);
  check('no sync errors', (await A.evaluate(()=>app.syncErrors.length))===0 && (await B.evaluate(()=>app.syncErrors.length))===0);
  await b.close(); mock.kill();
  process.exit(fails?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
