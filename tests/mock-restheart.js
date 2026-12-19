// Mock of the RESTHeart 9 API used by chug-chug, plus the app itself at "/".
// Behaves like RESTHeart 9 where it matters: /{db}/{coll}/{id}, a PUT creates a
// document only with ?wm=upsert, a missing database or collection gives 404,
// Basic auth (user "u", password "p"), No-Auth-Challenge suppresses WWW-Authenticate.
// Test helpers: /_reset, /_dump, /_fail?v=1|0 (answer 503 to everything).
// Usage: node mock-restheart.js [path/to/index.html] [port]
const http=require('http'),fs=require('fs'),path=require('path');
const FILE=process.argv[2]||path.join(__dirname,'..','index.html');
const PORT=Number(process.argv[3]||process.env.PORT||8765);
let dbs=new Set(), colls=new Set(), docs=new Map(), fail=false;
const srv=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://x');
  if(u.pathname==='/'){res.setHeader('content-type','text/html');return res.end(fs.readFileSync(FILE));}
  if(u.pathname==='/_fail'){fail=u.searchParams.get('v')==='1';return res.end('ok');}
  if(u.pathname==='/_reset'){dbs.clear();colls.clear();docs.clear();return res.end('ok');}
  if(u.pathname==='/_dump'){return res.end(JSON.stringify([...docs.values()]));}
  if(fail){res.statusCode=503;return res.end();}
  if(req.headers.authorization!=='Basic '+Buffer.from('u:p').toString('base64')){res.statusCode=401;if(!req.headers['no-auth-challenge'])res.setHeader('www-authenticate','Basic');return res.end();}
  let body='';req.on('data',c=>body+=c);req.on('end',()=>{
    const [db,coll,id]=u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const send=(c,b)=>{res.statusCode=c;if(b!==undefined){res.setHeader('content-type','application/json');res.end(JSON.stringify(b));}else res.end();};
    if(!db) return send(403);
    if(!coll){ if(req.method==='PUT'){const ex=dbs.has(db);dbs.add(db);return send(ex?200:201);} return dbs.has(db)?send(200,[...colls].filter(c=>c.startsWith(db+'/')).map(c=>c.split('/')[1])):send(404,{message:'db does not exist'}); }
    const ck=db+'/'+coll;
    if(!id){
      if(req.method==='PUT'){ if(!dbs.has(db)) return send(404,{message:'db does not exist'}); const ex=colls.has(ck);colls.add(ck);return send(ex?200:201);}
      if(!colls.has(ck)) return send(404,{message:`Collection '${coll}' does not exist`});
      const f=JSON.parse(u.searchParams.get('filter')||'{}');
      return send(200,[...docs.values()].filter(d=>!f.time||(d.time>=f.time.$gte&&d.time<f.time.$lt)).sort((a,b)=>a.time<b.time?-1:1));
    }
    if(!colls.has(ck)) return send(404,{message:`Collection '${coll}' does not exist`});
    if(req.method==='PUT'){ const ex=docs.has(id); if(!ex&&u.searchParams.get('wm')!=='upsert') return send(404); const d=JSON.parse(body);d._id=id;docs.set(id,d);return send(ex?200:201);}
    if(req.method==='DELETE'){ if(!docs.has(id)) return send(404); docs.delete(id); return send(204);}
    send(405);
  });
});
srv.listen(PORT,()=>console.log(`mock RESTHeart on http://localhost:${PORT} serving ${FILE}`));
module.exports=srv;
