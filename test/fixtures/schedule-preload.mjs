import { makeFixture } from './schedule.mjs';

// Only the child launched by the browser test preloads this transport.
globalThis.fetch = makeFixture([], process.env.REIS_YANDEX_SCHEDULE_KEY);
