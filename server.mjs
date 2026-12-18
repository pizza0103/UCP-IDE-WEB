import {createArincApi} from './modules/arinc429/api.mjs';
import http from 'node:http';
import net from 'node:net';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DiagnosticExercises} from './flight-gateway/core/diagnostic-exercises.js';
const root=path.dirname(fileURLToPath(import.meta.url));
let port=Number(process.env.PORT||process.argv[2]||8765);const firstPort=port,openBrowser=process.argv.includes('--open');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.csv':'text/csv; charset=utf-8','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8'};
let lastLive=0;
const exercises=new DiagnosticExercises();
// The page reads ARINC data from static gzip chunks; this local API also needs the >100 MB CSV that is not in git.
const arincApi=await createArincApi().catch(e=>{if(e.code!=='ENOENT')throw e;console.log('ARINC 429 local API off ('+path.basename(e.path)+' not found). The ARINC lab still works from its static data.');return async()=>false;});
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(await arincApi(req,res,url))return;
  const assetPath=decodeURIComponent(url.pathname);
  if(assetPath.startsWith('/modules/arinc429/')&&!/^\/modules\/arinc429\/(src\/[^/]+\.(mjs|css)|workspace\.html|runtime-context\.mjs|ui-integration\.mjs|(?:integration|field-ui)\.css|data\/(?:row_index\.json|icd\.json|faults\.json|SYNTHETIC_FAULT_SCENARIOS\.csv|web\/[\w.-]+))$/.test(assetPath)){res.writeHead(403);res.end('Forbidden');return;}
  if(url.pathname.startsWith('/api/diagnostics/')){
   res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
   if(req.method!=='POST'||!String(req.headers['content-type']).startsWith('application/json')){res.writeHead(405);res.end(JSON.stringify({error:'POST_JSON_REQUIRED'}));return;}
   try{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('BODY_TOO_LARGE');}const input=JSON.parse(raw||'{}');let data;
    if(url.pathname==='/api/diagnostics/exercise')data=exercises.create();else if(url.pathname==='/api/diagnostics/submit')data=exercises.submit(input.exercise_id,input.diagnosis,input.notes||'');else throw Error('API_NOT_FOUND');res.end(JSON.stringify(data));
   }catch(e){res.writeHead(e.message.includes('NOT_FOUND')?404:e.message==='ALREADY_SUBMITTED'?409:400);res.end(JSON.stringify({error:e.message}));}return;
  }
  if(url.pathname==='/api/health'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({app:'RS232_CAN_FINAL_INTEGRATED',root,version:'1.0.0-final'}));return;}
  if(url.pathname==='/api/live-aircraft'){
   res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
   if(Date.now()-lastLive<15000){res.writeHead(429);res.end(JSON.stringify({error:'Local request limit: wait 15 seconds'}));return;}lastLive=Date.now();
   const headers={Accept:'application/json'};if(process.env.OPENSKY_TOKEN)headers.Authorization=`Bearer ${process.env.OPENSKY_TOKEN}`;
   try{const r=await fetch('https://opensky-network.org/api/states/all?lamin=-36&lomin=148&lamax=-34&lomax=150',{headers,signal:AbortSignal.timeout(12000)});const text=await r.text();let body;try{body=JSON.parse(text);}catch{body={error:`OpenSky HTTP ${r.status}: non-JSON response`};}res.writeHead(r.status);res.end(JSON.stringify(body));}catch(e){res.writeHead(502);res.end(JSON.stringify({error:`OpenSky unavailable: ${e.cause?.code||e.message}`}));}return;
  }
  if(url.pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
  const name=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
  const file=path.resolve(root,'.'+name);
  if(!file.startsWith(root+path.sep)||name.includes('\\')||name.split('/').some(x=>x.startsWith('.'))){res.writeHead(403);res.end('Forbidden');return;}
  if(!(await stat(file)).isFile()){res.writeHead(404);res.end('Not found');return;}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.setHeader('Cache-Control','no-store');res.end(await readFile(file));
 }catch(e){res.writeHead(e.code==='ENOENT'?404:500);res.end(e.code==='ENOENT'?'Not found':'Server error');}
});
// Another program (e.g. a stray http.server) may hold the port: move to the next free one instead of leaving the browser on the wrong server.
server.on('error',e=>{if(e.code==='EADDRINUSE'&&port<firstPort+10){console.log(`Port ${port} is used by another program, trying ${port+1}`);server.listen(++port,'127.0.0.1');return;}
 console.error(e.code==='EADDRINUSE'?`Ports ${firstPort}-${port} occupied. Use: node server.mjs OTHER_PORT`:e.message);process.exitCode=1;});
server.on('listening',async()=>{const url=`http://127.0.0.1:${port}/`;console.log(`ROOT: ${root}\nURL: ${url}\nHealth: ${url}api/health`);
 if(openBrowser&&process.platform==='win32')(await import('node:child_process')).spawn('cmd',['/c','start','',url],{detached:true,stdio:'ignore'}).unref();});
// Windows lets us bind 127.0.0.1 beside another program's 0.0.0.0/:: socket, and "localhost" may then reach that program: skip ports anyone answers on.
const answers=(p,host)=>new Promise(r=>{const s=net.connect({port:p,host,timeout:300},()=>{s.destroy();r(true);});s.on('error',()=>r(false));s.on('timeout',()=>{s.destroy();r(false);});});
while(port<firstPort+10&&((await answers(port,'127.0.0.1'))||(await answers(port,'::1')))){console.log(`Port ${port} is used by another program, trying ${port+1}`);port++;}
server.listen(port,'127.0.0.1');
