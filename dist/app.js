import {parseCatalog} from './catalog-format.js';
import {mountSchedule,scheduleForm} from './schedule-lookup.js';
import {ITEMS,createTrip,verifyBackup,sameBackup,record,book,journeyAction,nextStop,holdings,totals,move,closeTrip,validateStops} from './core.js';
import {ico} from './icons.js';
import {mountCommerce,commerceSummary,validateCommerce,carryCommerce} from './commerce.js';
import {connectSync} from './sync-client.js';
import {mountRouteMap,saveRoutePoints} from './route-map.js';
import {importedRoute,readStationFile} from './route-math.js';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)], e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]), money=n=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:n%100?2:0,maximumFractionDigits:2}).format(n/100);
const fmt=(ms,options)=>ms?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',...options}).format(ms):'Не задано',time=ms=>ms?fmt(ms,{hour:'2-digit',minute:'2-digit'}):'—', day=d=>fmt(Date.parse(d+'T12:00:00+03:00'),{day:'numeric',month:'long'}),stamp=ms=>fmt(ms,{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}), isoMsk=ms=>ms?new Date(ms+108e5).toISOString().slice(0,16):'', asMsk=s=>s?Date.parse(s+':00+03:00'):null;
const pages={home:['Рейс','train'],wagon:['Вагон','seat'],goods:['Товары','cart'],linen:['Бельё','linen'],inventory:['Инвентарь','box'],history:['Журнал','history'],map:['Карта','route'],more:['Ещё','more']};
let db,sync,profile,state,saving=0,catalog=[],page='home',wagonTab='seats',inventoryTab='stock',focusedSeat=1,selectedArchive=null,cleanup,toastTimer,offlineReady=false;
const trip=()=>db.trips.find(t=>t.id===db.active), getView=()=>selectedArchive?db.trips.find(t=>t.id===selectedArchive):trip();
const ic=ico, btn=(label,action,cls='',attrs='')=>'<button type="button" class="'+cls+'" data-act="'+action+'" '+attrs+'>'+label+'</button>', hint=s=>'<p class="help">'+s+'</p>', badge=(s,c='')=>'<span class="badge '+c+'">'+s+'</span>', fmtStation=(t,i)=>e(t.stops[i]?.name||'—'), routeTitle=t=>fmtStation(t,0)+' <span class="route-line" aria-label="до"></span> '+fmtStation(t,t.stops.length-1);
const title=(name,sub,extra='')=>'<div class="head"><div><div class="eyebrow">Рабочее пространство</div><h1>'+name+'</h1>'+(sub?'<p>'+sub+'</p>':'')+'</div>'+extra+'</div>';
function notify(msg,error=false){const n=$('#toast');n.textContent=msg;n.className='toast'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>{n.textContent=''},4000)}
function fail(err){const msg=String(err.message||err);if($('#modal').open&&$('#err'))$('#err').textContent=msg;else notify(msg,true)}
function expected(){return {profile:profile.id,generation:state.generation}}
async function save(next, options, context=expected()){saving++;try{await sync.save(next,context,options);return true}catch(err){fail(err.name==='QuotaExceededError'?Error('Память браузера заполнена. Изменения не сохранены. Сделайте резервную копию.'):err);return false}finally{saving--}}
async function edit(fn){try{const n=structuredClone(db),t=n.trips.find(t=>t.id===n.active);if(!t||selectedArchive)throw Error('Нет открытого рейса');fn(t,n);return await save(n)}catch(err){fail(err);return false}}
function dial(name,body,sub='',scope=''){const d=$('#modal');d.dataset.scope=scope;$('#modalBody').innerHTML='<div class="modal-inner"><div class="modal-head"><div><h2>'+name+'</h2>'+hint(sub)+'</div>'+btn(ic('close'),'dismiss','xbtn','aria-label="Закрыть"')+'</div>'+body+'<p id="err" role="alert" class="form-error"></p></div>';if(!d.open)d.showModal()}
function dismiss(){if($('#modal').open)$('#modal').close()}
function nav(key){selectedArchive=null;if(location.hash.slice(1)===key){page=key;render()}else location.hash=key}
function goRender(){dismiss();render()}
const stat=(key,label,val,style='')=>'<div class="stat"><div class="metric-caption">'+ic(key)+e(label)+'</div><strong class="'+style+'">'+val+'</strong></div>';
const tool=(key,label,sub,action)=>btn(ic(key)+'<span><b>'+label+'</b><small>'+sub+'</small></span>',action,'tile');
function navs(){const side=['home','wagon','goods','linen','inventory','history','more'],mob=['home','wagon','goods','more'];for(const [target,keys,phone] of [['#sideNav',side,false],['#bottomNav',mob,true]])$(target).innerHTML=keys.map(k=>'<a href="#'+k+'" class="'+(k===page||phone&&k==='more'&&['linen','inventory','history','map'].includes(page)?'on':'')+'"'+(k===page?' aria-current="page"':'')+'>'+ic(pages[k][1])+e(pages[k][0])+'</a>').join('');$('#crumb').textContent='Пульт проводника / '+pages[page][0];$('#profile').textContent=profile?.login?.slice(0,2).toUpperCase()||'ПВ';$('#network').className='tag '+(offlineReady?'ok':'');$('#network').innerHTML=ic(navigator.onLine?'device':'wifi')+(navigator.onLine?(offlineReady?'Готов к офлайн':'На устройстве'):'Без сети')}
function eventRows(events,max=30){const rev=events.slice(-max).reverse();return rev.length?rev.map(x=>'<div class="event"><time>'+stamp(x.at)+' МСК</time>'+e(x.label)+'</div>').join(''):'<p class="empty">Операций пока нет.</p>'}
function currentRail(t){const list=[t.pos-1,t.pos,t.pos+1].filter(i=>i>=0&&i<t.stops.length);return '<ul class="rail">'+list.map(i=>{const s=t.stops[i],next=i>t.pos,stay=s.dep&&s.arr?Math.round((s.dep-s.arr)/60000):null;return '<li class="stop '+(i===t.pos?'now':'')+'"><i></i><div><strong>'+e(s.name)+'</strong><small>'+(i<t.pos?'Пройдена':next?'Следующая станция':'Текущая станция')+(next&&stay!=null?' · стоянка '+stay+' мин':'')+'</small></div><time>'+time(s.arr||s.dep)+'</time></li>'}).join('')+'</ul>'}
function home(t){const aboard=t.journeys.filter(j=>j.status==='aboard').length,s=commerceSummary(t.commerce), pending=t.journeys.filter(j=>j.from===t.pos&&j.status==='planned').length,ex=t.journeys.filter(j=>j.to===t.pos&&j.status==='aboard').length, next=t.stops[t.pos+1];
 return title('Мой рейс','',badge('В пути','cyan'))+'<div class="stack"><div class="hero"><div class="eyebrow">Поезд '+e(t.train)+' · '+e(t.shift)+'</div><h2>'+routeTitle(t)+'</h2><div class="meta">'+badge(ic('seat')+' Вагон '+e(t.car))+badge(ic('calendar')+' '+day(t.date))+badge(ic('route')+' '+t.stops.length+' ст.')+'</div></div><div class="summary-grid grid"><div class="card"><div class="row-head"><h2>Маршрут</h2>'+'<div class="actions">'+btn('Все станции','route','textbtn')+btn('Карта','go-map','textbtn')+'</div>'+'</div>'+currentRail(t)+(next&&next.arr?'<div class="sub" id="arrivalNote"></div>':'')+btn(next?'Следующая станция':'Конечная станция','next','soft wide gap',next?'':'disabled')+'</div><div class="stack"><div class="grid three">'+stat('users','В вагоне',aboard+'/'+t.seats)+stat('linen','Чистое бельё',totals(t,'linen').stock)+stat('coin','Оплачено',e(money(s.cash+s.card)),'good')+'</div><div class="card"><h2>На станции '+fmtStation(t,t.pos)+'</h2><div class="actions gap">'+btn(ic('board')+'Посадка · '+pending,'board-view','soft')+btn(ic('exit')+'Высадка · '+ex,'board-view')+'</div></div><div class="actions">'+btn(ic('cart')+'Продать товар','go-goods','primary')+btn(ic('box')+'Выдать предметы','issue-home')+'</div></div></div></div><div class="sectionhead"><h2>Под рукой</h2></div><div class="tilegrid">'+tool('linen','Бельё','Выдача и возврат','go-linen')+tool('history','Журнал','Операции рейса','go-history')+'</div>';
}
function clockUpdate(){const t=trip(),el=$('#arrivalNote');if(!el||!t)return;const ms=t.stops[t.pos+1]?.arr;if(!ms)return;const delta=Math.ceil((ms-Date.now())/60000);el.textContent=delta>0?(delta>=1440?'План прибытия: '+stamp(ms)+' МСК':'До прибытия по плану: '+Math.floor(delta/60)+' ч '+delta%60+' мин'):'Плановое прибытие: '+stamp(ms)+' МСК. Факт отмечается вручную.'}
function stationDetails(t){return '<ul class="rail">'+t.stops.map((s,i)=>'<li class="stop '+(i===t.pos?'now':'')+'"><i></i><div><strong>'+e(s.name)+'</strong><small>'+(i===t.pos?'Текущая станция':i<t.pos?'Пройдена':'По маршруту')+'</small></div><time>'+(s.arr?stamp(s.arr):'—')+'<br>'+(s.dep?stamp(s.dep):'—')+'</time></li>').join('')+'</ul>'}
function openHomeStart(){
 const active=trip();
 if(page==='home'&&(!active||active.demo))routeEditor();
}
function noTrip(){return title('Мой рейс','Один вагон, один журнал рейса.')+'<div class="hero"><div class="eyebrow">Начало смены</div><h2>Куда едем?</h2><p>Укажите поезд и вагон, добавьте станции и примите остатки.</p>'+'<div class="actions">'+btn('Создать свой рейс','new-trip','primary')+'</div></div>'+archiveList()}
function seatState(t,seat){let aboard=t.journeys.find(j=>j.seat===seat&&j.status==='aboard');if(aboard)return aboard.to===t.pos?'exit':'aboard';if(t.journeys.some(j=>j.seat===seat&&j.from===t.pos&&j.status==='planned'))return 'planned';return 'free'}
const seatLabels={free:'свободно',aboard:'в вагоне',planned:'ожидается посадка',exit:'к высадке'}, statusLabel={planned:'Ожидает посадки',aboard:'В вагоне',done:'Поездка завершена',cancelled:'Посадка отменена'};
function wagon(t){const aboard=t.journeys.filter(j=>j.status==='aboard').length;return title('Вагон '+e(t.car),fmtStation(t,t.pos)+' · '+t.seats+' мест')+'<div class="seg">'+btn('Места','tab-seats',wagonTab==='seats'?'on':'')+btn('По станциям','tab-stations',wagonTab==='stations'?'on':'')+'</div>'+(wagonTab==='seats'?'<div class="card"><div class="row-head"><h2>Схема мест</h2>'+badge(aboard+' в вагоне','cyan')+'</div><div class="seats">'+Array.from({length:t.seats},(_,i)=>{const s=seatState(t,i+1);return btn(String(i+1),'seat','seat '+s,'data-seat="'+(i+1)+'" aria-label="Место '+(i+1)+', '+seatLabels[s]+'"')}).join('')+'</div><div class="legend"><span><i></i>Свободно</span><span><i class="sq2"></i>В вагоне</span><span><i class="sq3"></i>К посадке</span><span><i class="sq4"></i>К высадке</span></div></div>':'<div class="card"><h2>Посадка и высадка</h2>'+t.stops.map((s,i)=>{const a=t.journeys.filter(j=>j.status!=='cancelled'&&j.from===i),b=t.journeys.filter(j=>j.status!=='cancelled'&&j.to===i);return '<details class="event" '+(i===t.pos?'open':'')+'><summary>'+e(s.name)+' · +'+a.length+' / −'+b.length+'</summary>'+stationJRows(a,true)+stationJRows(b,false)+'</details>'}).join('')+'</div>')+'<div class="actions gap">'+btn(ic('plus')+'Запланировать место','new-book','primary')+btn(ic('box')+'Инвентарь','go-inventory')+'</div>'}
function stationJRows(list,inb){return list.map(j=>btn('<span>Место '+j.seat+' · '+(inb?'посадка':'высадка')+'</span><small>'+e(statusLabel[j.status])+'</small>','seat','wide-row','data-seat="'+j.seat+'"')).join('')}
function seatDialog(num){const t=trip();focusedSeat=num;const js=t.journeys.filter(j=>j.seat===num&&j.status!=='cancelled'), due=holdings(t,num);
 dial('Место '+num,'<div class="stack">'+(js.length?js.map(j=>'<div class="card"><div class="eyebrow">'+statusLabel[j.status]+'</div><strong>'+fmtStation(t,j.from)+' → '+fmtStation(t,j.to)+'</strong><div class="actions gap">'+(j.status==='planned'&&j.from===t.pos?btn('Отметить посадку','j-board','primary','data-id="'+e(j.id)+'"'):'')+(j.status==='aboard'&&j.to===t.pos?btn('Отметить высадку','j-alight','primary','data-id="'+e(j.id)+'"'):'')+(j.status==='planned'?btn('Отменить посадку','j-cancel','','data-id="'+e(j.id)+'"'):'')+'</div></div>').join(''):'<p class="empty">Участков поездки пока нет.</p>')+(t.pos<t.stops.length-1?btn('Добавить участок','book-here','soft'):'')+'<div class="card"><h3>Выдано на место</h3>'+hint(ITEMS.filter(([k])=>due[k]>0).map(([k,n])=>n+': '+due[k]).join(' · ')||'Ничего не выдано')+'<div class="actions">'+btn('Инвентарь','issue-seat')+btn('Бельё','linen-seat')+'</div></div></div>',e(t.car)+' вагон · '+fmtStation(t,t.pos))}
