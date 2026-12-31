export const ITEMS = [
 ['holder','Подстаканник','cup'],['glass','Стакан','glass'],['teaspoon','Чайная ложка','spoon'],['plate','Тарелка','plate'],['fork','Вилка','fork'],['tablespoon','Столовая ложка','spoon'],['linen','Комплект белья','linen']
];
export const id=()=>crypto.randomUUID();
const check=(condition,message)=>{if(!condition)throw Error(message)};
const int=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
const timeOk=x=>x==null||Number.isSafeInteger(x)&&x>0&&x<4102444800000;
const str=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
export function validateStops(stops){
 check(Array.isArray(stops)&&int(stops.length,2,100),'В маршруте нужно от 2 до 100 станций');
 let last=0;
 for(const s of stops){check(s&&str(s.name,80),'Укажите название каждой станции (до 80 символов)');
 for(const k of ['arr','dep']){check(timeOk(s[k]),'Проверьте время в маршруте');if(s[k]!=null){check(s[k]>=last,'Время в маршруте должно идти по порядку, включая дату после полуночи');last=s[k]}}}
}
export function createTrip(opts){
 check(str(opts.train,24)&&str(opts.car,12)&&str(opts.date,10)&&/^\d{4}-\d{2}-\d{2}$/.test(opts.date)&&Number.isFinite(Date.parse(opts.date+'T00:00:00Z')),'Укажите номер поезда, вагон и дату');
 check(int(opts.seats,1,100),'Число мест: от 1 до 100');check(str(opts.shift,40),'Укажите смену');validateStops(opts.stops);
 return {id:id(),train:opts.train.trim(),car:opts.car.trim(),date:opts.date,shift:opts.shift.trim(),seats:opts.seats,stops:structuredClone(opts.stops),pos:0,closed:false,demo:false,journeys:[],moves:[],events:[],commerce:{},created:Date.now()};
}
export function record(t,label){check(!t.closed,'Этот рейс закрыт');check(str(label,500),'Некорректная запись');t.events.push({id:id(),at:Date.now(),label})}
export function book(t,seat,from,to){
 check(!t.closed,'Рейс закрыт');check(int(seat,1,t.seats)&&int(from,t.pos,t.stops.length-2)&&int(to,from+1,t.stops.length-1),'Проверьте место и участок поездки');
 check(!t.journeys.some(j=>j.seat===seat&&j.status!=='cancelled'&&j.from<to&&from<j.to),'На этом участке место уже занято');
 const j={id:id(),seat,from,to,status:'planned'};t.journeys.push(j);record(t,'Запланирована посадка · место '+seat+' · '+t.stops[from].name+' → '+t.stops[to].name);return j
}
export function journeyAction(t,jid,act){
 const j=t.journeys.find(x=>x.id===jid);check(j,'Участок не найден');check(!t.closed,'Рейс закрыт');
 if(act==='board'){check(j.status==='planned'&&j.from===t.pos,'Посадка доступна на станции отправления');check(!t.journeys.some(x=>x!==j&&x.seat===j.seat&&x.status==='aboard'),'Сначала отметьте высадку предыдущего пассажира');j.status='aboard'}
 else if(act==='alight'){check(j.status==='aboard'&&j.to===t.pos,'Высадка доступна на станции назначения');check(!Object.values(holdings(t,j.seat)).some(Boolean),'Сначала примите возврат белья и инвентаря с этого места');j.status='done'}
 else {check(act==='cancel'&&j.status==='planned','Нельзя отменить состоявшуюся посадку');j.status='cancelled'}
 record(t,({board:'Посадка',alight:'Высадка',cancel:'Отмена посадки'})[act]+' · место '+j.seat+' · '+t.stops[t.pos].name);
}
export function nextStop(t){
 check(!t.closed&&t.pos<t.stops.length-1,'Это конечная станция');
 check(!t.journeys.some(j=>(j.status==='aboard'&&j.to===t.pos)||(j.status==='planned'&&j.from===t.pos)),'Сначала отметьте посадку, отмену или высадку на текущей станции');
 t.pos++;record(t,'Прибытие · '+t.stops[t.pos].name);
}
export function holdings(t,seat){const r={};for(const m of t.moves){if(m.seat===seat){r[m.item]=(r[m.item]||0)+(m.action==='issue'?m.qty:m.action==='return'?-m.qty:0)}}return r}
export function totals(t,key){let stock=0,out=0,dirty=0,received=0;
 for(const m of t.moves){if(m.item!==key)continue;
 if(m.action==='receipt'){stock+=m.qty;received+=m.qty}else if(m.action==='issue'){stock-=m.qty;out+=m.qty}else{out-=m.qty;if(key==='linen')dirty+=m.qty;else stock+=m.qty}}
 return {stock,out,dirty,received};
}
export function move(t,action,seat,rows){check(!t.closed,'Рейс закрыт');
 check(['receipt','issue','return'].includes(action),'Неизвестная операция');
 if(action==='receipt')seat=null;else check(int(seat,1,t.seats),'Выберите место');
 check(Array.isArray(rows)&&rows.length>0&&new Set(rows.map(r=>r.item)).size===rows.length,'Выберите хотя бы один предмет');
 const due=holdings(t,seat); for(const r of rows){check(ITEMS.some(i=>i[0]===r.item)&&int(r.qty,1,9999),'Количество должно быть целым от 1 до 9999');
 if(action==='issue')check(totals(t,r.item).stock>=r.qty,'Недостаточно в наличии: '+ITEMS.find(i=>i[0]===r.item)[1]);
 if(action==='return')check((due[r.item]||0)>=r.qty,'Нельзя вернуть больше, чем выдано на это место');
 }
 const op=id();for(const r of rows)t.moves.push({op,action,item:r.item,qty:r.qty,seat,at:Date.now()});
 record(t,({receipt:'Приёмка',issue:'Выдача',return:'Возврат'})[action]+(seat?' · место '+seat:'')+' · '+rows.map(r=>ITEMS.find(i=>i[0]===r.item)[1]+' × '+r.qty).join(', '));
}
export function closeTrip(t){check(!t.closed,'Рейс уже закрыт');check(!t.journeys.some(j=>j.status==='aboard'),'Сначала отметьте высадку пассажиров');check(!t.journeys.some(j=>j.status==='planned'),'Отмените неиспользованные участки посадки');check(!ITEMS.some(([k])=>totals(t,k).out),'Не весь инвентарь и бельё возвращены');record(t,'Рейс закрыт');t.closed=true;t.closedAt=Date.now()}
export function verifyBackup(db,checkCommerce){
 check(db&&db.format==='reis-1'&&Array.isArray(db.trips)&&db.trips.length<=200,'Неподдерживаемый файл копии');
 const ids=new Set();for(const t of db.trips){
 check(t&&str(t.id,100)&&!ids.has(t.id),'Повтор или отсутствие номера рейса');ids.add(t.id);createTrip(t);
 check(typeof t.closed==='boolean'&&typeof t.demo==='boolean'&&int(t.pos,0,t.stops.length-1),'Повреждены сведения о рейсе');
 check(Array.isArray(t.moves)&&Array.isArray(t.journeys)&&Array.isArray(t.events)&&t.moves.length<=200000&&t.events.length<=200000&&t.journeys.length<=20000,'Повреждён журнал');
 check(t.events.every(e=>e&&str(e.label,500)&&timeOk(e.at)&&e.at!=null),'Некорректная запись в журнале');
 const balance=new Map(),onhand=new Map();for(const m of t.moves){check(m&&ITEMS.some(i=>i[0]===m.item)&&['issue','return','receipt'].includes(m.action)&&int(m.qty,1,9999)&&timeOk(m.at)&&(m.action==='receipt'?m.seat===null:int(m.seat,1,t.seats)),'Некорректная операция инвентаря');let k=m.item+':'+m.seat;const b=(balance.get(k)||0)+(m.action==='issue'?m.qty:m.action==='return'?-m.qty:0);balance.set(k,b);const s=(onhand.get(m.item)||0)+(m.action==='issue'?-m.qty:m.action==='receipt'||m.item!=='linen'?m.qty:0);onhand.set(m.item,s);check(b>=0&&s>=0,'В копии обнаружен отрицательный остаток')}
 const jids=new Set(),ranges=new Map();for(const j of t.journeys){check(j&&str(j.id,100)&&!jids.has(j.id)&&int(j.seat,1,t.seats)&&int(j.from,0,t.stops.length-2)&&int(j.to,j.from+1,t.stops.length-1)&&['planned','aboard','done','cancelled'].includes(j.status),'Некорректный участок места');jids.add(j.id);if(j.status!=='cancelled'){const bits=ranges.get(j.seat)||new Set();for(let n=j.from;n<j.to;n++){check(!bits.has(n),'Наложение участков');bits.add(n)}ranges.set(j.seat,bits)}}check(checkCommerce(t.commerce),'Не удалось проверить товарный учёт');
 }
 check(db.trips.filter(t=>!t.closed).length<=1,'В копии более одного открытого рейса');check((db.active===null&&!db.trips.some(t=>!t.closed))||db.trips.some(t=>t.id===db.active&&!t.closed),'Некорректный активный рейс');return true;
}
export function sameBackup(a, b) {
  const pending = [[a, b]];
  while (pending.length) {
    const [left, right] = pending.pop();
    if (left === right) continue;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    const array = Array.isArray(left);
    if (array !== Array.isArray(right) || (array && left.length !== right.length)) return false;
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(right, key)) return false;
      if (left[key] !== right[key]) pending.push([left[key], right[key]]);
    }
  }
  return true;
}
export function sample(makeDemoCommerce,catalog){
 const today=new Date(Date.now()+108e5).toISOString().slice(0,10), ms=(time)=>Date.parse(today+'T'+time+':00+03:00');
 const t=createTrip({train:'027А',car:'07',date:today,seats:54,shift:'Первая смена',stops:[{name:'Санкт-Петербург',arr:null,dep:ms('08:00')},{name:'Тосно',arr:ms('08:50'),dep:ms('08:54')},{name:'Чудово',arr:ms('09:28'),dep:ms('09:33')},{name:'Бологое',arr:ms('11:35'),dep:ms('11:48')},{name:'Москва',arr:ms('15:40'),dep:null}]});t.demo=true;record(t,'Открыт демонстрационный рейс');for(const seat of [1,2,5,7,9,10,12,16,19,21,24,27]){const j=book(t,seat,0,seat%3===0?2:4);journeyAction(t,j.id,'board')}
 nextStop(t);for(const seat of [3,6,20])book(t,seat,1,3);
 move(t,'receipt',null,ITEMS.map(([item])=>({item,qty:item==='linen'?54:16})));
 move(t,'issue',12,[{item:'holder',qty:1},{item:'glass',qty:1},{item:'linen',qty:1}]);move(t,'issue',7,[{item:'linen',qty:1}]);
 t.commerce=makeDemoCommerce(catalog);return {format:'reis-1',active:t.id,trips:[t]};
}

