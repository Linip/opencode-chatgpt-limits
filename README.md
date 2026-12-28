# chatgpt-limits-plugin

Плагин для OpenCode 2, который показывает лимиты **всех подключённых профилей OpenAI** в терминальном интерфейсе (TUI) и в **OpenCode Desktop** (GUI).

Один пакет содержит три части:

- **серверную** (`.`) — перечисляет все подключения интеграции `openai` (включая неактивные), получает лимиты для каждого профиля и отдаёт их по RPC `chatgpt-limits.get`;
- **TUI** (`./tui`) — панель всех профилей на стартовом экране, блок в сайдбаре сессии, диалог `/gpt-limits`;
- **GUI** (`./gui-experimental`, папка `gui/`) — карточка всех профилей на экране новой сессии, пилюля использования в шапке активной сессии слева от индикатора контекста (только для провайдера `openai`), модальный диалог и команда `/gpt-limits`.

Ключи и токены всегда остаются на серверной части OpenCode и в TUI/GUI не передаются.

## Что показывается и для каких профилей

На стартовом экране выводится **каждый** профиль OpenAI из подключений OpenCode, а не только активный.

| Тип профиля OpenAI | Что показывает плагин |
| --- | --- |
| OAuth `chatgpt-browser` или `chatgpt-headless` (Codex browser / Codex device code) | Реальные окна лимитов из `GET https://chatgpt.com/backend-api/wham/usage`: 5-часовое, недельное и любые другие окна, которые вернул сервис |
| OAuth `chatgpt-token-sharing` (Sign in with ChatGPT) | `лимиты недоступны · chatgpt.com/settings/usage` — OpenAI не предоставляет API для чтения лимитов такого входа |
| API-ключ (`key`) или переменная окружения `OPENAI_API_KEY` | `API-ключ · лимиты ChatGPT недоступны` — лимиты подписки ChatGPT к API-ключам не применяются |
| Внешний источник ключа (`external`) или неизвестный способ входа | `лимиты недоступны` с пояснением в диалоге |

