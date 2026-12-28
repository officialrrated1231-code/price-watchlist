// Reads the owner's requests (GitHub issues), checks prices, saves data/watch.json and sends push alerts.
import {readFileSync,writeFileSync} from 'node:fs';
import webpush from 'web-push';
const {GITHUB_TOKEN,GITHUB_REPOSITORY,SERPAPI_KEY,PUSH_KEYS,GITHUB_EVENT_NAME}=process.env;
const [owner]=GITHUB_REPOSITORY.split('/'),FILE='data/watch.json';
const data=JSON.parse(readFileSync(FILE,'utf8')),today=new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
const alerts=[];
const money=(n,c='USD')=>Number(n).toLocaleString('en-US',{style:'currency',currency:c||'USD'});
const num=v=>{if(v==null||v==='')return null;const n=typeof v==='number'?v:parseFloat(String(v).replace(/[^\d.]/g,''));return Number.isFinite(n)&&n>0?n:null};
const short=s=>s.length>60?s.slice(0,57).trimEnd()+'…':s;

async function gh(path,method='GET',body){
  const r=await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`,{method,headers:{authorization:`Bearer ${GITHUB_TOKEN}`,accept:'application/vnd.github+json','user-agent':'price-watchlist'},body:body&&JSON.stringify(body)});
  if(!r.ok)throw new Error(`GitHub ${r.status} on ${path}`);return r.json();
}

// Share buttons give short links, so follow redirects until the real address shows.
async function expand(url){
  for(let i=0;i<6&&/^(a\.co|amzn\.(to|com|eu)|walmrt\.us|thd\.co)$/i.test(new URL(url).hostname.replace(/^www\./,''));i++){
    const r=await fetch(url,{redirect:'manual'}),to=r.headers.get('location');if(!to)break;url=new URL(to,url).href;
  }
  return url;
}
function identify(url){
  const u=new URL(url),h=u.hostname.replace(/^(www|m|smile)\./,'');let m;
  if(/^amazon\.[a-z.]+$/.test(h)&&(m=u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d|d)\/([A-Z0-9]{10})(?:\/|$)/i)))return{store:'Amazon',ref:m[1].toUpperCase(),domain:h,url:`https://www.${h}/dp/${m[1].toUpperCase()}`};
  if(h==='walmart.com'&&(m=u.pathname.match(/\/ip\/(?:.*\/)?(\d+)/)))return{store:'Walmart',ref:m[1],url:`https://www.walmart.com/ip/${m[1]}`};
  if(h==='homedepot.com'&&(m=u.pathname.match(/\/p\/(?:.*\/)?(\d{6,})/)))return{store:'Home Depot',ref:m[1],url:`https://www.homedepot.com${u.pathname}`};
  if(!h.includes('.')||/^[\d.]+$/.test(h))throw new Error('That is not a store link.');
  return{store:h,ref:h+u.pathname,url:u.href};
}

