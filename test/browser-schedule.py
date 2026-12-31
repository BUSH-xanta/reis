"""Use the real application entry point and intercept the synthetic upstream in Node."""

import os
import secrets
import socket
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


PASSWORD = "Synthetic schedule QA password"
KEY = secrets.token_hex(24)


@contextmanager
def staging(directory, enabled):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    address = f"http://127.0.0.1:{port}"
    env = {
        **os.environ, "REIS_ORIGIN": address,
        "REIS_DB": str(Path(directory) / f"schedule-{port}.sqlite"),
        "REIS_SCHEDULE_MODE": "yandex-authorized-preview" if enabled else "",
        "REIS_YANDEX_SCHEDULE_KEY": KEY, "REIS_CLOUD_SYNC": "",
    }
    env.pop("REIS_PORT", None)
    subprocess.run(["node", "server/main.mjs", "user-add", "schedule-qa"],
                   input=PASSWORD + "\n", text=True, capture_output=True, check=True, env=env)
    command = ["node", "--import", "./test/fixtures/schedule-preload.mjs", "server/main.mjs"]
    server = subprocess.Popen(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert "РЕЙС staging" in server.stdout.readline()
        yield address
    finally:
        if server.poll() is None:
            server.terminate()
        server.wait(timeout=10)
        logs = server.stdout.read() + server.stderr.read()
        assert KEY not in logs


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def open_route(page):
    button(page, "Создать свой рейс").click()
    page.get_by_text("Поиск расписания", exact=True).click()
    lookup = page.locator("#scheduleLookup")
    expect(lookup).to_be_visible()
    expect(page.get_by_role("dialog").locator('form[data-form="trip"]')).to_be_visible()
    return lookup


def login(page):
    button(page, "Облачный профиль").first.click()
    page.get_by_role("dialog").get_by_label("Логин").fill("schedule-qa")
    page.get_by_role("dialog").get_by_label("Пароль").fill(PASSWORD)
    button(page, "Войти").click()
    expect(page.get_by_role("dialog").get_by_text("schedule-qa", exact=True)).to_be_visible()
    button(page, "Закрыть").click()


def assert_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.get_by_role("dialog").evaluate("(dialog) => dialog.scrollWidth <= dialog.clientWidth + 1")


def test_disabled(browser, base):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(base)
    expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
    page.get_by_text("Поиск расписания", exact=True).click()
    form = page.locator("#scheduleLookup")
    expect(form.get_by_text("Источник не подключён.", exact=True)).to_be_visible()
    expect(form.get_by_role("button", name="Найти рейс")).to_be_disabled()
    assert_width(page)
    expect(page.get_by_role("dialog").locator('form[data-form="trip"]')).to_be_visible()
    assert page.request.post(base + "/api/schedule/lookup", data={}, headers={"Origin": base}).status == 503
    button(page, "Закрыть").click()
    button(page, "Облачный профиль").first.click()
    expect(page.locator("#syncStatus")).to_contain_text("Облачная синхронизация выключена")
    expect(button(page, "Войти")).to_have_count(0)
    button(page, "Закрыть").click()
    expect(page.locator("#network")).to_contain_text("Готов к офлайн")
    ctx.set_offline(True)
    page.reload()
    expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
    expect(page.locator("#network")).to_contain_text("Без сети")
    ctx.close()


def test_mobile(browser, base, device):
    ctx = browser.new_context(**device)
    page = ctx.new_page()
    page.set_default_timeout(8000)
    requests, errors = [], []
    page.on("request", lambda request: requests.append(request) if "/api/" in request.url else None)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base)
    expect(page.get_by_role("dialog").get_by_role("heading", name="Новый рейс")).to_be_visible()
    button(page, "Закрыть").click()
    login(page)
    form = open_route(page)
    find = form.get_by_role("button", name="Найти рейс")
    status = form.locator("[data-schedule-status]")
    result = form.locator("[data-schedule-result]")
    destination = form.get_by_label("Станция назначения", exact=True)
    expect(find).to_be_enabled()
    expect(destination).to_be_hidden()
    form.get_by_label("Номер поезда", exact=True).fill("27a")
    form.get_by_label("Дата отправления", exact=True).fill("2031-04-12")
    form.get_by_label("Станция отправления", exact=True).fill("https://rasp.yandex.ru/station/910001")
    find.click()
    expect(status).to_contain_text("несколько рейсов")
    expect(result.get_by_role("button")).to_have_count(2)
    expect(destination).to_be_visible()
    result.get_by_role("button", name="027А · Старт — Восток · 12.04.2031, 21:55").click()
    expect(status).to_have_text("Все станции следования · 3")
    expect(result.locator("li")).to_have_count(3)
    expect(result).to_contain_text("13.04.2031, 02:05")
    expect(result).to_contain_text("МСК неизвестно")
    expect(form.get_by_role("link", name="Данные предоставлены сервисом Яндекс.Расписания")).to_have_attribute(
        "href", "https://rasp.yandex.ru/"
    )
    assert_width(page)

    destination.fill("s910002")
    expect(result.locator("li")).to_have_count(0)
    find.click()
    expect(status).to_have_text("Все станции следования · 4")
    expect(result.locator("li").first).to_contain_text("Предыдущая станция")
    expect(result.locator("li").last).to_contain_text("Восток")

    form.get_by_label("Дата отправления", exact=True).fill("2031-04-13")
    expect(result.locator("li")).to_have_count(0)
    expect(destination).to_be_hidden()
    find.click()
    expect(status).to_contain_text("Подходящих рейсов")
    form.get_by_label("Дата отправления", exact=True).fill("2031-04-12")
    form.get_by_label("Номер поезда", exact=True).fill("027Б")
    find.click()
    expect(result.locator("li").last).to_contain_text("Юг")
    form.get_by_label("Станция отправления", exact=True).fill("s910429")
    find.click()
    expect(status).to_contain_text("ограничили частоту")
    form.get_by_label("Станция отправления", exact=True).fill("s910500")
    find.click()
    expect(status).to_contain_text("временно недоступны")
    assert KEY not in page.content()
    assert not errors, errors
    for request in requests:
        assert request.url.startswith(base)
        assert KEY not in request.url + str(request.headers) + (request.post_data or "")
        if request.url.endswith("/api/schedule/lookup"):
            response = request.response()
            if response:
                assert response.header_value("cache-control") == "no-store"
                assert KEY not in response.text()
        assert not (request.method == "POST" and request.url.endswith("/api/versions"))
    assert page.evaluate("""async () => {
        const { id } = JSON.parse(localStorage.getItem('reis.staging.profile'));
        const head = await fetch('/api/head', { headers: { 'X-Reis-Profile': id } });
        return head.status;
    }""") == 503
    assert page.evaluate("""async () => {
        const keys = await caches.keys();
        const requests = await Promise.all(keys.map(async key => (await caches.open(key)).keys()));
        return requests.flat().every(request => !request.url.includes('/api/schedule/'));
    }""")
    button(page, "Закрыть").click()
    form = open_route(page)
    expect(form.locator("[data-schedule-result] li")).to_have_count(0)
    ctx.close()


def main():
    options = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    if os.environ.get("REIS_CHROMIUM"):
        options["executable_path"] = os.environ["REIS_CHROMIUM"]
    with tempfile.TemporaryDirectory(prefix="reis-schedule-") as directory, sync_playwright() as playwright:
        browser = playwright.chromium.launch(**options)
        with staging(directory, enabled=False) as base:
            test_disabled(browser, base)
        with staging(directory, enabled=True) as base:
            test_mobile(browser, base, playwright.devices["iPhone 13"])
        print("PASS disabled source and manual fallback; mobile form, suffixes, directions, full thread, time, errors and secret isolation")
        browser.close()


if __name__ == "__main__":
    main()
