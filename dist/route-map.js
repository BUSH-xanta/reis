import { checkedStation, importStations, estimate, longitudeDelta, readStationFile, validPoint } from './route-math.js';

const routeKey = (trip, profile) => 'reis.map.v1.' + profile + '.' + trip.id;
const signatureFor = trip => JSON.stringify(trip.stops.map(stop => [stop.name, stop.arr ?? null, stop.dep ?? null]));

export function saveRoutePoints(trip, profile, stations) {
  const key = routeKey(trip, profile);
  if (!stations.length) return localStorage.removeItem(key);
  const document = { format: 'reis-stations-1', signature: signatureFor(trip), stations };
  importStations(document, trip.stops);
  localStorage.setItem(key, JSON.stringify(document));
}

export function mountRouteMap(root, { trip, profile, escape, time }) {
  const key = routeKey(trip, profile);
  const signature = signatureFor(trip);
  let points = new Map(), selected = Math.min(trip.pos + 1, trip.stops.length - 1);
  let watch = null, watchGeneration = 0, previous, current, status = 'GPS выключен.', zoom = 1, pan = [0, 0], drag, view, disposed = false;
  const next = trip.stops[trip.pos + 1];

  function readPoints() {
    const raw = JSON.parse(localStorage.getItem(key));
    if (!raw || raw.signature !== signature) return new Map();
    const rows = importStations(raw, trip.stops);
    return new Map(rows.map(point => [point.index - 1, point]));
  }

  root.innerHTML = `
    <div class="stack route-map">
      <section class="card">
        <h2>Положение на маршруте</h2>
        <p class="help">Станции показаны по координатам. Линии соединяют соседние станции по прямой. Подложка и железнодорожные пути не загружаются.</p>
        <div class="map-surface"><canvas aria-label="Схема маршрута. Точки доступны в списке станций ниже." role="img"></canvas><p class="map-empty" hidden>Добавьте координаты станции или включите GPS.</p></div>
        <div class="actions gap map-controls">
          <button type="button" data-map="in" aria-label="Приблизить карту">+</button>
          <button type="button" data-map="out" aria-label="Отдалить карту">−</button>
          <button type="button" data-map="fit">Весь маршрут</button>
          <button type="button" data-map="gps" class="soft">Включить GPS</button>
        </div>
        <p class="help">GPS запрашивается у браузера по кнопке. Позиция не сохраняется и не отправляется. При скрытии страницы отслеживание прекращается.</p>
        <p class="map-gps" role="status"></p>
        <dl class="map-metrics">
          <div><dt>Скорость</dt><dd data-metric="speed">—</dd></div>
          <div><dt>Ориентир до следующей станции</dt><dd data-metric="eta">—</dd></div>
          <div><dt>Прибытие по расписанию</dt><dd>${next?.arr ? escape(time(next.arr)) + ' МСК' : '—'}</dd></div>
        </dl>
        <p class="help">Ориентир считается по прямой при текущей скорости. Путь поездом, остановки, задержки и погрешность GPS могут изменить время прибытия.</p>
      </section>
      <section class="card">
        <h2>Станции</h2>
        <p class="help">Проверьте координаты по выбранному источнику. Они хранятся в этом браузере отдельно от рейсов. После изменения расписания проверьте точки заново.</p>
        <div class="map-stations" aria-label="Станции маршрута"></div>
        <form class="form gap" data-map-form="station">
          <div class="form-row">
            <label>Широта<input name="lat" type="number" step="any" min="-90" max="90" inputmode="decimal" required></label>
            <label>Долгота<input name="lon" type="number" step="any" min="-180" max="180" inputmode="decimal" required></label>
          </div>
          <label>Источник координат<input name="source" minlength="3" maxlength="200" required></label>
          <label class="map-check"><input name="verified" type="checkbox" required> Я проверил координаты выбранной станции</label>
          <div class="actions"><button class="primary">Сохранить координаты</button><button type="button" data-map="remove">Убрать координаты станции</button></div>
        </form>
        <details class="gap"><summary>Импорт проверенных координат</summary>
          <p class="help">В JSON укажите <code>format</code> со значением <code>reis-stations-1</code> и массив <code>stations</code>. Для каждой станции нужны <code>index</code> (с 1), <code>name</code> (название из маршрута), числовые <code>lat</code>, <code>lon</code> и строка <code>source</code>. Совпавшие по номеру точки будут заменены.</p>
          <form class="form" data-map-form="import">
            <label>Файл координат<input type="file" name="file" accept=".json,application/json" required></label>
            <label class="map-check"><input name="verified" type="checkbox" required> Я проверил станции и координаты в файле</label>
            <button type="submit" class="soft">Импортировать координаты</button>
          </form>
        </details>
        <p class="map-message" role="status"></p>
      </section>
    </div>`;
  const canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
  const message = root.querySelector('.map-message');
  const form = root.querySelector('form[data-map-form=station]');

  try {
    points = readPoints();
  } catch {
    message.textContent = 'Не удалось прочитать сохранённые координаты.';
  }

  function paint() {
    const { width, height } = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.strokeStyle = '#294044';
    ctx.lineWidth = 1;
    for (let x = 20; x < width; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 16; y < height; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
    const route = [...points.values()];
    const fit = route.length ? route : current ? [current] : [];
    root.querySelector('.map-empty').hidden = Boolean(fit.length);
    if (!fit.length || width <= 0) return;
    const origin = fit[0], scaleX = Math.max(0.05, Math.cos(origin.lat * Math.PI / 180));
    const raw = p => [longitudeDelta(p.lon, origin.lon) * scaleX, origin.lat - p.lat];
    const xy = fit.map(raw);
    const xMin = Math.min(...xy.map(p => p[0])), xMax = Math.max(...xy.map(p => p[0]));
    const yMin = Math.min(...xy.map(p => p[1])), yMax = Math.max(...xy.map(p => p[1]));
    const scale = zoom * Math.min((width - 56) / Math.max(0.025, xMax - xMin), (height - 56) / Math.max(0.025, yMax - yMin));
    const screen = p => {
      const [x, y] = raw(p);
      const [targetX, targetY] = view ? raw(view) : [(xMin + xMax) / 2, (yMin + yMax) / 2];
      return [(x - targetX) * scale + width / 2 + pan[0], (y - targetY) * scale + height / 2 + pan[1]];
    };
    ctx.strokeStyle = '#61e3eb';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    for (const point of route) {
      const adjacent = points.get(point.index);
      if (!adjacent) continue;
      ctx.beginPath(); ctx.moveTo(...screen(point)); ctx.lineTo(...screen(adjacent)); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const [i, point] of points) {
      const [x, y] = screen(point);
      ctx.fillStyle = i === selected ? '#f5cb79' : '#61e3eb';
      ctx.beginPath(); ctx.arc(x, y, i === selected ? 11 : 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#101416'; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
      ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), x, y);
    }
    if (current) {
      const [x, y] = screen(current);
      const radius = Math.max(9, Math.min(42, current.accuracy / 111_195 * scale));
      ctx.fillStyle = '#398bea55'; ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#96cbff'; ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawStations() {
    root.querySelector('.map-stations').innerHTML = trip.stops.map((stop, i) => {
      const point = points.get(i), info = point ? ' · ' + escape(point.source) : ' · координаты не заданы';
      return `<button type="button" class="wide-row" data-map="station" data-station="${i}" aria-pressed="${i === selected}"><span><strong>${i + 1}. ${escape(stop.name)}</strong><small>${i === trip.pos ? 'Текущая' : i === trip.pos + 1 ? 'Следующая' : 'По маршруту'}${info}</small></span></button>`;
    }).join('');
    const point = points.get(selected);
    form.elements.lat.value = point?.lat ?? '';
    form.elements.lon.value = point?.lon ?? '';
    form.elements.source.value = point?.source ?? '';
    form.elements.verified.checked = false;
    form.querySelector('[data-map=remove]').disabled = !point;
    paint();
  }

  function remember(nextPoints) {
    saveRoutePoints(trip, profile, [...nextPoints.values()]);
    points = nextPoints;
    drawStations();
    drawMetrics();
  }

  function drawMetrics() {
    const value = estimate(previous, current, next ? points.get(trip.pos + 1) : null);
    const gps = root.querySelector('.map-gps');
    const text = status + (current ? ' · погрешность ±' + Math.ceil(current.accuracy) + ' м' : '') +
      (current && !value ? ' · для расчёта нужна свежая и более точная позиция' : '');
    if (gps.textContent !== text) gps.textContent = text;
    root.querySelector('[data-metric=speed]').textContent = value?.speed != null
      ? '≈ ' + Math.round(value.speed * 3.6) + ' км/ч' + (value.measured ? ' · GPS' : ' · по точкам') : '—';
    root.querySelector('[data-metric=eta]').textContent = value?.range
      ? '≈ ' + value.range.join('–') + ' мин'
      : value?.gap != null ? '≈ ' + (value.gap / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' км по прямой' : '—';
  }

  function stopGps(text = 'GPS выключен.') {
    watchGeneration++;
    if (watch !== null) navigator.geolocation.clearWatch(watch);
    watch = null;
    previous = current = undefined;
    if (disposed) return;
    status = text;
    root.querySelector('[data-map=gps]').textContent = 'Включить GPS';
    drawMetrics();
    paint();
  }

  function startGps() {
    if (!navigator.geolocation || !window.isSecureContext || document.hidden) {
      return stopGps('GPS недоступен. Откройте видимую страницу по HTTPS.');
    }
    status = 'Ожидаем позицию…';
    root.querySelector('[data-map=gps]').textContent = 'Выключить GPS';
    drawMetrics();
    const generation = ++watchGeneration;
    watch = navigator.geolocation.watchPosition(position => {
      if (watch === null || generation !== watchGeneration || document.hidden) return;
      const { latitude, longitude, accuracy, speed } = position.coords;
      const fix = { lat: latitude, lon: longitude, accuracy, speed, time: position.timestamp };
      if (!validPoint(fix) || !Number.isFinite(accuracy) || accuracy <= 0 || fix.time <= (current?.time ?? 0)) return;
      if (!previous || !current || fix.time - previous.time >= 8_000) previous = current;
      current = fix;
      status = 'GPS включён';
      drawMetrics();
      paint();
    }, error => {
      if (generation !== watchGeneration) return;
      if (error.code === 1) stopGps('Доступ к GPS отклонён.');
      else {
        status = 'GPS ожидает сигнал';
        drawMetrics();
      }
    }, {
      enableHighAccuracy: true, maximumAge: 0, timeout: 15_000
    });
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('[data-map]');
    if (!button) return;
    try {
      const action = button.dataset.map;
      if (action === 'gps') return watch === null ? startGps() : stopGps();
      if (action === 'station') {
        selected = Number(button.dataset.station);
        view = points.get(selected);
        pan = [0, 0];
        drawStations();
        root.querySelector('[data-station="' + selected + '"]')?.focus({ preventScroll: true });
        return;
      }
      if (action === 'remove') {
        const updated = readPoints();
        updated.delete(selected);
        remember(updated);
        message.textContent = 'Координаты станции удалены.';
        return;
      }
      if (action === 'fit') { zoom = 1; pan = [0, 0]; view = null; }
      else zoom = Math.min(12, Math.max(0.5, zoom * (action === 'in' ? 1.4 : 1 / 1.4)));
      paint();
    } catch (error) { message.textContent = error.message; }
  });
  root.addEventListener('submit', async event => {
    event.preventDefault();
    const data = new FormData(event.target);
    if (!data.has('verified')) return;
    const button = event.target.querySelector('button[type=submit]') || event.target.querySelector('button');
    button.disabled = true;
    try {
      let rows;
      if (event.target === form) {
        rows = [checkedStation({
          index: selected + 1, name: trip.stops[selected].name,
          lat: form.elements.lat.valueAsNumber, lon: form.elements.lon.valueAsNumber,
          source: String(data.get('source'))
        }, trip.stops)];
      } else {
        rows = importStations(await readStationFile(data.get('file')), trip.stops);
        if (disposed) return;
        event.target.reset();
      }
      const updated = readPoints();
      for (const point of rows) updated.set(point.index - 1, point);
      remember(updated);
      message.textContent = rows.length === 1 ? 'Координаты станции сохранены на устройстве.' : 'Станций в импорте: ' + rows.length + '.';
    } catch (error) { message.textContent = 'Не удалось сохранить координаты. ' + error.message; }
    finally { button.disabled = false; }
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = { start: [event.clientX - pan[0], event.clientY - pan[1]], id: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    pan = [event.clientX - drag.start[0], event.clientY - drag.start[1]];
    paint();
  });
  canvas.addEventListener('lostpointercapture', () => { drag = null; });
  const visibility = () => { if (document.hidden && watch !== null) stopGps('GPS выключен после скрытия страницы.'); };
  const pagehide = () => stopGps();
  const resize = new ResizeObserver(paint);
  resize.observe(canvas);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', pagehide);
  const timer = setInterval(drawMetrics, 1000);
  drawStations();
  drawMetrics();
  return () => {
    disposed = true;
    stopGps();
    resize.disconnect();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', pagehide);
  };
}