function showBook(seat=1){const t=trip();if(t.pos>=t.stops.length-1){notify('На конечной нельзя добавить участок',true);return}const opts=(start,sel,last)=>t.stops.map((s,i)=>i>=start&&i<=last?'<option value="'+i+'" '+(i===sel?'selected':'')+'>'+e(s.name)+'</option>':'').join('');
 dial('Участок поездки','<form data-form="book" class="form"><label>Место<input name="seat" type="number" inputmode="numeric" min="1" max="'+t.seats+'" value="'+seat+'" required></label><div class="form-row"><label>Посадка<select name="from">'+opts(t.pos,t.pos,t.stops.length-2)+'</select></label><label>Высадка<select name="to">'+opts(t.pos+1,t.stops.length-1,t.stops.length-1)+'</select></label></div><button class="primary">Сохранить участок</button></form>','Без имени и паспортных данных пассажира.');}
function listStock(t){return '<div class="table-num headnum"><span>Предмет</span><span>В вагоне¹</span><span>Выдано</span></div>'+ITEMS.filter(x=>x[0]!=='linen').map(([k,n,icon])=>{const s=totals(t,k);return '<div class="table-num event"><div class="row-main"><span class="ico">'+ic(icon)+'</span><strong>'+n+'</strong></div><span class="num">'+s.stock+'</span><span class="mono">'+s.out+'</span></div>'}).join('')+hint('¹ Свободный остаток для выдачи.') }
function inv(t,linen){const a=totals(t,'linen'),v=linen?'Бельё':'Инвентарь',keys=ITEMS.filter(i=>(i[0]==='linen')===linen);const moves=t.moves.filter(m=>(m.item==='linen')===linen);let b=title(v,'Вагон '+e(t.car)+' · отдельно от продаж');
 if(linen)b+='<div class="grid three">'+stat('box','Принято',a.received)+stat('users','Выдано',a.out)+stat('linen','Чистое',a.stock,'good')+'</div><p class="help">Собрано использованных комплектов: '+a.dirty+'. После возврата они не переходят в чистый остаток.</p>';
 else b+='<div class="seg">'+[['stock','Остатки'],['out','Выдано'],['log','История']].map(([k,n])=>btn(n,'inv-tab',inventoryTab===k?'on':'','data-key="'+k+'"')).join('')+'</div>';
 if(!linen&&inventoryTab==='stock')b+='<div class="card">'+listStock(t)+'</div>';
 if(!linen&&inventoryTab==='out'){let list=Array.from({length:t.seats},(_,i)=>{const hs=holdings(t,i+1),items=keys.filter(([k])=>hs[k]>0);return items.length?btn('<div class="row-main">'+ic('seat')+'<div><strong>Место '+(i+1)+'</strong><small>'+items.map(([k,n])=>n+' × '+hs[k]).join(' · ')+'</small></div></div>'+ic('chev'),'return-here','wide-row','data-seat="'+(i+1)+'"'):''}).join('');b+='<div class="card">'+(list||'<p class="empty">Весь инвентарь на месте.</p>')+'</div>'}
 if(linen||inventoryTab==='log'){b+='<div class="card gap"><h2>Последние операции</h2>'+eventRows(moves.map(m=>({at:m.at,label:({receipt:'Приёмка',issue:'Выдача',return:'Возврат'})[m.action]+(m.seat?' · место '+m.seat:'')+' · '+ITEMS.find(i=>i[0]===m.item)[1]+' × '+m.qty})),20)+'</div>'}
 return b+'<div class="actions gap">'+btn(ic('board')+(linen?'Выдать комплект':'Выдать предметы'),'stock-issue','primary')+btn(ic('exit')+'Принять возврат','stock-return','soft')+btn(ic('box')+'Приёмка','stock-receipt')+'</div>';
}
function moveDialog(kind,action,seat=1){const t=trip(),rows=ITEMS.filter(([k])=>(k==='linen')===(kind==='linen')),lbl=({issue:'Выдача',return:'Возврат',receipt:'Приёмка'})[action];
 dial(lbl+(kind==='linen'?' белья':' инвентаря'),'<form class="form" data-form="move" data-kind="'+kind+'" data-action="'+action+'">'+(action==='receipt'?'':'<label>Место пассажира<select name="seat">'+Array.from({length:t.seats},(_,i)=>'<option '+(i+1===seat?'selected':'')+' value="'+(i+1)+'">Место '+(i+1)+'</option>').join('')+'</select></label>')+'<div>'+rows.map(([k,n,icon])=>'<div class="wide-row"><div class="row-main">'+ic(icon)+'<div><b>'+n+'</b><small data-cap="'+k+'"></small></div></div><div class="quantity">'+btn('−','step','','data-step="-1" aria-label="Уменьшить: '+n+'"')+'<input aria-label="'+n+', количество" name="'+k+'" type="number" min="0" max="9999" step="1" value="'+(kind==='linen'?'1':'0')+'" required>'+btn('+','step','','data-step="1" aria-label="Увеличить: '+n+'"')+'</div></div>').join('')+'</div><button class="primary">'+({issue:'Подтвердить выдачу',return:'Подтвердить возврат',receipt:'Принять на остаток'})[action]+'</button></form>',action==='receipt'?'Укажите количество, которое фактически приняли.':'Операция сохраняется за местом, не влияет на выручку.');moveCaps()}
