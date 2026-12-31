"""Browser acceptance check. Run from the project root with Python Playwright."""

import json
import os
import socket
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


PASSWORD = "Synthetic browser pass 078"


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def body(page):
    return page.locator("main")


def login(page, name):
    button(page, "Облачный профиль").first.click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_label("Логин").fill(name)
    dialog.get_by_label("Пароль").fill(PASSWORD)
    dialog.get_by_role("button", name="Войти", exact=True).click()
    expect(dialog.get_by_text(name, exact=True)).to_be_visible()
    button(page, "Закрыть").click()


def api(page, resource):
    return page.evaluate(
        """async resource => {
          const user = JSON.parse(localStorage.getItem('reis.staging.profile'));
          const response = await fetch('/api/' + resource, { headers: { 'X-Reis-Profile': user.id } });
          return { status: response.status, data: await response.json() };
        }""",
        resource,
    )


def sync_now(page, label):
    button(page, "Облачный профиль").first.click()
    button(page, "Синхронизировать").click()
    expect(page.locator("#syncStatus")).to_contain_text(label)
    button(page, "Закрыть").click()


def route_change(page, label):
    button(page, "Все станции").click()
    button(page, "Изменить маршрут").click()
    page.get_by_text("Ручной ввод и импорт файла", exact=True).click()
    page.get_by_role("dialog").get_by_label("Название", exact=True).first.fill(label)
    button(page, "Сохранить маршрут").click()
    expect(page.get_by_role("dialog")).to_have_count(0)
    expect(body(page).get_by_text(label, exact=False).first).to_be_visible()


def create_trip(page, train="QA-91"):
    dialog = page.get_by_role("dialog")
    if not dialog.is_visible():
        button(page, "Создать свой рейс").click()
    dialog.locator('form[data-form="trip"]').get_by_label("Номер поезда").fill(train)
    dialog.get_by_label("Номер вагона").fill("91")
    dialog.get_by_label("Название", exact=True).nth(0).fill("Тестовая первая")
    dialog.get_by_label("Название", exact=True).nth(1).fill("Тестовая вторая")
    button(page, "Открыть рейс").click()
    expect(dialog).to_have_count(0)
    expect(body(page).get_by_text(f"Поезд {train} ·", exact=False)).to_be_visible()


def assert_width(page):
    sizes = page.evaluate("({ width: innerWidth, scroll: document.documentElement.scrollWidth })")
    assert sizes["scroll"] <= sizes["width"], sizes


def check_first_start(p, origin):
    options = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    chromium = os.environ.get("REIS_CHROMIUM")
    if chromium:
        options["executable_path"] = chromium
    with p.chromium.launch(**options) as browser:
        phone = browser.new_context(**p.devices["iPhone 13"])
        page = phone.new_page()
        page.goto(origin)
        manual = page.locator('form[data-form="trip"]')
        expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
        expect(manual.get_by_label("Номер поезда")).to_be_in_viewport()
        expect(page.locator('[data-act="demo-trip"]')).to_have_count(0)
        expect(body(page).get_by_text("Демо-рейс", exact=True)).to_have_count(0)
        assert page.get_by_role("dialog").evaluate("(node) => node.scrollWidth <= node.clientWidth + 1")
        page.reload()
        expect(manual.get_by_label("Номер поезда")).to_be_visible()
        expect(manual.get_by_label("Название", exact=True).first).to_have_value("")
        expect(manual.get_by_label("Название", exact=True).last).to_have_value("")
        create_trip(page)
        expect(button(page, "Создать свой рейс")).to_have_count(0)
        expect(page.locator("#network")).to_contain_text("Готов к офлайн")
        page.reload()
        expect(body(page).get_by_text("Тестовая первая", exact=False).first).to_be_visible()
        phone.set_offline(True)
        page.close()
        reopened = phone.new_page()
        reopened.goto(origin)
        expect(body(reopened).get_by_text("Тестовая первая", exact=False).first).to_be_visible()
        expect(reopened.get_by_role("dialog")).to_have_count(0)
        expect(button(reopened, "Создать свой рейс")).to_have_count(0)
        assert_width(reopened)
        phone.close()

        legacy = browser.new_context(**p.devices["iPhone 13"])
        old_demo = subprocess.check_output(["node", "--input-type=module", "-e", """
            import { sample } from './dist/core.js';
            import { makeDemoCommerce } from './dist/commerce.js';
            import { parseCatalog } from './dist/catalog-format.js';
            import { readFileSync } from 'node:fs';
            console.log(JSON.stringify(sample(makeDemoCommerce, parseCatalog(JSON.parse(readFileSync('dist/catalog.json'))))));
        """], text=True)
        legacy.add_init_script("localStorage.setItem('reis.venezia.local.v1', " + json.dumps(old_demo) + ");")
        page = legacy.new_page()
        page.goto(origin)
        expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
        expect(body(page).get_by_text("Демо-рейс", exact=True)).to_have_count(0)
        create_trip(page)
        page.goto(origin + "/#more")
        expect(body(page).get_by_text("Закрытые рейсы", exact=True)).to_be_visible()
        expect(body(page).get_by_text("Демо", exact=False).first).to_be_visible()
        legacy.close()
    print("PASS first start: direct form, no demo action, legacy demo archived, mobile, real trip survives reload and offline new tab")


