/* РЕЙС. Локальный товарный журнал вагона. Денежные значения в копейках. */
const VERSION=1, MAX_Q=999999, MAX_P=100000000, MAX_LINES=1000;
const error=s=>{throw new Error(s)}, obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const key=v=>String(v), uid=()=>globalThis.crypto?.randomUUID?.()??('r'+Date.now().toString(36)+Math.random().toString(36).slice(2));
const empty=()=>({version:VERSION,ops:[]});
const plus=(a,b)=>{let n=a+b;if(!Number.isSafeInteger(n))error('Сумма превышает допустимую.');return n};
function indexed(catalog){if(!Array.isArray(catalog))error('Каталог недоступен.');return new Map(catalog.map(p=>[key(p.id),p]));}
function replay(raw,catalog) {
  if(!obj(raw))error('Некорректный товарный журнал.');
  if(!Object.keys(raw).length)raw=empty();
  if(raw.version!==VERSION||!Array.isArray(raw.ops)||raw.ops.length>50000)error('Неизвестный формат товарного журнала.');
  const cat=indexed(catalog), stock=new Map(),prices=new Map(),barcodes=new Map(),debts=new Map(),ids=new Set(),imports=new Set();
  let cash=0,card=0,debt=0;
  for(const op of raw.ops) {
    if(!obj(op)||typeof op.id!=='string'||!op.id.length||op.id.length>120||ids.has(op.id)||!int(op.at,1,8640000000000000))error('Неверный номер или дата операции.');
    ids.add(op.id);
    if(op.importKey!==undefined){if(op.type!=='receipt'||typeof op.importKey!=='string'||!/^([0-9a-f]{64}|rows:.{1,160000})$/.test(op.importKey)||imports.has(op.importKey))error('Эта накладная уже была принята в данном рейсе или её номер повреждён.');imports.add(op.importKey);}
    if(op.to!==undefined&&(op.type!=='transfer'||typeof op.to!=='string'||!op.to.trim()||op.to.length>24))error('Проверьте номер вагона-получателя.');
    if(op.type==='repay'){
      if(!['cash','card'].includes(op.method)||!int(op.amount,1,Number.MAX_SAFE_INTEGER)||!debts.has(op.sale)||debts.get(op.sale)<op.amount)error('Сумма погашения выше долга по продаже.');
      debts.set(op.sale,debts.get(op.sale)-op.amount);debt-=op.amount;if(op.method==='cash')cash=plus(cash,op.amount);else card=plus(card,op.amount);continue;
    }
    if(!['receipt','sale','transfer','surrender'].includes(op.type)||!Array.isArray(op.lines)||!op.lines.length||op.lines.length>MAX_LINES)error('Операция без допустимых позиций.');
    const seen=new Set();let amount=0;
    for(const l of op.lines) {
      if(!obj(l)||!cat.has(key(l.id))||seen.has(key(l.id))||!int(l.q,1,MAX_Q)||!int(l.p,0,MAX_P))error('Проверьте товар, количество и цену.');
      const k=key(l.id);seen.add(k);const before=stock.get(k)||0,after=before+(op.type==='receipt'?l.q:-l.q);
      if(!int(after,0,MAX_Q))error(after<0?'Не хватает товара: '+cat.get(k).name:'Слишком большой остаток: '+cat.get(k).name);
      stock.set(k,after);amount=plus(amount,l.q*l.p);
      if(op.type==='receipt'){
        prices.set(k,l.p);
        if(l.aliases!==undefined&&(!Array.isArray(l.aliases)||l.aliases.length>250))error('Проверьте дополнительные штрихкоды.');
        for(const barcode of [...(l.barcode?[l.barcode]:[]),...(l.aliases??[])]){if(typeof barcode!=='string'||!/^\d{6,18}$/.test(barcode))error('Штрихкод: от 6 до 18 цифр.');
          const old=barcodes.get(barcode);if(old&&old!==k)error('Такой штрихкод уже закреплён за другим товаром.');barcodes.set(barcode,k);}
      }
    }
    if(op.type==='sale'){
      if(!obj(op.pay)||!['cash','card','debt'].every(k=>int(op.pay[k],0,Number.MAX_SAFE_INTEGER))||plus(plus(op.pay.cash,op.pay.card),op.pay.debt)!==amount)error('Оплата не совпадает с суммой корзины.');
      if(op.pay.debt&&(!int(op.seat,1,999)))error('Укажите место, за которым записан долг.');
      cash=plus(cash,op.pay.cash);card=plus(card,op.pay.card);debt=plus(debt,op.pay.debt);if(op.pay.debt)debts.set(op.id,op.pay.debt);
    }
  }
  return {stock,prices,barcodes,debts,ids,cash,card,debt};
}
export function validateCommerce(raw,catalog){try{replay(raw,catalog);return true}catch{return false}}
export function commerceSummary(raw){
  let cash=0,card=0,debt=0;
  for(const op of raw?.ops||[])if(op.type==='sale'){cash+=op.pay.cash;card+=op.pay.card;debt+=op.pay.debt}else if(op.type==='repay'){if(op.method==='cash')cash+=op.amount;else card+=op.amount;debt-=op.amount}
  return {cash,card,debt};
}
export function appendCommerce(raw,op,catalog){
  const before=Object.keys(raw||{}).length?raw:empty(), state=replay(before,catalog);
  if(state.ids.has(op.id))return before;
  const next={version:VERSION,ops:[...before.ops,op]};replay(next,catalog);return next;
}
export function carryCommerce(raw,catalog){
  const s=replay(raw,catalog),lines=[];for(const p of catalog){const k=key(p.id),q=s.stock.get(k)||0;if(!q)continue;
    const codes=[...s.barcodes].filter(([,v])=>v===k).map(([v])=>v);
    lines.push({id:p.id,q,p:s.prices.get(k)??p.price,...(codes.length?{barcode:codes[0]}:{}),...(codes.length>1?{aliases:codes.slice(1)}:{})});
  }return !lines.length?{}:appendCommerce({},{id:uid(),at:Date.now(),type:'receipt',lines},catalog);
}
export function makeDemoCommerce(catalog){
  const picks=new Map();
  for(const cat of new Set(catalog.map(p=>p.category))){const p=catalog.find(p=>p.category===cat);if(p)picks.set(key(p.id),p)}
  for(const p of catalog.slice(0,4))picks.set(key(p.id),p);
  return picks.size?{version:VERSION,ops:[{id:'demo-receipt-1',at:Date.now(),type:'receipt',lines:[...picks.values()].map((p,i)=>({id:p.id,q:[12,8,6,10][i%4],p:p.price}))}]}:empty();
}
export function parsePrice(text){const s=String(text??'').trim().replace(/[\s\u00a0]/g,'').replace(',','.');if(!/^\d{1,7}(\.\d{1,2})?$/.test(s))error('Цена: число с точностью до копеек.');const [a,b='']=s.split('.'),n=Number(a)*100+Number(b.padEnd(2,'0'));if(!int(n,0,MAX_P))error('Цена вне допустимого диапазона.');return n}
function quantity(v){const s=String(v??'').trim();if(!/^\d{1,6}$/.test(s)||!int(+s,1,MAX_Q))error('Количество: целое число от 1 до 999999.');return +s}
function fold(s){return String(s??'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/\s+/g,' ')}
export function csvRows(s){
  s=s.replace(/^\uFEFF/,'');const first=s.split(/\r?\n/,1)[0]||'',delim=first.includes('\t')?'\t':first.includes(';')?';':',';
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<s.length;i++){const c=s[i];if(c==='"'){if(quoted&&s[i+1]==='"'){field+='"';i++}else quoted=!quoted}
    else if(c===delim&&!quoted){row.push(field);field=''}
    else if((c==='\r'||c==='\n')&&!quoted){if(c==='\r'&&s[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field=''}
    else field+=c;if(rows.length>MAX_LINES+2)error('Слишком много строк накладной.')}
  if(quoted)error('Незакрытые кавычки в CSV.');row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
export function receiptRows(rows,catalog,prices=new Map()){
  const first=(rows[0]||[]).map(fold),idx=names=>first.findIndex(v=>names.includes(v));
  const name=idx(['товар','наименование','название','название товара','наименование товара']),id=idx(['id','код товара','ид']),q=idx(['количество','кол-во','количество шт','шт','кол-во, шт.','шт.']),p=idx(['цена','цена, руб.','цена, руб','цена (руб.)','цена (₽)','цена руб','цена в рублях']),bc=idx(['штрихкод','штрих-код','barcode']);
  if((name<0&&id<0)||q<0)error('Нужны заголовки «Товар» (или ID) и «Количество». Дополнительно: «Цена», «Штрихкод».');
  if(rows.length<2||rows.length>MAX_LINES+1)error('Нужна хотя бы одна строка; максимум 1000.');
  const byId=indexed(catalog),byName=new Map(),out=[],seen=new Set();for(const prod of catalog){const n=fold(prod.name);byName.set(n,byName.has(n)?null:prod)}
  for(let i=1;i<rows.length;i++){
    try {const r=rows[i],item=id>=0&&String(r[id]??'').trim()?byId.get(key(String(r[id]).trim())):byName.get(fold(r[name]));if(!item)error('Товар не найден однозначно: '+String(r[name]??r[id]??'').slice(0,80));
      if(seen.has(key(item.id)))error('Товар повторяется. Объедините строки или импортируйте их отдельно.');seen.add(key(item.id));const barcode=bc<0?'':String(r[bc]??'').trim();if(barcode&&!/^\d{6,18}$/.test(barcode))error('Неверный штрихкод. Сохраните его в текстовом формате.');
      out.push({id:item.id,q:quantity(r[q]),p:p<0||!String(r[p]??'').trim()?(prices.get(key(item.id))??item.price):parsePrice(r[p]),...(barcode?{barcode}:{})});
    }catch(e){error('Строка '+(i+1)+': '+e.message)}
  }return out;
}
// Reads only the first worksheet and optional shared strings. No formulas, macros or external links run.
export async function sheetRows(file){
  if(!file||file.size>2*1024*1024)error('Поддерживается файл до 2 МБ.');
  const bytes=new Uint8Array(await file.arrayBuffer());if(!/\.xlsx$/i.test(file.name)){
    if(!/\.(csv|tsv|txt)$/i.test(file.name))error('Выберите XLSX, CSV или TSV. Старый XLS сохраните в XLSX.');
    let txt;try{txt=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{txt=new TextDecoder('windows-1251').decode(bytes)}return csvRows(txt);
  }
  const dv=new DataView(bytes.buffer),u16=n=>dv.getUint16(n,true),u32=n=>dv.getUint32(n,true);let eoc=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50){eoc=i;break}
  if(eoc<0)error('XLSX повреждён.');const count=u16(eoc+10);if(count>300)error('Книга слишком сложная.');let at=u32(eoc+16);const entries=new Map();
  for(let n=0;n<count;n++){if(at+46>bytes.length||u32(at)!==0x02014b50)error('Некорректное оглавление XLSX.');const nl=u16(at+28),xl=u16(at+30),cl=u16(at+32),name=new TextDecoder().decode(bytes.subarray(at+46,at+46+nl));entries.set(name,{flags:u16(at+8),method:u16(at+10),c:u32(at+20),u:u32(at+24),off:u32(at+42)});at+=46+nl+xl+cl}
  async function xml(path){
    const ent=entries.get(path);if(!ent||ent.off+30>bytes.length||u32(ent.off)!==0x04034b50)error('В XLSX не найден лист '+path);
    if(ent.flags&1||ent.u>4*1024*1024)error('Лист защищён или слишком велик.');
    const start=ent.off+30+u16(ent.off+26)+u16(ent.off+28);if(start+ent.c>bytes.length)error('Файл обрывается.');
    let b=bytes.subarray(start,start+ent.c);
    if(ent.method===8){if(typeof DecompressionStream==='undefined')error('Этот браузер не читает сжатый XLSX. Сохраните файл в CSV.');
      let ds;try{ds=new DecompressionStream('deflate-raw')}catch{error('Ваш браузер не поддерживает распаковку XLSX. Используйте CSV.')}
      const reader=new Blob([b]).stream().pipeThrough(ds).getReader();let size=0;const chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>ent.u||size>4*1024*1024){await reader.cancel();error('Превышен размер листа.')}chunks.push(value)}b=new Uint8Array(await new Blob(chunks).arrayBuffer());
    }else if(ent.method!==0)error('Неизвестный тип сжатия XLSX.');
    if(b.length!==ent.u)error('XLSX обрывается.');const str=new TextDecoder().decode(b);if(/<!DOCTYPE|<!ENTITY/i.test(str))error('Нестандартный XML не поддерживается.');
    const x=new DOMParser().parseFromString(str,'application/xml');if(x.getElementsByTagNameNS('*','parsererror').length)error('Ошибка чтения XML.');return x;
  }
  const nodes=(n,name)=>Array.from(n.getElementsByTagNameNS('*',name));
  const workbook=await xml('xl/workbook.xml'),sheet=nodes(workbook,'sheet')[0];if(!sheet)error('Книга пуста.');
  const rid=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')||sheet.getAttribute('r:id');
  const rel=nodes(await xml('xl/_rels/workbook.xml.rels'),'Relationship').find(r=>r.getAttribute('Id')===rid&&!r.hasAttribute('TargetMode'));if(!rel)error('Первый лист недоступен.');
  const path=new URL(rel.getAttribute('Target'),'https://xlsx.invalid/xl/workbook.xml');if(path.origin!=='https://xlsx.invalid'||!/^\/xl\/worksheets\/[^/]+\.xml$/.test(path.pathname))error('Нестандартная ссылка на лист.');
  const ss=entries.has('xl/sharedStrings.xml')?nodes(await xml('xl/sharedStrings.xml'),'si').map(s=>nodes(s,'t').map(t=>t.textContent).join('')):[];
  const result=[];for(const row of nodes(await xml(path.pathname.slice(1)),'row')){
    const cols=[];for(const cell of nodes(row,'c')){const ref=cell.getAttribute('r')?.match(/^([A-Z]+)\d+$/);if(!ref)continue;const col=Array.from(ref[1]).reduce((a,c)=>a*26+c.charCodeAt(0)-64,0)-1;if(col>=100)continue;
      if(nodes(cell,'f').length)error('В накладной есть формулы. Сохраните столбцы как значения.');
      const v=nodes(cell,'v')[0]?.textContent??'',t=cell.getAttribute('t');cols[col]=t==='s'?(ss[Number(v)]??''):t==='inlineStr'?nodes(cell,'t').map(t=>t.textContent).join(''):v;}
    if(cols.some(v=>String(v).trim()))result.push(cols);if(result.length>MAX_LINES+1)error('Слишком много строк.');
  }return result;
}
const art={
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  barcode:'<path d="M3 5v14m3-14v14m4-14v14m2-14v14m4-14v14m4-14v14"/>',
  drink:'<path d="M9 3h6v4l2.5 4v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9L9 7zM9 6h6M7 12h10M7 17h10"/>',
  tea:'<path d="M3 9h14v5a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM17 10h1a3 3 0 0 1 0 6h-2M7 3v3m5-3v3"/>',
  food:'<path d="m4 8 12-5 4 13-12 5zM6 10l11-5M8 18l11-5"/>',
  postcard:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M5 8l7 5 7-5"/>',
  cart:'<path d="M2 3h3l3 12h10l3-9H6"/><circle cx="9" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
  box:'<path d="m12 2 9 5-9 5-9-5zm-9 5v10l9 5 9-5V7m-9 5v10"/>',
  paper:'<path d="M6 2h10l3 4v16H6zM9 10h7m-7 4h7m-7 4h4"/>',
  scan:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M2 12h20"/>'
};
const svg=n=>'<svg width="22" height="22" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(art[n]||art.box)+'</svg>';
const productArt=p=>/вод[аы]|бонаква|bonaqua|газиров|кола|нектар|сок |напиток/i.test(p.name)?'drink':/чай|кофе/i.test(p.category)?'tea':/открыт/i.test(p.category)?'postcard':'food';
const names={receipt:'Приёмка',sale:'Продажа',transfer:'Передача',surrender:'Сдача',repay:'Погашение долга'};
const hint=(t)=>'<p class="cm-hint">'+t+'</p>';
export function mountCommerce(el,ctx){
  const catalog=ctx.catalog||[],catmap=indexed(catalog),E=s=>ctx.escape(String(s??'')),money=n=>ctx.money(n);
  const tid=key(ctx.trip()?.id),root=document.createElement('section');root.className='commerce';el.replaceChildren(root);
  let mode='sale',filter='',search='',panel=null,cart=new Map(),cleaned=false,pending=false,camera=null,camTimer=null,formId=null,notice='',saleAnchor=null;
  const against=()=>{if(cleaned||key(ctx.trip()?.id)!==tid){error('Рейс изменился. Откройте «Товары» снова.');}};
  const read=()=>ctx.read()||{}, state=()=>replay(read(),catalog),price=(p,s)=>s.prices.get(key(p.id))??p.price;
  const draftKey=(ctx.profileKey||'guest')+':'+'reis-basket-1:'+tid;
  try{const saved=JSON.parse(sessionStorage.getItem(draftKey)||'[]'),stock=state().stock;if(Array.isArray(saved)){for(const entry of saved){if(Array.isArray(entry)&&entry.length===2){const [k,v]=entry;if(catmap.has(key(k))&&int(v,1,MAX_Q)&&stock.get(key(k))>0)cart.set(key(k),Math.min(v,stock.get(key(k))))}}}}catch{}
  const persistCart=()=>{try{if(cart.size)sessionStorage.setItem(draftKey,JSON.stringify([...cart]));else sessionStorage.removeItem(draftKey)}catch{}};
  const time=n=>new Date(n).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  const amount=ls=>ls.reduce((a,l)=>plus(a,l.q*l.p),0);
  const stopCam=()=>{clearTimeout(camTimer);camTimer=null;if(camera)camera.getTracks().forEach(t=>t.stop());camera=null};
  const item=k=>catmap.get(key(k));const productLabel=k=>item(k)?.name??'Позиция';
  async function opSave(op,description){against();const cur=read(),n=appendCommerce(cur,op,catalog);if(n===cur)return;if(await ctx.save(n,description)===false)error('Не удалось сохранить операцию. Данные не изменены.');}
  const b=(action,label,cls='',extra='')=>'<button type="button" class="'+cls+'" data-cm="'+action+'" '+extra+'>'+label+'</button>';
  const fld=(label,content)=>'<label class="cm-field"><span>'+label+'</span>'+content+'</label>';
  const num=(n,val,atts='')=>'<input name="'+n+'" '+atts+' value="'+E(val)+'">';
  function dataInfo(msg){notice=msg;ctx.notify?.(msg)}
  const counts=()=>[...cart.values()].reduce((a,v)=>a+v,0);
  function saleLines(s){return [...cart].filter(([,n])=>n>0).map(([id,q])=>({id:item(id).id,q,p:price(item(id),s)}))}
  function rowFor(p,s){
    const id=key(p.id),tag='data-p="'+E(id)+'"',n=s.stock.get(id)||0,qty=cart.get(id)||0,icon=productArt(p);
    const step='<div class="cm-step">'+b('minus','−','',tag+' aria-label="Убрать одну: '+E(p.name)+'" '+(qty?'':'disabled'))+'<output>'+qty+'</output>'+b('plus','+','',tag+' aria-label="Добавить одну: '+E(p.name)+'" '+(qty<n?'':'disabled'))+'</div>';
    return '<li class="cm-product"><span class="cm-art cm-art-'+icon+'">'+svg(icon)+'</span><div class="cm-pname"><strong>'+E(p.name)+'</strong><span>'+E(money(price(p,s)))+' <i>·</i> '+n+' шт.</span></div>'+(mode==='sale'?step:mode==='receipt'?b('receive','Принять','cm-outline',tag):b('move','Движение','cm-outline',tag+(!n?' disabled':'')))+'</li>';
  }
  function products(s){
    const term=fold(search),sorted=catalog.slice().sort((a,b)=>{if(mode!=='receipt'){const d=Number(!!s.stock.get(key(b.id)))-Number(!!s.stock.get(key(a.id)));if(d)return d;}return 0});
    const result=sorted.filter(p=>(!filter||p.category===filter)&&(!term||fold(p.name).includes(term)||key(p.id)===term||s.barcodes.get(term)===key(p.id)));
    return '<div class="cm-resultcount">'+(result.length?'Найдено: '+result.length:'Ничего не найдено')+'</div><ul class="cm-list">'+result.map(p=>rowFor(p,s)).join('')+'</ul>';
  }
  function ledger(s){
    const ops=[...(read().ops||[])].reverse();
    return '<div class="cm-totals">'+[['Наличные',s.cash],['Карта',s.card],['Долг',s.debt]].map(([l,v])=>'<div><small>'+l+'</small><b>'+E(money(v))+'</b></div>').join('')+'</div>'+hint('Долги не включены в фактически полученные деньги.')+(ops.length?'<div class="cm-log">'+ops.map(op=>{const rem=s.debts.get(op.id)||0;return '<details><summary><span>'+names[op.type]+'<small>'+E(time(op.at))+(op.seat?' · место '+op.seat:'')+(op.to?' · в вагон '+E(op.to):'')+'</small></span><b>'+E(money(op.type==='repay'?op.amount:amount(op.lines)))+'</b></summary><div class="cm-details">'+(op.lines||[]).map(l=>'<div><span>'+E(productLabel(l.id))+'</span><span>'+l.q+' × '+E(money(l.p))+'</span></div>').join('')+(op.pay?'<p>'+[['Наличные',op.pay.cash],['Карта',op.pay.card],['В долг',op.pay.debt]].filter(([,v])=>v).map(([n,v])=>n+': '+E(money(v))).join(' · ')+'</p>':'')+(op.type==='repay'?hint('Способ: '+(op.method==='cash'?'наличные':'карта')):'')+(rem?b('repay','Погасить долг · '+E(money(rem)),'cm-outline','data-sale="'+E(op.id)+'"'):'')+'</div></details>'}).join('')+'</div>':hint('Пока нет операций. Первой записью станет приёмка товара.'));
  }
  function draw(){
    if(cleaned)return;let s;try{s=state()}catch(e){root.innerHTML=hint('Не удалось открыть журнал: '+E(e.message));return}
    const modes=[['sale','Продажа'],['receipt','Приёмка'],['stock','Остатки']];
    root.innerHTML='<header class="cm-heading"><div class="cm-kicker">УЧЁТ ВАГОНА</div><div class="cm-heading-line"><h2>Товары</h2>'+b('history',svg('paper')+'<span>Журнал</span>','cm-history','aria-pressed="'+(mode==='history')+'"')+'</div></header><nav class="cm-tabs" aria-label="Операции с товаром">'+modes.map(([k,n])=>b('tab',n,k===mode?'on':'','data-mode="'+k+'" aria-pressed="'+(k===mode)+'"')).join('')+'</nav><div class="cm-notice" role="status">'+E(notice)+'</div>'
      +(mode==='history'?ledger(s):((mode==='receipt'?'<div class="cm-import-box"><div><strong>Накладная</strong><small>Принять несколько позиций из файла</small></div>'+b('import','Импорт','cm-outline')+'</div>':'')+(!s.stock.size&&mode==='sale'?'<div class="cm-import-box"><div><strong>Товар ещё не принят</strong><small>Сначала внесите остатки этого рейса.</small></div>'+b('tab','К приёмке','cm-outline','data-mode="receipt"')+'</div>':'')
      +'<div class="cm-search">'+svg('search')+'<input autocomplete="off" type="search" aria-label="Найти товар" placeholder="Найти товар" value="'+E(search)+'">'+b('scan',svg('barcode'),'cm-scan','aria-label="Найти по штрихкоду"')+'</div><div class="cm-chips" aria-label="Категории">'+['',...new Set(catalog.map(p=>p.category))].map(c=>b('filter',E(c||'Все'),c===filter?'on':'','data-cat="'+E(c)+'" aria-pressed="'+(c===filter)+'"')).join('')+'</div><div class="cm-products">'+products(s)+'</div>'
      +(mode==='sale'&&counts()?'<div class="cm-basketbar">'+b('checkout',svg('cart')+' Корзина · '+counts()+' шт. · '+E(money(amount(saleLines(s)))),'cm-primary')+'</div>':'')))+'<div class="cm-layer"></div>';
    drawPanel();
  }
  function drawPanel(){
    const layer=root.querySelector('.cm-layer');if(!layer)return;if(!panel){layer.innerHTML='';return}const s=state(),p=item(panel.id),op=panel,asRub=v=>(v/100).toFixed(2).replace('.',',');
    let body='',head='',submit='';if(op.kind==='receive'||op.kind==='move'){
      let rec=op.kind==='receive';head=rec?'Приёмка товара':'Движение товара';submit=rec?'Принять товар':'Записать движение';
      body='<div class="cm-selected">'+E(p.name)+'<small>Остаток: '+(s.stock.get(key(p.id))||0)+' шт.</small></div>'+(!rec?fld('Операция','<select name="move"><option value="transfer">Передача в другой вагон</option><option value="surrender">Сдача товара</option></select>')+'<div class="cm-moveextra">'+fld('Вагон-получатель',num('to','','required maxlength="24" placeholder="Например, 08"'))+'</div>':'')+fld('Количество, шт.',num('q','1','inputmode="numeric" required pattern="[0-9]+"'))+(rec?fld('Цена продажи за единицу, ₽',num('p',asRub(price(p,s)),'inputmode="decimal" required'))+fld('Штрихкод (необязательно)',num('barcode','','inputmode="numeric" maxlength="18"')):hint('Остаток уменьшится. В выручку операция не попадёт.'));
    }else if(op.kind==='checkout'){head='Корзина';submit='Записать продажу';
      const total=amount(op.lines);body='<div class="cm-lines">'+op.lines.map(l=>'<div><span>'+E(productLabel(l.id))+'<small>'+l.q+' × '+E(money(l.p))+'</small></span><b>'+E(money(l.q*l.p))+'</b></div>').join('')+'</div><p class="cm-total">Итого <b>'+E(money(total))+'</b></p>'+fld('Способ оплаты','<select name="method"><option value="cash">Наличные</option><option value="card">Карта</option><option value="mixed">Наличные + карта</option><option value="debt">В долг по месту</option></select>')+'<div class="cm-payextra"></div>';
    }else if(op.kind==='repay'){head='Погашение долга';submit='Записать оплату';body=fld('Получено, ₽',num('p',asRub(s.debts.get(op.sale)||0),'required inputmode="decimal"'))+fld('Способ','<select name="method"><option value="cash">Наличные</option><option value="card">Карта</option></select>');
    }else if(op.kind==='import'){head='Приёмка из накладной';submit=op.lines?'Принять все позиции':'';body=hint('Первый лист XLSX или CSV/TSV. Колонки «Товар» и «Количество» обязательны. «Цена» в рублях и «Штрихкод» необязательны. Названия должны совпадать с каталогом.')+b('template','Скачать шаблон CSV','cm-outline')+fld('Выберите файл','<input type="file" name="file" accept=".xlsx,.csv,.tsv,.txt">')+(op.lines?'<p class="cm-total">К приёмке <b>'+op.lines.length+' поз.</b></p><div class="cm-lines">'+op.lines.map(l=>'<div><span>'+E(productLabel(l.id))+'</span><b>'+l.q+' × '+E(money(l.p))+'</b></div>').join('')+'</div>':'');
    }else if(op.kind==='scan'){head='Поиск по штрихкоду';submit='Найти в каталоге';body=hint('Привяжите штрихкод к товару при приёмке. Можно ввести цифры вручную или подключить обычный сканер.')+fld('Штрихкод',num('barcode','','inputmode="numeric" required pattern="[0-9]{6,18}" minlength="6" maxlength="18" autocomplete="off"'))+(globalThis.BarcodeDetector&&navigator.mediaDevices?.getUserMedia?b('camera',svg('scan')+' Включить камеру','cm-outline'):'')+'<video class="cm-video" hidden muted playsinline></video>';}
    layer.innerHTML='<div class="cm-overlay"><section class="cm-sheet" role="dialog" aria-modal="true" aria-label="'+E(head)+'"><div class="cm-sheet-head"><h3>'+E(head)+'</h3>'+b('dismiss','×','cm-close','aria-label="Закрыть"')+'</div><form><div class="cm-body">'+body+'</div><div class="cm-error" role="alert"></div>'+(submit?'<button class="cm-primary" type="submit">'+E(submit)+'</button>':'')+'</form></section></div>';
    layer.querySelector('.cm-close').focus({preventScroll:true});
  }
  function closePanel(){stopCam();panel=null;formId=null;draw();const focus=saleAnchor;saleAnchor=null;if(focus){[...root.querySelectorAll('button[data-cm]')].find(x=>x.dataset.cm===focus.cm&&x.dataset.p===focus.p&&x.dataset.sale===focus.sale)?.focus({preventScroll:true})}}
  function openPanel(data,trig){saleAnchor={...trig?.dataset};panel=data;formId=uid();drawPanel()}
  const formError=m=>{const box=root.querySelector('.cm-error');if(box)box.textContent=m;else dataInfo(m)};
  function selectedBarcode(code){const p=state().barcodes.get(code);if(!p)error('Штрихкод не привязан к товару. Укажите его при приёмке.');stopCam();panel=null;formId=null;search=code;filter='';notice='Найден товар: '+productLabel(p);draw();}
  async function cameraOn(){const scanPanel=panel;try{const det=new BarcodeDetector();const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    if(cleaned||!root.isConnected||panel!==scanPanel||panel?.kind!=='scan'){stream.getTracks().forEach(t=>t.stop());return}stopCam();camera=stream;const v=root.querySelector('video');v.hidden=false;v.srcObject=camera;await v.play();async function tick(){if(!camera||cleaned||!root.isConnected){stopCam();return}try{const codes=await det.detect(v);if(codes[0]){const n=codes[0].rawValue;root.querySelector('input[name=barcode]').value=n;stopCam();v.hidden=true;selectedBarcode(n);return}}catch(e){stopCam();v.hidden=true;formError(e.message||'Не удалось считать код.');return}camTimer=setTimeout(tick,280)}tick();
  }catch{stopCam();formError('Камера недоступна. Введите цифры вручную.');}}
  const click=e=>{const btn=e.target.closest('button[data-cm]');if(!btn||!root.contains(btn)||btn.disabled)return;try{
    against();const a=btn.dataset.cm,id=btn.dataset.p,p=item(id),s=state();notice='';
    if(a==='dismiss')return closePanel();
    if(a==='tab'||a==='history'){mode=a==='history'?'history':btn.dataset.mode;filter='';search='';return draw()}
    if(a==='filter'){filter=btn.dataset.cat;return draw()}
    if(a==='minus'||a==='plus'){const qty=(cart.get(id)||0)+(a==='plus'?1:-1);if(qty<0||qty>(s.stock.get(id)||0))error('Недостаточный остаток.');if(qty)cart.set(id,qty);else cart.delete(id);persistCart();draw();const action=[...root.querySelectorAll('button[data-p]')].find(x=>x.dataset.p===id&&x.dataset.cm===a&&!x.disabled);action?.focus({preventScroll:true});return}
    if(a==='receive'||a==='move')return openPanel({kind:a,id:p.id},btn);
    if(a==='checkout'){const lines=saleLines(s);if(lines.length)return openPanel({kind:'checkout',lines},btn);return}
    if(a==='repay')return openPanel({kind:a,sale:btn.dataset.sale},btn);
    if(a==='import'||a==='scan')return openPanel({kind:a},btn);
    if(a==='camera'){btn.disabled=true;return cameraOn().finally(()=>{btn.disabled=false})}
    if(a==='template'){const quote=x=>'"'+String(x).replaceAll('"','""')+'"';const sample=catalog.slice(0,2).map(p=>[p.name,1,(price(p,s)/100).toFixed(2).replace('.',','),''].map(quote).join(';'));const url=URL.createObjectURL(new Blob(['\uFEFFТовар;Количество;Цена;Штрихкод\r\n'+sample.join('\r\n')],{type:'text/csv;charset=utf-8'}));let link=document.createElement('a');link.href=url;link.download='РЕЙС_шаблон_приёмки.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
  }catch(e){formError(e.message)}};
  const change=async e=>{let importRef=null,importToken=null;try{
    if(e.target.name==='file'&&panel?.kind==='import'){const ref=panel,token=uid();importRef=ref;importToken=token;ref.upload=token;delete ref.lines;if(!e.target.files?.[0]){drawPanel();return}
      const file=e.target.files[0],lines=receiptRows(await sheetRows(file),catalog,state().prices);
      let sig;if(globalThis.crypto?.subtle){const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());sig=[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')}else sig='rows:'+JSON.stringify(lines);
      if(cleaned||ref!==panel||token!==ref.upload)return;appendCommerce(read(),{id:formId,type:'receipt',at:Date.now(),lines,importKey:sig},catalog);panel.lines=lines;panel.importKey=sig;drawPanel()}
    if(e.target.name==='move'&&panel?.kind==='move'){root.querySelector('.cm-moveextra').innerHTML=e.target.value==='transfer'?fld('Вагон-получатель',num('to','','required maxlength="24" placeholder="Например, 08"')):''}
    if(e.target.name==='method'&&panel?.kind==='checkout'){const how=e.target.value,zone=root.querySelector('.cm-payextra');zone.innerHTML=how==='mixed'?fld('Наличными, ₽',num('cash','','required inputmode="decimal"'))+hint('Оставшаяся сумма будет записана на карту.'):how==='debt'?fld('Место пассажира',num('seat','','required inputmode="numeric" pattern="[0-9]+"')):''}
  }catch(e){if(importRef&&(panel!==importRef||importRef.upload!==importToken))return;if(panel?.kind==='import'){delete panel.lines;drawPanel()}formError(e.message)}};
  const input=e=>{if(e.target.matches('.cm-search input')){search=e.target.value;root.querySelector('.cm-products').innerHTML=products(state())}};
  const submit=async e=>{e.preventDefault();if(!panel||pending)return;pending=true;try{
    const op=panel,f=new FormData(e.target),s=state(),at=Date.now(),id=formId;
    if(op.kind==='scan'){selectedBarcode(String(f.get('barcode')).trim());return}
    let event;if(op.kind==='receive'||op.kind==='move'){
      const p=item(op.id),bc=String(f.get('barcode')??'').trim();event={id,at,type:op.kind==='receive'?'receipt':f.get('move'),lines:[{id:p.id,q:quantity(f.get('q')),p:op.kind==='receive'?parsePrice(f.get('p')):price(p,s),...(bc?{barcode:bc}:{})}],...(op.kind==='move'&&f.get('move')==='transfer'?{to:String(f.get('to')??'').trim()}:{})};
    }else if(op.kind==='import'){if(!op.lines)error('Сначала проверьте накладную.');event={id,at,type:'receipt',lines:op.lines,importKey:op.importKey}}
    else if(op.kind==='checkout'){const total=amount(op.lines);for(const l of op.lines)if(price(item(l.id),s)!==l.p)error('Цена изменилась. Откройте корзину заново.');const pay={cash:0,card:0,debt:0},m=f.get('method');let seat;
      if(m==='mixed'){pay.cash=parsePrice(f.get('cash'));if(pay.cash<=0||pay.cash>=total)error('Сумма наличными должна быть больше нуля и меньше итога.');pay.card=total-pay.cash}
      else if(m==='debt'){seat=quantity(f.get('seat'));const trip=ctx.trip(),capacity=trip.capacity??trip.seatCount??(typeof trip.seats==='number'?trip.seats:54);if(seat>capacity)error('Такого места в вагоне нет.');pay.debt=total}
      else if(m==='cash'||m==='card')pay[m]=total;else error('Выберите способ оплаты.');
      event={id,at,type:'sale',lines:op.lines,pay,...(seat?{seat}:{})};
    }else if(op.kind==='repay')event={id,at,type:'repay',sale:op.sale,amount:parsePrice(f.get('p')),method:f.get('method')};
    if(!event)error('Неизвестная операция.');const value=event.type==='repay'?event.amount:amount(event.lines);
    await opSave(event,names[event.type]+' · '+(event.lines?.length===1?productLabel(event.lines[0].id)+' × '+event.lines[0].q+' · ':'')+money(value));
    if(event.type==='sale'){cart.clear();persistCart()}dataInfo('Готово: '+names[event.type].toLocaleLowerCase('ru')+'.');closePanel();
  }catch(e){formError(e.message)}finally{pending=false}};
  const keys=e=>{if(!panel)return;if(e.key==='Escape'){e.preventDefault();closePanel()}else if(e.key==='Tab'){const focusable=[...root.querySelectorAll('.cm-sheet button:not(:disabled), .cm-sheet input:not(:disabled), .cm-sheet select:not(:disabled)')];if(!focusable.length)return;const first=focusable.at(0),last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}};
  root.addEventListener('click',click);root.addEventListener('input',input);root.addEventListener('change',change);root.addEventListener('submit',submit);root.addEventListener('keydown',keys);
  draw();return ()=>{cleaned=true;stopCam();root.removeEventListener('click',click);root.removeEventListener('input',input);root.removeEventListener('change',change);root.removeEventListener('submit',submit);root.removeEventListener('keydown',keys)};
}