function moveCaps(){const f=$('form[data-form=move]');if(!f)return;const t=trip(),due=holdings(t,Number(f.elements.seat?.value));for(const el of f.querySelectorAll('[data-cap]')){const k=el.dataset.cap,avail=f.dataset.action==='return'?(due[k]||0):totals(t,k).stock;el.textContent=(f.dataset.action==='return'?'На месте: ':'В наличии: ')+avail}}


function archiveList(){const ts=db.trips.filter(t=>t.closed).slice().reverse();return '<div class="sectionhead"><h2>Закрытые рейсы</h2>'+badge(String(ts.length))+'</div><div class="card list">'+(ts.length?ts.map(t=>btn('<div class="row-main">'+ic('train')+'<div><strong>'+e(t.train)+' · '+routeTitle(t)+'</strong><small>Вагон '+e(t.car)+' · '+day(t.date)+(t.demo?' · Демо':'')+'</small></div></div>'+ic('chev'),'archive','wide-row','data-id="'+e(t.id)+'"')).join(''):'<p class="empty">Закрытые рейсы появятся здесь.</p>')+'</div>'}
function archive(t){const s=commerceSummary(t.commerce);return title('Архив рейса',e(t.date)+' · только просмотр',btn('Назад','back-more','soft'))+'<div class="hero"><div class="eyebrow">'+e(t.train)+' · ВАГОН '+e(t.car)+(t.demo?' · ДЕМО':'')+'</div><h2>'+routeTitle(t)+'</h2></div><div class="grid three gap">'+stat('coin','Наличные',money(s.cash))+stat('coin','Картой',money(s.card))+stat('coin','Долг',money(s.debt))+'</div><details class="box gap"><summary>Маршрут</summary>'+stationDetails(t)+'</details><details class="box gap"><summary>Остатки и выдача инвентаря</summary>'+listStock(t)+'</details><details class="box gap"><summary>Журнал · '+t.events.length+'</summary>'+eventRows(t.events,t.events.length)+'</details>'}
function more(t){return title('Ещё','Учёт, архив и данные на устройстве.')+'<div class="tilegrid">'+tool('linen','Бельё','Приёмка и выдача','go-linen')+tool('box','Инвентарь','Посуда по местам','go-inventory')+tool('history','Журнал','Все действия','go-history')+tool('route','Маршрут','Ручное расписание','route')+tool('route','Карта маршрута','Станции, GPS и время в пути','go-map')+'</div><div class="sectionhead"><h2>Управление рейсом</h2></div><div class="card list">'+(t&&!t.demo?btn('<div class="row-main">'+ic('check')+'<div><strong>Закрыть рейс</strong><small>Сохранить итоги в архиве</small></div></div>'+ic('chev'),'close-trip','wide-row'):'')+(!t||t.demo?btn('<div class="row-main">'+ic('plus')+'<div><strong>Создать свой рейс</strong><small>Чистый учёт и свой маршрут</small></div></div>'+ic('chev'),'new-trip','wide-row'):'')+'</div>'+archiveList()+dataTools()}
function dataTools(){return '<div class="sectionhead"><h2>Данные и офлайн</h2></div><div class="card"><p class="desc">Изменения сначала сохраняются на устройстве. Если администратор включил облачный режим, рейсы синхронизируются с вашим профилем после входа. Скачайте копию перед очисткой данных браузера.</p><div class="actions gap">'+btn('Облачный профиль','sync-open','primary')+btn(ic('backup')+'Скачать копию','backup','soft')+btn('Восстановить из файла','restore')+(state.recovery.length?btn('Копии на устройстве · '+state.recovery.length,'restore-local-list'):'')+'</div><div class="divider"></div><details><summary>Как пользоваться без интернета</summary><p class="help">Один раз откройте приложение при подключении к сети и дождитесь отметки «Готов к офлайн». В Safari на iPhone: «Поделиться» → «На экран Домой». На Android: меню браузера → «Установить приложение». Для работы используйте один и тот же браузер или установленное приложение. На общем устройстве не храните рабочие записи без необходимости.</p><p class="help">Подсказки о станциях работают, пока приложение открыто. Поиск остановок доступен через <a href="https://rasp.yandex.ru/" target="_blank" rel="noopener noreferrer">Яндекс Расписания</a> при подключённом источнике. Каждый облачный профиль видит свои записи.</p></details></div>'}
const stockLabel={receipt:'Приёмка',issue:'Выдача',return:'Возврат'};
function history(t){const s=commerceSummary(t.commerce);return title('Журнал рейса','Операции вагона '+e(t.car)+' · время московское')+'<div class="grid three">'+stat('coin','Наличные',money(s.cash),'good')+stat('coin','Картой',money(s.card),'good')+stat('coin','Не оплачено',money(s.debt),'amber')+'</div><div class="card gap"><div class="row-head"><h2>Все операции</h2>'+badge(String(t.events.length))+'</div>'+eventRows(t.events,t.events.length)+'</div>'}
const routeImports=new WeakMap();
const tripImport='<details class="box"><summary>Загрузить проверенные станции</summary><p class="help">Файл reis-stations-1 заполнит список станций в черновике. Время можно добавить вручную. Координаты сохранятся на этом устройстве при открытии рейса.</p><label>Файл станций<input type="file" name="routeFile" accept=".json,application/json"></label><label class="map-check"><input type="checkbox" name="routeVerified"> Я проверил список станций и координаты</label>'+btn('Заменить список станций','import-trip-stations','soft')+'<p class="help" data-route-import role="status"></p></details>';
function routeEditor(existing=false){const t=trip(),date=existing?t.date:new Date(Date.now()+108e5).toISOString().slice(0,10),stops=existing?t.stops:[{name:'',arr:null,dep:null},{name:'',arr:null,dep:null}];
 const lookup=scheduleForm();
 dial(existing?'Изменить маршрут':'Новый рейс',(existing?lookup:'')+'<details class="box gap route-start"'+(existing?'':' open')+'><summary>Ручной ввод и импорт файла</summary><form data-form="trip" data-existing="'+(existing?'1':'0')+'" class="form">'+(!existing?'<div class="form-row"><label>Номер поезда<input name="train" placeholder="Например, 027А" maxlength="24" required></label><label>Номер вагона<input name="car" placeholder="07" maxlength="12" required></label></div><div class="form-row"><label>Дата отправления<input name="date" type="date" value="'+date+'" required></label><label>Мест в вагоне<input name="seats" type="number" min="1" max="100" value="54" required></label></div><label>Смена<input name="shift" value="Первая смена" maxlength="40" required></label>':'')+'<p class="help">Укажите остановки по порядку и время по Москве.</p><div id="stopInputs" class="stack">'+stops.map((s,i)=>stopInput(s,i)).join('')+'</div>'+btn(ic('plus')+'Добавить станцию','add-stop','soft')+(!existing?tripImport:'')+(!existing&&eligibleCarry().length?'<label>Начальные остатки<select name="carry"><option value="">Не переносить</option>'+eligibleCarry().map(x=>'<option value="'+e(x.id)+'">'+e(x.train)+' · вагон '+e(x.car)+' · '+e(x.date)+'</option>').join('')+'</select><small>Только тот же вагон. Переносится остаток товаров, чистое бельё и посуда. Выручка и использованное бельё не переносятся.</small></label>':'')+'<button class="primary">'+(existing?'Сохранить маршрут':'Открыть рейс')+'</button></form></details>'+(!existing?'<details class="box gap"><summary>Поиск расписания</summary>'+lookup+'</details>':''),existing?'Существующие участки мест привязаны к порядку станций.':'Один активный рейс на этом устройстве.');
 mountSchedule($('#scheduleLookup'),{train:existing?t.train:'',date,profile:profile.id});
}
function eligibleCarry(){return db.trips.filter(t=>t.closed&&!t.demo&&!t.carriedTo).slice().reverse()}
function stopInput(s,i){return '<div class="route-edit"><div class="row-head"><b class="sub">Станция '+(i+1)+'</b>'+btn('Удалить','del-stop','textbtn danger')+'</div><label>Название<input name="station" placeholder="Название станции" maxlength="80" value="'+e(s.name)+'" required></label><div class="form-row"><label>Прибытие, МСК<input name="arr" type="datetime-local" value="'+isoMsk(s.arr)+'"></label><label>Отправление, МСК<input name="dep" type="datetime-local" value="'+isoMsk(s.dep)+'"></label></div></div>'}
async function stageImportedRoute(button){
 const form=button.closest('form'),status=form.querySelector('[data-route-import]');
 if(!form.elements.routeVerified.checked)throw Error('Подтвердите проверку станций и координат в файле.');
 button.disabled=true;
 try{
  const {stops,points}=importedRoute(await readStationFile(form.elements.routeFile.files[0]));
  if(!form.isConnected||!$('#modal').open)return;
  form.querySelector('#stopInputs').innerHTML=stops.map(stopInput).join('');
  routeImports.set(form,{names:stops.map(stop=>stop.name),points});
  status.textContent='Станций в черновике: '+stops.length+'.';
  $('#err').textContent='';
 }finally{button.disabled=false}
}
function renumber(){ $$('#stopInputs .route-edit').forEach((el,i)=>el.querySelector('b').textContent='Станция '+(i+1))}
function routeDialog(){const t=trip();if(!t){notify('Сначала создайте рейс');return}dial('Маршрут поезда '+e(t.train),stationDetails(t)+'<div class="actions">'+btn('Изменить маршрут','edit-route','soft')+btn('Открыть карту','go-map')+'</div>','Справа: прибытие / отправление, МСК. Время вносит проводник.')}
function exportBackup(snapshot=db, label='резервная_копия'){const contents=JSON.stringify(snapshot,null,2);const u=URL.createObjectURL(new Blob([contents],{type:'application/json'})),a=document.createElement('a');a.href=u;a.download='РЕЙС_'+label+'_'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),15000);notify('Копия подготовлена к скачиванию')}
let pendingRestore=null;
function restorePreview(snapshot, context) {
  pendingRestore = null;
  verifyBackup(snapshot, x => validateCommerce(x, catalog));
  if (sameBackup(snapshot, db)) {
    dial('Данные совпадают', '<p role="status">В копии те же данные, что и в текущем профиле. Изменений нет.</p>'+
      '<div class="actions">'+btn('Готово','dismiss','primary')+'</div>');
    return;
  }
  pendingRestore = {snapshot, context};
  const archived = snapshot.trips.filter(t => t.closed).length;
  const active = snapshot.trips.find(t => t.id === snapshot.active);
  const activeLabel = active ? 'Поезд '+e(active.train)+' · вагон '+e(active.car)+' · '+e(active.date) : 'Нет';
  dial('Заменить местные данные?',
    '<p>В копии рейсов: '+snapshot.trips.length+'. Из них закрытых: '+archived+'. В текущем профиле: '+db.trips.length+'.</p>'+
    '<p>Активный рейс в копии: '+activeLabel+'.</p>'+
    '<p>Текущие рейсы и журнал будут сохранены в разделе «Копии на устройстве».</p>'+
    '<div class="actions">'+btn('Отмена','dismiss')+btn('Скачать текущие','backup','soft')+
    btn('Заменить из копии','restore-confirm','warn')+'</div>',
    'Копия проверена. При восстановлении весь набор рейсов будет заменён.');
}
async function restoreSelect(input) {
  const file = input.files[0];
  if (!file) return;
  const context = expected();
  input.value = '';
  input.disabled = true;
  try {
    if (file.size > 15e6) throw Error('Файл больше 15 МБ');
    const text = await file.text();
    if (!input.isConnected || !$('#modal').open) return;
    if (profile.id !== context.profile || state.generation !== context.generation) {
      throw Error('Рейсы изменились. Выберите файл заново.');
    }
    let snapshot;
    try { snapshot = JSON.parse(text) }
    catch { throw Error('Файл не удалось прочитать как JSON. Выберите резервную копию РЕЙС.') }
    restorePreview(snapshot, context);
  } catch (error) {
    if (input.isConnected && $('#modal').open) fail(error);
  } finally {
    input.disabled = false;
  }
}
function localRecoveryList() {
  const rows = state.recovery.map((_, i) =>
    '<div class="box gap"><strong>Копия '+(i+1)+'</strong><div class="actions">'+
    btn('Открыть копию '+(i+1), 'restore-local-preview', 'primary', 'data-recovery="'+i+'"')+
    btn('Скачать копию '+(i+1), 'sync-recovery', 'soft', 'data-recovery="'+i+'"')+'</div></div>'
  ).reverse().join('');
  dial('Копии на устройстве', rows,
    'Здесь хранятся прежние версии данных. Скачайте нужные копии перед очисткой данных браузера.');
}

