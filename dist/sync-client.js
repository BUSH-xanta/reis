const LEGACY = 'reis.venezia.local.v1';
const ACTIVE = 'reis.staging.profile';
const LOGOUT = 'reis.staging.pending-logout';
const GUEST = { id: 'guest', login: null };
const empty = () => ({ format: 'reis-1', active: null, trips: [] });
const initial = snapshot => ({ snapshot, generation: 0, base: 0, baseOperation: null, dirty: false, pending: null, conflict: null, recovery: [] });

export async function connectSync({ verify, makeDemo, onChange, onStatus }) {
  const opening = indexedDB.open('reis-staging', 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('profiles');
  const storage = await new Promise((resolve, reject) => {
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('reis-staging') : null;
  let profile = readProfile();
  let activeRun, problem = '', switchInProgress = false;
  let availability = { sync: false, login: false }, statusRun, checkedAt = 0;

  function readProfile() {
    try {
      const value = JSON.parse(localStorage.getItem(ACTIVE));
      if (/^[a-f0-9-]{36}$/.test(value?.id) && typeof value.login === 'string') return value;
    } catch { /* Treat an unreadable profile preference as a guest session. */ }
    return GUEST;
  }

  function store(key, update) {
    return new Promise((resolve, reject) => {
      const tx = storage.transaction('profiles', update ? 'readwrite' : 'readonly');
      const bucket = tx.objectStore('profiles');
      const request = bucket.get(key);
      let result, publish = false;
      tx.oncomplete = () => {
        if (publish) channel?.postMessage(key);
        resolve(result);
      };
      tx.onabort = () => reject(tx.error || new Error('Локальные данные не были изменены.'));
      request.onsuccess = () => {
        try {
          const old = request.result;
          result = update && !old ? undefined : old;
          if (!update) return;
          const next = update(old);
          if (next === old) return;
          bucket.put(next, key);
          result = next;
          publish = true;
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
    });
  }

  async function load(key) {
    const saved = await store(key);
    if (saved) return saved;
    let snapshot = empty();
    if (key === GUEST.id) {
      const raw = localStorage.getItem(LEGACY);
      snapshot = raw === null ? makeDemo() : JSON.parse(raw);
      verify(snapshot);
    }
    return store(key, old => old || initial(snapshot));
  }

  async function show({ profileChanged = false } = {}) {
    const current = profile;
    const state = await load(current.id);
    if (current.id !== profile.id) return;
    onChange(current, state, profileChanged);
    onStatus();
  }

  function summary(state) {
    if (!profile.login && localStorage.getItem(LOGOUT)) return 'Профиль закрыт на устройстве. Серверный выход ожидает сеть.';
    if (!availability.sync) return 'Облачная синхронизация выключена. Записи остаются на устройстве.';
    if (!profile.login) return 'Локальный режим';
    if (state?.conflict) return 'Есть несовпадающие версии';
    if (problem) return problem;
    if (!navigator.onLine) return 'Без сети. Записи на устройстве.';
    if (state?.dirty || state?.pending) return 'Есть записи на устройстве для отправки';
    if (activeRun) return 'Обмен с облаком…';
    return state?.base ? 'Облако · версия ' + state.base : 'Облако · рейсов пока нет';
  }

  async function request(path, { method = 'GET', body, principal = profile.id } = {}) {
    let response;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      response = await fetch('./api/' + path, {
        method, cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        headers: { ...(principal ? { 'X-Reis-Profile': principal } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if (!(response.headers.get('Content-Type') || '').includes('application/json')) {
        throw new Error('Сервер синхронизации недоступен.');
      }
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.message || 'Ошибка синхронизации.'), { status: response.status });
      return result;
    } catch (error) {
      if (error.name === 'AbortError' || error instanceof TypeError) {
        throw new Error('Облако недоступно. Записи остаются на устройстве.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function refresh() {
    if (!navigator.onLine || Date.now() - checkedAt < 15_000) return availability;
    if (statusRun) return statusRun;
    statusRun = request('cloud/status', { principal: '' }).then(result => {
      availability = { sync: result.sync === true, login: result.login === true };
    }).catch(() => {
      availability = { sync: false, login: false };
    }).then(() => {
      checkedAt = Date.now();
      statusRun = null;
      onStatus();
      return availability;
    });
    return statusRun;
  }

  async function requireCloud() {
    if (!(await refresh()).sync) throw new Error('Облачная синхронизация выключена.');
  }

  async function exchange(key) {
    for (let step = 0; step < 3 && profile.id === key; step++) {
      const state = await store(key, old => {
        if (old.pending || !old.dirty) return old;
        return { ...old, pendingGeneration: old.generation, pending: {
          operation: crypto.randomUUID(), base: old.base, baseOperation: old.baseOperation, branch: Boolean(old.conflict), document: old.snapshot
        } };
      });
      if (state.pending) {
        const pending = state.pending;
        const result = await request('versions', { method: 'POST', body: pending, principal: key });
        await store(key, old => {
          if (old.pending?.operation !== pending.operation) return old;
          return {
            ...old, pending: null,
            dirty: old.generation !== old.pendingGeneration,
            pendingGeneration: undefined,
            base: result.conflict ? old.base : result.version,
            baseOperation: result.conflict ? old.baseOperation : result.operation,
            conflict: result.conflict ? result.version : null
          };
        });
        continue;
      }
      if (state.conflict) return;
      const anchoredHead = state.base ? 'head?base=' + state.base + '&operation=' + state.baseOperation : 'head';
      const head = await request(anchoredHead, { principal: key });
      verify(head.document);
      await store(key, old => {
        if (old.dirty || old.pending || old.conflict || old.base !== state.base || old.baseOperation !== state.baseOperation) return old;
        if (head.version < old.base || (head.version === old.base && head.operation !== old.baseOperation)) {
          throw new Error('Облачная база старее местной. Скачайте местную копию перед восстановлением.');
        }
        if (head.version === old.base) return old;
        return { ...old, snapshot: head.document, base: head.version, baseOperation: head.operation, generation: old.generation + 1 };
      });
      return;
    }
  }

  async function sync() {
    if (!navigator.onLine || switchInProgress) return;
    await refresh();
    if (switchInProgress) return;
    if (!profile.login) {
      const queued = localStorage.getItem(LOGOUT);
      if (queued) {
        try {
          await request('logout', { method: 'POST', principal: queued });
        } catch (error) {
          if (error.status !== 409) throw error;
        }
        if (localStorage.getItem(LOGOUT) === queued) localStorage.removeItem(LOGOUT);
        onStatus();
      }
      return;
    }
    if (!availability.sync) return;
    if (activeRun) return activeRun;
    const key = profile.id;
    problem = '';
    activeRun = (async () => {
      try {
        await exchange(key);
      } catch (error) {
        if (profile.id === key) problem = error.message;
        throw error;
      } finally {
        activeRun = null;
        await show();
        onStatus();
      }
    })();
    onStatus();
    return activeRun;
  }

  async function switchProfile(next, publish = true) {
    if (publish) {
      if (next.login) localStorage.setItem(ACTIVE, JSON.stringify(next));
      else localStorage.removeItem(ACTIVE);
    }
    profile = next;
    problem = '';
    await show({ profileChanged: true });
  }

  channel?.addEventListener('message', event => {
    if (event.data === profile.id) show().catch(onStatus);
  });
  window.addEventListener('storage', event => {
    if (event.key === ACTIVE || event.key === null) {
      const next = readProfile();
      if (next.id !== profile.id) switchProfile(next, false).then(() => sync()).catch(() => {});
    }
  });
  const background = () => sync().catch(() => {});
  window.addEventListener('online', () => { checkedAt = 0; background(); });
  window.addEventListener('offline', () => onStatus());
  setInterval(background, 30_000);

  return {
    summary,
    current: () => profile,
    availability: () => availability,
    refresh,
    async start() {
      await show({ profileChanged: true });
      background();
    },
    sync,
    async save(snapshot, expected, { recover = false } = {}) {
      const key = expected.profile;
      if (profile.id !== key || readProfile().id !== key || switchInProgress) throw new Error('Профиль сменился. Повторите действие.');
      if (recover) verify(snapshot);
      await store(key, old => {
        if (old.generation !== expected.generation) throw new Error('Рейсы изменились. Проверьте текущие данные перед повтором.');
        return {
          ...old, snapshot, generation: old.generation + 1, dirty: key !== GUEST.id,
          recovery: recover ? [...old.recovery, old.snapshot] : old.recovery
        };
      });
      await show();
      background();
    },
    async login(login, password) {
      if (!(await refresh()).login) throw new Error('Вход в сетевой профиль выключен.');
      if (switchInProgress) return;
      switchInProgress = true;
      try {
        if (activeRun) await activeRun.catch(() => {});
        const next = await request('login', { method: 'POST', body: { login, password } });
        localStorage.removeItem(LOGOUT);
        await switchProfile(next);
      } finally {
        switchInProgress = false;
      }
      background();
    },
    async logout() {
      if (switchInProgress) return;
      switchInProgress = true;
      try {
        if (activeRun) await activeRun.catch(() => {});
        const key = profile.id;
        localStorage.setItem(LOGOUT, key);
        await switchProfile(GUEST);
        if (navigator.onLine) {
          try {
            await request('logout', { method: 'POST', principal: key });
            if (localStorage.getItem(LOGOUT) === key) localStorage.removeItem(LOGOUT);
          } catch (error) {
            if (error.status === 409 && localStorage.getItem(LOGOUT) === key) localStorage.removeItem(LOGOUT);
          }
        }
      } finally {
        switchInProgress = false;
      }
    },
    async importGuest(expected) {
      await requireCloud();
      if (!profile.login) throw new Error('Войдите в личный профиль.');
      const guest = await load(GUEST.id);
      if (!guest.snapshot.trips.length) throw new Error('Локальных рейсов для переноса нет.');
      await sync();
      const state = await load(expected.profile);
      if (state.base || state.dirty || state.conflict || state.snapshot.trips.length) {
        throw new Error('В профиле уже есть записи. Перенос в существующий набор выполняется через проверенную резервную копию.');
      }
      await this.save(guest.snapshot, expected);
    },
    async list(before) {
      await requireCloud();
      const key = profile.id;
      const head = await request('head', { principal: key });
      const entries = await request('versions' + (before ? '?before=' + before : ''), { principal: key });
      if (profile.id !== key) throw new Error('Профиль сменился.');
      return { head: head.version, headOperation: head.operation, entries };
    },
    async version(version) {
      await requireCloud();
      const key = profile.id;
      const result = await request('versions/' + version, { principal: key });
      if (profile.id !== key) throw new Error('Профиль сменился.');
      verify(result.document);
      return result;
    },
    async choose(snapshot, head, baseOperation, expected) {
      await requireCloud();
      verify(snapshot);
      const key = expected.profile;
      if (!profile.login || profile.id !== key || readProfile().id !== key) throw new Error('Профиль сменился.');
      await sync();
      await store(key, old => {
        if (old.generation !== expected.generation || old.pending || old.dirty) {
          throw new Error('Есть несохранённые в облаке записи. Синхронизируйте их и откройте нужную версию снова.');
        }
        const generation = old.generation + 1;
        return {
          ...old, snapshot, generation, base: head, baseOperation, dirty: true, conflict: null, recovery: [...old.recovery, old.snapshot],
          pendingGeneration: generation,
          pending: { operation: crypto.randomUUID(), base: head, baseOperation, branch: false, document: snapshot }
        };
      });
      await show();
      await sync();
    }
  };
}
