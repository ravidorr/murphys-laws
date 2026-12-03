---
locale: ru
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Матфей
native_reviewed_on: 2026-12-03
title: Разработчикам
description: REST API, сервер MCP, SDK для TypeScript, CLI и машиночитаемые ленты Murphy's Law Archive.
---

# Разработчикам

У Murphy's Law Archive есть бесплатный REST API, SDK для TypeScript, интерфейс командной строки, сервер MCP для ИИ-агентов и машиночитаемые ленты. Добавьте {{ARCHIVE_SIZE}} законов в приложения, ботов и рабочие процессы без ключа API.

## Сервер MCP

Сервер [Model Context Protocol](https://modelcontextprotocol.io) (MCP) даёт ИИ-агентам и инструментам на базе больших языковых моделей прямой доступ к законам Мёрфи. Для установки достаточно одной команды.

```
npx murphys-laws-mcp
```

### Настройка Claude Desktop

Добавьте этот фрагмент в файл конфигурации Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "murphys-laws": {
      "command": "npx",
      "args": ["-y", "murphys-laws-mcp"]
    }
  }
}
```

Готово. Ни ключа API, ни базы данных, ни дополнительной настройки.

### Доступные инструменты

- `search_laws`: искать законы по ключевому слову с необязательным фильтром по категории
- `get_random_law`: получить случайный закон Мёрфи
- `get_law_of_the_day`: получить закон дня, который меняется ежедневно
- `get_law`: получить конкретный закон по идентификатору
- `list_categories`: вывести все категории с их обозначениями в URL и количеством законов
- `get_laws_by_category`: просмотреть законы в конкретной категории
- `submit_law`: отправить новый закон на проверку

[Страница на npm](https://www.npmjs.com/package/murphys-laws-mcp) · [Исходный код на GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli` работает поверх REST API. Вы можете искать, просматривать и отправлять законы из терминала. Пригодится в скриптах, в псевдонимах команд и для поднятия боевого духа при развёртывании.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

Среди общих параметров - `--json` для машиночитаемого вывода, `--base-url` для обращения к локальному или собственному серверу и `--user-agent` для переопределения значения по умолчанию.

[Страница на npm](https://www.npmjs.com/package/murphys-laws-cli) · [Исходный код на GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## SDK для TypeScript

`murphys-laws-sdk` - небольшой типизированный клиент для REST API. Не требует зависимостей во время выполнения, использует встроенный `fetch` и поставляется с определениями типов для ESM.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Страница на npm](https://www.npmjs.com/package/murphys-laws-sdk) · [Исходный код на GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

REST API бесплатен. Для запросов на чтение аутентификация не нужна. Конечные точки JSON возвращают JSON, а ленты и изображения Open Graph используют стандартные типы медиа. Все версионированные конечные точки находятся под префиксом `/api/v1/` и стабильны.

**Базовый URL:** `https://murphys-laws.com`

| Метод | Выбранная конечная точка | Описание |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Список и поиск законов. Параметры: `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Получить один закон со сведениями об авторстве и категорией |
| GET | `/api/v1/laws/random` | Получить случайный опубликованный закон |
| GET | `/api/v1/law-of-day` | Закон дня, который ежедневно выбирают по популярности |
| GET | `/api/v1/categories` | Все категории с количеством законов |
| GET | `/api/v1/categories/:id` | Сведения об отдельной категории |
| POST | `/api/v1/laws` | Отправить новый закон на проверку |

### Пример

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Клиенты в скриптах должны отправлять понятное значение заголовка `User-Agent`. Если значение слишком общее или пустое, запросы могут ограничиваться строже.

[Спецификация OpenAPI](/openapi.json) · [Полная документация API](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Ленты

Подпишитесь на новые законы через ленту в стандартном формате:

- [RSS 2.0](/api/v1/feed.rss): новые законы и закон дня
- [Atom 1.0](/api/v1/feed.atom): новые законы и закон дня

## Встроить закон

Покажите закон на своём сайте с помощью одного iframe. В меню «Поделиться» у каждого закона есть кнопка «Скопировать код для вставки». Можно также составить фрагмент кода самостоятельно:

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Используйте `https://murphys-laws.com/embed/law-of-day`, чтобы показывать закон дня, который обновляется ежедневно. Карточка ведёт обратно в архив. Поисковые системы её не индексируют.

### oEmbed

Сайты с поддержкой oEmbed, например WordPress, Notion и Slack, могут разворачивать URL закона в такую же карточку. На странице закона указан адрес конечной точки. К ней также можно обратиться напрямую:

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

Конечная точка возвращает только JSON и принимает параметры `maxwidth` и `maxheight`. Она отвечает кодом `400`, если URL ведёт не на страницу закона, `404` для неизвестного закона и `501` для запроса с `format=xml`.

## Машиночитаемые ресурсы

Эти файлы помогают ИИ-краулерам, поисковым системам и инструментам разработки разобраться в устройстве сайта:

- [llms.txt](/llms.txt): краткая справка для ИИ-агентов
- [llms-full.txt](/llms-full.txt): полная справка по API с примерами и обозначениями всех категорий в URL
- [openapi.json](/openapi.json): спецификация OpenAPI 3.0.3
- [robots.txt](/robots.txt): правила для поисковых роботов и ИИ-ботов

## Версии и стабильность

`/api/v1/` стабилен. Мы не переименовываем и не удаляем существующие поля и не меняем смысл ответов так, чтобы нарушить совместимость. Несовместимые изменения выходят под новым префиксом, например `/api/v2/`. О прекращении поддержки мы предупреждаем в заголовках ответа `Deprecation` и `Sunset`. Дополнения - новые необязательные поля, конечные точки и заголовки - могут появляться в `/api/v1/` в любое время.

## Ограничения частоты запросов

Для **запросов на чтение** (GET) сейчас нет ограничений частоты. Сверяйтесь с заголовками ответа `X-RateLimit-*`, чтобы не прописывать значения в коде.

Частота **запросов на запись** ограничена по IP-адресу для защиты от злоупотреблений.

- Отправка законов: 3 запроса в минуту
- Голосование: 30 запросов в минуту

В ответах на запросы на запись есть заголовки `X-RateLimit-Limit`, `X-RateLimit-Remaining` и `X-RateLimit-Reset`, чтобы клиенты могли заранее снизить частоту запросов. При превышении лимита API возвращает `429 Too Many Requests` с заголовком `Retry-After`.
