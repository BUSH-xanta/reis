const radians = degrees => degrees * Math.PI / 180;
const RADIUS = 6_371_008.8;
export const MAX_AGE = 20_000;
export const MAX_ERROR = 100;

export const longitudeDelta = (longitude, origin) => ((longitude - origin + 540) % 360) - 180;
export const validPoint = ({ lat, lon } = {}) => Number.isFinite(lat) && Number.isFinite(lon) &&
  Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

export function distance(a, b) {
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(longitudeDelta(b.lon, a.lon));
  const terms = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIUS * Math.asin(Math.sqrt(Math.min(1, terms)));
}

export function checkedStation(row, stops) {
  const stop = stops[row?.index - 1];
  if (!Number.isInteger(row?.index) || !stop || row.name !== stop.name || !validPoint(row) ||
      typeof row.source !== 'string' || row.source.trim().length < 3 || row.source.length > 200) {
    throw new Error('Проверьте номер, точное название, координаты и источник станции.');
  }
  return { index: row.index, name: stop.name, lat: row.lat, lon: row.lon, source: row.source.trim() };
}

export function importStations(document, stops) {
  if (document?.format !== 'reis-stations-1' || !Array.isArray(document.stations) ||
      !document.stations.length || document.stations.length > stops.length) {
    throw new Error('Нужен JSON формата reis-stations-1 с проверенными станциями текущего маршрута.');
  }
  const seen = new Set();
  return document.stations.map(row => {
    const station = checkedStation(row, stops);
    if (seen.has(station.index)) throw new Error('Один и тот же номер станции встречается несколько раз.');
    seen.add(station.index);
    return station;
  });
}

export function importedRoute(document) {
  const rows = document?.stations;
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 100) {
    throw new Error('В файле нового маршрута нужны от 2 до 100 станций.');
  }
  const ordered = [...rows].sort((a, b) => a?.index - b?.index);
  if (ordered.some((row, i) => row?.index !== i + 1 ||
      typeof row.name !== 'string' || row.name !== row.name.trim() || !row.name || row.name.length > 80)) {
    throw new Error('Укажите названия станций и номера по порядку, без пропусков и повторов.');
  }
  const stops = ordered.map(({ name }) => ({ name, arr: null, dep: null }));
  return { stops, points: importStations(document, stops) };
}

export async function readStationFile(file) {
  if (!file?.size || file.size > 200_000) throw new Error('Выберите JSON-файл до 200 КБ.');
  return JSON.parse(await file.text());
}

export function estimate(previous, current, next, now = Date.now()) {
  if (!current || !validPoint(current) || !Number.isFinite(current.accuracy) ||
      current.accuracy <= 0 || current.accuracy > MAX_ERROR || !Number.isFinite(current.time) ||
      current.time > now + 1000 || now - current.time > MAX_AGE) return null;
  let measured = Number.isFinite(current.speed) && current.speed >= 0 && current.speed <= 120;
  let speed = measured ? current.speed : null;
  let speedError = measured ? Math.max(1.5, speed * 0.2) : null;
  let approaches = false;
  const gap = next ? distance(current, next) : null;
  const seconds = previous ? (current.time - previous.time) / 1000 : 0;
  if (seconds >= 3 && seconds <= 30 && validPoint(previous) &&
      Number.isFinite(previous.accuracy) && previous.accuracy > 0 && previous.accuracy <= MAX_ERROR) {
    const displacement = distance(previous, current);
    const uncertainty = previous.accuracy + current.accuracy;
    if (displacement > uncertainty && displacement / seconds <= 120) {
      if (!measured) {
        speed = displacement / seconds;
        speedError = Math.max(speed * 0.2, uncertainty / seconds);
      }
      approaches = Boolean(next) && distance(previous, next) - gap > Math.max(10, uncertainty / 2);
    }
  }
  const result = { speed, measured, gap, range: null };
  if (approaches && speed !== null && speed > 1.4 && speed - speedError > 1 &&
      gap > Math.max(150, current.accuracy * 2)) {
    const low = Math.max(1, Math.floor((gap - current.accuracy) / (speed + speedError) / 60));
    const high = Math.ceil((gap + current.accuracy) / (speed - speedError) / 60);
    if (high <= 180) result.range = [low, Math.max(low + 1, high)];
  }
  return result;
}