def check_browser(p, origin):
    options = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    if os.environ.get("REIS_CHROMIUM"):
        options["executable_path"] = os.environ["REIS_CHROMIUM"]
    browser = p.chromium.launch(**options)
    a = browser.new_context(viewport={"width": 1366, "height": 900})
    phone = browser.new_context(
        **p.devices["iPhone 13"],
        geolocation={"latitude": 59.9, "longitude": 30.3, "accuracy": 8},
        permissions=["geolocation"],
    )
    b = browser.new_context()
    errors = []
    outbound = []
    requests = []
    pages = [a.new_page(), phone.new_page(), b.new_page()]
    for page in pages:
        page.set_default_timeout(8_000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append(request))
        page.on("request", lambda request: outbound.append(request.url) if not request.url.startswith(origin) else None)
        page.goto(origin)
        expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
        button(page, "Закрыть").click()
        expect(page.locator("#network")).to_contain_text("Готов к офлайн")
    desktop, mobile, other = pages
    assert_width(desktop)
    assert_width(mobile)

    login(desktop, "browser-alfa")
    desktop.get_by_role("button", name="Создать свой рейс").wait_for()
    create_trip(desktop)
    sync_now(desktop, "версия 1")

    login(mobile, "browser-alfa")
    expect(body(mobile).get_by_text("Тестовая первая", exact=False).first).to_be_visible()
    assert_width(mobile)
    login(other, "browser-beta")
    expect(button(other, "Создать свой рейс")).to_be_visible()
    assert api(other, "head")["data"]["version"] == 0
    assert api(other, "versions/1")["status"] == 404
    create_trip(other)
    sync_now(other, "версия 1")
    b.set_offline(True)
    other.locator('#sideNav a[href="#goods"]').click()
    button(other, "Приёмка").click()
    button(other, "Принять").first.click()
    other.get_by_role("dialog").get_by_label("Количество, шт.").fill("3")
    button(other, "Принять товар").click()
    expect(other.locator(".cm-notice")).to_contain_text("Готово: приёмка")
    button(other, "Продажа").click()
    other.locator('.cm-list button[data-cm="plus"]:enabled').first.click()
    other.locator(".cm-basketbar button").click()
    button(other, "Записать продажу").click()
    expect(other.locator(".cm-notice")).to_contain_text("Готово: продажа")
    other.reload()
    button(other, "Журнал").click()
    expect(other.locator(".cm-log")).to_contain_text("Продажа")
    expect(other.locator(".cm-log")).to_contain_text("Приёмка")
    b.set_offline(False)
    sync_now(other, "версия 2")
    beta_ops = api(other, "head")["data"]["document"]["trips"][0]["commerce"]["ops"]
    assert [op["type"] for op in beta_ops] == ["receipt", "sale"]
    assert api(desktop, "head")["data"]["document"]["trips"][0]["commerce"] == {}

    a.set_offline(True)
    phone.set_offline(True)
    expect(desktop.locator("#network")).to_contain_text("Без сети")
    expect(mobile.locator("#network")).to_contain_text("Без сети")
    route_change(desktop, "Правка с компьютера")
    route_change(mobile, "Правка с телефона")
    mobile.reload()
    expect(body(mobile).get_by_text("Правка с телефона", exact=False).first).to_be_visible()
    assert_width(mobile)

    a.set_offline(False)
    sync_now(desktop, "версия 2")
    phone.set_offline(False)
    sync_now(mobile, "несовпадающие версии")
    versions = api(mobile, "versions")["data"]
    assert [(row["version"], row["conflict"]) for row in versions] == [(3, True), (2, False), (1, False)]
    assert api(mobile, "versions/2")["data"]["document"]["trips"][0]["stops"][0]["name"] == "Правка с компьютера"
    assert api(mobile, "versions/3")["data"]["document"]["trips"][0]["stops"][0]["name"] == "Правка с телефона"
    button(mobile, "Облачный профиль").first.click()
    button(mobile, "Облачные версии").click()
    version = mobile.get_by_role("dialog").locator(".wide-row").filter(has_text="Версия 3")
    version.get_by_role("button", name="Открыть", exact=True).click()
    expect(mobile.get_by_role("dialog").get_by_text("Правка с телефона", exact=False).first).to_be_visible()
    button(mobile, "Сделать текущей").click()
    expect(mobile.locator("#syncStatus")).to_contain_text("версия 4")
    button(mobile, "Закрыть").click()
    sync_now(desktop, "версия 4")
    expect(body(desktop).get_by_text("Правка с телефона", exact=False).first).to_be_visible()

    button(mobile, "Карта").click()
    expect(body(mobile).get_by_role("heading", name="Карта маршрута")).to_be_visible()
    map_key_count = """Object.keys(localStorage).filter(key => key.startsWith('reis.map.v1.')).length"""
    assert mobile.evaluate(map_key_count) == 0
    assert_width(mobile)
    mobile.locator('[data-map="station"][data-station="0"]').click()
    mobile.get_by_label("Широта", exact=True).fill("59.9")
    mobile.get_by_label("Долгота", exact=True).fill("30.3")
    mobile.get_by_label("Источник координат").fill("Синтетическая карта")
    mobile.get_by_label("Я проверил координаты выбранной станции").check()
    button(mobile, "Сохранить координаты").click()
    expect(mobile.locator(".map-message")).to_contain_text("сохранены")
    mobile.get_by_text("Импорт проверенных координат", exact=True).click()
    imported = {"format": "reis-stations-1", "stations": [
        {"index": 2, "name": "Тестовая вторая", "lat": 59.9, "lon": 30.36, "source": "QA fixture"}
    ]}
    mobile.locator('input[name="file"]').set_input_files({
        "name": "qa.json", "mimeType": "application/json", "buffer": json.dumps(imported).encode()
    })
    mobile.get_by_label("Я проверил станции и координаты в файле").check()
    button(mobile, "Импортировать координаты").click()
    expect(mobile.locator(".map-stations")).to_contain_text("QA fixture")
    count = len(requests)
    button(mobile, "Включить GPS").click()
    expect(mobile.locator(".map-gps")).to_contain_text("погрешность ±8")
    mobile.wait_for_timeout(3300)
    phone.set_geolocation({"latitude": 59.9, "longitude": 30.302, "accuracy": 8})
    expect(mobile.locator('[data-metric="speed"]')).to_contain_text("км/ч")
    expect(mobile.locator('[data-metric="eta"]')).to_contain_text("мин")
    assert not any(req.method == "POST" for req in requests[count:]), "GPS produced a POST request"
    button(mobile, "Выключить GPS").click()
    expect(mobile.locator(".map-gps")).to_have_text("GPS выключен.")
    button(mobile, "Приблизить карту").click()
    button(mobile, "Весь маршрут").click()
    assert_width(mobile)
    assert not outbound, outbound
    screenshots = os.environ.get("REIS_QA_SCREENSHOT_DIR")
    if screenshots:
        mobile.screenshot(path=str(Path(screenshots) / "map-mobile.png"), full_page=True)
        desktop.screenshot(path=str(Path(screenshots) / "home-desktop.png"), full_page=True)

    phone.set_offline(True)
    mobile.reload()
    expect(mobile.locator(".map-stations")).to_contain_text("QA fixture")
    expect(mobile.locator(".map-gps")).to_have_text("GPS выключен.")
    button(mobile, "Облачный профиль").first.click()
    button(mobile, "Выйти из профиля").click()
    expect(mobile.locator("#syncStatus")).to_contain_text("Серверный выход ожидает сеть")
    expect(mobile.locator("#profile")).to_have_text("ПВ")
    phone.set_offline(False)
    expect(mobile.locator("#syncStatus")).to_have_text("Локальный режим")
    assert mobile.evaluate("async () => (await fetch('/api/head')).status") == 401
    assert not errors, errors
    print("PASS Chromium: password login, two isolated profiles, two offline clients, durable conflict and selection")
    print("PASS browser: offline goods receipt and sale survived reload and synced in the separate profile")
    print("PASS mobile 390px: no horizontal overflow, offline PWA reload, map editing/import, GPS speed and ETA, deferred logout")
    browser.close()


