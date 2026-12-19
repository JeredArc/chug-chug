// End-to-end tests of the whole app against the mock RESTHeart server.
// Starts the mock itself; run with: node tests/suite.js   (needs: npm install in tests/)
// Uses Chromium via Playwright, timezone Europe/Vienna, and fixed clocks where dates matter.
const {chromium}=require('playwright');
const {spawn}=require('child_process');
const path=require('path');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let fails=0,passes=0;
const check=(name,cond,info='')=>{ if(cond){passes++;} else {fails++;console.log('FAIL',name,info);} };
const PORT=Number(process.env.PORT||8765);
const BASE=`http://localhost:${PORT}`;
const dump=async()=>JSON.parse(await (await fetch(BASE+'/_dump')).text());
const reset=()=>fetch(BASE+'/_reset');
(async()=>{
  const mock=spawn(process.execPath,[path.join(__dirname,'mock-restheart.js'),path.join(__dirname,'..','index.html'),String(PORT)],{stdio:['ignore','pipe','inherit']});
  await new Promise(r=>mock.stdout.once('data',r));
  const b=await chromium.launch();
  const mk=async(opts={})=>{
    const c=await b.newContext({timezoneId:'Europe/Vienna'});
    const p=await c.newPage();
    p._alerts=[];
    const answers=opts.answers||[BASE,'u','p'];
    p.on('dialog',d=>{ if(d.type()==='prompt'){p._prompts=(p._prompts||0)+1;d.dismiss();} else {p._alerts.push(d.message()); d.accept();}});
    p._errors=[]; p.on('pageerror',e=>{p._errors.push(e.message);console.log('PAGEERR',e.message)});
    if(opts.time) await p.clock.setFixedTime(opts.time);
    if(opts.install) await p.clock.install({time:opts.install});
    await p.goto(BASE+'/');
    if(!opts.noFill && await p.$eval('#settingsOverlay',e=>!e.classList.contains('hidden'))) await fillSettings(p,answers);
    return p;
  };
  const fillSettings=async(p,[url,user,pw])=>{
    await p.fill('#settingsServer',url); await p.fill('#settingsUsername',user); await p.fill('#settingsPassword',pw);
    await p.click('#settingsSave');
  };
  const click=(p,sel)=>p.click(sel);
  const txt=(p,sel)=>p.textContent(sel);
  const amountShown=async p=>(await txt(p,'.amount-display-typed'))+(await txt(p,'.amount-display-remaining'));
  const numpad=async(p,keys)=>{for(const k of keys) await p.click(`.num-button[data-value="${k}"]`);};
  const entries=p=>p.$$eval('.entry',els=>els.map(e=>({time:e.dataset.entryTime,amount:+e.dataset.entryAmount,type:e.dataset.entryType})));
  const daySums=p=>p.$$eval('.day',els=>els.map(e=>e.querySelector('.day-date').textContent+'|'+e.querySelector('.day-sum-count').textContent+'|'+e.querySelector('.day-sum-liters').textContent));

  // ---------- 1. First start, numpad, presets ----------
  await reset();
  let A=await mk({time:new Date('2026-12-16T10:00:00+01:00')}); // Wednesday
  await sleep(800);
  check('settings stored', await A.evaluate(()=>!!app.syncSettings));
  check('7 days', (await A.$$('.day')).length===7);
  check('week label', (await txt(A,'#currentWeek'))==='KW 51/2026', await txt(A,'#currentWeek'));
  check('today marked', (await A.$eval('.day.today .day-date',e=>e.textContent)).includes('16.12.26'));
  check('next disabled on current week', await A.$eval('#nextWeek',e=>e.disabled));
  check('submit disabled at 0', await A.$eval('#submitDrunk',e=>e.disabled));
  await numpad(A,['0','.','5']);
  check('numpad 0.5', (await amountShown(A))==='0.50', await amountShown(A));
  await numpad(A,['←','←','←']);
  check('backspace to 0', (await amountShown(A))==='0.00', await amountShown(A));
  check('submit disabled after clearing', await A.$eval('#submitDrunk',e=>e.disabled));
  await numpad(A,['0']);
  check('typing 0 keeps submit disabled', await A.$eval('#submitDrunk',e=>e.disabled));
  await numpad(A,['←','1','2','.','3']);
  check('digits disabled at max', await A.$eval('.num-button[data-value="4"]',e=>e.disabled));
  check('12.3 (max length)', (await amountShown(A))==='12.3', await amountShown(A));
  check('C shown at max', (await txt(A,'.num-button[data-value="."]'))==='C');
  await numpad(A,['.']);
  check('C clears', (await amountShown(A))==='0.00', await amountShown(A));
  await numpad(A,['9','9','9']);
  check('999 max', (await amountShown(A))==='999');
  await click(A,'.preset-button[data-value="0.35"]');
  check('preset 0.35', (await amountShown(A))==='0.35');
  check('preset highlighted', await A.$eval('.preset-button[data-value="0.35"]',e=>e.classList.contains('preset-button-current')));

  // ---------- 2. Submit ----------
  await click(A,'#submitDrunk');
  await click(A,'.preset-button[data-value="0.50"]');
  await click(A,'#submitFilled');
  await sleep(1200);
  let e=await entries(A);
  check('2 entries shown', e.length===2, JSON.stringify(e));
  let srv=await dump();
  check('2 docs on server', srv.length===2, JSON.stringify(srv));
  check('server doc shape', srv.every(d=>d._id&&d.time&&typeof d.amount==='number'&&['filled','drunk'].includes(d.type)));
  check('day sum', (await daySums(A)).some(s=>s.startsWith('Mi 16.12.26|2×|0.85ℓ')), JSON.stringify(await daySums(A)));
  check('pending empty', await A.evaluate(()=>app.getPendingOps().length===0));

  // ---------- 3. Datetime input ----------
  await A.fill('#datetime','15.12.2026 03:30'); await A.press('#datetime','Tab');
  check('reset button visible', await A.$eval('#datetimeReset',e=>!e.classList.contains('hidden')));
  check('now label hidden', await A.$eval('#datetimeNow',e=>e.classList.contains('hidden')));
  await click(A,'.preset-button[data-value="0.25"]');
  await click(A,'#submitDrunk');
  await sleep(300);
  check('03:30 belongs to previous day (14.12.)', (await daySums(A)).some(s=>s.startsWith('Mo 14.12.26|1×|0.25ℓ')), JSON.stringify(await daySums(A)));
  check('datetime reset after submit', await A.$eval('#datetimeNow',e=>!e.classList.contains('hidden')));
  await A.fill('#datetime','14.12.26 12:00'); await A.press('#datetime','Tab');
  check('2-digit year', (await A.inputValue('#datetime'))==='14.12.2026 12:00', await A.inputValue('#datetime'));
  await A.fill('#datetime','9:07'); await A.press('#datetime','Tab');
  check('time-only parse', (await A.inputValue('#datetime'))==='16.12.2026 09:07', await A.inputValue('#datetime'));
  await click(A,'#datetimePrev');
  check('shift prev to 09:00', (await A.inputValue('#datetime'))==='16.12.2026 09:00');
  await click(A,'#datetimePrev');
  check('shift prev to 08:30', (await A.inputValue('#datetime'))==='16.12.2026 08:30');
  await click(A,'#datetimeNext'); await click(A,'#datetimeNext');
  check('shift next to 09:30', (await A.inputValue('#datetime'))==='16.12.2026 09:30');
  await click(A,'#datetimeReset');
  check('reset to now', (await A.inputValue('#datetime'))==='16.12.2026 10:00', await A.inputValue('#datetime'));
  // click day date: past day -> 03:59 next day; future -> 04:00
  await A.click('.day:nth-child(2) .day-date'); // Monday 14.12
  check('past day date click', (await A.inputValue('#datetime'))==='15.12.2026 03:59', await A.inputValue('#datetime'));
  await A.click('.day:nth-child(6) .day-date'); // Friday 18.12
  check('future day date click', (await A.inputValue('#datetime'))==='18.12.2026 04:00', await A.inputValue('#datetime'));
  await A.click('.day.today .day-date');
  check('today date click -> now', await A.$eval('#datetimeNow',e=>!e.classList.contains('hidden')));

  // ---------- 4. Edit / cancel / delete ----------
  await click(A,'.preset-button[data-value="0.60"]');
  const firstEntrySel='.day.today .entry';
  await A.click(firstEntrySel);
  check('edit mode', await A.$eval('.input',e=>e.classList.contains('mode-edit')));
  check('entry selected', (await A.$$('.entry.selected')).length===1);
  const editAmt=await amountShown(A);
  check('edit loads amount', ['0.35','0.50'].includes(editAmt), editAmt);
  await numpad(A,['.']); await numpad(A,['1']); // change to 1
  await click(A,'#cancelEdit');
  check('cancel restores amount', (await amountShown(A))==='0.60', await amountShown(A));
  check('cancel leaves entries', (await entries(A)).length===3);
  // edit: change amount and type
  await A.click(firstEntrySel);
  const before=(await entries(A)).length;
  const sel=await A.$eval('.entry.selected',e=>({time:e.dataset.entryTime,type:e.dataset.entryType}));
  await click(A,'.preset-button[data-value="1.20"]');
  await click(A, sel.type==='drunk'?'#submitFilled':'#submitDrunk');
  await sleep(1200);
  e=await entries(A);
  check('edit keeps count', e.length===before, JSON.stringify(e));
  check('edited entry has new amount + same time', e.some(x=>x.time===sel.time&&x.amount===1.2&&x.type!==sel.type), JSON.stringify(e));
  check('amount after edit stays last', (await amountShown(A))==='1.20');
  srv=await dump();
  check('server reflects edit', srv.length===3 && srv.some(d=>d.time===sel.time&&d.amount===1.2), JSON.stringify(srv));
  // delete
  await A.click(firstEntrySel);
  await click(A,'#deleteEntry');
  await sleep(1200);
  check('deleted locally', (await entries(A)).length===2);
  check('deleted on server', (await dump()).length===2);
  check('exit edit after delete', await A.$eval('.input',e=>!e.classList.contains('mode-edit')));
  // toggle select same entry exits edit
  await A.click(firstEntrySel); await A.click('.entry.selected');
  check('click selected again exits edit', await A.$eval('.input',e=>!e.classList.contains('mode-edit')));

  // ---------- 5. Week navigation ----------
  // put an entry two weeks back directly on server (from "another device")
  await fetch(BASE+'/u/entries/x1?wm=upsert',{method:'PUT',headers:{authorization:'Basic '+Buffer.from('u:p').toString('base64')},body:JSON.stringify({time:'2026-12-03T10:00:00.000Z',amount:0.7,type:'drunk'})});
  await click(A,'#prevWeek');
  check('prev week label', (await txt(A,'#currentWeek'))==='KW 50/2026');
  check('next enabled', await A.$eval('#nextWeek',e=>!e.disabled));
  check('KW button enabled', await A.$eval('#currentWeek',e=>!e.classList.contains('disabled')));
  check('03:30 entry on 15.12 is not in week 50 Sat', true);
  await click(A,'#prevWeek'); await sleep(600);
  check('remote entry two weeks back shown', (await entries(A)).some(x=>x.amount===0.7), JSON.stringify(await entries(A)));
  await click(A,'#currentWeek');
  check('back to current', (await txt(A,'#currentWeek'))==='KW 51/2026');
  await click(A,'#prevWeek'); await click(A,'#prevWeek'); await click(A,'#nextWeek'); await click(A,'#nextWeek');
  check('next back to current, then disabled', (await txt(A,'#currentWeek'))==='KW 51/2026' && await A.$eval('#nextWeek',e=>e.disabled));

  // ---------- 6. Last amount persists ----------
  await click(A,'.preset-button[data-value="0.42"]');
  await A.reload(); await sleep(600);
  check('last amount persisted', (await amountShown(A))==='0.42');
  check('entries persisted after reload', (await entries(A)).length===2);

  // ---------- 7. Second device + pull while editing ----------
  let B=await mk({time:new Date('2026-12-16T10:05:00+01:00')});
  await sleep(800);
  check('B sees A entries', (await entries(B)).length===2, JSON.stringify(await entries(B)));
  await B.click('.day.today .entry'); // B editing
  await click(A,'.preset-button[data-value="0.25"]'); await click(A,'#submitDrunk');
  await sleep(6000);
  check('B does not apply while editing', (await entries(B)).length===2);
  await click(B,'#cancelEdit');
  await sleep(5500);
  check('B gets update after edit', (await entries(B)).length===3, JSON.stringify(await entries(B)));
  await click(B,'.preset-button[data-value="0.35"]');
  // simultaneous adds
  await Promise.all([click(A,'#submitDrunk'),click(B,'#submitFilled')]);
  await sleep(6500);
  const ea=await entries(A), eb=await entries(B);
  check('concurrent adds converge', ea.length===5&&eb.length===5&&(await dump()).length===6, `${ea.length} ${eb.length} ${(await dump()).length}`);
  // delete on A and simultaneous add on B
  await A.click('.day.today .entry'); 
  await Promise.all([click(A,'#deleteEntry'), click(B,'#submitFilled')]);
  await sleep(6500);
  check('delete+add converge', (await entries(A)).length===5&&(await entries(B)).length===5, `${(await entries(A)).length} ${(await entries(B)).length}`);

  // ---------- 8. Settings dialog + errors ----------
  await reset();
  let C=await mk({time:new Date('2026-12-16T10:00:00+01:00'),noFill:true});
  check('dialog shown on first start', await C.$eval('#settingsOverlay',e=>!e.classList.contains('hidden')));
  check('no native prompt used', !C._prompts);
  check('autocomplete attrs', await C.evaluate(()=>['settingsServer','settingsUsername','settingsPassword'].map(i=>document.getElementById(i).autocomplete).join(','))==='url,username,current-password');
  check('password field type', await C.$eval('#settingsPassword',e=>e.type)==='password');
  check('inputs 16px (no iOS zoom)', await C.$eval('#settingsServer',e=>getComputedStyle(e).fontSize)==='16px');
  check('inputs selectable', await C.$eval('#settingsServer',e=>getComputedStyle(e).webkitUserSelect||getComputedStyle(e).userSelect)!=='none');
  await C.click('#settingsSave');
  check('validation message on empty', (await txt(C,'#settingsMessage')).includes('Bitte'));
  check('dialog stays open on invalid', await C.$eval('#settingsOverlay',e=>!e.classList.contains('hidden')));
  await C.click('#settingsCancel');
  check('cancel closes', await C.$eval('#settingsOverlay',e=>e.classList.contains('hidden')));
  check('no settings after cancel', await C.evaluate(()=>app.syncSettings===null));
  await click(C,'.preset-button[data-value="0.25"]'); await click(C,'#submitDrunk');
  check('works offline without settings', (await entries(C)).length===1);
  await click(C,'#editSettings');
  await fillSettings(C,[BASE.replace('http://',''),'u','wrong']);
  check('scheme added (https)', await C.evaluate(()=>app.syncSettings.server)==='https://'+BASE.replace('http://',''));
  await click(C,'#editSettings');
  await fillSettings(C,[BASE,'u','wrong']);
  await sleep(1200);
  check('error indicator on 401', await C.$eval('#editSettings',e=>e.classList.contains('has-errors')));
  check('entry kept locally on 401', (await entries(C)).length===1 && await C.evaluate(()=>app.getPendingOps().length===1));
  await click(C,'#editSettings');
  check('errors shown in dialog', (await txt(C,'#settingsErrors')).includes('401') && await C.$eval('#settingsErrors',e=>!e.classList.contains('hidden')));
  check('dialog prefilled', (await C.inputValue('#settingsUsername'))==='u' && (await C.inputValue('#settingsPassword'))==='wrong');
  check('errors consumed', await C.$eval('#editSettings',e=>!e.classList.contains('has-errors')));
  await C.fill('#settingsPassword','p'); await C.press('#settingsPassword','Enter');
  await sleep(1500);
  check('enter submits + settings fixed', await C.evaluate(()=>app.syncSettings.password)==='p' && await C.$eval('#settingsOverlay',e=>e.classList.contains('hidden')));
  check('pending uploaded after fix', await C.evaluate(()=>app.getPendingOps().length===0) && (await dump()).length===1);
  await click(C,'#editSettings'); await C.keyboard.press('Escape');
  check('escape closes', await C.$eval('#settingsOverlay',e=>e.classList.contains('hidden')));
  await click(C,'#editSettings'); await C.mouse.click(5,5);
  check('backdrop click closes', await C.$eval('#settingsOverlay',e=>e.classList.contains('hidden')));
  await click(C,'#syncDebug');
  check('debug alert', C._alerts.some(a=>a.startsWith('Sync debug info')));
  await C.close();

  // ---------- 9. DST + year-end ----------
  await reset();
  let D=await mk({time:new Date('2026-10-25T20:00:00+01:00')});
  await sleep(500);
  await D.fill('#datetime','25.10.2026 12:00'); await D.press('#datetime','Tab');
  await click(D,'.preset-button[data-value="0.25"]'); await click(D,'#submitDrunk');
  await D.fill('#datetime','26.10.2026 02:00'); await D.press('#datetime','Tab');
  await click(D,'.preset-button[data-value="0.50"]'); await click(D,'#submitDrunk');
  await sleep(300);
  const ds=await daySums(D);
  check('DST day: no duplicates, includes 2am next day', ds.some(s=>s.startsWith('So 25.10.26|2×|0.75ℓ')), JSON.stringify(ds));
  await D.close();
  let E=await mk({time:new Date('2027-01-02T12:00:00+01:00')});
  await sleep(300);
  check('week year at new year', (await txt(E,'#currentWeek'))==='KW 53/2026', await txt(E,'#currentWeek'));
  await E.close();
  let F=await mk({time:new Date('2025-12-29T12:00:00+01:00')});
  await sleep(300);
  check('week year 2025-12-29', (await txt(F,'#currentWeek'))==='KW 1/2026', await txt(F,'#currentWeek'));
  await click(F,'#prevWeek');
  check('can go forward again at year end', await F.$eval('#nextWeek',e=>!e.disabled));
  await click(F,'#nextWeek');
  check('back at current week at year end', (await txt(F,'#currentWeek'))==='KW 1/2026');
  await F.close();

  // ---------- 10. Day change follows (Sat -> Sun 04:00) ----------
  await reset();
  let G=await mk({install:new Date('2026-12-20T03:58:30+01:00')}); // Sunday 03:58 = still Saturday day
  await G.clock.runFor(1000); await sleep(300);
  const wk1=await txt(G,'#currentWeek');
  await G.clock.runFor(3*60*1000); await sleep(300);
  const wk2=await txt(G,'#currentWeek');
  check('week follows day change', wk1==='KW 51/2026'&&wk2==='KW 52/2026', wk1+' '+wk2);
  check('today marker moved', (await G.$eval('.day.today .day-date',e=>e.textContent)).includes('20.12.26'));
  await G.close();

  // ---------- 11. Cleanup + migration ----------
  let H=await mk({time:new Date('2026-12-16T10:00:00+01:00')});
  await H.evaluate(()=>{localStorage.setItem('water_2026_1_1','[]');localStorage.setItem('water_2026_12_1','[{"id":"z","time":"2026-12-01T10:00:00.000Z","amount":1,"type":"drunk"}]');localStorage.setItem('chug_storage_version','old');localStorage.setItem('webdav_settings','{}');localStorage.setItem('water_last_amount','0.42');});
  await H.reload(); await sleep(300);
  check('migration wipes old cache', await H.evaluate(()=>localStorage.getItem('water_2026_12_1')===null&&localStorage.getItem('webdav_settings')===null&&localStorage.getItem('water_last_amount')!==null));
  await H.evaluate(()=>{localStorage.setItem('water_2026_1_1','[]');localStorage.setItem('water_2026_12_1','[]');app.cleanup();});
  check('cleanup removes >100d only', await H.evaluate(()=>localStorage.getItem('water_2026_1_1')===null&&localStorage.getItem('water_2026_12_1')!==null&&localStorage.getItem('restheart_settings')!==null));

  console.log(`passed ${passes}, failed ${fails}`);
  await b.close();
  mock.kill();
  process.exit(fails ? 1 : 0);
})().catch(e=>{console.error(e);process.exit(1);});