async function serp(params){
  if(!SERPAPI_KEY)throw new Error('Add the SERPAPI_KEY secret on GitHub to check this store.');
  const r=await fetch('https://serpapi.com/search.json?'+new URLSearchParams({...params,api_key:SERPAPI_KEY})),j=await r.json().catch(()=>({}));
  if(r.status===401)throw new Error('SerpApi did not accept the key. Check the SERPAPI_KEY secret.');
  if(r.status===429)throw new Error('This month’s free price lookups are used up.');
  if(!r.ok||j.error)throw new Error('The price lookup didn’t return this product.');
  return j;
}
function fromPage(html){
  const found=[],walk=o=>{if(Array.isArray(o))return o.forEach(walk);if(o&&typeof o==='object'){if([].concat(o['@type']||[]).includes('Product')&&o.offers)found.push(o);Object.values(o).forEach(walk)}};
  for(const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)){try{walk(JSON.parse(m[1]))}catch{}}
  for(const p of found){const o=[].concat(p.offers).find(x=>num(x.price??x.lowPrice??x.priceSpecification?.price));
    if(o)return{name:p.name,p:num(o.price??o.lowPrice??o.priceSpecification?.price),cur:o.priceCurrency||o.priceSpecification?.priceCurrency,stock:/OutOfStock|SoldOut/i.test(o.availability||'')?'Out of stock':''}}
  const meta=k=>html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)`,'i'))?.[1]||html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`,'i'))?.[1];
  const p=num(meta('product:price:amount')||meta('og:price:amount'));
  return p?{name:meta('og:title'),p,cur:meta('product:price:currency')||meta('og:price:currency')}:null;
}
async function lookup(it){
  if(it.store==='Amazon'){const r=(await serp({engine:'amazon_product',asin:it.ref,amazon_domain:it.domain||'amazon.com'})).product_results||{};return{name:r.title,p:num(r.extracted_price??r.price),was:num(r.extracted_old_price??r.old_price),stock:r.stock,coupon:r.save_with_coupon}}
  if(it.store==='Walmart'){const r=(await serp({engine:'walmart_product',product_id:it.ref})).product_result||{},m=r.price_map||{};return{name:r.title,p:num(m.price),was:num(m.was_price?.price??m.was_price),cur:m.currency}}
  if(it.store==='Home Depot'){const r=(await serp({engine:'home_depot_product',product_id:it.ref})).product_results||{};return{name:r.title,p:num(r.price),was:num(r.price_was)}}
  const r=await fetch(it.url,{headers:{'user-agent':'price-watchlist (personal price tracker)',accept:'text/html'},signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw new Error('This store doesn’t allow automatic price checks.');
  const f=fromPage(await r.text());if(!f)throw new Error('No price could be read from this store’s page.');return f;
}

async function check(it,isNew){
  try{
    const r=await lookup(it);
    if(r.name)it.name=String(r.name).replace(/\s+/g,' ').trim().slice(0,160);
    if(r.cur&&/^[A-Z]{3}$/.test(r.cur))it.cur=r.cur;
    it.stock=String(r.stock||'').slice(0,60);it.coupon=String(r.coupon||'').slice(0,80);it.checked=today;
    if(!r.p){if(/unavailable|out of stock/i.test(it.stock)){it.error='';it.fails=0;it.sale=false;it.was=null;if(isNew)alerts.push(['Now tracking',`${short(it.name)} is out of stock.`,it.id]);return}throw new Error('The store page shows no price right now.')}
    const prev=it.points.at(-1)?.p,low=it.points.length?Math.min(...it.points.map(x=>x.p)):null,wasSale=it.sale;
    it.was=r.was&&r.was>r.p?r.was:null;it.sale=!!it.was;it.error='';it.fails=0;
    if(it.points.at(-1)?.d===today)it.points.at(-1).p=r.p;else it.points.push({d:today,p:r.p});
    it.points=it.points.slice(-400);
    const now=money(r.p,it.cur),off=it.was?` (was ${money(it.was,it.cur)})`:'',name=short(it.name);
    if(isNew)alerts.push(['Now tracking',`${name}: ${now}${off}`,it.id]);
    else if(it.target&&r.p<=it.target&&(!prev||prev>it.target))alerts.push([`Target hit: ${now}`,`${name}. Your target is ${money(it.target,it.cur)}.`,it.id]);
    else if(prev&&r.p<=prev*.99)alerts.push([`Price drop: ${now}`,`${name}, down from ${money(prev,it.cur)}.${r.p<low?' Lowest price so far.':''}`,it.id]);
    else if(it.sale&&!wasSale)alerts.push([`On sale: ${now}`,`${name}${off}`,it.id]);
  }catch(e){
    it.error=e.name==='TimeoutError'||e instanceof TypeError?'The store didn’t answer.':e.message;it.checked=today;it.fails=(it.fails||0)+1;
    if(isNew||it.fails===3)alerts.push(['Can’t check a price',`${short(it.name)}: ${it.error}`,it.id]);
  }
}

const fresh=new Set();
async function handle(issue){
  const t=issue.title.trim().toLowerCase(),b=issue.body||'',id=b.match(/^id:\s*([\w-]+)/m)?.[1],target=num(b.match(/^target:\s*(.+)$/m)?.[1]),it=data.items.find(x=>x.id===id);
  if(t==='track'){
    const raw=b.match(/https:\/\/[^\s<>"')]+/)?.[0];if(!raw)return'No https link was found.';
    const x=identify(await expand(raw)),old=data.items.find(i=>i.store===x.store&&i.ref===x.ref);
    if(old){old.src=[...new Set([...(old.src||[]),raw])].slice(-5);if(target)old.target=target;return'Already on the watchlist.'}
    if(data.items.length>=40)return'The watchlist is full at 40 items.';
    const n={id:Date.now().toString(36)+data.items.length,...x,name:x.store+' item',src:[raw],target,points:[],added:today};
    data.items.push(n);fresh.add(n.id);await check(n,true);return n.error?`Added, but: ${n.error}`:`Tracking ${n.name}.`;
  }
  if(t==='stop'){if(!it)return'That item is not on the list.';data.items=data.items.filter(x=>x!==it);return'Stopped tracking.'}
  if(t==='target'){if(!it)return'That item is not on the list.';it.target=target;return target?`Target set to ${money(target,it.cur)}.`:'Target removed.'}
  if(t==='test'){alerts.push(['Alerts are working','You’ll hear about drops, sales and targets here.','']);return'Test alert sent.'}
  return null;
}

const done=[];
for(const i of (await gh(`issues?state=open&creator=${encodeURIComponent(owner)}&per_page=50&sort=created&direction=asc`))){
  if(i.pull_request||i.user?.login?.toLowerCase()!==owner.toLowerCase())continue;
  let msg;try{msg=await handle(i)}catch(e){msg=e.message}
  if(msg)done.push([i.number,msg]);
}
if(GITHUB_EVENT_NAME!=='issues'){
  // The free plan has 250 lookups a month, so long lists are checked every few days instead of daily.
  const paid=data.items.filter(i=>['Amazon','Walmart','Home Depot'].includes(i.store)),gap=Math.max(1,Math.ceil(paid.length*31/220));
  for(const it of data.items){
    if(fresh.has(it.id))continue;
    if(paid.includes(it)&&!it.error&&it.checked&&(Date.parse(today)-Date.parse(it.checked))/864e5<gap&&GITHUB_EVENT_NAME==='schedule')continue;
    await check(it,false);
  }
  data.updated=new Date().toISOString();
}
writeFileSync(FILE,JSON.stringify(data,null,1)+'\n');

let sent=0,bad='';
for(const line of (PUSH_KEYS||'').split('\n').map(s=>s.trim()).filter(Boolean)){
  try{
    const k=JSON.parse(line);webpush.setVapidDetails(`https://${owner.toLowerCase()}.github.io/`,k.pub,k.priv);
    const list=alerts.length>5?[...alerts.slice(0,4),[`${alerts.length-4} more price updates`,'Open the watchlist to see them all.','']]:alerts;
    for(const[title,body,id]of list){await webpush.sendNotification(k.sub,JSON.stringify({title,body,tag:id||'watch'}),{TTL:86400,urgency:'high'});sent++}
  }catch(e){bad=e.statusCode===410||e.statusCode===404?'The phone’s alert sign-up has expired. Turn alerts on again in the app.':e.statusCode?`The alert service answered ${e.statusCode}.`:'The PUSH_KEYS secret isn’t readable. Copy the code again from the app.'}
}
for(const[n,msg]of done){
  const extra=!PUSH_KEYS&&alerts.length?' No alert was sent, because the PUSH_KEYS secret isn’t set.':bad?' '+bad:'';
  await gh(`issues/${n}/comments`,'POST',{body:msg+extra});await gh(`issues/${n}`,'PATCH',{state:'closed'});
}
console.log(`${data.items.length} items, ${alerts.length} alerts, ${sent} sent`);if(bad)console.log(`::warning::${bad}`);
