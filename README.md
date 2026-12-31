<div align="center">

# 🚆 REIS · РЕЙС

**An offline-first companion for passenger train attendants**

[🌐 Open the app / Открыть приложение](https://sop.spbso.site/) · [🇬🇧 English](#en) · [🇷🇺 Русский](#ru)

![PWA](https://img.shields.io/badge/PWA-Offline%20first-13B8BD?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-24%20LTS-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-staging-003B57?style=flat-square&logo=sqlite&logoColor=white)
![Status](https://img.shields.io/badge/Status-Active%20development-FFB74D?style=flat-square)

Developed by the Venezia Student Train Attendant Team · RSO / PPV

</div>

---

<a name="en"></a>

## 🇬🇧 About the project

**REIS** brings everyday passenger train attendant duties together in one web application, from preparing a carriage for departure to tracking goods, linen, equipment and completing a trip.

Designed for journeys with unreliable connectivity, it offers an offline-first experience and a responsive interface for both phones and computers.

### ✨ Features

| Module | What you can do |
| :--- | :--- |
| 🚉 **Trip** | Create your own trip, manage the route and schedule, view trip archives |
| 🪑 **Carriage** | Manage seats and record passenger boarding and alighting |
| 🛒 **Goods** | Track product transactions, sales and stock |
| 🛏️ **Linen** | Record the issue and return of linen sets |
| 🍴 **Equipment** | Track issued and returned items, including tableware |
| 📝 **Logbook** | Review trip transaction history |
| 🗺️ **Route** | Enter stops manually or import a file you are authorized to use, and request local geolocation |
| 💾 **Data** | Store history on the device, export and restore backups |

### 📲 Getting started

1. Open [sop.spbso.site](https://sop.spbso.site/).
2. Enter the train, carriage and route in the form that opens automatically.
3. An active trip reopens when you return.
4. Record operations during the journey and make regular backups.

Wait for the offline-ready indicator on your first visit. The latest source code includes a direct trip creation action on the first screen; the live deployment may lag behind the repository.

> [!IMPORTANT]
> Local data is tied to your browser and device. Clearing site data, using private browsing or switching devices may result in lost local history. Regularly export a backup using **More → Data and offline**.

Under **More → Data and offline**, open a JSON backup (up to 15 MB) to see its trip count, archive count and active trip before replacing the current data. Importing an identical backup leaves the data unchanged. After a replacement, use **Copies on this device** in the same section to reopen or download the previous data, including archived trips and their logs. These copies are stored in the browser, so keep a downloaded copy somewhere safe. Station map coordinates are stored separately on the device.

### 🛠️ Project status

| Feature | Status |
| :--- | :--- |
| Web interface and responsive layout | 🟢 Available |
| Local storage and offline mode | 🟢 Implemented |
| Direct trip creation on the first screen | 🟢 In the latest source code |
| Cloud synchronization and profiles | 🟡 Implemented in staging, disabled by default |
| Official timetable preview | 🟡 Adapter prepared; live source not connected |
| Automatic import of real-world stops | ⚪ Not available yet; requires a separately authorized integration |

The public version runs in local mode. Network features require separately authorized integrations. The 12-item catalog contains synthetic demonstration products, prices and identifiers; it is not an official carrier catalog.

### 💻 For developers

**Requirements:** Node.js 24 LTS

```bash
git clone https://github.com/BUSH-xanta/reis.git
cd reis
npm start
```

Open [http://localhost:4195](http://localhost:4195).

### 🧪 Testing

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements-test.txt
python3 -m playwright install chromium

npm test
python3 test/browser-staging.py
python3 test/browser-schedule.py
```

Tests use synthetic data, a temporary local server and mocked timetable responses. Set `REIS_CHROMIUM` to use an existing Chromium installation. After editing `dist/`, run `python3 test/prepare-assets.py` to refresh offline assets.

### 📁 Project structure

```text
reis/
├── dist/       # PWA interface and offline assets
├── server/     # HTTP server and SQLite staging backend
├── test/       # Unit, regression and browser tests
├── DEPLOYMENT.md
├── SCHEDULE.md
└── README.md
```

### 📚 Documentation

- [Deployment, synchronization and backups](DEPLOYMENT.md)
- [Authorized timetable integration](SCHEDULE.md)

Cloud sync and external timetable search are disabled by default. Staging synchronization preserves versions, conflict branches and backups; see the documentation for setup and test profiles. GPS requires an explicit request and the current position is kept in page memory. Authorized timetable previews are temporary and do not support saving or exporting the returned results.

### 🤝 Feedback

Found a bug or have an idea? [Open a GitHub issue](https://github.com/BUSH-xanta/reis/issues).

### 📄 Attribution

Developed by the Venezia Student Train Attendant Team. Official timetable data is accompanied by the relevant provider attribution. External dependencies are subject to their own licenses. A separate source-code license has not yet been published. Contact the repository owner with questions about use and redistribution.

<div align="center">

🚆 **REIS** · *For the people who keep every journey moving.*

</div>

---

<a name="ru"></a>

## 🇷🇺 О проекте

**Цифровой помощник проводника пассажирского вагона**

Разработано СОП «Венеция» · РСО / ППВ

**РЕЙС** объединяет повседневные операции проводника в одном веб-приложении: от подготовки вагона к отправлению до учёта товаров, белья, инвентаря и завершения рейса.

Приложение рассчитано на работу в дороге, когда интернет может пропадать. Основные операции сохраняются на устройстве, а интерфейс адаптируется к телефону и компьютеру.

### ✨ Возможности

| Раздел | Что можно делать |
| :--- | :--- |
| 🚉 **Рейс** | Создавать свой рейс, вести маршрут и расписание, просматривать архив |
| 🪑 **Вагон** | Работать с местами, отмечать посадку и высадку пассажиров |
| 🛒 **Товары** | Вести товарные операции, продажи и остатки |
| 🛏️ **Бельё** | Учитывать выдачу и возврат комплектов |
| 🍴 **Инвентарь** | Учитывать выдачу и приём предметов, в том числе посуды |
| 📝 **Журнал** | Просматривать историю операций по рейсу |
| 🗺️ **Маршрут** | Вводить остановки вручную или импортировать разрешённый файл, использовать локальную геолокацию по запросу |
| 💾 **Данные** | Сохранять историю на устройстве, выгружать и восстанавливать резервные копии |

### 📲 Начало работы

1. Откройте [sop.spbso.site](https://sop.spbso.site/).
2. В открывшейся форме укажите поезд, вагон и маршрут.
3. Если рейс уже открыт, приложение сразу вернёт вас к нему.
4. Ведите учёт во время поездки и сохраняйте резервные копии.

После первого открытия дождитесь отметки «Готов к офлайн». В актуальном исходном коде доступно создание рейса с первого экрана; опубликованная версия может обновляться позже репозитория.

> [!IMPORTANT]
> Данные локального режима привязаны к браузеру и устройству. Очистка данных сайта, приватный режим или переход на другое устройство могут привести к потере локальной истории. Регулярно выполняйте экспорт через «Ещё → Данные и офлайн».

В разделе «Ещё → Данные и офлайн» откройте копию JSON размером до 15 МБ. Перед заменой приложение покажет общее число рейсов, число закрытых и активный рейс. Повторный импорт той же копии оставит данные как есть. После замены откройте «Копии на устройстве» в том же разделе, чтобы вернуть или скачать предыдущие данные вместе с архивом и журналами. Эти копии хранятся в браузере, поэтому держите скачанный файл в безопасном месте. Координаты станций для карты хранятся на устройстве отдельно.

### 🛠️ Состояние проекта

| Возможность | Статус |
| :--- | :--- |
| Веб-интерфейс и адаптивная версия | 🟢 Доступны |
| Локальное хранение и офлайн-режим | 🟢 Реализованы |
| Создание своего рейса с первого экрана | 🟢 В актуальном исходном коде |
| Облачная синхронизация и профили | 🟡 Реализованы в staging, выключены по умолчанию |
| Просмотр официального расписания | 🟡 Адаптер подготовлен; живой источник не подключён |
| Автоматический импорт реальных остановок | ⚪ Пока недоступен; нужна отдельная разрешённая интеграция |

Публичная версия работает в локальном режиме. Для сетевых функций нужны отдельно авторизованные подключения. Каталог из 12 позиций является демонстрационным: названия, цены и идентификаторы синтетические и не представляют официальный ассортимент перевозчика.

### 💻 Для разработчиков

**Требования:** Node.js 24 LTS

```bash
git clone https://github.com/BUSH-xanta/reis.git
cd reis
npm start
```

Откройте [http://localhost:4195](http://localhost:4195).

### 🧪 Тестирование

```bash
npm ci
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r requirements-test.txt
python3 -m playwright install chromium

npm test
python3 test/browser-staging.py
python3 test/browser-schedule.py
```

Тесты используют синтетические данные и временный локальный сервер, включая подмену ответов расписания. При наличии Chromium задайте путь к нему через `REIS_CHROMIUM`. После изменений в `dist/` запустите `python3 test/prepare-assets.py` для обновления офлайн-ресурсов.

### 📁 Структура проекта

```text
reis/
├── dist/       # Интерфейс PWA и офлайн-ресурсы
├── server/     # HTTP-сервер и SQLite для staging
├── test/       # Модульные, регрессионные и браузерные тесты
├── DEPLOYMENT.md
├── SCHEDULE.md
└── README.md
```

### 📚 Документация

- [Развёртывание, синхронизация и резервирование](DEPLOYMENT.md)
- [Подключение официального источника расписания](SCHEDULE.md)

Облако и внешний поиск выключены по умолчанию. Синхронизация staging сохраняет версии, раздельные ветки конфликтов и резервные копии; включение и создание тестовых профилей описаны в документации. GPS запрашивается только по кнопке, а текущая позиция используется в памяти страницы. Временный просмотр результатов официального расписания не включает их сохранение или экспорт.

### 🤝 Обратная связь

Нашли ошибку или есть идея? [Создайте issue на GitHub](https://github.com/BUSH-xanta/reis/issues).

### 📄 Атрибуция

Разработано СОП «Венеция». Данные официальных источников расписания сопровождаются соответствующей атрибуцией. Внешние зависимости распространяются на условиях их собственных лицензий. Отдельная лицензия на исходный код пока не опубликована. По вопросам использования и распространения обращайтесь к владельцу репозитория.

<div align="center">

🚆 **РЕЙС** · С заботой о тех, кто в пути.

</div>
