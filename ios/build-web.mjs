import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {embedWeb} from './embed-web.mjs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const esbuild=require('esbuild'),sharp=require('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
const web='ios/NongPlanner.swiftpm/Web/';
mkdirSync(web,{recursive:true});
const read=file=>readFileSync(file,'utf8');
const compile=entry=>esbuild.buildSync({entryPoints:[entry],bundle:true,treeShaking:false,platform:'browser',target:'safari17',format:'esm',write:false,legalComments:'inline'}).outputFiles[0].text;
const main=compile('public/app.js');
const bridge=compile('ios/web/bridge.js');
if(/^(?:import|export) /m.test(main+bridge))throw Error('Expected a fully offline bundle');
writeFileSync(web+'index.html',`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self' file:; script-src 'self' file:; img-src data: blob:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Nong Planner</title>
<link rel="stylesheet" href="planner.css"></head>
<body><div id="app"><section class="startup-error">正在打开计划本…</section></div><div id="toast" role="status"></div><dialog id="modal"></dialog>
<script src="planner.js"></script></body></html>`);
writeFileSync(web+'planner.css',['style','chat','ipad'].map(f=>read('public/'+f+'.css')).join('\n'));
writeFileSync(web+'planner.js',read('public/native-boot.js')+'\n;(function(){\n'+bridge+'\nprepareIOS().then(async()=>{\n'+
  // WKWebView file: origins need no browser storage. Swift owns the snapshot,
  // credentials, theme and zoom. Only transient chat tabs stay in memory.
  'const scratch=()=>{const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}};const localStorage=scratch(),sessionStorage=scratch();\n'+main+'\n}).catch(showFailure);\n})();\n');
embedWeb();
const assets='ios/NongPlanner.swiftpm/Assets.xcassets/';
mkdirSync(assets+'AppIcon.appiconset',{recursive:true});
const info={version:1,author:'xcode'};
writeFileSync(assets+'Contents.json',JSON.stringify({info}));
writeFileSync(assets+'AppIcon.appiconset/Contents.json',JSON.stringify({images:[{filename:'Planner.png',idiom:'universal',platform:'ios',size:'1024x1024'}],info}));
await sharp(Buffer.from(read('public/icon.svg').replace('rx="112"','rx="0"')),{density:144}).resize(1024).flatten({background:'#9b4840'}).png().toFile(path.resolve(assets,'AppIcon.appiconset/Planner.png'));