def check_offline_backups(p, origin):
    options = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    if os.environ.get("REIS_CHROMIUM"):
        options["executable_path"] = os.environ["REIS_CHROMIUM"]

    def upload(page, contents):
        page.locator("#backupFile").set_input_files({
            "name": "reis-qa.json", "mimeType": "application/json", "buffer": contents
        })

    def download(page, label="Скачать копию"):
        with page.expect_download() as event:
            button(page, label).click()
        return json.loads(event.value.path().read_text())

    def check_archive(page):
        page.locator('[data-act="archive"]').filter(has_text="QA-ARCHIVE").click()
        expect(body(page).get_by_role("heading", name="Архив рейса")).to_be_visible()
        page.locator("summary").filter(has_text="Журнал ·").click()
        expect(body(page).get_by_text("Рейс закрыт", exact=False)).to_be_visible()
        expect(body(page).get_by_text("Прибытие · Тестовая вторая", exact=False)).to_be_visible()
        expect(button(page, "Закрыть рейс")).to_have_count(0)
        button(page, "Назад").click()

    with p.chromium.launch(**options) as browser:
        phone = browser.new_context(**p.devices["iPhone 13"], accept_downloads=True)
        # Exercise the IndexedDB write guard even when a tab misses the cross-tab notification.
        phone.add_init_script("window.BroadcastChannel = undefined")
        page = phone.new_page()
        page.goto(origin)
        expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
        create_trip(page, "QA-ARCHIVE")
        expect(page.locator("#network")).to_contain_text("Готов к офлайн")
        phone.set_offline(True)

        button(page, "Следующая станция").click()
        expect(button(page, "Конечная станция")).to_be_visible()
        page.goto(origin + "/#more")
        page.locator('[data-act="close-trip"]').click()
        page.get_by_role("dialog").get_by_role("button", name="Закрыть рейс", exact=True).click()
        check_archive(page)
        page.goto(origin + "/#home")
        expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
        create_trip(page, "QA-ACTIVE")
        page.goto(origin + "/#more")
        full = download(page)
        archived_only = {"format": "reis-1", "active": None,
                         "trips": [t for t in full["trips"] if t["closed"]]}
        assert len(full["trips"]) == 2 and len(archived_only["trips"]) == 1

        page.reload()
        check_archive(page)
        button(page, "Восстановить из файла").click()
        upload(page, b"{")
        expect(page.get_by_role("alert")).to_contain_text("прочитать как JSON")
        repeated = {**full, "trips": [*full["trips"], full["trips"][0]]}
        upload(page, json.dumps(repeated).encode())
        expect(page.get_by_role("alert")).to_contain_text("Повтор")
        expect(button(page, "Заменить из копии")).to_have_count(0)
        upload(page, json.dumps(full, sort_keys=True).encode())
        expect(page.get_by_role("heading", name="Данные совпадают")).to_be_visible()
        expect(button(page, "Заменить из копии")).to_have_count(0)
        button(page, "Готово").click()
        expect(page.locator('[data-act="restore-local-list"]')).to_have_count(0)
        assert download(page) == full

        button(page, "Восстановить из файла").click()
        upload(page, json.dumps(archived_only).encode())
        expect(page.get_by_role("dialog")).to_contain_text("Из них закрытых: 1")
        expect(page.get_by_role("dialog")).to_contain_text("Активный рейс в копии: Нет")
        assert_width(page)
        button(page, "Отмена").click()
        assert download(page) == full

        button(page, "Восстановить из файла").click()
        upload(page, json.dumps(archived_only).encode())
        other = phone.new_page()
        other.goto(origin)
        button(other, "Следующая станция").click()
        expect(button(other, "Конечная станция")).to_be_visible()
        other.close()
        button(page, "Заменить из копии").click()
        expect(page.get_by_role("alert")).to_contain_text("Рейсы изменились")
        button(page, "Закрыть").click()
        page.reload()
        latest = download(page)
        assert latest["trips"][-1]["events"][-1]["label"] == "Прибытие · Тестовая вторая"
        expect(page.locator('[data-act="restore-local-list"]')).to_have_count(0)

        button(page, "Восстановить из файла").click()
        upload(page, json.dumps(archived_only).encode())
        button(page, "Заменить из копии").click()
        expect(button(page, "Копии на устройстве · 1")).to_be_visible()
        page.close()
        page = phone.new_page()
        page.goto(origin + "/#more")
        check_archive(page)
        assert download(page) == archived_only
        button(page, "Копии на устройстве · 1").click()
        assert download(page, "Скачать копию 1") == latest
        button(page, "Открыть копию 1").click()
        expect(page.get_by_role("dialog")).to_contain_text("Активный рейс в копии: Поезд QA-ACTIVE")
        button(page, "Заменить из копии").click()
        expect(page.locator(".stop.now")).to_contain_text("Тестовая вторая")
        page.goto(origin + "/#more")
        assert download(page) == latest
        check_archive(page)
        expect(button(page, "Копии на устройстве · 2")).to_be_visible()
        assert_width(page)

    print("PASS mobile offline backup: invalid/duplicate files, stale restore, archived log, reload, new tab and local rollback")