Важно: для профиля `chatgpt-token-sharing` плагин **не** запрашивает `/wham/usage` и **не** подставляет туда данные другого профиля (даже если у них один аккаунт). `chatgpt.tokens.use.direct` не принимается этим эндпоинтом (HTTP 401), а поддерживаемого API использования для token-sharing у OpenAI нет. Чтобы видеть лимиты такого аккаунта в OpenCode, подключите его через legacy-вход Codex (`chatgpt-browser` или `chatgpt-headless`) или откройте [ChatGPT → Настройки → Использование](https://chatgpt.com/settings/usage).

### Окна и поля

- Названия окон определяются по длительности `limit_window_seconds`, а не по позиции `primary`/`secondary`: у Pro-аккаунта недельное окно может прийти в `primary_window`.
- В данных API проценты — доля **использованного** лимита (`used_percent`). На стартовом экране TUI и в карточке новой сессии Desktop крупный процент и полоса показывают **остаток** (`100 − used_percent`); цвет по-прежнему зависит от использованного процента. В боковой панели и диалоге процент использования показывается как в API (в диалоге — и использованный, и оставшийся).
- Цвета: зелёный — обычное состояние, жёлтый — от `warningAt` (по умолчанию 70%), красный — от `dangerAt` (90%), при `limit_reached`, `allowed: false` или 100%.
- В подробном диалоге показываются использованный и оставшийся процент, локальное время сброса и обратный отсчёт.
- Дополнительные лимиты (`additional_rate_limits`, `code_review_rate_limit`) и лимит расходов (`spend_control.individual_limit`) показываются в диалоге.
- Кредиты (`credits`) показываются в диалоге, если они есть, безлимитны или имеют баланс.
- Если обновить профиль не удалось, сохраняются последние успешные данные этого профиля и показывается предупреждение `⚠`.
- Ошибка одного профиля не скрывает остальные: каждый профиль обновляется независимо.
- Email, `user_id`, `account_id` и токены из ответа ChatGPT в RPC не попадают — только метка подключения из OpenCode, план и лимиты.

## Требования

- OpenCode `^2.6.0` (проверено на `2.6.7` для CLI/TUI и OpenCode Desktop).
- Подключённая интеграция `openai` в OpenCode (`/connect` → OpenAI). Для реальных лимитов нужен хотя бы один профиль с OAuth-входом Codex (`chatgpt-browser` / `chatgpt-headless`); остальные профили всё равно будут видны на стартовом экране со статусом «лимиты недоступны».
- Для GUI-части OpenCode Desktop должен разрешить плагину возможность `server-rpc` (сеть и токены GUI-части не нужны).

## Установка

Плагин — локальный пакет. Подключите каталог как глобальный локальный плагин:

```bash
# 1. Установить зависимости и локальную self-ссылку (нужна для GUI в OpenCode 2.6.7)
npm install

# 2. Подключить каталог плагина
ln -sfn "$(pwd)" ~/.config/opencode/plugins/chatgpt-limits

# 3. Перезагрузить конфигурацию OpenCode (CLI/TUI)
opencode reload

# 4. Проверить, что плагин загрузился
opencode plugin list
```

В списке должен появиться `chatgpt-limits` с источником `~/.config/opencode/plugins/chatgpt-limits`.

`npm install` через `postinstall` создаёт ссылку `node_modules/chatgpt-limits-plugin -> ..`. Без неё OpenCode 2.6.7 не резолвит экспорт `./gui-experimental` у локального symlink-плагина (в логе сервера появляется `ignoring invalid ./gui-experimental export … Cannot find package 'chatgpt-limits-plugin'`), и GUI-часть не попадает в `/api/plugin`. Если не хотите запускать `npm install`, создайте ссылку вручную:

```bash
mkdir -p node_modules && ln -sfn .. node_modules/chatgpt-limits-plugin
```

Проверить серверную часть без TUI и GUI:

```bash
opencode api post /api/rpc/chatgpt-limits/get --data '{"input":{}}'
```

Ответ содержит `profiles` (по элементу на каждый подключённый профиль OpenAI: `label`, `active`, `kind`, `method`, `plan`, `status`, `windows`, `additionalLimits`, `spendControl`, `credits`, `error`, `usageUrl`) и `fetchedAt`.

Проверить, что сервер видит GUI-часть:

```bash
opencode api get /api/plugin
opencode api get '/api/plugin/gui?id=chatgpt-limits'
```

В объекте `chatgpt-limits` в `features` должно быть `"gui": true`, а второй запрос — вернуть `directory` и `manifest` с `gui/plugin.toml`.

Если после первой установки в логе остаётся `Cannot find package 'chatgpt-limits-plugin'`, а `gui` в `/api/plugin` отсутствует, перезапустите фоновый сервис один раз (текущая TUI-сессия при этом закроется):

```bash
opencode service restart
```

После этого `opencode reload` уже подхватывает GUI-часть без перезапуска.

### OpenCode Desktop (GUI)

OpenCode Desktop подхватывает GUI-часть из того же глобального плагина (`~/.config/opencode/plugins/chatgpt-limits`, экспорт `./gui-experimental` → `gui/plugin.toml`).

1. Перезапустите OpenCode Desktop или откройте **Settings → Extensions → Plugins**.
2. Подтвердите включение плагина **ChatGPT Limits** и выдайте ему возможность `server-rpc`.
3. Если плагин не появился, нажмите **Reload** в списке плагинов или перезапустите приложение.

При изменении файлов GUI-плагина Desktop попросит подтвердить плагин заново (разрешение привязано к SHA-256 файлов).

Отключить плагин полностью:

```bash
rm ~/.config/opencode/plugins/chatgpt-limits
opencode reload
```

Вместо симлинка можно указать абсолютный путь в `~/.config/opencode/opencode.jsonc` в массиве `plugins` — тогда же можно передать опции (см. ниже).

## Использование в TUI

Стартовый экран (все подключённые профили, `●` — активный профиль OpenCode):

```text
  OpenAI · лимиты профилей (2)                                              обновлено в 07:41
  ● Personal · Sign in with ChatGPT — лимиты недоступны · chatgpt.com/settings/usage
  Work · Team — 5ч █████████░ 88% · 2ч 23м  Нед ███░░░░░░░ 28% · 5д 20ч
```

- **Стартовый экран** — панель над футером (`home.footer`, добавляется через `prepend`, поэтому находится выше встроенной строки статуса). Показывает все профили; для каждого профиля с доступными лимитами — до двух основных окон с полосой, процентом остатка и временем до сброса.
- **В сессии** — блок «OpenAI» в боковой панели (`sidebar.content`) со списком всех профилей:

  ```text
  OpenAI
  ● Personal · Sign in with ChatGPT
  ⚠ нет API лимитов — /gpt-limits

  Work · Team
  5ч  ░░░░░░░░░░   0% · 2ч 22м
  Нед ░░░░░░░░░░   0% · 5д 20ч
  ```

  Если боковая панель скрыта из-за узкого терминала, используйте команду.
- **`/gpt-limits`** (алиасы `/openai-limits`, `/chatgpt-limits`) — открыть подробный диалог по всем профилям. Каждое открытие запрашивает свежие данные в обход кэша.
- **`Ctrl+P` → «OpenAI: лимиты профилей»** — то же самое из палитры команд. ID команды: `chatgpt-limits.show`.
- **`Esc`** — закрыть диалог.

Пример диалога:

```text
OpenAI — лимиты профилей                                          обновлено в 07:35
Подключено: 2 профиля

● Personal · Sign in with ChatGPT · активный профиль
Профиль «Personal» подключён через «Sign in with ChatGPT» (chatgpt-token-sharing).
OpenAI не предоставляет API для чтения лимитов такого входа — откройте ChatGPT →
Настройки → Использование.
Использование: https://chatgpt.com/settings/usage

Work · Team                                                       обновлено в 07:35
5-часовое окно                                                                 0%
░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ использовано 0% · осталось 100%
Сброс: 27 дек. 2026 г., 10:05 · через 2 ч 29 мин

Недельное окно                                                                 0%
░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ использовано 0% · осталось 100%
Сброс: 2 янв. 2027 г., 04:21 · через 5 д 20 ч 46 мин

Esc — закрыть · /gpt-limits — обновить
```

## Использование в OpenCode Desktop (GUI)

- **Карточка лимитов на вкладке новой сессии** (`new-session.composer.after`) — под полем ввода новой сессии показывается панель «OpenAI» со всеми подключёнными профилями: активный профиль отмечен зелёной точкой, для каждого профиля выводится план/тип, окна с полосой и процентом остатка, временем до сброса либо строка «лимиты недоступны · chatgpt.com/settings/usage». Клик по карточке открывает подробный диалог. После отправки первого сообщения карточка исчезает вместе с экраном новой сессии.
- **Пилюля в шапке активной сессии** (`session.header`, порядок 5) — иконка и остаток первого окна **активного** профиля OpenAI, например `88%`, слева от пилюли использования контекста (`65k · $2.15`). Показывается только в активном диалоге и только когда в композере выбран провайдер `openai`; при смене провайдера появляется или скрывается без перезагрузки. Другие профили в пилюле не подставляются: если у активного профиля нет читаемых лимитов (`chatgpt-token-sharing`, API-ключ, ошибка без сохранённых данных), показываются предупреждение и `—`. В подсказке — активный профиль и причина; при исчерпанном лимите, устаревших данных или ошибке значок меняется на предупреждение. Клик открывает диалог со всеми профилями.
- **Диалог «OpenAI — лимиты профилей»** — время последнего обновления, кнопка **Обновить**, карточки всех профилей с окнами, дополнительными лимитами, лимитом расходов, кредитами, пояснениями для недоступных типов входа и предупреждениями об ошибках/устаревших данных. Содержимое прокручивается при большом числе профилей. Закрывается по `Esc`, кнопке закрытия или клику вне диалога.
- **Команда** — в палитре команд `OpenAI: лимиты профилей` (ID `chatgpt-limits.show`) и слэш-команда `/gpt-limits` в композере.

### Когда обновляются данные

- При запуске TUI или окна Desktop (с короткими повторами, если сервер ещё не зарегистрировал RPC или не подключился).
- Каждые `refreshIntervalMs` (по умолчанию 60 секунд).
- После завершения, ошибки или прерывания выполнения сессии (`session.execution.*`) — с задержкой 1,5 с, чтобы использование успело учесться.
- При подключении, переключении, изменении или удалении профиля OpenAI (`credential.updated`, `credential.switched`, `integration.updated`).
- При открытии диалога / нажатии **Обновить** — принудительно, без кэша.

Обратный отсчёт до сброса пересчитывается каждые 30 секунд, даже если новые данные ещё не пришли. Сервер кэширует успешный ответ по каждому профилю на `cacheTtlMs` (по умолчанию 10 секунд) и объединяет одновременные фоновые запросы к одному профилю в один.

Запрос с `fresh: true` не использует TTL-кэш: если для профиля уже идёт фоновый запрос, fresh дожидается его завершения и затем выполняет новый сетевой запрос; одновременные fresh-запросы объединяются между собой. Отмена RPC-запроса одним клиентом отменяет только его ожидание и не прерывает общий запрос для остальных; upstream-запрос к ChatGPT отменяется, только когда отменились все ожидающие. Отмена не инвалидирует валидный кэш, а `clearCache` не позволяет уже идущему запросу заново заполнить кэш после очистки.

## Опции

Опции передаются через объектную запись плагина в `opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/chatgpt-limits",
      "options": {
        "refreshIntervalMs": 60000,
        "showHomePanel": true,
        "showSidebar": true,
        "showDraftPanel": true,
        "showSessionHeader": true,
        "warningAt": 70,
        "dangerAt": 90
      }
    }
  ]
}
```

| Опция | По умолчанию | Где действует | Описание |
| --- | --- | --- | --- |
| `refreshIntervalMs` | `60000` | TUI, GUI | Период фонового обновления, 10 000–600 000 мс |
| `showHomePanel` | `true` | TUI | Панель всех профилей на стартовом экране TUI (`home.footer`) |
| `showSidebar` | `true` | TUI | Блок всех профилей в боковой панели TUI (`sidebar.content`) |
| `showDraftPanel` | `true` | GUI | Карточка всех профилей на экране новой сессии в Desktop (`new-session.composer.after`) |
| `showSessionHeader` | `true` | GUI | Пилюля использования в шапке активной сессии слева от индикатора контекста (только для провайдера `openai`); прежнее имя `showTitlebar` тоже принимается |
| `warningAt` | `70` | TUI, GUI | Процент, с которого метр становится жёлтым (0–100) |
| `dangerAt` | `90` | TUI, GUI | Процент, с которого метр становится красным (0–100); если меньше `warningAt`, поднимается до `warningAt` |
| `integrationId` | `"openai"` | сервер, TUI, GUI | ID интеграции OpenCode, подключения которой перечисляются |
| `baseUrl` | `"https://chatgpt.com/backend-api"` | сервер | Базовый URL для legacy-профилей; запрос идёт на `<baseUrl>/wham/usage` |
| `cacheTtlMs` | `10000` | сервер | Время жизни серверного кэша по каждому профилю, 0–300 000 мс |
| `timeoutMs` | `15000` | сервер | Таймаут запроса к API, 1 000–60 000 мс |

## Как это работает и что с безопасностью

1. TUI-часть и GUI-часть вызывают RPC-метод `get` контракта `chatgpt-limits` (`POST /api/rpc/chatgpt-limits/get`).
2. Серверная часть читает `ctx.integration.get({ integrationID: "openai" })` и получает **все** подключения интеграции, включая неактивные, а активное определяет через `ctx.integration.connection.active("openai")`.
3. Для каждого подключения-credential сервер вызывает `ctx.integration.connection.resolve(connection)`. Для OAuth-профилей OpenCode сам обновляет истёкший токен (в том числе у неактивного профиля) и сохраняет обновление; плагин не реализует собственный refresh-цикл.
4. Для каждого OAuth-профиля с методом `chatgpt-browser` или `chatgpt-headless` сервер делает запрос:

   ```http
   GET https://chatgpt.com/backend-api/wham/usage
   Authorization: Bearer <access token>
   ChatGPT-Account-ID: <account id, если известен>
   Accept: application/json
   User-Agent: chatgpt-limits-plugin/0.1.0 opencode/<версия OpenCode>
   ```

   `ChatGPT-Account-ID` берётся из `metadata.accountID` или из claims access-токена (`https://api.openai.com/auth.chatgpt_account_id`, `chatgpt_account_id`, `organizations[0].id`).

5. Профили `chatgpt-token-sharing`, API-ключи и внешние ключи не отправляют запросов к `chatgpt.com` и возвращаются со статусом `unsupported` и понятным пояснением.
6. Ответ `/wham/usage` валидируется и нормализуется; в RPC возвращаются только лимиты, план, кредиты и метаданные подключения.

Токены обрабатываются **только на сервере OpenCode**, не передаются в TUI или GUI, не пишутся в логи и не сохраняются плагином. Наружу (на `chatgpt.com`) уходят только access-токен в заголовке `Authorization`, идентификатор аккаунта и User-Agent. Это же позволяет плагину работать с удалённым сервером OpenCode: TUI и GUI вызывают RPC, а токены остаются на сервере.

GUI-часть запрашивает только возможность `server-rpc`; она не использует `network`, `process`, `secrets` или доступ к файлам.

Ожидаемый формат ответа `/wham/usage` (поля `user_id`, `email`, `account_id` и прочие не используются):

```json
{
  "plan_type": "team",
  "rate_limit": {
    "allowed": true,
    "limit_reached": false,
    "primary_window": {
      "used_percent": 0,
      "limit_window_seconds": 18000,
      "reset_after_seconds": 9431,
      "reset_at": 1798347908
    },
    "secondary_window": {
      "used_percent": 0,
      "limit_window_seconds": 604800,
      "reset_after_seconds": 507213,
      "reset_at": 1798845689
    }
  },
  "additional_rate_limits": null,
  "code_review_rate_limit": null,
  "credits": { "has_credits": true, "unlimited": false, "balance": null, "overage_limit_reached": false },
  "spend_control": {
    "reached": true,
    "individual_limit": {
      "source": "account_user_spend_controls",
      "unit": "credit",
      "limit": "0",
      "used": "19.277359008789062",
      "remaining": "0",
      "used_percent": 100,
      "reset_at": 1798761600
    }
  }
}
```

Документация OpenCode: [Plugins](https://opencode.ai/docs/build/plugins), [TUI plugins](https://opencode.ai/docs/build/plugins/cli) и [GUI plugins](https://opencode.ai/docs/build/plugins/gui). Материалы OpenAI: [Sign in with ChatGPT: token sharing](https://developers.openai.com/siwc/token-sharing-open-source), [Errors and recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery) и [openai/codex#54219](https://github.com/openai/codex/issues/54219) (об отсутствии API использования для token-sharing).

## Структура

| Файл | Назначение |
| --- | --- |
| `src/index.ts` | Серверная точка входа: регистрация RPC-метода `get` |
| `src/profiles.ts` | Перечисление всех подключений OpenAI (включая неактивные), активный профиль, резолв credentials |
| `src/rpc.ts` | Контракт RPC, общие типы и коды ошибок |
| `src/service.ts` | Оркестрация мультипрофильного сервиса, классификация, изоляция ошибок |
| `src/usage-parse.ts` | Валидация и нормализация ответа `/wham/usage` |
| `src/http.ts` | HTTP-запрос `/wham/usage`, таймаут, отмена, сетевые/HTTP-ошибки |
| `src/cache.ts` | TTL-кэш по профилям, объединение in-flight запросов, fresh-политика и отмена |
| `src/classify.ts` | Классификация типов подключений и сборка `ProfileSnapshot` |
| `src/auth.ts` | Извлечение `ChatGPT-Account-ID` из metadata/JWT |
| `src/options.ts` | Нормализация серверных опций |
| `src/constants.ts`, `src/guards.ts`, `src/errors.ts`, `src/profile-source.ts`, `src/version.ts` | Общие константы, type guards, `UsageError`, типы источника профиля, версия плагина |
| `src/format.ts` | Форматирование для TUI (окна по длительности, планы, тон, спенд-контрол) |
| `src/snapshot.ts` | Валидация и нормализация RPC-снимка в TUI |
| `src/limits-poller.ts` | Контроллер обновления TUI: состояние, retry, in-flight/fresh, debounce, таймеры |
| `src/tui.tsx` | TUI-точка входа: сигналы состояния, RPC-адаптер, слоты, команда, события, жизненный цикл |
| `src/tui/` | Панель стартового экрана (`home-panel.tsx`), сайдбар (`sidebar.tsx`), диалог (`dialog.tsx`), опции и адаптер запроса |
| `gui/plugin.toml` | Манифест GUI-плагина (контракт `1.22`, capability `server-rpc`) |
| `gui/init.ts` | GUI-точка входа: poller, слоты, команды, события и жизненный цикл |
| `gui/poller.ts` | Зеркало `src/limits-poller.ts` для standalone GUI |
| `gui/pill.ts`, `gui/draft.ts`, `gui/dialog.ts` | Пилюля в шапке сессии, карточка новой сессии, подробный диалог |
| `gui/format.ts` | Форматирование и опции GUI |
| `gui/usage.ts` | Разбор ответа RPC, ошибок и нормализация профилей |
| `gui/types.ts` | Типы GUI-части |
| `gui/icons/openai.svg` | Иконка для карточки и диалога |
| `test/` | Юнит-тесты на `bun test` (сервер, профили, конкурентность кэша, TUI/GUI-форматирование, snapshot, poller, контракт зеркал) |

## Разработка

```bash
npm install        # зависимости для типов и тестов
npm run typecheck  # tsc --noEmit + tsc --noEmit -p gui/tsconfig.json
npm test           # bun test
npm run check      # typecheck + тесты
```

### Ручная проверка TUI

```bash
opencode --standalone
```

- На стартовом экране над футером появится панель «OpenAI · лимиты профилей» со всеми подключёнными профилями.
- В сессии в боковой панели появится блок «OpenAI».
- `/gpt-limits` (ввести команду и нажать Enter) откроет диалог; `Esc` закроет его.

### Ручная проверка GUI

Запуск папки `gui/` в OpenCode Desktop на один запуск, без установки и подтверждения:

```bash
opencode-desktop --plugin-dir "$(pwd)/gui" --plugin-hot
```

В macOS бинарник приложения находится в `/Applications/OpenCode.app/Contents/MacOS/OpenCode`.

Быстрый offscreen-снимок без открытия окна (на примере macOS):

```bash
/Applications/OpenCode.app/Contents/MacOS/OpenCode \
  --snap /tmp/chatgpt-limits-gui.png --at 2 --size 1400x900 \
  --scene draft --plugin-dir "$(pwd)/gui"
```

В offscreen-снимке без живого сервера плагин покажет состояние загрузки; для проверки состояний с данными, ошибкой и несколькими профилями удобно временно подменить `requestSnapshot` в копии `gui/` (как в `opencode-go-limits`).

## Ограничения

- **`chatgpt-token-sharing`**: OpenAI не предоставляет документированного API использования для входа «Sign in with ChatGPT»; запрос `/backend-api/wham/usage` с таким токеном возвращает 401 (`rejected_by_access_enforcement`). Плагин честно показывает для такого профиля «лимиты недоступны» и ссылку на настройки использования ChatGPT, не подменяя данные другого профиля.
- **`/backend-api/wham/usage` — внутренний недокументированный эндпоинт ChatGPT**, который использует Codex. Его путь, авторизация и формат ответа могут измениться без публичного уведомления; плагин валидирует ответ и показывает ошибку профиля, если формат неожиданный.
- API-ключи OpenAI не имеют лимитов подписки ChatGPT; для них показывается пояснение.
- Плагин не показывает название тарифа сверх того, что вернул `/wham/usage` (`plan_type`), и не вычисляет денежные суммы, кроме полей `spend_control`/`credits`, которые вернул сервис.
- Интерфейс плагина на русском языке; даты в TUI и GUI форматируются в локальном часовом поясе.
- GUI-часть использует экспериментальный API OpenCode Desktop (контракт `1.22`) и может требовать обновления при изменении контракта в новых версиях OpenCode.
- Плагин не является официальным плагином OpenCode или OpenAI.
