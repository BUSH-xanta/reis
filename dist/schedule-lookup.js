const source = 'https://rasp.yandex.ru/';
const node = (name, text) => {
  const element = document.createElement(name);
  if (text) element.textContent = text;
  return element;
};

export function scheduleForm() {
  return `<form id="scheduleLookup" class="form schedule-lookup">
    <h3>Загрузить остановки</h3>
    <p class="help">Укажите дату отправления с выбранной станции по её местному времени.</p>
    <div class="form-row">
      <label>Номер поезда<input name="train" maxlength="12" placeholder="Например, 027А" required></label>
      <label>Дата отправления<input name="date" type="date" required></label>
    </div>
    <label>Станция отправления<input name="from" maxlength="240" placeholder="Ссылка на станцию или код s…" required></label>
    <p class="help"><a href="${source}" target="_blank" rel="noopener noreferrer">Найти станцию в Яндекс Расписаниях ↗</a></p>
    <label data-destination hidden>Станция назначения<input name="to" maxlength="240" placeholder="Ссылка на станцию или код s…" disabled></label>
    <button type="submit" class="primary" disabled>Найти рейс</button>
    <p role="status" class="help" data-schedule-status>Проверяем подключение источника…</p>
    <div class="stack" data-schedule-result></div>
    <p class="help" data-attribution hidden><a href="${source}" target="_blank" rel="noopener noreferrer">Данные предоставлены сервисом Яндекс.Расписания</a></p>
  </form>`;
}

export function mountSchedule(form, { train = '', date, profile, onUnavailable = () => {} }) {
  const dialog = form.closest('dialog');
  const status = form.querySelector('[data-schedule-status]');
  const output = form.querySelector('[data-schedule-result]');
  const attribution = form.querySelector('[data-attribution]');
  const destination = form.querySelector('[data-destination]');
  const submit = form.querySelector('button[type=submit]');
  form.elements.train.value = train;
  form.elements.date.value = date;
  const connection = new AbortController();
  let confirmed = false;
  let active;
  const available = () => form.isConnected && dialog.open;
  const readQuery = () => Object.fromEntries(['train', 'date', 'from', 'to'].map(field => [field, form.elements[field].value.trim()]));

  function clear() {
    active?.abort();
    active = null;
    output.replaceChildren();
    attribution.hidden = true;
    submit.disabled = !confirmed;
  }

  function showDestination() {
    destination.hidden = false;
    form.elements.to.disabled = false;
  }

  async function check() {
    const timeout = setTimeout(() => connection.abort(), 5000);
    try {
      const response = await fetch('./api/schedule/status', {
        cache: 'no-store', signal: connection.signal
      });
      const disabled = !response.ok || !(await response.json()).enabled;
      if (!available()) return;
      if (disabled) {
        status.textContent = 'Источник не подключён.';
        onUnavailable();
      }
      else if (profile === 'guest') status.textContent = 'Войдите в облачный профиль, чтобы искать рейсы.';
      else {
        confirmed = true;
        status.textContent = 'Поиск по расписанию доступен.';
        submit.disabled = false;
      }
    } catch {
      if (available()) {
        status.textContent = navigator.onLine
          ? 'Источник не подключён.' : 'Для поиска расписания нужна сеть.';
        onUnavailable();
      }
    } finally { clearTimeout(timeout); }
  }

  function show(result, query) {
    if (result.kind === 'empty') {
      status.textContent = 'Подходящих рейсов на эту дату нет. Проверьте номер и станцию.';
      return;
    }
    if (result.kind === 'narrow') {
      showDestination();
      status.textContent = 'Выдача по станции неполная. Укажите станцию назначения.';
      return;
    }
    if (result.kind === 'candidates') {
      attribution.hidden = false;
      showDestination();
      status.textContent = 'Найдено несколько рейсов. Выберите направление или уточните станцию назначения.';
      for (const candidate of result.candidates) {
        const button = node('button', [candidate.number, candidate.direction, candidate.departure.label,
          candidate.uncertain ? 'время приблизительное' : ''].filter(Boolean).join(' · '));
        button.type = 'button';
        button.addEventListener('click', () => lookup(query, candidate.id));
        output.append(button);
      }
      return;
    }
    if (result.kind !== 'route') throw new Error('Не удалось прочитать ответ источника.');
    attribution.hidden = false;
    status.textContent = 'Все станции следования · ' + result.stops.length;
    output.append(node('h4', result.number + ' · ' + result.direction));
    output.append(node('p', 'Время указано по Москве, если источник передал часовой пояс. Просмотр временный. Остановки не добавляются в сохранённый рейс.'));
    if (result.uncertain) output.append(node('p', 'Источник пометил время как приблизительное.'));
    const stops = node('ol');
    stops.className = 'schedule-stops';
    for (const stop of result.stops) {
      const item = node('li');
      item.append(node('strong', stop.name), node('small',
        'Прибытие ' + stop.arrival.label + ' · Отправление ' + stop.departure.label));
      stops.append(item);
    }
    output.append(stops);
  }

  async function lookup(query, selection) {
    clear();
    const request = new AbortController();
    const timeout = setTimeout(() => request.abort(), 65_000);
    active = request;
    submit.disabled = true;
    status.textContent = 'Загружаем расписание…';
    try {
      const response = await fetch('./api/schedule/lookup', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Reis-Profile': profile },
        body: JSON.stringify({ ...query, selection }), signal: request.signal
      });
      const result = await response.json();
      if (active !== request || !available()) return;
      if (!response.ok) {
        if (response.status === 409) showDestination();
        status.textContent = result.message;
        return;
      }
      show(result, query);
    } catch {
      if (active === request && available()) status.textContent = 'Расписание недоступно. Проверьте сеть и повторите поиск.';
    } finally {
      clearTimeout(timeout);
      if (active === request && available()) {
        active = null;
        submit.disabled = !confirmed;
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (confirmed) lookup(readQuery());
  });
  form.addEventListener('input', event => {
    clear();
    if (['train', 'date', 'from'].includes(event.target.name)) {
      form.elements.to.value = '';
      form.elements.to.disabled = true;
      destination.hidden = true;
    }
    if (confirmed) status.textContent = 'Запустите поиск для новых параметров.';
  });
  dialog.addEventListener('close', () => {
    connection.abort();
    clear();
    form.reset();
  }, { once: true });
  check();
}