def check_migration(p, origin):
    options = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    if os.environ.get("REIS_CHROMIUM"):
        options["executable_path"] = os.environ["REIS_CHROMIUM"]
    browser = p.chromium.launch(**options)
    context = browser.new_context(accept_downloads=True)
    context.add_init_script("""if (!localStorage.getItem('reis.venezia.local.v1')) {
      const t = {id:'migrated-fake-trip',train:'LEGACY-QA',car:'91',date:'2026-12-27',
        shift:'Тест',seats:54,stops:[{name:'Станция из старого формата',arr:null,dep:null},
        {name:'Конец',arr:null,dep:null}],pos:0,closed:false,demo:false,
        journeys:[],moves:[],events:[],commerce:{},created:1800000000000};
      localStorage.setItem('reis.venezia.local.v1', JSON.stringify({format:'reis-1',active:t.id,trips:[t]}));
    }""")
    page = context.new_page()
    page.goto(origin)
    expect(body(page).get_by_text("Станция из старого формата", exact=False).first).to_be_visible()
    login(page, "browser-migration")
    expect(button(page, "Создать свой рейс")).to_be_visible()
    button(page, "Облачный профиль").first.click()
    button(page, "Перенести местные рейсы").click()
    button(page, "Скопировать в профиль").click()
    expect(page.get_by_role("dialog").get_by_text("browser-migration", exact=True)).to_be_visible()
    button(page, "Закрыть").click()
    sync_now(page, "версия 1")
    assert api(page, "head")["data"]["document"]["active"] == "migrated-fake-trip"

    page.goto(origin + "/#more")
    with page.expect_download() as downloaded:
        button(page, "Скачать копию").click()
    downloaded_json = json.loads(downloaded.value.path().read_text())
    assert downloaded_json["active"] == "migrated-fake-trip"
    verify_file = {"format": "reis-1", "active": None, "trips": []}
    button(page, "Восстановить из файла").click()
    page.locator("#backupFile").set_input_files({
        "name": "qa-restore.json", "mimeType": "application/json", "buffer": json.dumps(verify_file).encode()
    })
    button(page, "Заменить из копии").click()
    expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
    button(page, "Закрыть").click()
    sync_now(page, "версия 2")
    button(page, "Облачный профиль").first.click()
    page.get_by_text("Копии до восстановления · 1", exact=True).click()
    with page.expect_download() as previous:
        button(page, "Скачать копию 1").click()
    assert json.loads(previous.value.path().read_text())["active"] == "migrated-fake-trip"
    assert page.evaluate("JSON.parse(localStorage.getItem('reis.venezia.local.v1')).active") == "migrated-fake-trip"
    button(page, "Закрыть").click()
    button(page, "Создать свой рейс").click()
    dialog = page.get_by_role("dialog")
    dialog.locator('form[data-form="trip"]').get_by_label("Номер поезда").fill("QA-IMPORT")
    dialog.get_by_label("Номер вагона").fill("93")
    dialog.get_by_text("Загрузить проверенные станции", exact=True).click()
    incoming = {"format": "reis-stations-1", "stations": [
        {"index": 1, "name": "Импорт А", "lat": 59.987654, "lon": 30.123456, "source": "QA route file"},
        {"index": 2, "name": "Импорт Б", "lat": 59.99, "lon": 30.15, "source": "QA route file"},
    ]}
    dialog.get_by_label("Файл станций").set_input_files({
        "name": "qa-trip.json", "mimeType": "application/json", "buffer": json.dumps(incoming).encode()
    })
    dialog.get_by_label("Я проверил список станций и координаты").check()
    button(page, "Заменить список станций").click()
    expect(dialog.get_by_label("Название", exact=True).first).to_have_value("Импорт А")
    button(page, "Открыть рейс").click()
    sync_now(page, "версия 3")
    cloud_trip = api(page, "head")["data"]["document"]["trips"][0]
    assert cloud_trip["stops"] == [{"name": "Импорт А", "arr": None, "dep": None},
                                  {"name": "Импорт Б", "arr": None, "dep": None}]
    button(page, "Карта").click()
    expect(page.locator(".map-stations")).to_contain_text("QA route file")
    print("PASS browser: legacy migration, backup/restore and imported route with coordinates kept local")
    browser.close()


def main():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="reis-browser-qa-") as directory:
        env = dict(os.environ, REIS_DB=str(Path(directory) / "qa.sqlite"), REIS_ORIGIN=origin, REIS_CLOUD_SYNC="enabled", REIS_SCHEDULE_MODE="")
        for name in ("browser-alfa", "browser-beta", "browser-migration"):
            subprocess.run(["node", "server/main.mjs", "user-add", name],
                           env=env, input=PASSWORD + "\n", text=True, check=True, capture_output=True)
        with subprocess.Popen(["node", "server/main.mjs"], env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as server:
            try:
                assert "РЕЙС staging" in server.stdout.readline(), server.stderr.read()
                with sync_playwright() as p:
                    check_first_start(p, origin)
                    check_browser(p, origin)
                    check_migration(p, origin)
                    check_offline_backups(p, origin)
            finally:
                server.terminate()
                server.wait(timeout=10)


if __name__ == "__main__":
    main()