function render(){const t=trip();if(cleanup){cleanup();cleanup=null}navs();let html='';
 if(selectedArchive){const at=getView();if(at)html=archive(at);else selectedArchive=null}
 if(!html)html=page==='more'?more(t):!t?noTrip():page==='home'?(t.demo?noTrip():home(t)):page==='map'?title('Карта маршрута',e(t.train)+' · вагон '+e(t.car))+'<div id="routeMap"></div>':page==='wagon'?wagon(t):page==='inventory'||page==='linen'?inv(t,page==='linen'):page==='history'?history(t):'<div id="trade"></div>';
 $('#main').innerHTML=html;if(page==='goods'&&t&&!selectedArchive&&$('#trade')){const tid=t.id;cleanup=mountCommerce($('#trade'),{trip,catalog,profileKey:profile.id,read:()=>trip()?.id===tid?trip().commerce:{},save:(obj,label)=>{if(trip()?.id!==tid){notify('Рейс уже изменён',true);return false}return edit(v=>{v.commerce=obj;record(v,label)})},notify,escape:e,money});}
 if(page==='map'&&t&&!selectedArchive&&$('#routeMap'))cleanup=mountRouteMap($('#routeMap'),{trip:t,profile:profile.id,escape:e,time:stamp});
 clockUpdate()
}
async function submitForm(f){const data=new FormData(f),kind=f.dataset.form;if(kind==='sync-login'){f.elements[2].disabled=true;try{await sync.login(String(data.get('login')).trim().toLowerCase(),String(data.get('password')));syncDialog()}finally{f.elements[2].disabled=false}return}if(kind==='book'){const seat=Number(data.get('seat'));if(await edit(t=>book(t,seat,Number(data.get('from')),Number(data.get('to'))))){focusedSeat=seat;goRender();notify('Участок добавлен')}return}
 if(kind==='move'){const rows=ITEMS.filter(([k])=>data.has(k)&&Number(data.get(k))>0).map(([item])=>({item,qty:Number(data.get(item))})),seat=Number(data.get('seat'));if(await edit(t=>move(t,f.dataset.action,seat,rows))){goRender();notify(stockLabel[f.dataset.action]+' сохранена')}return}
 if(kind==='trip'){const stops=[...f.querySelectorAll('.route-edit')].map(r=>({name:r.querySelector('[name=station]').value.trim(),arr:asMsk(r.querySelector('[name=arr]').value),dep:asMsk(r.querySelector('[name=dep]').value)}));validateStops(stops);
 if(f.dataset.existing==='1'){if(await edit(t=>{if((t.journeys.length||t.pos>0)&&t.stops.length!==stops.length)throw Error('После планирования мест менять количество станций нельзя. Названия и время доступны.');t.stops=stops;record(t,'Расписание обновлено')})){goRender();notify('Расписание сохранено')}return}
 const n=structuredClone(db),prev=n.trips.find(t=>t.id===n.active);if(prev&&!prev.demo)throw Error('Сначала закройте текущий рейс');if(prev){record(prev,'Демонстрационный рейс убран в архив');prev.closed=true;prev.closedAt=Date.now()}
 const t=createTrip({train:data.get('train'),car:data.get('car'),date:data.get('date'),shift:data.get('shift'),seats:Number(data.get('seats')),stops});record(t,'Открыт новый рейс');const cid=data.get('carry');if(cid){const src=n.trips.find(v=>v.id===cid);if(!src||!src.closed||src.demo||src.carriedTo||src.car.trim().replace(/^0+(?=\d)/,'')!==t.car.trim().replace(/^0+(?=\d)/,''))throw Error('Для переноса выберите закрытый рейс того же вагона без ранее перенесённых остатков');const rr=ITEMS.map(([item])=>({item,qty:totals(src,item).stock})).filter(v=>v.qty>0);while(rr.some(v=>v.qty>0)){const chunk=rr.filter(v=>v.qty>0).map(v=>({item:v.item,qty:Math.min(9999,v.qty)}));move(t,'receipt',null,chunk);for(const v of rr)v.qty-=Math.min(9999,v.qty)}
 t.commerce=carryCommerce(src.commerce,catalog);src.carriedTo=t.id;record(t,'Перенесены начальные остатки · поезд '+src.train+' · '+src.date)}
 const imported=routeImports.get(f),owner=profile.id;
 n.trips.push(t);n.active=t.id;if(await save(n)){
  let note='Рейс открыт';
  if(imported){
   if(imported.names.length!==stops.length||stops.some((stop,i)=>stop.name!==imported.names[i]))note='Рейс открыт. Названия изменились, проверьте координаты на карте.';
   else try{saveRoutePoints(t,owner,imported.points)}catch{note='Рейс открыт. Координаты не сохранились, загрузите файл на карте.'}
  }
  dismiss();selectedArchive=null;nav('home');notify(note)
 }return}
}
async function act(a,b){const t=trip();
 if(a==='dismiss')return dismiss();
 if(a.startsWith('sync-'))return syncAction(a,b);
 if(a.startsWith('go-')){dismiss();return nav(a.slice(3))}
 if(a==='route')return routeDialog();if(a==='edit-route')return routeEditor(true);if(a==='new-trip')return routeEditor();
 if(a==='import-trip-stations')return stageImportedRoute(b);
 if(a==='add-stop'){const l=$('#stopInputs');if(l.children.length>=100)throw Error('Максимум 100 станций');l.insertAdjacentHTML('beforeend',stopInput({name:''},l.children.length));l.lastElementChild.querySelector('input').focus();return}
 if(a==='del-stop'){if($$('#stopInputs .route-edit').length<=2)throw Error('Нужны хотя бы две станции');b.closest('.route-edit').remove();renumber();return}
 if(a==='tab-seats'||a==='tab-stations'||a==='board-view'){wagonTab=a==='tab-seats'?'seats':'stations';if(page!=='wagon')nav('wagon');else render();return}
 if(a==='next'){if(await edit(v=>nextStop(v))){render();notify('Текущая станция обновлена')}return}
 if(a==='seat')return seatDialog(Number(b.dataset.seat));if(a==='new-book'||a==='book-here')return showBook(a==='book-here'?focusedSeat:1);
 if(a.startsWith('j-')){if(await edit(v=>journeyAction(v,b.dataset.id,a.slice(2)))){render();seatDialog(focusedSeat);notify('Статус места обновлён')}return}
 if(a==='inv-tab'){inventoryTab=b.dataset.key;render();return}
 if(a==='issue-home'||a==='issue-seat'||a==='linen-seat'||a==='return-here'||a.startsWith('stock-'))return moveDialog(a==='linen-seat'||page==='linen'?'linen':'inv',a==='return-here'?'return':a.startsWith('stock-')?a.slice(6):'issue',Number(b.dataset.seat)||(a==='issue-seat'||a==='linen-seat'?focusedSeat:1));
 if(a==='step'){const input=b.parentElement.querySelector('input');input.value=Math.max(0,Math.min(9999,(Number(input.value)||0)+Number(b.dataset.step)));return}
 if(a==='close-trip'){return dial('Закрыть рейс?','<p>После закрытия журнал и остатки доступны только для просмотра. Остатки можно будет перенести в следующий рейс того же вагона.</p><div class="actions">'+btn('Оставить открытым','dismiss')+btn('Закрыть рейс','close-confirm','warn')+'</div>')}
 if(a==='close-confirm'){if(await edit((v,n)=>{if(commerceSummary(v.commerce).debt>0)throw Error('Есть непогашенные долги. Закройте их в разделе «Товары».');closeTrip(v);n.active=null})){goRender();nav('more');notify('Рейс сохранён в архиве')}return}
 if(a==='archive'){selectedArchive=b.dataset.id;render();return}if(a==='back-more'){selectedArchive=null;nav('more');return}
 if(a==='backup')return exportBackup();
 if(a==='restore'){
  pendingRestore=null;
  return dial('Восстановление','<label>Файл копии РЕЙС<input type="file" id="backupFile" accept=".json,application/json"></label>',
    'Выберите файл JSON размером до 15 МБ. Сначала проверим копию и покажем, какие рейсы в ней есть.');
 }
 if(a==='restore-local-list')return localRecoveryList();
 if(a==='restore-local-preview'){
  const snapshot=state.recovery[Number(b.dataset.recovery)];
  if(snapshot)restorePreview(snapshot,expected());
  return;
 }
 if(a==='restore-confirm'&&pendingRestore){
  const {snapshot,context}=pendingRestore;
  pendingRestore=null;
  b.disabled=true;
  if(await save(snapshot,{recover:true},context)){
   dismiss();
   nav(!snapshot.active&&snapshot.trips.length?'more':'home');
   notify('Данные восстановлены');
  }else if(b.isConnected){
   $('#err').append(' Откройте копию заново.');
  }
  return;
 }
}
document.addEventListener('click',ev=>{const b=ev.target.closest('button[data-act]');if(!b||b.closest('#trade'))return;if(!db)return;act(b.dataset.act,b).catch(fail)});
document.addEventListener('submit',ev=>{const f=ev.target.closest('form[data-form]');if(!f||f.closest('#trade'))return;ev.preventDefault();submitForm(f).catch(fail)});
document.addEventListener('change',ev=>{if(ev.target.id==='backupFile')restoreSelect(ev.target);if(ev.target.closest('form[data-form=move]')&&ev.target.name==='seat')moveCaps()});
$('#modal').addEventListener('close',()=>{if(!$('#modal').open){pendingRestore=null;versionChoice=null}});$('#modal').addEventListener('click',ev=>{if(ev.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)dismiss()}});
window.addEventListener('hashchange',()=>{if(!db)return;page=location.hash.slice(1) in pages?location.hash.slice(1):'home';selectedArchive=null;dismiss();render();window.scrollTo(0,0);openHomeStart()});
function syncStatus(){
 const text=$('#syncStatus');
 if(!text||!sync||!state)return;
 const availability=sync.availability();
 text.textContent=sync.summary(state);
 for(const element of $$('[data-sync-cloud]'))element.hidden=!availability.sync;
 for(const element of $$('[data-sync-login]'))element.hidden=!availability.login;
}
function syncChanged(nextProfile,nextState,profileChanged){
 const changed=profileChanged||!state||state.generation!==nextState.generation;
 profile=nextProfile;state=nextState;db=state.snapshot;syncStatus();
 if(!changed||saving&&!profileChanged)return;
 if($('#modal').open&&(profileChanged||$('#modal').dataset.scope!=='sync')){dismiss();if(!profileChanged)notify('Рейсы обновлены. Откройте форму заново.')}
 selectedArchive=null;render();
}
const syncDial=(name,body,sub)=>dial(name,body,sub,'sync');
function syncDialog(){
 const login='<form data-form="sync-login" class="form"><label>Логин<input name="login" required maxlength="63" autocapitalize="none" autocomplete="username"></label><label>Пароль<input name="password" type="password" required autocomplete="current-password"></label><button class="primary">Войти</button></form>';
 const recovery=state.recovery.length?'<details class="gap"><summary>Копии до восстановления · '+state.recovery.length+'</summary><div class="actions">'+state.recovery.map((_,i)=>btn('Скачать копию '+(i+1),'sync-recovery','soft','data-recovery="'+i+'"')).join('')+'</div></details>':'';
 const status='<p id="syncStatus" role="status">'+e(sync.summary(state))+'</p>';
 const device='<p class="help">Автономные записи профиля сохраняются в данных этого браузера для следующего входа. На общем устройстве используйте отдельный профиль браузера.</p>';
 if(!profile.login){
  syncDial('Облачный профиль',status+'<div data-sync-login hidden>'+login+'</div>'+device+recovery,'Вход доступен при включённом сетевом режиме.');
 }else{
  syncDial('Облачный профиль',status+device+'<div class="actions" data-sync-cloud hidden>'+btn('Синхронизировать','sync-now','primary')+
   btn('Облачные версии','sync-versions','soft')+(state.conflict?hint('Обе версии сохранены в истории. Откройте нужную и выберите, какую сделать текущей.'):'')+
   (!state.base&&!state.snapshot.trips.length?btn('Перенести местные рейсы','sync-migrate','soft'):'')+'</div>'+recovery+
   '<div class="actions">'+btn('Выйти из профиля','sync-logout')+'</div><details class="gap" data-sync-login hidden><summary>Повторный вход при истечении сеанса</summary>'+login+'</details>',e(profile.login));
 }
 syncStatus();
 sync.refresh();
}
async function cloudVersions(before){
 const {head,headOperation,entries}=await sync.list(before);
 const rows=entries.map(item=>'<div class="wide-row"><div><strong>Версия '+item.version+'</strong><small>'+
  (item.version===head?'Текущая':item.conflict?'Разошедшаяся копия':'Предыдущая')+' · '+stamp(item.at)+' МСК</small></div>'+
  btn('Открыть','sync-version','soft','data-version="'+item.version+'" data-head="'+head+'" data-head-operation="'+(headOperation||'')+'"')+'</div>').join('');
 syncDial('Облачные версии',rows||'<p class="empty">Сохранённых версий пока нет.</p>',
  'Каждая версия содержит полный набор рейсов профиля. Разошедшиеся копии сохраняются отдельно.');
 if(entries.length===50)$('#err').insertAdjacentHTML('beforebegin',btn('Более ранние','sync-versions','soft','data-before="'+entries.at(-1).version+'"'));
 $('#err').insertAdjacentHTML('beforebegin',btn('К профилю','sync-open'));
}
let versionChoice=null;
async function syncAction(action, button){
 if(action==='sync-open'){syncDialog();return}
 if(action==='sync-now'){await sync.sync();syncDialog();return}
 if(action==='sync-logout'){await sync.logout();syncDialog();return}
 if(action==='sync-recovery'){const copy=state.recovery[Number(button.dataset.recovery)];if(copy)exportBackup(copy,'до_восстановления');return}
 if(action==='sync-migrate'){
  syncDial('Перенести местные рейсы в облако?',hint('В пустой личный профиль будет скопирован гостевой набор этого браузера. Гостевой набор останется на устройстве.')+btn('Скопировать в профиль','sync-migrate-confirm','primary'));
  return;
 }
 if(action==='sync-migrate-confirm'){await sync.importGuest(expected());syncDialog();return}
 if(action==='sync-versions'){await cloudVersions(Number(button.dataset.before));return}
 if(action==='sync-version'){
  const version=await sync.version(Number(button.dataset.version));
  versionChoice={version,head:Number(button.dataset.head),baseOperation:button.dataset.headOperation||null,context:expected()};
  const rows=version.document.trips.map(t=>'<details class="box gap"><summary>'+e(t.train)+' · '+routeTitle(t)+' · вагон '+e(t.car)+'</summary>'+hint(e(t.date)+(t.closed?' · закрыт':' · открыт')+' · станция '+fmtStation(t,t.pos))+eventRows(t.events,5)+'</details>').join('');
  syncDial('Облачная версия '+version.version,(rows||'<p>В этой версии нет рейсов.</p>')+
   '<div class="actions">'+btn('Скачать эту версию','sync-download','soft')+btn('Сделать текущей','sync-choose','warn')+btn('К списку','sync-versions')+'</div>',
   'Выбранный набор станет новой текущей версией. Прежние облачные версии останутся в истории.');
  return;
 }
 if(action==='sync-download'&&versionChoice){exportBackup(versionChoice.version.document,'версия_'+versionChoice.version.version);return}
 if(action==='sync-choose'&&versionChoice){const choice=versionChoice;await sync.choose(choice.version.document,choice.head,choice.baseOperation,choice.context);syncDialog()}
}
const statusUpdate=()=>{if(db)navs()};
window.addEventListener('online',statusUpdate);window.addEventListener('offline',statusUpdate);
async function start(){try{const response=await fetch('./catalog.json');if(!response.ok)throw Error('Не удалось прочитать каталог');catalog=parseCatalog(await response.json());
 sync=await connectSync({verify:d=>verifyBackup(d,o=>validateCommerce(o,catalog)),onChange:syncChanged,onStatus:syncStatus});
 page=location.hash.slice(1) in pages?location.hash.slice(1):'home';await sync.start();openHomeStart();setInterval(clockUpdate,30000);
 if('serviceWorker' in navigator){try{await navigator.serviceWorker.register('./sw.js');await navigator.serviceWorker.ready;const keys=await caches.keys();offlineReady=keys.some(k=>k.startsWith('reis-shell-'));statusUpdate()}catch{offlineReady=false;statusUpdate()}}
 }catch(err){$('#main').innerHTML='<div class="card"><h1>Пульт не открыт</h1><p>'+e(err.message)+'</p><p>Записи не удалялись. Проверьте, открывается ли сайт при подключении к сети и доступно ли сохранение данных.</p><button id="retry">Повторить</button></div>';$('#retry').onclick=()=>location.reload()}}
start();
