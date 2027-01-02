import type { TranslationCatalog } from '../../catalogs'
export const ru = {
  'settings.ai.AgentEditorModal.compactionThreshold': 'Порог сжатия контекста (токены)',
  'settings.ai.AgentEditorModal.compactionThresholdHint':
    'Пустое поле означает 300 000 токенов. Порог ограничен 75 % окна модели. Введите 0, чтобы отключить проактивное сжатие.',
  'settings.keyAddress.waitTitle': 'Ключ ждёт разрешения',
  'settings.keyAddress.allow': 'Разрешить этот адрес',
  'settings.keyAddress.allowAndContinue': 'Разрешить и продолжить',
  'settings.keyAddress.allowTooltip': 'Разрешить «{name}» отправлять ключ на {origin}',
  'settings.keyAddress.services': 'Адреса сервисов',
  'settings.keyAddress.allowedBySettings': '{origin} — разрешён настройками',
  'settings.voice.unfinished': 'Незавершённый текст',
  'settings.voice.afterFinish': 'Текст появится после завершения записи.',
  'settings.voice.useUnfinished': 'Использовать незавершённый текст',
  'settings.voice.emptyLocal': 'Речь не распознана.',
  'settings.voice.damagedDownload': 'Загруженные данные повреждены. Попробуйте ещё раз.',
  'settings.voice.transcript': 'Текст диктовки',
  'settings.voice.local': 'На этом устройстве',
  'settings.voice.localModel': 'Модель распознавания речи',
  'settings.voice.localDelete': 'Удалить модель',
  'settings.voice.localRetry': 'Повторить загрузку',
  'settings.voice.localDownload': 'Загрузить модель',
  'settings.voice.localUnsupported':
    'Для локальной диктовки нужны WebAssembly, воркеры и хранилище устройства.',
  'settings.voice.localProgress': 'Загрузка {percent}%',
  'settings.voice.localReady': 'Готово · {size} МБ',
  'settings.voice.localMissing': 'Нужна модель · {size} МБ с {host}',
  'settings.voice.localDefault': 'Язык диктовки или приложения',
  'settings.voice.connection': 'Тип подключения',
  'settings.voice.chat': 'Модель чата',
  'settings.voice.speech': 'Сервер распознавания',
  'settings.voice.description': 'Диктуйте в чат или заметки.',
  'settings.voice.baseUrl': 'Адрес сервера',
  'settings.voice.baseUrlHint':
    'Укажите базовый адрес HTTPS, который обычно заканчивается на /v1, или полный адрес /audio/transcriptions.',
  'settings.voice.languageHint':
    'Необязательный код языка. Оставьте поле пустым для автоопределения.',
  'settings.voice.keyHint':
    'Хранится в связке ключей. Оставьте поле пустым, если серверу не нужен ключ.',
  'settings.voice.forgetKey': 'Удалить ключ',
  'settings.metadata.tracePointRemove': 'Удалить точку записи',
  'requests.file.formUnsupported': 'Это поле формы нельзя записать в файл Bruno',
  'requests.file.secretPending':
    'При сохранении окружения возник конфликт или результат ещё неизвестен; обновите перед повтором',
  'requests.file.secretChecked':
    'Предыдущий перенос секрета проверен; проверьте обновлённое окружение перед повтором',
  'requests.file.sensitiveUnavailable': 'Защищённая запись файла недоступна',
  'requests.file.pendingEdit': 'Сначала разберите несохранённое изменение файла',
  'requests.file.methodProblem': 'Ожидаются HTTP-метод и адрес',
  'requests.changedElsewhere': 'Этот запрос изменили на другом устройстве.',
  'requests.takeTheirs': 'Взять версию с ноды',
  'requests.takeTheirsHint': 'Ваша несохранённая правка пропадёт',
  'requests.keepMine': 'Оставить мою',
  'requests.keepMineHint': 'Ваша правка заменит версию на ноде',
  'requests.env.changedToo':
    'Тем временем изменено в другом месте: {names}. Сохраните ещё раз, чтобы оставить свои значения.',
  'requests.valuesNotKept':
    'Отправлено, ответ получен, но значения из скрипта не сохранены: {reason}',
  'requests.unfilledValue':
    'В значении {name} есть {variable}, туда оно не подставляется. Напишите {variable} в самом запросе.',
  'requests.file.environmentProblem': '{file} — некорректный файл окружения',
  'requests.import.bodyFile':
    'Тело читается из файла {file} и не импортировано: вставьте его в запрос.',
  'requests.import.multipart': 'Форма multipart не импортирована: добавьте тело запроса вручную.',
  'requests.import.scripts': '{name}: скрипты запроса не импортированы.',
  'requests.import.valuesNotAdded': 'Эти значения не добавлены в окружение: {names}. {reason}',
  'requests.file.headerProblem': 'Ожидаются имя заголовка и двоеточие',

  'requests.file.sending': 'отправляется…',
  'requests.file.notSent': 'не отправлено',
  'requests.file.openAnswer': 'Открыть {name} с ответом',

  'requests.file.problem': 'Часть файла не удалось прочитать',
  'requests.file.sendAll': 'Отправить всё по порядку',
  'requests.file.open': 'Открыть файл',
  'requests.file.line': 'Строка {line}: {text}',
  'requests.file.openLine': 'Открыть файл на строке {line}',
  'requests.file.at': '{file} · строка {line}',
  'requests.file.gone': '{file} больше нет',
  'requests.capture.title': 'Из ответов',
  'requests.env.exposed': 'секрет записан в {file}',
  'requests.env.toKeys': 'Перенести в ключи',
  'requests.capture.notSent': '{name} ещё не отправлялся',
  'requests.capture.sendFirst': 'Отправить {name}',
  'requests.capture.blocked': 'Сначала отправьте {name}: запрос использует его ответ',
  'requests.file.saveCopy': 'Сохранить копию в запросы',
  'requests.file.openPanel': 'Открыть в запросах',
  'requests.file.scriptShown': 'Скрипт показан как исходный текст и не выполняется.',

  'settings.ai.apiMode': 'API',
  'settings.ai.apiModeDescription':
    'API этого провайдера. Существующие подключения используют Chat Completions.',
  'settings.ai.chatCompletions': 'Chat Completions',
  'settings.ai.responses': 'Responses',

  'node.analysis.contentUnavailable': 'Содержимое файла недоступно для анализа.',

  'node.analysis.nodeUnsupported': 'Анализ кода недоступен на этой ноде.',
  'node.analysis.fileTooLarge': 'Файл слишком большой для анализа (предел: 512 КиБ).',
  'node.analysis.noServers': 'Ни один языковой сервер не принял этот файл.',
  'node.analysis.noConnection': 'Нет подключения к этой ноде.',
  'node.analysis.pastRevision': 'В этом окне открыта прошлая версия.',
  'node.analysis.comparison': 'Откройте просмотр файла для анализа кода.',
  'node.analysis.unsupportedFile': 'Анализ кода не поддерживает этот тип файла.',
  'node.analysis.documentLimit':
    'Достигнут предел документов для анализа на ноде. Закройте другие файлы кода и повторите.',

  'node.loading.changes': 'Загружаем изменения…',
  'node.loading.history': 'Загружаем историю…',
  'node.loading.files': 'Загружаем файлы…',
  'node.loading.updatingChanges': 'Обновляем изменения…',
  'node.loading.updatingFiles': 'Обновляем файлы…',
  'node.loading.slow': 'Ещё читаем файлы… пока {loaded}',

  'node.error.readingFile': 'Чтение {path}',
  'node.log.truncated': 'Показана только последняя часть журнала.',
  'node.log.missing': 'На этой ноде нет файлов журнала.',
  'node.log.unavailable': 'Нода не смогла прочитать свой журнал.',
  'node.log.unknownTime': 'Время неизвестно',
  'node.state.offline': 'Нода не в сети.',
  'node.state.reconnecting': 'Нода не в сети. Переподключаемся…',
  'node.state.slow': 'Нода долго не отвечает. Ждём…',
  'node.action.retry': 'Повторить',
  'node.action.refresh': 'Обновить',
  'node.action.reconnect': 'Переподключить',
  'node.action.trust': 'Доверять папке…',
  'node.action.pair': 'Подключить заново',
  'node.action.settings': 'Настройки ноды',
  'node.action.update': 'Как обновить',
  'node.action.install': 'Как установить',
  'node.error.copyDetails': 'Скопировать подробности',
  'node.error.code': 'Код',
  'node.error.what': 'Действие',
  'node.error.where': 'Место',
  'node.error.when': 'Время',
  'node.error.original': 'Исходное действие',
  'node.log.title': 'Журнал ноды',
  'node.log.all': 'Все строки',
  'node.log.warnings': 'Предупреждения и ошибки',
  'node.log.filter': 'Какие строки',
  'node.log.copy': 'Скопировать видимое',
  'node.log.offline':
    'Журнал можно прочитать, когда нода в сети. Ниже — то, что было загружено раньше.',
  'node.log.empty': 'Записей в журнале нет.',
  'node.log.loading': 'Загружаем журнал ноды…',
  'node.error.ownerOnly': 'Доверять папке может только владелец ноды.',
  'node.error.gitTimeout': 'Git на ноде не ответил вовремя. Компьютер с нодой может быть занят.',
  'node.error.operationTimeout':
    'Операция на ноде не завершилась вовремя. Компьютер с нодой может быть занят.',
  'node.error.connectionTimeout':
    'Подключение к ноде не завершилось вовремя. Компьютер с нодой может быть занят.',
  'node.error.controlTimeout':
    'Локальное управление нодой не ответило вовремя. Компьютер с нодой может быть занят.',
  'node.error.tooOld': 'Эта версия ноды не поддерживает эту операцию. Обновите ноду.',
  'node.error.providerMissing':
    'На ноде недоступен нужный провайдер. Проверьте, что он установлен и настроен.',
  'node.file.waitingForNode': 'Файл откроется, когда нода вернётся.',
  'node.file.retry': 'Повторить',
  'node.error.details': 'Подробности',
  'node.analysis.restart': 'Перезапустить анализ',
  'node.analysis.stopped': 'остановлен: {reason}',

  'node.analysis.title': 'Анализ кода',
  'node.analysis.untrusted': 'папка не доверенная',
  'node.analysis.notSetUp': 'не настроен в этом проекте',
  'node.analysis.failed': 'ошибка',
  'node.analysis.starting': 'запускается',
  'node.analysis.running': 'работает',
  'node.analysis.loading': 'Анализ кода запускается…',
  'node.analysis.off': 'Анализ кода отключён для этого файла',
  'node.analysis.error': 'Ошибка анализа кода',
  'node.analysis.trustNeeded': 'Анализ кода: папка не доверенная',
  'node.analysis.typescriptOnly': 'Анализ кода: только TypeScript. ESLint не настроен.',
  'node.analysis.summary': 'Анализ кода: {names}',
  'node.analysis.trust': 'Доверять этой папке…',
  'node.analysis.eslintHelp': 'Как настроить ESLint',

  'node.manager.failed': 'Команда завершилась с ошибкой',
  'node.manager.applied': 'Изменения применены',
  'node.manager.cancelled': 'Отменено',
  'node.manager.running': 'Выполняется',
  'node.commit.refresh': 'Обновить',
  'node.manager.contextUpdate':
    'Обновите ноду до 0.4.47 или новее, чтобы запускать команды из этого чата.',
  'node.manager.notSubmitted': 'Команда не передана на выполнение: {reason}',
  'node.manager.permissionChanged': 'Права на команды изменились. Запросите команду заново.',

  'requests.refresh': 'Обновить запросы',
  'debug.launchUnknown':
    'Результат запуска неизвестен. Подключитесь снова и проверьте сессии отладки, прежде чем запускать ещё раз.',
  'debug.launchMissing': 'Программа не найдена. Проверьте путь относительно папки.',
  'debug.followNoMatches': 'В записанных шагах это значение не найдено.',
  'node.chat.deleteHint':
    'Удалить эту сессию и её историю с ноды? Файлы в её папке останутся без изменений.',
  'node.search.invalidRegex': 'Проверьте регулярное выражение и повторите поиск.',
  'node.lsp.locations': 'Места в коде: {count}',
  'node.lsp.noLocations': 'Совпадений нет',
  'node.lsp.count': 'Диагностика: {count}',
  'node.lsp.loading': 'Анализ кода…',
  'node.lsp.error': 'Анализ кода недоступен: {message}',
  'node.lsp.retry': 'Повторить',
  'node.lsp.untrusted':
    'Для запуска языковых серверов нужно разрешить выполнение кода проекта в этой папке.',
  'node.lsp.trust': 'Доверять папке',
  'node.lsp.missing': 'Языковой сервер не установлен. Установите на ноде:',
  'node.lsp.copy': 'Скопировать команду',
  'node.lsp.install': 'Установить популярные серверы',
  'node.lsp.eslintMissing':
    'В проекте не установлен или не настроен ESLint. Анализ TypeScript остаётся доступным.',
  'node.lsp.noDiagnostics': 'Замечаний нет',
  'node.lsp.references': 'Найти использования {name}',

  'debug.stopAtStart': 'Остановиться при запуске',
  'debug.pausedAtStart': 'Остановлено при запуске',
  'node.disconnectRevokeNotice':
    'Отключить это устройство и отозвать его ключ на ноде? Остальные устройства останутся подключёнными.',
  'node.tools.callPlace': 'на {device}',
  'node.tools.askedAgent': 'Задача агенту {agent}',
  'node.tools.runner': 'Выполняется в Obsidian на устройстве {device}',
  'node.tools.noRunner': 'К ноде сейчас не подключено ни одного устройства с Obsidian',
  'node.tools.nodeAgent': 'Агент ноды',
  'node.tools.modes':
    'Выкл. — недоступно. Спрашивать — нужно одобрение. Авто — выполняется самостоятельно.',
  'node.tools.waiting': 'Ожидание Obsidian',
  'node.tools.executing': 'Выполняется в Obsidian',
  'node.tools.unknown':
    'Не удалось подтвердить результат действия. Проверьте затронутые файлы, прежде чем запрашивать его снова.',
  'node.actionDeniedByOwner': 'Пользователь отклонил действие',
  'streamB.runSummary.renameChat.done': 'Чат переименован',
  'streamB.runSummary.renameChat.running': 'Переименовывает чат',
  'streamB.runSummary.renameChat.waiting': 'Просит переименовать чат',
  'streamB.runSummary.move.done': 'Перемещено',
  'streamB.runSummary.move.running': 'Перемещение',
  'streamB.runSummary.move.waiting': 'Запрошено перемещение',
  'node.disconnectTokenNotice':
    'Удалить сохранённое подключение этого устройства? Его ключ на ноде останется действующим. Чтобы запретить доступ с этим ключом, отзовите ключ устройства в списке токенов ноды.',
  'node.error.requestMissing': 'Этого запроса больше нет на ноде.',
  'debug.frameSourceUnavailable': 'Для этого кадра нет доступного исходного кода в этой папке.',
  'node.delegation.updateRequired':
    'Эту ноду нужно обновить, чтобы она могла принимать задачи из чатов',
  'node.files.directoryDeleteSummary': 'Удалить папку {path}: {files}, {folders}?',
  'node.files.directoryMoveSummary':
    'Переместить папку {path} ({files}, {folders}) в {destination}?',
  'node.files.showFiles': 'Показать файлы',
  'node.files.uncommitted': 'Не закоммичен',
  'node.files.untracked': 'Не отслеживается',
  'node.files.gitStatusUnavailable': 'Статус Git недоступен',
  'node.files.gitRecoveryWarning':
    'Содержимое незакоммиченных и неотслеживаемых файлов нельзя восстановить из Git.',
  'node.files.fileCount': {
    one: '{count} файл',
    few: '{count} файла',
    many: '{count} файлов',
    other: '{count} файла',
  },
  'node.files.folderCount': {
    one: '{count} папка',
    few: '{count} папки',
    many: '{count} папок',
    other: '{count} папки',
  },
  'node.files.renameAction': 'Переименовать',
  'node.files.moveAction': 'Переместить',
  'node.files.directoryConfirm': 'Удалить папку {path}? Будут удалены все перечисленные элементы:',
  'node.files.directoryMoveConfirm':
    'Переместить папку {path} в {destination}? Будут перемещены все перечисленные элементы:',
  'node.files.gitLock': 'Блокировка рабочего дерева Git',
  'node.localRunning': 'AbeleNode работает на этом компьютере',
  'node.files.nameOnly': 'Введите имя файла без папок.',
  'node.files.attachMessage':
    'Показать другие рабочие деревья репозитория и разрешить редактирование файлов в выбранном? Для запуска агентов по-прежнему нужно отдельное разрешение.',
  'node.files.saveLocked': 'Сохранение здесь заблокировано',
  'node.files.newFile': 'Новый файл…',
  'node.files.newFolder': 'Новая папка…',
  'node.files.rename': 'Переименовать…',
  'node.files.move': 'Переместить…',
  'node.files.delete': 'Удалить…',
  'node.files.deleteConfirm': 'Удалить {path}? Файл будет удалён из этой папки.',
  'node.files.allowEditing':
    'Разрешить создание, редактирование, перемещение и удаление файлов в этом рабочем дереве? Это не разрешает запуск агентов.',
  'node.files.worktreeBusyTitle': 'Рабочее дерево занято',
  'node.files.worktreeBusy':
    'Рабочее дерево используют: {holders}. Перед удалением остановите его сессии.',
  'node.files.unknownHolder': 'другая операция на ноде',
  'node.files.stopSessions': 'Остановить эти сессии',
  'node.files.sessionsStopped':
    'Сессии остановлены. Когда они завершат остановку, снова выберите удаление рабочего дерева.',
  'node.error.busy': 'Ресурс занят. Дождитесь завершения текущей операции и повторите попытку.',
  'node.error.busyStage':
    'Не удалось добавить файлы в индекс: рабочее дерево занято. Дождитесь завершения текущего действия и повторите попытку.',
  'node.error.busyChat':
    'Не удалось начать новый чат: папка или рабочее дерево занято. Дождитесь завершения текущего действия и повторите попытку.',
  'node.error.busyRead':
    'Редактирование остановлено. Не удалось перечитать файл: рабочее дерево занято. Обновите его после завершения текущего действия.',
  'node.error.workspaceDirty':
    'В рабочем дереве есть незакоммиченные изменения. Закоммитьте или отбросьте их, прежде чем удалять его.',
  'node.codeLineUnavailable': 'Строки, на которые ведёт ссылка, больше не существуют в этом файле.',
  'image.timeLimit.label': 'Лимит времени генерации изображений',
  'image.timeLimit.unlimited': 'Без ограничения',
  'image.timeLimit.minutes': '{minutes} мин.',
  'image.timeLimit.error':
    'Запрос изображения достиг лимита {minutes} мин. Измените его в Настройки → ИИ → Модели → Лимит времени генерации изображений.',

  'node.delegation.activity': 'Ход работы и отчёты',
  'node.delegation.done': 'Готово',
  'node.delegation.working': 'Работает',
  'node.delegation.unknown': 'Остановлен; результат неизвестен',
  'maps.lightAddressExample': 'https://tiles.example.com/{z}/{x}/{y}.png',
  'maps.darkAddressExample': 'https://tiles.example.com/dark/{z}/{x}/{y}.png',
  'node.error.size': 'Запрос слишком большой. Уменьшите его размер и повторите попытку.',
  'node.error.route':
    'Адрес ноды отклонён. Проверьте, какой адрес разрешён приглашением для сопряжения.',

  'node.error.tls':
    'Не удалось безопасно подключиться к ноде. Проверьте адрес, сертификат и соединение.',
  'node.error.access': 'Нода отказала в доступе. Повторите сопряжение или проверьте разрешения.',
  'node.error.unknownOutcome':
    'Результат неизвестен. Обновите данные и проверьте, что произошло, прежде чем повторять.',
  'node.error.outputLimit':
    'Нода вернула слишком много данных. Сузьте запрос или используйте постраничный вывод.',
  'node.error.limit': 'На ноде достигнут лимит. Подождите перед повторной попыткой.',
  'node.error.debugger': 'Отладчик недоступен. Проверьте настройки отладки и подключитесь снова.',
  'node.error.generic':
    'Нода не смогла выполнить запрос. Проверьте подробности перед повторной попыткой.',
  'node.error.connection': 'Нода отключена. Проверьте соединение и подключитесь снова.',
  'node.error.pairing':
    'Не удалось завершить сопряжение. Проверьте приглашение и повторите попытку.',
  'node.error.identity':
    'Нода или место на ней изменились. Проверьте, что это та самая нода, и подключитесь снова.',
  'node.error.stale': 'Данные изменились. Обновите их перед повторной попыткой.',
  'node.error.staleResource':
    'Папка или рабочее дерево изменились. Обновите список и выберите их снова.',
  'node.error.folderUnavailable':
    'Эта папка больше недоступна на ноде. Возможно, её удалили или она больше не является репозиторием.',
  'node.error.folderIdentityChanged':
    'Папка на диске больше не совпадает с той, которую запомнила нода. Подтвердите её, чтобы снова работать с ней.',
  'node.folderConfirmIdentity': 'Подтвердить папку',
  'node.files.holderWorktree': 'рабочее дерево {name}',
  'node.files.holderSession': 'сессия {title}',
  'node.files.holderRun': 'активный запуск {title}',
  'node.files.holderDeletion': 'операция удаления рабочего дерева',
  'node.files.folderRemovalBusy':
    'Папку нельзя убрать из ноды, пока её используют: {holders}. Остановите сессии или удалите рабочие деревья и попробуйте снова.',
  'node.folderRefreshed':
    'Папка обновлена. Нажмите «Создать» ещё раз, чтобы создать указанную папку.',
  'node.error.trust':
    'Эта папка не является доверенной. Проверьте настройки доверия перед продолжением.',
  'node.error.unavailable': 'Эта функция недоступна. Проверьте настройки и версию ноды.',

  'kit.cancel': 'Отмена',
  'kit.delete': 'Удалить',
  'kit.deleteTooltip': 'Удалить',
  'kit.cancelTooltip': 'Закрыть без изменений',
  'kit.filename': 'имя файла',
  'kit.create': 'Создать',
  'kit.submitTooltip': 'Продолжить с этим текстом',
  'kit.where': 'Расположение',
  'kit.allLevels': 'Показать все уровни',
  'kit.empty': 'Пока ничего нет',
  'kit.noMatches': 'Ничего не найдено',
  'kit.loading': 'Загрузка…',
  'kit.loadError': 'Не удалось загрузить список',
  'kit.details': 'Подробности',
  'kit.noEvents': 'Пока нет событий',
  'kit.sourceMissing': 'Источник недоступен',
  'kit.saveError': 'Не удалось сохранить',
  'kit.progress': 'Ход выполнения',
  'kit.clear': 'Снять выделение',
  'kit.selectAll': 'Выбрать всё',
  'kit.chooseNone': 'Снять выделение со всех',
  'kit.chooseAll': 'Выбрать все элементы',
  'kit.chooseIcon': 'Выбрать значок',
  'kit.searchIcons': 'Поиск значков, например calendar',
  'kit.noIcon': 'Нет значков с названием, похожим на «{query}».',
  'kit.refreshing': 'Обновление…',
  'kit.objectMissing': 'Объект недоступен',
  'kit.objectError': 'Не удалось загрузить объект',
  'kit.waiting': 'Ожидание вашего ответа',
  'kit.closeSearch': 'Закрыть поиск',
  'kit.folder': 'Папка',
  'kit.scope': 'Область',
  'kit.unknown': 'Неизвестно',
  'kit.removeNote': 'Убрать эту заметку',
  'kit.copyPath': 'Копировать полный путь',
  'kit.reveal': 'Показать в проводнике',
  'kit.targetMissing': 'Объект недоступен',
  'kit.vaultRoot': 'Корень хранилища',
  'kit.previousMonth': 'Предыдущий месяц',
  'kit.dateRange': 'Выбрать период',
  'kit.nextMonth': 'Следующий месяц',
  'kit.noQuote': 'Нет текста цитаты',
  'kit.collapseQuote': 'Свернуть цитату',
  'kit.expandQuote': 'Развернуть цитату',
  'kit.exactTime': 'Точное время',
  'kit.working': 'Выполняется',
  'kit.done': 'Готово',
  'kit.failed': 'Ошибка',
  'kit.skipped': 'Без изменений',
  'kit.errors': 'Ошибки',
  'kit.moreBelow': 'Продолжение ниже',
  'kit.selection': 'Выделение',
  'kit.moreActions': 'Другие действия',
  'kit.showRest': 'Показать оставшуюся часть списка',
  'kit.showMore': {
    one: 'Показать ещё {count}',
    few: 'Показать ещё {count}',
    many: 'Показать ещё {count}',
    other: 'Показать ещё {count}',
  },
  'kit.underlineOn': 'Подчёркивание включено',
  'kit.underlineOff': 'Подчёркивание выключено',
  'kit.underline': 'Подчеркнуть аннотацию',
  'kit.savingColour': 'Сохранение цвета',
  'kit.selectionMissing': 'Выделение недоступно',
  'kit.noColour': 'Без цвета',
  'kit.savingNamedColour': 'Сохранение: {colour}…',
  'kit.colourDisabled': 'Здесь нельзя изменить цвет',
  'kit.waveform': 'Звуковая волна',
  'kit.colour.grey': 'Серый',
  'kit.colour.red': 'Красный',
  'kit.colour.orange': 'Оранжевый',
  'kit.colour.yellow': 'Жёлтый',
  'kit.colour.green': 'Зелёный',
  'kit.colour.cyan': 'Голубой',
  'kit.colour.blue': 'Синий',
  'kit.colour.purple': 'Фиолетовый',
  'kit.colour.pink': 'Розовый',
  'settings.tabs.tasks': 'Задачи',
  'settings.tabs.logs': 'Журналы событий',
  'settings.tabs.journals': 'Дневники',
  'settings.tabs.calendars': 'Календари',
  'settings.tabs.finance': 'Финансы',
  'settings.tabs.timeTracking': 'Учёт времени',
  'settings.tabs.ai': 'ИИ-агент',
  'settings.tabs.scripts': 'Скрипты',
  'settings.tabs.links': 'Ссылки',
  'settings.tabs.github': 'Git-хостинг',
  'settings.tabs.nodes': 'Ноды',
  'settings.tabs.reader': 'Книги',
  'settings.tabs.quickButton': 'Быстрая кнопка',
  'settings.tabs.headerButtons': 'Кнопки заголовка',
  'settings.tabs.linter': 'Проверка заметок',
  'settings.tabs.transfer': 'Перенос',
  'settings.tabs.sync': 'Синхронизация',
  'settings.tabs.other': 'Другое',
  'settings.groups.notes': 'Заметки',
  'settings.groups.moneyTime': 'Деньги и время',
  'settings.groups.agents': 'Агенты',
  'settings.groups.buttons': 'Кнопки',
  'settings.groups.data': 'Данные',
  'settings.documentation': 'Документация',
  'settings.documentationTooltip': 'Закрыть настройки и прочитать об этой вкладке',
  'settings.englishDocs': 'Документация на английском языке',
  'kit.imageMissing': 'Изображение недоступно',
  'kit.loadingImage': 'Загрузка изображения…',
  'kit.deviceMissing': 'Недоступно на этом устройстве',
  'kit.hideDetail': 'Скрыть: {label}',
  'kit.showDetail': 'Показать: {label}',
  'kit.description': 'описание',
  'kit.openSource': 'Открыть источник: {title}',
  'kit.retry': 'Повторить: {title}',
  'kit.moreIcons': 'Ещё {count} значков ниже',
  'kit.image': 'изображение',
  'kit.imageMissingNamed': 'Изображение недоступно: {name}',
  'kit.previewImage': 'Просмотр: {name}',
  'kit.inputLoading': 'Загружаю',
  'kit.partOf': '{shown} из {total}',
  'kit.workspace': 'Рабочее пространство: {name}',
  'kit.qrCode': 'QR-код',
  'kit.askSelection': 'Спросить агента об этом в новом чате',
  'kit.addSelection': 'Добавить в открытый чат',
  'node.trust.title': 'Доверять этой папке для работы агентов?',
  'node.trust.message':
    'Агенты смогут запускать команды и менять файлы в {path}. Доверяйте папке, только если знаете её содержимое. За работой агента можно следить в чате и остановить его там.',
  'node.trust.allow': 'Доверять папке',
  'node.chat.closeTab':
    'Закрыть вкладку — сессия останется на ноде. Откройте её на панели нод, чтобы следить за работой или остановить её.',
  'kit.noteSelection': 'Вставить в последнюю открытую заметку',
  'kit.linkSelection': 'Копировать ссылку на эти строки',
  'kit.saving': 'Сохранение…',
  'commands.convert-drawings-to-canvases': 'Преобразовать старые рисунки в холсты',
  'drawing.conversion-result':
    'Рисунки: преобразовано {converted}, уже преобразовано {existing}, ошибок {failed}. Оригиналы сохранены.',
  'commands.migrate-excalidraw-drawing': 'Перенести этот рисунок Excalidraw на холст',
  'commands.migrate-excalidraw-vault': 'Перенести все рисунки Excalidraw на холсты',
  'commands.new-canvas': 'Новый холст',
  'commands.open-canvas-viewer': 'Открыть текущий холст в просмотрщике диаграмм',
  'commands.open-changelog': 'Открыть историю изменений',
  'commands.cycle-checkbox-state': 'Переключить состояние флажка',
  'commands.insert-columns': 'Вставить столбцы',
  'commands.column-options': 'Параметры столбцов',
  'commands.remove-columns': 'Удалить столбцы',
  'commands.add-text-comment': 'Добавить комментарий',
  'commands.open-node-repository': 'Открыть репозиторий ноды',
  'commands.chat-about-github-item': 'Обсудить этот элемент GitHub',
  'commands.open-github-repository': 'Открыть репозиторий GitHub…',
  'commands.show-github-notifications': 'Показать уведомления GitHub',
  'commands.open-github-link': 'Открыть ссылку или элемент GitHub',
  'commands.copy-link-to-lines': 'Скопировать ссылку на выбранные строки',
  'commands.copy-link-with-text': 'Скопировать ссылку с текстом',
  'commands.linter-open': 'Открыть проверку заметок',
  'commands.linter-lint-note': 'Проверить текущую заметку',
  'commands.linter-lint-folder': 'Проверить папку…',
  'commands.linter-lint-vault': 'Проверить всё хранилище',
  'commands.sync-now': 'Синхронизировать сейчас',
  'commands.sync-pause-resume': 'Приостановить или возобновить синхронизацию',
  'commands.sync-log': 'Открыть настройки синхронизации',
  'commands.sync-deleted-files': 'Открыть удалённые файлы',
  'commands.reader-toggle-eink': 'Переключить режим E-ink для книг на этом устройстве',
  'commands.reader-toggle-zen': 'Переключить дзен-режим для книг на этом устройстве',
  'commands.open-requests': 'Открыть запросы',
  'commands.import-requests': 'Импортировать запросы из буфера обмена',
  'commands.new-presentation': 'Новая презентация',
  'commands.open-presentation': 'Открыть презентацию',
  'commands.preview-presentation': 'Предпросмотр презентации рядом с редактором',
  'commands.play-presentation': 'Запустить презентацию',
  'commands.present-presentation': 'Показать презентацию с экраном докладчика',
  'commands.show-open-chats': 'Показать открытые чаты',
  'commands.agents': 'Агенты',
  'ribbon.agents': 'Агенты',
  'commands.comment-here': 'Прокомментировать здесь',
  'commands.show-ai-sidebar': 'Показать боковую панель чата с ИИ',
  'commands.find-in-chat': 'Найти в текущем чате',
  'commands.search-all-chats': 'Поиск по всем чатам',
  'commands.chat-close-tab': 'Закрыть текущую вкладку чата',
  'commands.chat-reopen-tab': 'Открыть последнюю закрытую вкладку чата',
  'commands.chat-next-tab': 'Перейти к следующей вкладке чата',
  'commands.chat-previous-tab': 'Перейти к предыдущей вкладке чата',
  'ribbon.show-ai-chat': 'Показать чат с ИИ',
  'commands.voice-input': 'Продиктовать в заметку',
  'commands.show-script-runs': 'Показать запуски скриптов',
  'commands.open-documentation': 'Открыть документацию',
  'commands.open-quick-menu': 'Открыть быстрое меню',
  'commands.show-script-api': 'Показать справочник API скриптов',
  'commands.review-key-destinations': 'Проверить, куда разрешено отправлять ключи',
  'commands.create-task': 'Создать новую задачу',
  'commands.create-task-and-insert-link': 'Создать новую задачу и вставить в текущую заметку',
  'commands.find-and-replace':
    'Найти и заменить в свойствах и содержимом всех заметок, соответствующих условиям',
  'commands.import-files': 'Импортировать файлы в хранилище',
  'commands.save-media': 'Сохранить медиафайлы из интернета в хранилище',
  'commands.shrink-pictures': 'Ужать изображения в хранилище',
  'commands.unused-media': 'Найти и удалить неиспользуемые медиафайлы',
  'commands.deduplicate-media': 'Удалить дубликаты медиавложений',
  'commands.migrate-from-dataview': 'Перенести задачи из Dataview',
  'commands.migrate-from-firefly': 'Перенести данные из Firefly III',
  'commands.create-transaction': 'Создать новую операцию',
  'commands.create-transaction-and-insert-link':
    'Создать новую операцию и вставить в текущую заметку',
  'commands.show-timeline-sidebar': 'Показать боковую панель хронологии',
  'commands.migrate-dataview-fields': 'Перенести поля Dataview',
  'commands.show-todo-sidebar': 'Показать боковую панель задач',
  'commands.show-finance-sidebar': 'Показать боковую панель финансов',
  'commands.show-accounts-sidebar': 'Показать боковую панель счетов',
  'commands.migrate-from-toggl': 'Перенести записи времени из Toggl',
  'commands.show-time-tracking-sidebar': 'Показать боковую панель учёта времени',
  'commands.start-timer': 'Запустить таймер для текущей заметки',
  'commands.stop-timer': 'Остановить активный таймер',
  'commands.paste-from-clipboard': 'Вставить из буфера обмена в позицию курсора',
  'commands.create-note-from-template': 'Создать заметку из шаблона',
  'commands.create-note-in-group': 'Создать заметку в группе',
  'commands.replace-note-with-template': 'Заменить текущую заметку шаблоном',
  'commands.insert-template-at-cursor': 'Вставить шаблон в позицию курсора',
  'commands.insert-gallery': 'Вставить галерею изображений',
  'commands.convert-images-to-galleries': 'Преобразовать изображения на странице в галереи',
  'commands.reindex-footnotes': 'Перенумеровать сноски',
  'commands.insert-highlight': 'Вставить цветовое выделение',
  'commands.remove-highlight': 'Удалить цветовое выделение',
  'commands.set-cover-from-first-media':
    'Установить обложку из первого изображения или видео в заметке',
  'commands.open-today-daily-note': 'Открыть сегодняшнюю ежедневную заметку',
  'commands.create-css-snippet': 'Создать CSS-фрагмент',
  'commands.reload-css-snippets': 'Перезагрузить CSS-фрагменты',
  'commands.create-script': 'Создать скрипт',
  'ribbon.show-timeline-sidebar': 'Показать боковую панель хронологии',
  'ribbon.show-todo-sidebar': 'Показать боковую панель задач',
  'ribbon.show-finance-sidebar': 'Показать боковую панель финансов',
  'ribbon.show-time-tracking': 'Показать учёт времени',
  'ribbon.show-script-runs': 'Показать запуски скриптов',
  'commands.open-node': 'Открыть ноду',
  'ribbon.node': 'Нода',
  'commands.toggle-zen-mode': 'Переключить дзен-режим',
  'commands.add-to-agent-context': 'Добавить в контекст агента',
  'commands.chat-about-current-note': 'Обсудить это',
  'commands.attach-note-to-chat': 'Прикрепить к чату',
  'commands.attach-chat-to-current-note': 'Прикрепить чат к заметке',
  'commands.copy-note-wikilink': 'Скопировать вики-ссылку',
  'commands.review-scripts': 'Проверить скрипты, ожидающие подтверждения',
  'commands.script': 'Скрипт: {name}',
  'settings.nodes.title': 'Ноды',
  'settings.nodes.description':
    'Компьютеры, на которых агент может работать для вас: откройте ноду, выберите проект, наблюдайте за работой и отвечайте здесь. Их ключи и история остаются на этом устройстве.',
  'settings.nodes.check': 'Проверить соединение этого устройства с нодой',
  'settings.nodes.open': 'Открыть сессию',
  'settings.nodes.openTip': 'Выбрать сессию или управлять проектами и рабочими пространствами',
  'settings.nodes.more': 'Сопряжение, доступ к отладчику, удаление',
  'settings.nodes.pairTitle': 'Подключить ноду на другом компьютере',
  'settings.nodes.pairDesc':
    'Удалённый компьютер или сервер — по приглашению с него. Устройство с отозванным доступом подключается заново таким же способом.',
  'settings.nodes.pair': 'Подключить',
  'settings.nodes.pairTip':
    'Отсканировать или вставить приглашение; подключиться заново или проверить изменившийся ключ ноды',
  'settings.nodes.addTitle': 'Добавить ноду на этом компьютере',
  'settings.nodes.addDesc': 'Работающая здесь нода — по её токену.',
  'settings.nodes.add': 'Добавить',
  'settings.nodes.addTip': 'Задать имя ноды здесь и вставить её токен',
  'settings.nodes.traceTitle': 'Заметки о записанных запусках',
  'settings.nodes.traceDesc':
    'Папка для заметок о запусках, записанных отладчиком вами или агентом: папка хранилища или любая папка на компьютере по полному пути. Сама запись остаётся на ноде.',
  'settings.nodes.traceExample': 'например, Trace',
  'settings.nodes.traceFolder': 'Папка заметок о записанных запусках',
  'settings.nodes.chooseFolderTip': 'Выбрать папку на этом компьютере — в хранилище или вне его',
  'settings.nodes.chooseFolder': 'Выбрать папку заметок о записанных запусках',
  'settings.nodes.name': 'Имя',
  'settings.nodes.nameDesc': 'Как эта нода называется на этом устройстве.',
  'settings.nodes.localPlaceholder': 'Локальная нода',
  'settings.nodes.label': 'Имя ноды',
  'settings.nodes.address': 'Адрес',
  'settings.nodes.addressDesc':
    'Только адрес этого компьютера; другой компьютер подключается через сопряжение.',
  'settings.nodes.url': 'URL ноды',
  'settings.nodes.token': 'Токен',
  'settings.nodes.tokenDesc':
    'Токен, который выводит abele-node token create. Хранится только в связке ключей этого устройства.',
  'settings.nodes.pasteToken': 'Вставьте токен',
  'settings.nodes.installationToken': 'Токен установки ноды',
  'settings.nodes.cancel': 'Отмена',
  'settings.nodes.cancelTip': 'Закрыть, ничего не добавляя',
  'settings.nodes.authenticateTip':
    'Проверить токен и закрепить эту локальную ноду на этом устройстве',
  'settings.nodes.untitledChat': 'Чат без названия',
  'settings.nodes.unavailable': 'Нода недоступна',
  'settings.nodes.added': 'Подключено. Откройте сессию здесь или в меню нового чата.',
  'settings.nodes.connected': 'Подключено',
  'settings.nodes.connecting': 'Подключение…',
  'settings.nodes.disconnected': 'Не подключено',
  'settings.nodes.repair': 'Сопряжение / повторное подключение',
  'settings.nodes.remove': 'Удалить',
  'settings.nodes.removed':
    'Подключение удалено с этого устройства. История на ноде и ключ доступа к ней не изменены.',
  'commands.insert-columns-two': 'Вставить два равных столбца',
  'commands.insert-columns-three': 'Вставить три равных столбца',
  'commands.insert-columns-aside': 'Вставить текст с боковой колонкой',
  'ribbon.agentsStatus': 'Агенты · Требуют внимания: {attention}. Работают: {running}',
  'ribbon.agentsStatusIncomplete':
    'Агенты · Требуют внимания: {attention}. Работают: {running} · Некоторые разговоры не удалось проверить',
  'settings.AiSettings.general.c910d474': 'Общие',
  'settings.AiSettings.models.d17d2d78': 'Модели',
  'settings.AiSettings.agents.279b44d2': 'Агенты',
  'settings.AiSettings.prompts.5f2e66e6': 'Промпты',
  'settings.AttachmentRulesSettings.attachment_folders.4ec7937c': 'Папки вложений',
  'settings.AttachmentRulesSettings.files_pasted_or_dropped_into.8c0c906d':
    'Файлы, вставленные или перетащенные в заметку из этих папок, попадают в папку, указанную в правиле. Действует правило самой вложенной папки.',
  'settings.imageImport.title': 'Сжимать вставленные изображения',
  'settings.imageImport.description':
    'Сжимать внешние изображения при сохранении во вложения и оставлять только версию меньшего объёма.',
  'settings.imageImport.largestSide': 'Длинная сторона',
  'settings.imageImport.pixels': '{value} пикс.',
  'settings.imageImport.keepSize': 'Сохранить размер',
  'settings.AttachmentRulesSettings.add_a_rule.bed79361': 'Добавить правило',
  'settings.AttachmentRulesSettings.notes_in.af0c6387': 'Заметки в',
  'settings.AttachmentRulesSettings.notes_folder.b8c1e974': 'Папка заметок',
  'settings.AttachmentRulesSettings.folder.74ccd433': 'Папка',
  'settings.AttachmentRulesSettings.remove_this_rule.00612239': 'Удалить это правило',
  'settings.AttachmentRulesSettings.attachments_go_to.7b114ade': 'Сохранять вложения в',
  'settings.AttachmentRulesSettings.attachment_folder.fce49098': 'Папка вложений',
  'settings.AttachmentRulesSettings.subfolder_name.f381c5ab': 'Имя подпапки',
  'settings.AttachmentRulesSettings.no_rules_attachments_follow_obsidian.e2ae55a7':
    'Правил нет: вложения сохраняются по настройке Obsidian.',
  'settings.AttachmentRulesSettings.add_a_folder_rule.879a8360': 'Добавить правило для папки',
  'settings.AttachmentRulesSettings.same_folder_as_the_note.32781177': 'Та же папка, что и заметка',
  'settings.AttachmentRulesSettings.in_the_folder_specified_below.952cbb55':
    'В папке, указанной ниже',
  'settings.AttachmentRulesSettings.in_subfolder_under_the_note.86da3483':
    'В подпапке папки заметки',
  'settings.AttachmentRulesSettings.whole_vault.cb44fe25': 'Всё хранилище',
  'settings.CalendarsSettings.calendars.e0b2b00c': 'Календари',
  'settings.CalendarsSettings.events_from_google_icloud_outlook.9b493b4b':
    'События из Google, iCloud, Outlook или любого сервера CalDAV показываются рядом с задачами: в календаре на боковой панели, в хронологии и в ежедневной заметке. Только для чтения: в календарь ничего не записывается, а заметка создаётся, только если вы сами попросите об этом в событии.',
  'settings.CalendarsSettings.read_every_minutes.f4ca625e': 'Интервал обновления (мин)',
  'settings.CalendarsSettings.when_obsidian_starts_then_this.44513cbf':
    'Календари обновляются при запуске Obsidian и затем с заданным интервалом. Минимальный интервал — {value0}. Google обновляет данные по ссылке лишь раз в несколько часов.',
  'settings.CalendarsSettings.read_now.20d8b246': 'Обновить сейчас',
  'settings.CalendarsSettings.read_every_calendar_that_is.7c3924c9':
    'Обновить все отображаемые календари сейчас',
  'settings.CalendarsSettings.no_calendar_is_shown_yet.ab997e6f':
    'Ни один календарь пока не показывается',
  'settings.CalendarsSettings.your_calendars.80ca6c5e': 'Ваши календари',
  'settings.CalendarsSettings.not_read.e4f441c4': 'Не прочитано: ',
  'settings.CalendarsSettings.change_this_calendar.a6ced910': 'Изменить этот календарь',
  'settings.CalendarsSettings.add_another_calendar.744b9f9c': 'Добавить ещё один календарь',
  'settings.CalendarsSettings.no_calendars_yet.0097b3fe': 'Календарей пока нет',
  'settings.CalendarsSettings.a_secret_link_from_google.21e49135':
    'Секретная ссылка из Google, iCloud или Outlook либо аккаунт CalDAV.',
  'settings.CalendarsSettings.add_calendar.9067e0e8': 'Добавить календарь',
  'settings.CalendarsSettings.add_a_calendar_to_show.6973ff63':
    'Добавить календарь, чтобы видеть его рядом с задачами',
  'settings.CalendarsSettings.name.dcd1d522': 'Название',
  'settings.CalendarsSettings.shown_beside_each_of_its.c8dbf6ee':
    'Показывается рядом с каждым его событием.',
  'settings.CalendarsSettings.e_g_work.7f2ce0de': 'например, {literal0}',
  'settings.CalendarsSettings.colour.3a9dfa58': 'Цвет',
  'settings.CalendarsSettings.its_events_are_marked_with.16eafb54':
    'Этим цветом отмечены его события.',
  'settings.CalendarsSettings.connected_by.9952ce52': 'Способ подключения',
  'settings.CalendarsSettings.a_secret_link_to_the.9b051a7d':
    'Секретная ссылка на календарь или аккаунт CalDAV с именем пользователя и паролем.',
  'settings.CalendarsSettings.link.a6a32dbc': 'Ссылка',
  'settings.CalendarsSettings.forget_the_link.45aee758': 'Удалить ссылку',
  'settings.CalendarsSettings.server.aef7de28': 'Сервер',
  'settings.CalendarsSettings.the_caldav_address_https_caldav.b4d38d72':
    'Адрес CalDAV: {literal0} для iCloud, {literal1} для Fastmail, адрес вашего Nextcloud для Nextcloud.',
  'settings.CalendarsSettings.username.e3b89e9d': 'Имя пользователя',
  'settings.CalendarsSettings.for_icloud_the_email_of.c5355f7f':
    'Для iCloud — адрес почты аккаунта Apple.',
  'settings.CalendarsSettings.password.e7cf3ef4': 'Пароль',
  'settings.CalendarsSettings.app_specific_password.ffcc8f77': 'Пароль приложения',
  'settings.CalendarsSettings.forget_the_password.9d745dd0': 'Удалить пароль',
  'settings.CalendarsSettings.calendar.d5d0a30b': 'Календарь',
  'settings.CalendarsSettings.one_calendar_of_the_account.562ef915':
    'Один календарь аккаунта или все сразу. «Найти календари» спросит у сервера, какие есть.',
  'settings.CalendarsSettings.find_calendars.d59c2286': 'Найти календари',
  'settings.CalendarsSettings.set_the_server_the_username.111eaa0a':
    'Сначала укажите сервер, имя пользователя и пароль',
  'settings.CalendarsSettings.ask_the_server_which_calendars.f73e27cb':
    'Спросить у сервера, какие календари есть в этом аккаунте',
  'settings.CalendarsSettings.delete.e2d0a549': 'Удалить',
  'settings.CalendarsSettings.delete_this_calendar_from_the.f4c43787':
    'Удалить календарь из настроек и его ключ из связки ключей',
  'settings.CalendarsSettings.done.11a6767d': 'Готово',
  'settings.CalendarsSettings.close_this_window_changes_are.91342d87':
    'Закрыть окно; изменения сохраняются сразу',
  'settings.CalendarsSettings.delete_the_calendar.e601c301': 'Удалить календарь',
  'settings.CalendarsSettings.delete_value_its_events_leave.e651a9e0':
    'Удалить {value0}? События исчезнут из списков, а из связки ключей будет удалено: {value1}. Сам календарь останется без изменений.',
  'settings.CalendarsSettings.google_the_calendar_s_settings.065b586e':
    'Google — откройте настройки календаря и скопируйте «Секретный адрес в формате iCal». iCloud — откройте общий доступ к календарю и скопируйте ссылку. Outlook — опубликуйте календарь и скопируйте ссылку ICS. Ссылка хранится в связке ключей. Любой, у кого она есть, может просматривать календарь.',
  'settings.CalendarsSettings.for_icloud_an_app_specific.7d624f48':
    'Для iCloud — пароль приложения, созданный на account.apple.com, а не пароль самого аккаунта. Хранится в связке ключей, а не в файле настроек.',
  'settings.CalendarsSettings.secret_link_ics.a3f8db65': 'Секретная ссылка (ICS)',
  'settings.CalendarsSettings.caldav_account.bb860701': 'Аккаунт CalDAV',
  'settings.CalendarsSettings.the_value_could_not_be.3daaa765':
    'Не удалось сохранить в связке ключей ({value0}): {value1}',
  'settings.CalendarsSettings.asking_the_server.fb689559': 'Запрос к серверу…',

  'settings.CalendarsSettings.the_account_has_no_calendar.a059bc95':
    'В аккаунте нет календаря с событиями.',
  'settings.CalendarsSettings.all_calendars_of_the_account.3b138d44': 'Все календари аккаунта',
  'settings.CalendarsSettings.just_now.7ddb44d8': 'только что',
  'settings.CalendarsSettings.value_min_ago.c85acd7d': '{value0} мин. назад',
  'settings.CalendarsSettings.not_shown.a08f0f94': 'Не показывается',
  'settings.CalendarsSettings.reading.874bfa5b': 'Чтение…',
  'settings.CalendarsSettings.no_password_yet.11f1e05e': 'Пароля пока нет',
  'settings.CalendarsSettings.no_link_yet.60e5be61': 'Ссылки пока нет',
  'settings.CalendarsSettings.could_not_be_read.51a02791': 'Не удалось прочитать',
  'settings.CalendarsSettings.not_read_yet.fbe841ea': 'Ещё не загружено',
  'settings.CalendarsSettings.reading_the_calendars.b8ec37a1': 'Загрузка календарей…',
  'settings.CalendarsSettings.value_of_the_calendars_could.c86147d0':
    'Не удалось прочитать календарей: {value0}. Причины указаны ниже.',
  'settings.CalendarsSettings.read_every_calendar_again_now.d8b13597':
    'Прочитать все календари прямо сейчас, не дожидаясь следующего обновления',
  'settings.FinanceSettings.transactions.3e5136fd': 'Операции',
  'settings.FinanceSettings.transaction_path_template.39b564b9': 'Шаблон пути операции',
  'settings.FinanceSettings.template_for_new_transaction_file.0e3740ec':
    'Шаблон пути для файлов новых операций. Если оставить пустым, существующие пути не изменятся, а новые операции будут создаваться в корне хранилища под своими названиями. Переменные: {literal0}, {literalDate}, {literal1}, {literal2}, {literal3}, {literal4}.',
  'settings.FinanceSettings.e_g_finance_transactions_date.1fe69c45': 'например, {literal1}',
  'settings.FinanceSettings.transaction_template_note.010eab6c': 'Заметка-шаблон операции',
  'settings.FinanceSettings.path_to_a_template_note.397b813a':
    'Путь к заметке-шаблону для новых операций.',
  'settings.FinanceSettings.path_to_template_note.18b70a08': 'Путь к заметке-шаблону',
  'settings.FinanceSettings.default_currency.67e65877': 'Валюта по умолчанию',
  'settings.FinanceSettings.default_currency_code_for_new.7d536f52':
    'Код валюты по умолчанию для новых операций.',
  'settings.FinanceSettings.e_g_eur.00afdaf5': 'например, {literal0}',
  'settings.FinanceSettings.pinned_currencies.b882d6bc': 'Закреплённые валюты',
  'settings.FinanceSettings.comma_separated_currencies_to_show.c63a2698':
    'Укажите через запятую валюты для сводки на боковой панели. Порядок сохранится.',
  'settings.FinanceSettings.e_g_eur_usd_gbp.768ebc64': 'например, {literal0}',
  'settings.FinanceSettings.exchange_rates.a1875e41': 'Курсы валют',
  'settings.FinanceSettings.fetch_today_s_rates.c175748e': 'Получить курсы на сегодня',
  'settings.FinanceSettings.once_a_day_from_a.73d47942':
    'Курсы загружаются раз в день из открытой таблицы без ключа. Данные хранилища не отправляются. Курсы нужны для подсчёта сумм в разных валютах и сортировки счетов по остатку.',
  'settings.FinanceSettings.show_sums_in.86b3b3d2': 'Показать суммы в',
  'settings.FinanceSettings.the_currency_a_sum_of.42c9988d':
    'В какой валюте показывать сумму нескольких валют.',
  'settings.FinanceSettings.rates.54dd2169': 'Курсы валют',
  'settings.FinanceSettings.fetch_today_s_rates_now.68e35189':
    'Загрузить курсы на сегодня прямо сейчас',
  'settings.FinanceSettings.firefly_iii_migration.59031cf7': 'Перенос из Firefly III',
  'settings.FinanceSettings.firefly_iii_url.3050cc31': 'URL Firefly III',
  'settings.FinanceSettings.base_url_of_your_firefly.f8d2bb5a':
    'Основной адрес вашего Firefly III.',
  'settings.FinanceSettings.e_g_https_firefly_example.6999e343': 'например, {literal1}',
  'settings.FinanceSettings.firefly_iii_token.45c3acb2': 'Токен Firefly III',
  'settings.FinanceSettings.personal_access_token_for_firefly.7deff96a':
    'Личный токен доступа к API Firefly III. Хранится в связке ключей, а не в файле настроек.',
  'settings.FinanceSettings.enter_your_firefly_iii_token.c1c8a788':
    'Введите свой токен Firefly III',
  'settings.FinanceSettings.forget_the_token.961a44b9': 'Удалить токен',
  'settings.FinanceSettings.accounts_folder.8f9b5bf3': 'Папка счетов',
  'settings.FinanceSettings.folder_for_account_notes_created.dab1fa98':
    'Папка для заметок о счетах, создаваемых при переносе.',
  'settings.FinanceSettings.enter_accounts_folder_path.93935780': 'Введите путь к папке счетов',
  'settings.FinanceSettings.categories_folder.60253c7c': 'Папка категорий',
  'settings.FinanceSettings.folder_for_category_notes_created.9f0764fe':
    'Папка для заметок о категориях, создаваемых при переносе.',
  'settings.FinanceSettings.enter_categories_folder_path.306fac3f':
    'Введите путь к папке категорий',
  'settings.FinanceSettings.fetching_today_s_rates.1182bcb9': 'Загрузка курсов на сегодня…',
  'settings.FinanceSettings.could_not_fetch_value.ae250f78': 'Не удалось получить: {value0}',
  'settings.FinanceSettings.not_fetched_yet.21ca804f': 'Курсы ещё не загружены.',
  'settings.FinanceSettings.could_not_update_since_value.9af0a0fc':
    'Не удаётся обновить с {value0}{value1}',
  'settings.FinanceSettings.from_value_value.11c05045': 'За {value0}, источник: {value1}',
  'settings.FinanceSettings.no_rate_for_value_left.b8718978':
    'Нет курса для {value0}: не учитывается в суммах',
  'settings.GithubAccessReport.token.d2089be6': 'Токен',
  'settings.GithubAccessReport.sent.c16bc82b': 'Отправлено',
  'settings.GithubAccessReport.not_sent.cd5f943d': 'Не отправлено',
  'settings.GithubAccessReport.refused.66b87354': 'Отклонено',
  'settings.GithubAccessReport.skipped.12698ce1': 'Пропущено',
  'settings.GithubAccessReport.a_fine_grained_personal_access.04646cce':
    'личный токен доступа с точечными разрешениями',
  'settings.GithubAccessReport.a_classic_personal_access_token.a9fcbcbc':
    'классический личный токен доступа',
  'settings.GithubAccessReport.an_oauth_token.4e87c03e': 'токен OAuth',
  'settings.GithubAccessReport.a_github_app_s_token.911c13a3': 'токен приложения GitHub',
  'settings.GithubAccessReport.a_token_of_a_kind.7af25278':
    'токен, вид которого GitHub не обозначает',
  'settings.GithubAccessReport.sent_with_every_request_value.a8affe59':
    'Отправляется с каждым запросом: {value0}, символов: {value1}.',
  'settings.GithubAccessReport.no_token_was_sent_with.8d5461bf':
    'С этими запросами токен не отправлялся.',
  'settings.GithubAccessReport.token_is_set_for_value.2c01fdf9': 'Токен задан для: {value0}',
  'settings.GithubAccessReport.repository_value_value_on_value.b4b9db3e':
    'Репозиторий: {value0}/{value1} на {value2}',
  'settings.GithubAccessReport.belongs_to_value.d316930d': 'Принадлежит {value0}.',
  'settings.GithubAccessReport.expires_value.f820bc15': 'Истекает {value0}.',
  'settings.GithubAccessReport.scopes_value.1d42883b': 'Разрешения (scopes): {value0}.',
  'settings.GithubAccessReport.api_value.011cfaea': 'API: {value0}',
  'settings.GithubAccessReport.needs_value.9e07998c': 'Требуется: {value0}',
  'settings.GithubAccessReport.github_said_value.cc7a0df5': 'Ответ GitHub: «{value0}»',
  'settings.GithubConnectionEditor.add_github_connection.a8b1ed9f': 'Добавить подключение к GitHub',
  'settings.GithubConnectionEditor.edit_github_connection.ca1cc639':
    'Изменить подключение к GitHub',
  'settings.GithubConnectionEditor.account.7e1b0d56': 'Аккаунт',
  'settings.GithubConnectionEditor.name.dcd1d522': 'Название',
  'settings.GithubConnectionEditor.a_name_for_this_connection.1c5554f0':
    'Название этого подключения; с именем аккаунта, найденного по токену, оно не связано.',
  'settings.GithubConnectionEditor.connection_name.686d4d5d': 'Название подключения',
  'settings.GithubConnectionEditor.server.aef7de28': 'Сервер',
  'settings.GithubConnectionEditor.empty_is_github_com_for.0f201123':
    'Пусто — github.com. Для Enterprise укажите полный адрес, включая порт, если он есть.',
  'settings.GithubConnectionEditor.github_com.3aeb0024': 'github.com',
  'settings.GithubConnectionEditor.token.d2089be6': 'Токен',
  'settings.GithubConnectionEditor.github_pat.94238580': 'github_pat_...',
  'settings.GithubConnectionEditor.forget_the_token.961a44b9': 'Удалить токен',
  'settings.GithubConnectionEditor.default_for_this_server.c7a4b365':
    'По умолчанию для этого сервера',
  'settings.GithubConnectionEditor.used_when_no_repository_owner.4af29859':
    'Используется, если правило для владельца репозитория не выбирает другое подключение.',
  'settings.GithubConnectionEditor.repository_owners.89c91e93': 'Владельцы репозитория',
  'settings.GithubConnectionEditor.one_per_line_sample_org.335517a9':
    'По одному на строку: sample-org, sample-org/*, sample-* или sample-org/project. Действует более точное правило.',
  'settings.GithubConnectionEditor.sample_org_nsample_org_project.9045ecd8':
    'sample-org\nsample-org/project',
  'settings.GithubConnectionEditor.check_access.abb9a172': 'Проверить доступ',
  'settings.GithubConnectionEditor.checks_only_this_connection_leave.71a745a0':
    'Проверяется только это подключение. Оставьте репозиторий пустым, чтобы узнать аккаунт.',
  'settings.GithubConnectionEditor.owner_repo_or_a_github.b6c51009':
    'владелец/репозиторий или ссылка на GitHub',
  'settings.GithubConnectionEditor.send_read_requests_with_this.e6f0e799':
    'Отправить запросы на чтение с токеном из этого черновика, не сохраняя его',
  'settings.GithubConnectionEditor.another_connection_uses_the_same.db8b1327':
    'Другое подключение на этом сервере использует тот же аккаунт. Это подключение всё равно можно сохранить.',
  'settings.GithubConnectionEditor.cancel.19766ed6': 'Отмена',
  'settings.GithubConnectionEditor.discard_this_draft_without_changing.e8faacff':
    'Отбросить черновик, не меняя настройки и связку ключей',
  'settings.GithubConnectionEditor.save.1509f561': 'Сохранить',
  'settings.GithubConnectionEditor.store_this_connection_and_its.1cf41364':
    'Сохранить подключение и его токен и закрыть окно',
  'settings.GithubConnectionEditor.the_token_will_be_forgotten.370b78f6':
    'При сохранении токен будет удалён.',
  'settings.GithubConnectionEditor.a_token_is_stored_on.cf14633e':
    'Токен хранится на этом устройстве. Введите новый или оставьте поле пустым, чтобы не менять его. Изменения вступят в силу только после нажатия «Сохранить».',
  'settings.GithubConnectionEditor.synced_keys_are_locked_unlock.aeb37d60':
    'Синхронизированные ключи заблокированы. Разблокируйте их, чтобы использовать токен, или введите новый.',
  'settings.GithubConnectionEditor.no_token_on_this_device.6ad3dfbf':
    'На этом устройстве нет токена. Он попадёт в связку ключей только после сохранения.',
  'settings.GithubConnectionEditor.give_owner_repo_or_a.5007d209':
    'Укажите владелец/репозиторий или ссылку на репозиторий.',
  'settings.GithubConnectionEditor.this_repository_is_on_another.3dfb442d':
    'Этот репозиторий на другом сервере. Выберите подключение к тому серверу.',
  'settings.GithubConnectionEditor.this_repository_is_on_a.2f633da4':
    'У этого репозитория другой адрес сервера, протокол или порт. Укажите репозиторий на сервере этого подключения.',
  'settings.GithubConnectionEditor.asking_github.5becc057': 'Запрос к GitHub…',
  'settings.GithubConnectionEditor.the_access_check_failed.90fa9dca':
    'Проверка доступа не удалась.',
  'settings.GithubSettings.open_github_issues_pull_requests.ad94cf5c':
    'Открывайте репозитории, задачи, запросы на слияние, коммиты и файлы GitHub, Forgejo и Gitea во вкладках, а уведомления — в боковой панели. Доступные действия зависят от сервиса.',
  'settings.GithubSettings.open_github_links_in_obsidian.815b1959':
    'Открывать ссылки Git в Obsidian',
  'settings.GithubSettings.a_click_on_a_supported.f005fa1f':
    'Поддерживаемая ссылка на репозиторий открывается во вкладке. Другие ссылки и ссылки, нажатые с Alt, открываются в браузере.',
  'settings.GithubSettings.default_repository.525a8366': 'Репозиторий по умолчанию',
  'settings.GithubSettings.where_the_command_open_github.750aa580':
    'Где команда «Открыть ссылку или элемент GitHub» ищет объект, если ни одна вкладка репозитория не подсказывает место. Укажите владелец/репозиторий или ссылку; при неоднозначном имени выберите подключение.',
  'settings.GithubSettings.owner_repo.65e817ee': 'владелец/репозиторий',
  'settings.GithubSettings.pinned_repositories.03dccfeb': 'Закреплённые репозитории',
  'settings.GithubSettings.first_in_open_github_repository.067f8a9c':
    'Первыми в списке «Открыть репозиторий GitHub…»; переносятся вместе с настройками. Закрепить репозиторий можно в этом списке (Alt+Enter) или в меню вкладки репозитория.',
  'settings.GithubSettings.nothing_pinned_yet.0b27e4d1': 'Пока ничего не закреплено.',
  'settings.GithubSettings.unpin_this_repository.91038877': 'Открепить этот репозиторий',
  'settings.GithubSettings.connections.dc273117': 'Подключения',
  'settings.GithubSettings.a_fine_grained_personal_access.d3f9cea9':
    'У каждого подключения свой сервис, сервер и аккаунт; выберите основное для каждого сервера. Для просмотра нужен токен с доступом на чтение репозитория. Для уведомлений GitHub нужен классический токен с правом notifications.',
  'settings.GithubSettings.no_connections_public_github_com.534d40f4':
    'Подключений нет. Публичные репозитории github.com читаются анонимно.',
  'settings.GithubSettings.default.2a7e0b7b': ' · По умолчанию',
  'settings.GithubSettings.check.9d60841e': 'Проверить',
  'settings.GithubSettings.check_this_connection_s_account.64de4945':
    'Проверить аккаунт и доступ к репозиторию для этого подключения',
  'settings.GithubSettings.edit.464c4ffd': 'Изменить',
  'settings.GithubSettings.edit_this_connection_s_name.de8cb86e':
    'Изменить название, сервер, токен и владельцев репозиториев этого подключения',
  'settings.GithubSettings.delete.e2d0a549': 'Удалить',
  'settings.GithubSettings.remove_this_connection_after_confirmation.f3a7dd7f':
    'Удалить это подключение после подтверждения',
  'settings.GithubSettings.public_github_com_anonymous.c18bb859': 'Публичный github.com (анонимно)',
  'settings.GithubSettings.value_of_value_requests_remaining.037c7ebe':
    'Осталось запросов: {value0} из {value1}{value2}',
  'settings.GithubSettings.quota_not_observed_yet_normally.b802706a':
    'Лимит ещё неизвестен; обычно 60 запросов в час на это устройство.',
  'settings.GithubSettings.add_connection.685f88ae': 'Добавить подключение',
  'settings.GithubSettings.create_a_connection_with_its.a4245461':
    'Создать подключение с отдельным токеном в связке ключей',
  'settings.GithubSettings.notifications.78801183': 'Уведомления',
  'settings.GithubSettings.a_fine_grained_personal_access.259d3619':
    'Личный токен с точечными разрешениями может читать репозитории, но уведомления GitHub отдаёт только классическому токену с разрешением notifications. Ниже задаётся токен уведомлений для единственного списка входящих. Он привязан к серверу, на котором его задали.',
  'settings.GithubSettings.notifications_token.e314ce9b': 'Токен уведомлений',
  'settings.GithubSettings.optional_a_classic_personal_access.0e7b2561':
    'Необязательно. Классический личный токен доступа с разрешением notifications, его использует только панель уведомлений: токену с точечными разрешениями GitHub не даёт читать уведомления. Если поле пусто, панель использует подключение по умолчанию. Токен хранится в связке ключей.',
  'settings.GithubSettings.ghp.ff475c83': 'ghp_...',
  'settings.GithubSettings.forget_the_notifications_token.5f48625d': 'Удалить токен уведомлений',
  'settings.GithubSettings.pages.9046da16': 'Страницы',
  'settings.GithubSettings.how_a_github_tab_lays.f030133b':
    'Как вкладка GitHub располагает своё содержимое.',
  'settings.GithubSettings.page_width.217fbef1': 'Ширина страницы',
  'settings.GithubSettings.how_wide_the_text_of.8d0e20a7':
    'Насколько широк текст на вкладке: обсуждения, сообщения коммитов, отрисованный Markdown и страницы папок. Сравнения и код всегда занимают всю вкладку.',
  'settings.GithubSettings.width_in_pixels.b3f8f713': 'Ширина в пикселях',
  'settings.GithubSettings.from_value_to_value_a.87f8c5fb':
    'От {value0} до {value1}. Если вкладка уже, занимается вся её ширина.',
  'settings.GithubSettings.markdown_files_open_as.5541a0b8': 'Файлы Markdown открываются как',
  'settings.GithubSettings.preview_rendered_and_a_link.7f27338b':
    'Предпросмотр: файл показан в готовом виде, а ссылка на строки отмечает абзацы, списки и блоки кода, где эти строки находятся. Код: файл как он записан, построчно. Переключатель над файлом меняет вид только для этой вкладки.',
  'settings.GithubSettings.people.7db20897': 'Люди',
  'settings.GithubSettings.who_wrote_an_issue_a.deb19dbb':
    'Кто создал задачу, комментарий, проверку или коммит, с фотографией. Имена и фотографии запрашиваются у GitHub один раз и неделю хранятся на этом устройстве.',
  'settings.GithubSettings.show_people_by.989a820c': 'Как называть людей',
  'settings.GithubSettings.their_name_as_their_profile.2452b5a6':
    'Имя из профиля или логин. Второе видно в подсказке, а нажатие на человека меняет их местами. Если в профиле нет имени, показывается логин.',
  'settings.GithubSettings.kept_names_and_pictures.586c5b5f': 'Сохранённые имена и фотографии',
  'settings.GithubSettings.clear.83b12c22': 'Очистить',
  'settings.GithubSettings.forget_every_kept_name_and.ddf1b164':
    'Удалить сохранённые имена и фотографии. При следующем показе пользователей плагин запросит их снова.',
  'settings.GithubSettings.nothing_is_kept_yet.7287d9c8': 'Пока ничего не сохранено',
  'settings.GithubSettings.code_search.ca5e7167': 'Поиск по коду',
  'settings.GithubSettings.search_the_code_of_the.1ce06300':
    'Поиск по коду той версии, которую показывает вкладка, и переход к определению прямо в ней. Репозиторий этой версии скачивается один раз за сессию, и поиск идёт на этом устройстве.',
  'settings.GithubSettings.largest_repository_to_download_mb.c4edc368':
    'Наибольший размер репозитория для скачивания (МБ)',
  'settings.GithubSettings.its_files_at_that_version.5d039cfc':
    'Общий размер файлов этой версии. Для больших репозиториев GitHub используется серверный поиск по основной ветке с токеном. Forgejo и Gitea сообщают о превышении лимита архива.',
  'settings.GithubSettings.delete_github_connection.e4dfa050': 'Удалить подключение Git',
  'settings.GithubSettings.delete_connection.e960651b': 'Удалить подключение',
  'settings.GithubSettings.delete_value_its_local_token.b78722f1':
    'Удалить {value0}? Его локальный токен будет удалён; другие подключения останутся.',
  'settings.GithubSettings.remove_the_notifications_token_from.5b3f8312':
    'Удалить токен уведомлений из связки ключей? Панель уведомлений снова будет использовать основной токен.',
  'settings.GithubSettings.token_available_on_this_device.8141399a':
    'Токен доступен на этом устройстве',
  'settings.GithubSettings.synced_keys_locked.1673153c': 'Синхронизированные ключи заблокированы',
  'settings.GithubSettings.no_token_on_this_device.a87b4f4f': 'На этом устройстве нет токена',
  'settings.GithubSettings.this_connection_changed_elsewhere_close.7283b1d4':
    'Это подключение изменили в другом месте. Закройте черновик и измените текущие настройки.',
  'settings.GithubSettings.could_not_save_the_token.8edbb7d6':
    'Не удалось сохранить токен в связке ключей. Ничего не изменилось. Попробуйте ещё раз.',
  'settings.GithubSettings.readable_line_width_like_notes.526184e3':
    'Ширина для чтения, как в заметках',
  'settings.GithubSettings.full_width.d34008d2': 'Полная ширина',
  'settings.GithubSettings.preview.324b134f': 'Предпросмотр',
  'settings.GithubSettings.code.340f4630': 'Код',
  'settings.GithubSettings.name.dcd1d522': 'Имя',
  'settings.GithubSettings.login.9d6322c1': 'Логин',
  'settings.GithubSettings.value_value_kept_on_this.ceefdd92': {
    one: 'На этом устройстве сохранён {count} пользователь. Очистите список, чтобы заново загрузить имена и фотографии — например, если кто-то их изменил.',
    few: 'На этом устройстве сохранены {count} пользователя. Очистите список, чтобы заново загрузить имена и фотографии — например, если кто-то их изменил.',
    many: 'На этом устройстве сохранено {count} пользователей. Очистите список, чтобы заново загрузить имена и фотографии — например, если кто-то их изменил.',
    other:
      'На этом устройстве сохранено {count} пользователя. Очистите список, чтобы заново загрузить имена и фотографии — например, если кто-то их изменил.',
  },
  'settings.GithubSettings.none_kept_on_this_device.bfb58c42':
    'На этом устройстве пока ничего не сохранено.',
  'settings.ImageModelEditModal.add_image_model.6b3a2d66': 'Добавить модель изображений',
  'settings.ImageModelEditModal.edit_image_model.ca72d086': 'Изменить модель изображений',
  'settings.ImageModelEditModal.model_id.089ef2b6': 'Идентификатор модели',
  'settings.ImageModelEditModal.api_model_identifier_e_g.c112d31d':
    'Идентификатор модели API (например, gpt-image-1, flux-pro).',
  'settings.ImageModelEditModal.e_g_gpt_image.c781dc87': 'например, {literal0}',
  'settings.ImageModelEditModal.display_name.2b7f6a84': 'Отображаемое имя',
  'settings.ImageModelEditModal.optional_label_shown_in_model.3bf6fb7f':
    'Необязательное название для списка моделей.',
  'settings.ImageModelEditModal.e_g_gpt_image.5ae53afd': 'например, {literal0}',
  'settings.ImageModelEditModal.size.1af85190': 'Размер',
  'settings.ImageModelEditModal.image_dimensions.1a4bb2f3': 'Размеры изображения.',
  'settings.ImageModelEditModal.quality.1b2c08a8': 'Качество',
  'settings.ImageModelEditModal.output_format.93c53d37': 'Формат изображения',
  'settings.ImageModelEditModal.delete_image_model.f28aaecc': 'Удалить модель изображений',
  'settings.ImageModelEditModal.delete_value_agents_using_it.c65217d0':
    'Удалить {value0}? Агенты, которые используют эту модель, останутся без модели, пока вы не выберете новую.',
  'settings.ImageModelEditModal.save.1509f561': 'Сохранить',
  'settings.ImageModelEditModal.keep_these_settings_and_close.88a64dfa':
    'Сохранить эти настройки и закрыть',
  'settings.ImageModelEditModal.delete.e2d0a549': 'Удалить',
  'settings.ImageModelEditModal.remove_this_image_model_from.c139edec':
    'Убрать эту модель изображений у провайдера',
  'settings.ImageModelEditModal.landscape.caa8642b': '1536×1024 (альбомная ориентация)',
  'settings.ImageModelEditModal.portrait.29d9d2d0': '1024×1536 (книжная ориентация)',
  'settings.ImageModelEditModal.auto.02862497': 'Авто',
  'settings.ImageModelEditModal.low.f793de20': 'Низкое',
  'settings.ImageModelEditModal.medium.8e588cd1': 'Среднее',
  'settings.ImageModelEditModal.high.c4ebc6d4': 'Высокое',
  'settings.JournalsSettings.value_journal.cc8a4dd5': 'Дневник «{value0}»',
  'settings.JournalsSettings.journal_value.06b87038': 'Дневник #{value0}',
  'settings.JournalsSettings.remove_this_journal.c3a84c0a': 'Удалить этот дневник',
  'settings.JournalsSettings.default_journal.b54bf1fd': 'Дневник по умолчанию',
  'settings.JournalsSettings.journal_name.4a021433': 'Название дневника',
  'settings.JournalsSettings.journal_type_property_value_or.04441eaf':
    'Значение свойства с типом дневника или регулярное выражение для имени файла',
  'settings.JournalsSettings.type_or_regexp.241a5ad0': 'Тип или регулярное выражение',
  'settings.JournalsSettings.date_property_name.8e90965d': 'Имя свойства даты',
  'settings.JournalsSettings.optional.59be7133': 'Необязательно',
  'settings.JournalsSettings.new_journal_note_path_template.862462e1':
    'Шаблон пути для новых заметок дневника',
  'settings.JournalsSettings.path_template.ec234daf': 'Шаблон пути',
  'settings.JournalsSettings.day_of_reccurence_period_when.ae1517a9':
    'День периода, на который создаётся заметка',
  'settings.JournalsSettings.optional_default_to_first.e58c831d':
    'Необязательно. По умолчанию — первый (first).',
  'settings.JournalsSettings.template_note_path.de4db36f': 'Путь к заметке-шаблону',
  'settings.JournalsSettings.journal_reccurence.8957b0f1': 'Периодичность дневника',
  'settings.JournalsSettings.add_journal.f49ae75e': 'Добавить дневник',
  'settings.JournalsSettings.add_another_journal.0d345224': 'Добавить ещё один дневник',
  'settings.JournalsSettings.daily.b36c2611': 'Ежедневно',
  'settings.JournalsSettings.weekly.29751324': 'Еженедельно',
  'settings.JournalsSettings.monthly.9b11f6b7': 'Ежемесячно',
  'settings.JournalsSettings.yearly.6e69b59e': 'Ежегодно',
  'settings.KeyDestinationsModal.review_key_destinations.2058c462':
    'Проверить, куда разрешено отправлять ключи',
  'settings.KeyDestinationsModal.choose_a_key_and_recipient.25b7b597':
    'Выберите ключ и получателя. Подтверждение и разрешение на передачу по HTTP действуют только на этом устройстве.',
  'settings.KeyDestinationsModal.saved_key.85ec79d9': 'Сохранённый ключ',
  'settings.KeyDestinationsModal.recipient_address.454d0391': 'Адрес получателя',
  'settings.KeyDestinationsModal.recipient_url.59ef2635': 'URL-адрес получателя',
  'settings.KeyDestinationsModal.new_key_name.0e18145f': 'Имя нового ключа',
  'settings.KeyDestinationsModal.new_key_value.7a7e9552': 'Значение нового ключа',
  'settings.KeyDestinationsModal.protected_storage_saved_only_when.86338477':
    'Ключ сохраняется в защищённом хранилище только после подтверждения.',
  'settings.KeyDestinationsModal.key_permissions.1f24b6b7': 'Разрешения на отправку ключей',
  'settings.KeyDestinationsModal.let_value_be_sent_to.3057160b':
    'Разрешить отправку ключа {value0} по адресу {value1} с этого устройства',
  'settings.KeyDestinationsModal.remove_key_permission.60713985':
    'Отозвать разрешение на отправку ключа',
  'settings.KeyDestinationsModal.stop_sending_value_to_value.c158dbdd':
    'Запретить отправку ключа {value0} по адресу {value1}. Сам ключ останется сохранённым.',
  'settings.KeyDestinationsModal.service_destinations_to_confirm.e397cae5':
    'Адреса сервисов, требующие подтверждения',
  'settings.KeyDestinationsModal.let_value_receive_its_key.90e1b8f2':
    'Разрешить сервису {value0} получать ключ по адресу {value1} с этого устройства',
  'settings.KeyDestinationsModal.http_transport_on_this_device.caafbfd3':
    'HTTP-транспорт на этом устройстве',
  'settings.KeyDestinationsModal.unencrypted_transport_only_each_key.82a7923f':
    'Разрешает только передачу без шифрования. Для каждого ключа нужно отдельно разрешить отправку получателю.',
  'settings.KeyDestinationsModal.remove_http_exception.ae72ff92': 'Удалить исключение HTTP',
  'settings.KeyDestinationsModal.stop_allowing_unencrypted_key_transport.0b903e28':
    'Запретить передачу ключей без шифрования по адресу {value0}',
  'settings.KeyDestinationsModal.allow_key_and_address.5e3ba2cc':
    'Разрешить отправку ключа по этому адресу',
  'settings.KeyDestinationsModal.save_this_key_permission_on.38e5eb82':
    'Сохранить разрешение на этом устройстве. Сейчас ничего не будет отправлено.',
  'settings.KeyDestinationsModal.unencrypted_anyone_on_the_network.a467237d':
    ' — Без шифрования ключ может прочитать любой, кто перехватит запрос.',
  'settings.KeyDestinationsModal.public_http_cannot_receive_keys.9151a1c1':
    ' — На общедоступные адреса нельзя отправлять ключи по HTTP. Укажите адрес с HTTPS.',
  'settings.KeyDestinationsModal.choose_a_key.68bb8fb8': 'Выберите ключ',
  'settings.KeyDestinationsModal.save_a_new_named_key.7982a2de':
    'Сохранить новый именованный ключ…',
  'settings.KeyDestinationsModal.save_this_new_key_in.9a0a7afb':
    ' Сохранить новый ключ в защищённом хранилище.',
  'settings.KeyDestinationsModal.choose_a_saved_key_and.065702b0':
    'Выберите сохранённый ключ и введите адрес получателя.',
  'settings.KeyDestinationsModal.allowed_on_this_device.bac894b7': 'Разрешено на этом устройстве',
  'settings.KeyDestinationsModal.needs_confirmation_on_this_device.55badbda':
    'Требуется подтверждение на этом устройстве',
  'settings.KeyDestinationsModal.allow_unencrypted_http.e905502b': 'Разрешить незашифрованный HTTP',
  'settings.KeyDestinationsModal.allow_on_this_device.a92ce243': 'Разрешить на этом устройстве',
  'settings.KeyDestinationsModal.the_store_key_cannot_be.61f3c9e8':
    'Ключ от хранилища ключей нельзя отправлять получателю.',
  'settings.KeyDestinationsModal.allowed_value_value_retry_the.61f6ca46':
    'Разрешено {value0} → {value1}. Запустите скрипт ещё раз. Автоматически ничего не отправлено.',
  'settings.KeyDestinationsModal.allowed_value_value_retry_the.a9933642':
    'Разрешено {value0} → {value1}. Запустите скрипт ещё раз.',
  'settings.KeyDestinationsModal.removed_value_value_the_saved.a1ac62ad':
    'Разрешение отозвано: {value0} → {value1}. Ключ и остальные разрешения сохранены.',
  'settings.KeyDestinationsModal.confirmed_value_value.b96426a6':
    'Подтверждено {value0} → {value1}.',
  'settings.KeyDestinationsModal.http_exception_removed_keys_cannot.07f54f86':
    'Исключение для HTTP удалено. Теперь по этому адресу нельзя отправлять ключи без шифрования.',
  'settings.LinksSettings.links_that_run_things.6849bb37': 'Ссылки для запуска команд и скриптов',
  'settings.LinksSettings.each_one_is_an_obsidian.bcfd9260':
    'Каждая — это адрес obsidian://, который при открытии запускает скрипт или команду: из закладки, другого приложения или быстрой команды.',
  'settings.LinksSettings.untitled_link.be1c93df': 'Ссылка без названия',
  'settings.LinksSettings.copy_the_link_s_address.331a3bd9': 'Скопировать адрес ссылки',
  'settings.LinksSettings.change_this_link.f6aa89bf': 'Изменить эту ссылку',
  'settings.LinksSettings.add_another_link.a8b73866': 'Добавить ещё одну ссылку',
  'settings.LinksSettings.no_links_yet.30d3e862': 'Ссылок пока нет',
  'settings.LinksSettings.a_name_for_the_address.f36bdc5a':
    'Название для адреса и скрипт или команда, которую он запускает.',
  'settings.LinksSettings.add_link.dfe9ca4d': 'Добавить ссылку',
  'settings.LinksSettings.add_a_link_and_set.5eb68448': 'Добавить и настроить ссылку',
  'settings.LinksSettings.new_link.98ee0dfb': 'Новая ссылка',
  'settings.LinksSettings.name.dcd1d522': 'Название',
  'settings.LinksSettings.the_part_of_the_address.2929fc21':
    'Часть адреса после name=, латинскими буквами и дефисами.',
  'settings.LinksSettings.add_movie.2f79eca6': 'add-movie',
  'settings.LinksSettings.runs.848f54e8': 'Что запускает',
  'settings.LinksSettings.script.102acc10': 'Скрипт',
  'settings.LinksSettings.choose_a_script.d8ff6dd0': 'Выберите скрипт…',
  'settings.LinksSettings.search_the_scripts_for_the.e5119ad8':
    'Найти скрипт, который запускает эта ссылка',
  'settings.LinksSettings.command.71316697': 'Команда',
  'settings.LinksSettings.search_the_commands_for_the.ebe2fa5b':
    'Найти команду, которую запускает эта ссылка',
  'settings.LinksSettings.wait_for_sync.8d3efbd1': 'Дождаться синхронизации',
  'settings.LinksSettings.run_only_once_obsidian_sync.91ba259b':
    'Запускать только после того, как Obsidian Sync обновит хранилище.',
  'settings.LinksSettings.address.56ef8f20': 'Адрес',
  'settings.LinksSettings.add_param_value_to_hand.2c89675e':
    'Добавьте &param=value, чтобы передать значения скрипту.',
  'settings.LinksSettings.delete.e2d0a549': 'Удалить',
  'settings.LinksSettings.remove_this_link.d7173cb1': 'Удалить эту ссылку',
  'settings.LinksSettings.done.11a6767d': 'Готово',
  'settings.LinksSettings.close_this_window_changes_are.91342d87':
    'Закрыть окно; изменения сохраняются сразу',
  'settings.LinksSettings.choose_a_command.58e501e1': 'Выберите команду…',
  'settings.LinksSettings.runs_the_script_value.c5e5c031': 'Запускает скрипт {value0}',
  'settings.LinksSettings.runs_a_script_none_chosen.1b6f1723': 'Запускает скрипт — пока не выбран',
  'settings.LinksSettings.runs_the_command_value.c397fa11': 'Запускает команду {value0}',
  'settings.LinksSettings.runs_a_command_none_chosen.67edb64d':
    'Запускает команду — пока не выбрана',
  'settings.LinksSettings.link_copied.d12860c2': 'Ссылка скопирована',
  'settings.LintRuleModal.on.13001175': 'Вкл.',
  'settings.LintRuleModal.switched_off_the_rule_checks.db75c03b':
    'Если выключено, правило ничего не проверяет.',
  'settings.LintRuleModal.how_bad.016a19df': 'Уровень важности',
  'settings.LintRuleModal.an_error_or_a_warning.ea93bb11':
    'Ошибка или предупреждение — так это отмечается в списке.',
  'settings.LintRuleModal.where_it_applies.39e44cbf': 'Область действия',
  'settings.LintRuleModal.left_empty_everywhere_lists_are.5675de53':
    'Если пусто — везде. Списки указываются через запятую.',
  'settings.LintRuleModal.only_in.aed9f516': 'Только в',
  'settings.LintRuleModal.folders_or_globs_like_projects.3f2b32ac':
    'Папки или маски путей, например Projects/*/Tasks.',
  'settings.LintRuleModal.everywhere.dcc10bfd': 'Повсюду',
  'settings.LintRuleModal.not_in.1bc8651b': 'Не в',
  'settings.LintRuleModal.folders_or_globs_left_alone.a5983464':
    'Исключённые папки или маски путей.',
  'settings.LintRuleModal.nowhere.7e32434d': 'Нигде',
  'settings.LintRuleModal.note_types.52d728fb': 'Типы заметок',
  'settings.LintRuleModal.only_notes_whose_type_is.a3e5cd66':
    'Только заметки одного из этих типов.',
  'settings.LintRuleModal.any_type.b05fc1fe': 'Любой тип',
  'settings.LintRuleModal.having_a_property.07dd0569': 'Есть свойство',
  'settings.LintRuleModal.only_notes_with_this_property.adbc72b9':
    'Только заметки с этим свойством, а если задано значение — равным ему.',
  'settings.LintRuleModal.property.40040cb1': 'Свойство',
  'settings.LintRuleModal.any_value.004f62d2': 'Любое значение',
  'settings.LintRuleModal.settings_of_the_rule.99e57b0c': 'Настройки правила',
  'settings.LintRuleModal.as_it_ships.be4ca4de': 'По умолчанию',
  'settings.LintRuleModal.put_this_rule_back_the.6e2ebc57':
    'Вернуть правило к виду, с каким поставляется плагин',
  'settings.LintRuleModal.done.11a6767d': 'Готово',
  'settings.LintRuleModal.close_this_the_changes_are.459403b0': 'Закрыть; изменения сохранены',
  'settings.LintRuleModal.error.54a0e8c1': 'Ошибка',
  'settings.LintRuleModal.warning.e981ddae': 'Предупреждение',
  'settings.LinterSettings.the_linter_checks_notes_against.67baa82b':
    'Проверка сверяет заметки с правилами ниже — одну заметку, папку или всё хранилище — и показывает нарушения на отдельной вкладке. Многое там можно исправить разом; остальное открывается на нужной строке, чтобы исправить вручную.',
  'settings.LinterSettings.linter.99bede8d': 'Проверка заметок',
  'settings.LinterSettings.the_tab_with_what_the.e019607d':
    'Вкладка с тем, что нашла последняя проверка.',
  'settings.LinterSettings.open_linter.72c54acd': 'Открыть проверку заметок',
  'settings.LinterSettings.close_the_settings_and_open.125786ff':
    'Закрыть настройки и открыть вкладку проверки заметок',
  'settings.LinterSettings.folders_to_skip.ad324780': 'Пропускать папки',
  'settings.LinterSettings.no_rule_looks_in_these.2a478951':
    'Правила не проверяют заметки в этих папках, если только заметку не выбрали для проверки саму. Через запятую; папка или маска пути, например Archive/**.',
  'settings.LinterSettings.templates_attachments.2440bdba': 'Шаблоны, Вложения',
  'settings.LinterSettings.rules.4228aeb0': 'Правила',
  'settings.LinterSettings.each_can_be_switched_off.240786af':
    'Каждое правило можно отключить, задать ему уровень важности, ограничить папками или типами заметок и изменить его настройки.',
  'settings.LinterSettings.set_up_value.45578254': 'Настроить {value0}',
  'settings.LinterSettings.rules_of_your_own.f29b0461': 'Свои правила',

  'settings.LinterSettings.no_script_rules_yet.37cf496e': 'Правил-скриптов пока нет.',
  'settings.LinterSettings.not_in_value.d95a4831': 'кроме {value0}',
  'settings.LinterSettings.for_value_notes.670a9ee4': 'для заметок типа {value0}',
  'settings.LinterSettings.is_set.c7d5e11f': ' указано',
  'settings.LinterSettings.error.54a0e8c1': 'Ошибка',
  'settings.LinterSettings.warning.e981ddae': 'Предупреждение',
  'settings.desktopIncidents.title': 'Сбои приложения',
  'settings.desktopIncidents.copy': 'Копировать подробности',
  'settings.desktopIncidents.crashed': 'Сбой окна',
  'settings.desktopIncidents.likelyOom': 'Вероятно, не хватило памяти',
  'settings.desktopIncidents.oom': 'Не хватило памяти',
  'settings.desktopIncidents.abnormal': 'Окно неожиданно закрылось',
  'settings.desktopIncidents.evicted': 'Система освободила память',
  'settings.desktopIncidents.killed': 'Система остановила окно',
  'settings.desktopIncidents.gpu': 'Графический процесс остановился',
  'settings.desktopIncidents.when': '{time} · {reason}',
  'settings.desktopIncidents.sample':
    'Память JavaScript {used} / {limit} · Активные чаты {working} · Замер за {age} с до сбоя',
  'settings.desktopIncidents.noSample': 'Нет замера до сбоя',
  'settings.desktopIncidents.recovered': 'Окно восстановилось автоматически',
  'settings.desktopIncidents.unconfirmed': 'Автоматическое восстановление не подтверждено',
  'settings.desktopIncidents.mib': '{value} МиБ',
  'settings.desktopIncidents.unavailable': 'Нет данных',
  'settings.desktopIncidents.details':
    'Открытые вкладки чатов {tabs} · Ветви делегирования {branches} · Самый большой открытый чат {largest} байт · Частная память {privateMemory} · Последнее действие {action} (за {age} с до замера)',
  'settings.LogsSettings.logs_note_types.0793e6f2': 'Типы заметок-журналов',
  'settings.LogsSettings.optional_comma_separated_list_of.8730c2d2':
    'Необязательно. Через запятую: типы заметок, которые считать записями журнала.',
  'settings.LogsSettings.e_g_journal_log_daily.a54faefe': 'например, {literal0}',
  'settings.ModelEditModal.add_model.7060e824': 'Добавить модель',
  'settings.ModelEditModal.edit_model.e76cc0ba': 'Редактировать модель',
  'settings.ModelEditModal.model_id.089ef2b6': 'Идентификатор модели',
  'settings.ModelEditModal.api_model_identifier_e_g.5c0e2892':
    'Идентификатор модели API (например, gpt-4o, claude-sonnet-4-20250514).',
  'settings.ModelEditModal.e_g_gpt_o.c6a41eb7': 'например, {literal0}',
  'settings.ModelEditModal.display_name.2b7f6a84': 'Отображаемое имя',
  'settings.ModelEditModal.optional_label_shown_in_model.3bf6fb7f':
    'Необязательное название для списка моделей.',
  'settings.ModelEditModal.e_g_gpt_o.c9f23b2e': 'например, {literal0}',
  'settings.ModelEditModal.context_window.7696d085': 'Контекстное окно',
  'settings.ModelEditModal.maximum_input_tokens_the_model.c52a6a14':
    'Сколько токенов на входе поддерживает модель.',
  'settings.ModelEditModal.max_output_tokens.397dda07': 'Максимальное количество выходных токенов',
  'settings.ModelEditModal.maximum_tokens_in_a_single.476bdff9':
    'Наибольшее число токенов в одном ответе.',
  'settings.ModelEditModal.request_timeout_seconds.1b1b1d08': 'Тайм-аут запроса (секунды)',
  'settings.ModelEditModal.wait_for_the_first_response.08adebcb':
    'Сколько ждать начала ответа или его следующей части, а не всего ответа. От 1 до 3600 секунд; если пусто, действует общий тайм-аут. Относится к чату и фоновым задачам с этой моделью.',
  'settings.ModelEditModal.global_timeout.542c2bf3': 'Общий тайм-аут',
  'settings.ModelEditModal.reasoning.d8211e24': 'Рассуждения',
  'settings.ModelEditModal.enable_reasoning_thinking_for_supported.f198e996':
    'Включить рассуждения для моделей, которые их поддерживают.',
  'settings.ModelEditModal.thinking_effort.264c28cb': 'Глубина рассуждений',
  'settings.ModelEditModal.controls_how_much_reasoning_the.cccb2ae5':
    'Сколько модель рассуждает перед ответом. «По умолчанию» — как решит сама модель.',
  'settings.ModelEditModal.delete_model.b7828ba0': 'Удалить модель',
  'settings.ModelEditModal.delete_value_agents_using_it.c65217d0':
    'Удалить {value0}? Агенты, которые используют эту модель, останутся без модели, пока вы не выберете новую.',
  'settings.ModelEditModal.save.1509f561': 'Сохранить',
  'settings.ModelEditModal.keep_these_settings_and_close.88a64dfa':
    'Сохранить эти настройки и закрыть',
  'settings.ModelEditModal.delete.e2d0a549': 'Удалить',
  'settings.ModelEditModal.remove_this_model_from_the.2838dd4b': 'Убрать эту модель у провайдера',
  'settings.ModelEditModal.enter_seconds_correct_this_value.508147a7':
    'Введите от 1 до 3600 секунд. Исправьте это значение перед сохранением.',
  'settings.OtherSettings.look.a0de5719': 'Внешний вид',
  'settings.OtherSettings.full_width_sidebars.bc7a2b4e': 'Боковые панели во всю ширину',
  'settings.OtherSettings.make_sidebars_take_the_full.15d01abc':
    'На телефоне боковые панели занимают всю ширину экрана.',
  'settings.OtherSettings.half_width_sidebars_on_tablet.9c66ca63':
    'Боковые панели на половину экрана планшета',
  'settings.OtherSettings.make_sidebars_take_half_the.f915aa8e':
    'На планшете боковые панели занимают половину ширины экрана.',
  'settings.OtherSettings.css_snippets_folder.0f718ada': 'Папка с фрагментами CSS',
  'settings.OtherSettings.vault_folder_with_css_files.063bfc1c':
    'Папка хранилища с файлами .css, которые применяются автоматически. Чтобы отключить их, оставьте поле пустым.',
  'settings.OtherSettings.e_g_snippets.d1877812': 'например, {literal0}',
  'settings.OtherSettings.drawn_by_abele_in_a.3c7dbc19': 'Отображение элементов заметки в Abele',
  'settings.OtherSettings.each_one_in_place_of.7bc5aa3f':
    'Выберите, какие элементы заметки будет отображать Abele вместо Obsidian.',
  'settings.OtherSettings.own_drawing_of_properties.909062a8': 'Отображение свойств в Abele',
  'settings.OtherSettings.in_a_note_s_properties.769ed541':
    'Рядом со ссылкой на кошелёк виден его баланс, в числовых полях можно вычислять суммы. Обложка и свойства «Файл» и «Файлы» показаны в виде карточек. Если отключить, свойства отображает Obsidian.',
  'settings.OtherSettings.counter_properties.8ebc8e5b': 'Свойства-счётчики',
  'settings.OtherSettings.comma_separated_property_names_drawn.054f1654':
    'Перечислите через запятую свойства, которые нужно показывать как числа с кнопками − и +. Пустое значение считается нулём. Включите отображение свойств в Abele.',
  'settings.OtherSettings.e_g_reps_glasses.bcb26756': 'например, {literal0}',
  'settings.OtherSettings.mermaid_viewer.0fee57c7': 'Рисовать диаграммы',
  'settings.OtherSettings.draw_mermaid_diagrams_at_the.48ca67fa':
    'Отображать блоки mermaid и pele с масштабированием, перемещением и полноэкранным просмотром. Выключите, чтобы видеть исходный код.',
  'settings.OtherSettings.open_canvases_in_abele.0104f91b': 'Открывать холсты в Abele',
  'settings.OtherSettings.open_diagrams_in_the_read.b48fc66f':
    'Диаграммы открываются для пошагового просмотра. Чтобы редактировать диаграмму, выберите «Открыть в Obsidian Canvas» в заголовке.',
  'settings.OtherSettings.editor_syntax_highlighting.9bbd35c2': 'Подсветка синтаксиса редактора',
  'settings.OtherSettings.highlight_more_fenced_code_languages.89e723bd':
    'Подсветка дополнительных языков в блоках кода в режимах исходного кода и живого просмотра использует тему Obsidian. Стандартная подсветка и готовые блоки не меняются. Ограничение для дополнительной подсветки — 32 768 символов и 1000 строк на блок.',
  'settings.OtherSettings.opening_notes.d2eceee4': 'Открытие заметок',
  'settings.OtherSettings.remember_where_notes_were_left.1010d0b2': 'Запоминать позицию в заметке',
  'settings.OtherSettings.open_each_note_at_the.c4f04706':
    'На этом устройстве при открытии заметки восстанавливаются прокрутка и положение курсора. Ссылки на заголовки и блоки, результаты поиска и выделения в книгах по-прежнему ведут к нужному фрагменту.',
  'settings.OtherSettings.maps.119e66d1': 'Карты',
  'settings.OtherSettings.coordinates_property.afe852a5': 'Свойство с координатами',
  'settings.OtherSettings.note_property_holding_a_place.d3b2dd8b':
    'Свойство заметки для координат в формате «широта, долгота». Агент получит указание записывать координаты в это свойство.',
  'settings.OtherSettings.coordinates.29abdbc9': 'координаты',
  'settings.OtherSettings.map_style.62a4d250': 'Стиль карты',
  'settings.OtherSettings.how_maps_in_notes_and.dc2e0608':
    'Как выглядят карты в заметках и чатах. Для бесплатных стилей не нужен ни ключ, ни аккаунт.',
  'settings.OtherSettings.style_url.221b2c65': 'URL стиля',
  'settings.OtherSettings.a_maplibre_style_json_of.2c7c7cee':
    'Адрес файла style.json для MapLibre у вашего провайдера.',
  'settings.OtherSettings.the_plugin.cb8c07f4': 'Плагин',
  'settings.OtherSettings.changelog.ead07c84': 'Журнал изменений',
  'settings.OtherSettings.see_what_changed_in_every.b28c48a6':
    'Что изменилось в каждой версии плагина, сначала новые.',
  'settings.OtherSettings.open_changelog.f8738613': 'Открыть журнал изменений',
  'settings.OtherSettings.open_the_plugin_changelog.f99c92b8': 'Открыть журнал изменений плагина',
  'settings.OtherSettings.keyboard_diagnostics.b559c4cd': 'Диагностика клавиатуры',
  'settings.OtherSettings.show_at_the_top_of.2cad0798':
    'Показывать вверху экрана сведения об экранной клавиатуре. Они пригодятся для снимка экрана, если клавиатура перекроет диалог. Настройка действует только на этом устройстве.',
  'settings.OtherSettings.date_properties.9201e6b8': 'Свойства даты',
  'settings.OtherSettings.comma_separated_property_names_drawn.2b3d1640':
    'Перечислите через запятую свойства для дат. Рядом с датой появятся разница в днях и кнопки перехода на день назад, на день вперёд и к ежедневной заметке. Включите отображение свойств в Abele.',
  'settings.OtherSettings.priority_properties.21f4bae9': 'Свойства-приоритеты',
  'settings.OtherSettings.comma_separated_property_names_drawn.b31eb248':
    'Перечислите через запятую свойства для приоритета задачи. Кнопками можно выбрать низкий, средний или высокий приоритет. Включите отображение свойств в Abele.',
  'settings.OtherSettings.label_properties.7ad8c49d': 'Свойства-метки',
  'settings.OtherSettings.comma_separated_property_names_drawn.fcb4c6c7':
    'Перечислите через запятую свойства для меток. Метки можно вводить вручную или выбирать из уже используемых в хранилище. Включите отображение свойств в Abele.',
  'settings.OtherSettings.group_properties.23d1a496': 'Свойства-группы',
  'settings.OtherSettings.comma_separated_property_names_that.cb39dad8':
    'Перечислите через запятую свойства для групп. Рядом со списком появится кнопка выбора заметок, которые уже используются как группы. Список можно редактировать и вручную. Включите отображение свойств в Abele.',
  'settings.QuickButtonSettings.a_round_button_at_the.aa095d26':
    'Круглая кнопка у края экрана телефона открывает меню быстрых действий. В нём доступны ваши действия из списка ниже, кнопки заголовка заметки и действия для открытого файла, например поиск и выделения в книге или таймер и чат в заметке. Кнопка не мешает читать и печатать. Перетащите её в удобное место — сторона и высота сохранятся.',
  'settings.QuickButtonSettings.show_the_quick_button.65b455f7': 'Показать быструю кнопку',
  'settings.QuickButtonSettings.on_a_phone_it_is.0737337d':
    'На телефоне. Это экспериментальная функция, по умолчанию она отключена.',
  'settings.QuickButtonSettings.also_on_a_tablet.5f696152': 'Также на планшете',
  'settings.QuickButtonSettings.show_it_on_a_tablet.015eac3d':
    'Показывать кнопку и на телефоне, и на планшете.',
  'settings.QuickButtonSettings.side.630ef00b': 'Сторона',
  'settings.QuickButtonSettings.the_edge_of_the_screen.20ef4e46':
    'Край экрана, у которого находится кнопка. Её можно перетащить к другому краю.',
  'settings.QuickButtonSettings.height.bfe2eca4': 'Высота',
  'settings.QuickButtonSettings.dragged_higher_than_where_it.8e838ed1':
    'Кнопка поднята выше исходного положения над нижней панелью.',
  'settings.QuickButtonSettings.where_it_rests_just_above.3d9aff94':
    'Исходное положение кнопки — сразу над нижней панелью экрана.',
  'settings.QuickButtonSettings.put_it_back.55057d7e': 'Вернуть на место',
  'settings.QuickButtonSettings.move_it_back_down_to.4bb8ca2b':
    'Вернуть кнопку вниз, в исходное положение',
  'settings.QuickButtonSettings.it_is_already_where_it.36b74557':
    'Кнопка уже в исходном положении. Перетащите её вверх, чтобы поднять.',
  'settings.QuickButtonSettings.your_actions.6c06c355': 'Ваши действия',
  'settings.QuickButtonSettings.at_the_top_of_the.b6848b73':
    'Вверху меню, в этом порядке. Команда видна только там, где может выполниться: команда для заметок не появится в книге.',
  'settings.QuickButtonSettings.nothing_of_your_own_yet.3d8c2002': 'Вы ещё не добавили действий.',
  'settings.QuickButtonSettings.name_in_the_menu.feca41eb': 'Название в меню',
  'settings.QuickButtonSettings.choose_the_icon_it_has.e8357476': 'Выбрать значок для меню',
  'settings.QuickButtonSettings.already_the_first.eab62d41': 'Уже первая',
  'settings.QuickButtonSettings.move_it_up_the_menu.20938d10': 'Переместить выше в меню',
  'settings.QuickButtonSettings.already_the_last.a6ec4b12': 'Уже последняя',
  'settings.QuickButtonSettings.move_it_down_the_menu.dc508335': 'Переместить ниже в меню',
  'settings.QuickButtonSettings.take_it_out_of_the.4a64934c': 'Убрать из меню',
  'settings.QuickButtonSettings.add_a_command.b907f252': 'Добавить команду',
  'settings.QuickButtonSettings.search_obsidian_s_commands_any.4054c0d7':
    'Найти команду Obsidian или любого плагина для добавления в меню',
  'settings.QuickButtonSettings.add_a_script.c4526bc4': 'Добавить скрипт',
  'settings.QuickButtonSettings.search_your_scripts_for_one.df40b370':
    'Найти скрипт для добавления в меню',
  'settings.QuickButtonSettings.take_out_of_the_menu.756bbe6a': 'Убрать из меню',
  'settings.QuickButtonSettings.take_value_out_of_the.f628c5a3':
    'Убрать {value0} из быстрого меню? Команда или скрипт не будут удалены.',
  'settings.QuickButtonSettings.right.883361d5': 'Справа',
  'settings.QuickButtonSettings.left.58eb9032': 'Слева',
  'settings.QuickButtonSettings.unnamed.e504e615': 'Без названия',
  'settings.QuickButtonSettings.command_value.b7bcffe4': 'Команда: {value0}',
  'settings.QuickButtonSettings.script_value.804f5354': 'Скрипт: {value0}',
  'settings.ReaderSettings.epub_books_in_the_vault.7574b8de':
    'Книги EPUB из хранилища открываются в отдельной вкладке читалки. Здесь же можно открывать PDF. Настройки действуют для всех книг. Изменить их также можно кнопкой Aa на вкладке книги.',
  'settings.SavedKeyRequestModal.send_saved_keys.618ddec9': 'Отправить сохранённые ключи?',
  'settings.SavedKeyRequestModal.key.99a52df3': 'Ключ',
  'settings.SavedKeyRequestModal.keys.f0d66a79': 'Ключи',
  'settings.SavedKeyRequestModal.sent_to.4e7201c7': 'Получатель',

  'settings.SavedKeyRequestModal.cancel.19766ed6': 'Отмена',
  'settings.SavedKeyRequestModal.send_nothing_and_leave_the.3e8911a8':
    'Ничего не отправлять и оставить разрешения без изменений',
  'settings.SavedKeyRequestModal.allow_address_and_send.47ca9b17': 'Разрешить адрес и отправить',
  'settings.SavedKeyRequestModal.remember_value_for_these_keys.15742eb3':
    'Разрешить адрес {value0} для этих ключей на этом устройстве и отправить запрос',
  'settings.SavedKeyRequestModal.could_not_save_this_key.b1ac8a82':
    'Не удалось сохранить разрешение на отправку ключа. Ничего не отправлено. Проверьте адреса для отправки ключей и повторите попытку.',
  'settings.ScriptsSettings.library.dc20b3d5': 'Библиотека',
  'settings.ScriptsSettings.every_script_in_the_folder.8e2a3585':
    'Все скрипты из папки и что они делают',
  'settings.ScriptsSettings.selection_menus.22601a32': 'Меню выделения',
  'settings.ScriptsSettings.choose_scripts_for_books_and.71bc0ae4':
    'Скрипты для книг и чатов выбираются отдельно',
  'settings.ScriptsSettings.header_buttons.1d80ae78': 'Кнопки заголовка',
  'settings.ScriptsSettings.buttons_in_note_headers_that.922a8f0e':
    'Кнопки в заголовках заметок, запускающие скрипт',
  'settings.ScriptsSettings.automations.ad1fb9ec': 'Автоматизация',
  'settings.ScriptsSettings.scripts_that_run_by_themselves.32dace66':
    'Скрипты, которые запускаются сами при изменении задачи или заметки',
  'settings.ScriptsSettings.startup.65d48235': 'Автозапуск',
  'settings.ScriptsSettings.scripts_that_run_each_time.695fa1cc':
    'Скрипты, которые запускаются при каждом запуске Obsidian',
  'settings.ScriptsSettings.general.c910d474': 'Общие',
  'settings.ScriptsSettings.turn_scripts_on_and_choose.d4857b2d':
    'Включить скрипты и выбрать их папку',
  'settings.ScriptsSettings.books.9da7f76b': 'Книги',
  'settings.ScriptsSettings.scripts_on_words_selected_in.862c0f97':
    'Скрипты для слов, выделенных в книге',
  'settings.ScriptsSettings.chats.ef5b4049': 'Чаты',
  'settings.ScriptsSettings.scripts_chosen_for_words_selected.6086fa3b':
    'Скрипты для слов, выделенных в чате',
  'settings.SecretField.hide_the_key.46a22923': 'Скрыть ключ',
  'settings.SecretField.show_the_key.90d90eb7': 'Показать ключ',
  'settings.SecretField.copy_the_key.30d7860a': 'Скопировать ключ',
  'settings.SecretField.new_key.31ffdeb5': 'Новый ключ…',
  'settings.SecretField.save_key.b6e0aef2': 'Сохранить ключ',
  'settings.SecretField.the_key.144976d8': 'Ключ',
  'settings.SecretStoreSettings.synced_keys.a764d83d': 'Синхронизированные ключи',
  'settings.SecretStoreSettings.every_api_key_and_token.5e8bd0ab':
    'Все ключи API и токены хранятся в одном зашифрованном хранилище ключей, которое синхронизируется вместе с настройками плагина. На каждом устройстве достаточно один раз ввести парольную фразу. Без неё прочитать хранилище ключей нельзя ни на одном устройстве и ни в одной копии файла настроек.',
  'settings.SecretStoreSettings.status.920e413c': 'Статус',
  'settings.SecretStoreSettings.all_keys.9e5c5da4': 'Все ключи',
  'settings.SecretStoreSettings.every_key_the_plugin_uses.f09952da':
    'Здесь можно узнать назначение каждого ключа на этом устройстве, проверить, синхронизируется ли он, посмотреть или скопировать его.',
  'settings.SecretStoreSettings.show.0df6f1ca': 'Показать',
  'settings.SecretStoreSettings.list_every_key_on_this.ab7f11c1':
    'Показать все ключи на этом устройстве',
  'settings.SecretStoreSettings.passphrase.e7611f05': 'Парольная фраза',
  'settings.SecretStoreSettings.at_least_characters_typed_on.fcf5d43e':
    'Не менее 12 символов. Введите парольную фразу на каждом устройстве, где нужны ключи. Восстановить её невозможно.',
  'settings.SecretStoreSettings.repeat_the_passphrase.4b93336c': 'Повторите парольную фразу',
  'settings.SecretStoreSettings.passphrase_again.47b97578': 'Парольная фраза ещё раз',
  'settings.SecretStoreSettings.keys_moving_into_the_store.fadc3573':
    'Ключи, которые перейдут в хранилище ключей: {value0}',
  'settings.SecretStoreSettings.cancel.19766ed6': 'Отмена',
  'settings.SecretStoreSettings.close_this_and_change_nothing.80f7e492': 'Закрыть без изменений',
  'settings.SecretStoreSettings.turn_on.5a1f096a': 'Включить',
  'settings.SecretStoreSettings.encrypt_this_device_s_keys.4fb9ef24':
    'Зашифровать ключи этого устройства в хранилище ключей и синхронизировать их',
  'settings.SecretStoreSettings.moves_the_keys_this_device.07bf9910':
    'Ключи с этого устройства перейдут в хранилище ключей под защитой парольной фразы, которую вы выберете.',
  'settings.SecretStoreSettings.set_up.4da10f1f': 'Настроить',
  'settings.SecretStoreSettings.choose_a_passphrase_for_the.6f457f5b':
    'Выберите парольную фразу для синхронизированных ключей',
  'settings.SecretStoreSettings.unlock_on_this_device.ec7699b7':
    'Разблокировать на этом устройстве',
  'settings.SecretStoreSettings.unlock.4ac709aa': 'Разблокировать',
  'settings.SecretStoreSettings.open_the_store_here_and.879288fd':
    'Открыть хранилище ключей и добавить его ключи в связку ключей этого устройства',
  'settings.SecretStoreSettings.new_passphrase.5cc14549': 'Новая парольная фраза',
  'settings.SecretStoreSettings.every_other_device_asks_for.6b298c8e':
    'Когда другие устройства получат обновлённые настройки, каждое из них один раз запросит новую парольную фразу.',
  'settings.SecretStoreSettings.repeat_the_new_passphrase.c0e298be':
    'Повторите новую парольную фразу',
  'settings.SecretStoreSettings.new_passphrase_again.6ab2f2bb': 'Новая парольная фраза ещё раз',
  'settings.SecretStoreSettings.change_the_passphrase.a9a3e51b': 'Изменить парольную фразу',
  'settings.SecretStoreSettings.change.c0bf75bd': 'Изменить',
  'settings.SecretStoreSettings.encrypt_the_store_again_under.d0f767af':
    'Заново зашифровать хранилище ключей с новой парольной фразой',
  'settings.SecretStoreSettings.change_passphrase.a0ffb851': 'Изменить парольную фразу',
  'settings.SecretStoreSettings.the_keys_are_encrypted_again.78c3db29':
    'Ключи будут зашифрованы заново. Другие устройства продолжат использовать свои ключи и запросят новую парольную фразу.',
  'settings.SecretStoreSettings.choose_a_new_passphrase.bedf8286': 'Выберите новую парольную фразу',
  'settings.SecretStoreSettings.remove_from_this_device.43b9a522': 'Удалить с этого устройства',
  'settings.SecretStoreSettings.the_passphrase_and_every_key.adebe1d0':
    'Парольная фраза и все ключи из хранилища ключей будут удалены с этого устройства. В самом хранилище ключей и на других устройствах они останутся. Чтобы вернуть ключи, разблокируйте его снова.',
  'settings.SecretStoreSettings.remove.c3812fc4': 'Удалить',
  'settings.SecretStoreSettings.take_the_synced_keys_off.537f867f':
    'Удалить синхронизированные ключи с этого устройства',
  'settings.SecretStoreSettings.turn_off.06f0e210': 'Отключить',
  'settings.SecretStoreSettings.the_store_leaves_the_settings.617a2df0':
    'Хранилище ключей будет удалено из настроек. На устройствах, где его уже разблокировали, ключи останутся в связке ключей. На остальных их придётся ввести вручную.',
  'settings.SecretStoreSettings.stop_syncing_keys_keeping_them.e20ea31d':
    'Отключить синхронизацию ключей и сохранить их на устройствах',
  'settings.SecretStoreSettings.start_over.5eed7e9f': 'Начать сначала',
  'settings.SecretStoreSettings.removes_the_store_from_the.2b150d0f':
    'Удаляет хранилище ключей из настроек на всех устройствах, чтобы можно было создать новое с другой парольной фразой. Ключи на этом устройстве останутся.',
  'settings.SecretStoreSettings.remove_the_synced_keys_from.8aac0de2':
    'Удалить синхронизированные ключи из настроек',
  'settings.SecretStoreSettings.remove_the_synced_keys_from.b2662195':
    'Удалить синхронизированные ключи с этого устройства',
  'settings.SecretStoreSettings.the_passphrase_and_the_value.33ba68ae':
    'Из связки ключей этого устройства будут удалены парольная фраза и {value0} из хранилища ключей. Функции, которым они нужны, не будут работать здесь, пока вы снова его не разблокируете.',
  'settings.SecretStoreSettings.turn_off_synced_keys.f0438a6c': 'Отключить синхронизацию ключей',
  'settings.SecretStoreSettings.the_store_leaves_the_settings.b87b1814':
    'Хранилище ключей будет удалено из настроек на всех устройствах. Там, где его уже разблокировали, ключи останутся. Новые устройства их не получат.',
  'settings.SecretStoreSettings.the_store_is_removed_from.7d71216a':
    'Хранилище ключей будет удалено из настроек на всех устройствах вместе с ключами, которых нет ни на одном устройстве: они будут потеряны. Ключи этого устройства останутся.',
  'settings.SecretStoreSettings.off.ca7981b4': 'Выкл.',
  'settings.SecretStoreSettings.each_device_keeps_its_own.02c01692':
    'У каждого устройства свои ключи, введённые на нём самом.',
  'settings.SecretStoreSettings.locked_on_this_device.e1223c06': 'Заблокировано на этом устройстве',
  'settings.SecretStoreSettings.another_device_keeps_keys_in.f266e954':
    'Другое устройство хранит ключи в хранилище ключей. Введите его парольную фразу, чтобы они были и здесь.',
  'settings.SecretStoreSettings.unlocked_on_this_device.09bd8bd4':
    'Разблокировано на этом устройстве',
  'settings.SecretStoreSettings.out_of_date.c8f1506a': 'Устарело',
  'settings.SecretStoreSettings.the_passphrase_was_changed_on.43f18603':
    'Парольную фразу изменили на другом устройстве. Ключи, которые уже есть здесь, продолжают работать. Введите новую парольную фразу, чтобы снова получать изменения.',
  'settings.SecretStoreSettings.damaged.3604e21d': 'Повреждено',
  'settings.SecretStoreSettings.the_store_in_the_settings.d9c2c3b8':
    'Хранилище ключей в файле настроек не расшифровывается, хотя парольная фраза на этом устройстве верная: файл изменил кто-то помимо плагина. Ключи, которые уже есть на этом устройстве, продолжают работать.',
  'settings.SecretStoreSettings.value_in_the_store_a.02db016b':
    'В хранилище ключей — {value0}. Ключ, добавленный или изменённый где угодно в плагине, попадает туда и вместе с настройками приходит на другие ваши устройства.',
  'settings.SecretStoreSettings.that_passphrase_does_not_open.525fb3a8':
    'Эта парольная фраза не открывает хранилище ключей.',
  'settings.SecretStoreSettings.the_new_passphrase_as_set.f4e9f983':
    'Новая парольная фраза, заданная на другом устройстве.',
  'settings.SecretStoreSettings.the_passphrase_chosen_when_synced.27696e36':
    'Парольная фраза, выбранная при включении синхронизации ключей.',
  'settings.SecretStoreSettings.the_two_do_not_match.184006b7': 'Парольные фразы не совпадают.',
  'settings.SecretStoreSettings.at_least_value_characters.0bd5b7d6': 'Минимум {value0} символов.',
  'settings.SecretStoreSettings.synced_keys_are_on_value.406e7e86':
    'Синхронизация ключей включена. Ключей в хранилище ключей: {value0}.',
  'settings.SecretStoreSettings.synced_keys_could_not_be.162ddd6c':
    'Не удалось включить синхронизацию ключей',
  'settings.SecretStoreSettings.unlocked_value_keys_on_this.646c741b':
    'Разблокировано. Ключей на этом устройстве: {value0}.',
  'settings.SecretStoreSettings.the_store_could_not_be.be373a49':
    'Не удалось разблокировать хранилище ключей',
  'settings.SecretStoreSettings.the_passphrase_is_changed_other.b8dd49ec':
    'Парольная фраза изменена. Другие устройства запросят её.',
  'settings.SecretStoreSettings.the_passphrase_could_not_be.61e326c1':
    'Парольную фразу не удалось изменить',
  'settings.SecretStoreSettings.the_keys_could_not_be.a70d217b':
    'Не удалось удалить ключи с этого устройства',
  'settings.SecretStoreSettings.synced_keys_could_not_be.ac40cb3f':
    'Не удалось отключить синхронизацию ключей',
  'settings.SecretStoreSettings.the_store_could_not_be.76043571':
    'Не удалось удалить хранилище ключей',
  'settings.SecretsListModal.all_keys.9e5c5da4': 'Все ключи',
  'settings.SecretsListModal.passphrase.e7611f05': 'Парольная фраза',
  'settings.SecretsListModal.unlock.4ac709aa': 'Разблокировать',
  'settings.SecretsListModal.open_the_store_here_and.6be7e00a':
    'Открыть хранилище ключей и показать, какие ключи в нём есть',
  'settings.SecretsListModal.type_the_passphrase_first.397584ff': 'Сначала введите парольную фразу',
  'settings.SecretsListModal.the_synced_store_cannot_be.df30eba8':
    'Не удалось расшифровать синхронизированное хранилище ключей. Ключи, которые есть только в нём, показать нельзя. Ниже — ключи с этого устройства.',
  'settings.SecretsListModal.hide_the_key.46a22923': 'Скрыть ключ',
  'settings.SecretsListModal.show_the_key.90d90eb7': 'Показать ключ',
  'settings.SecretsListModal.copy_the_key.30d7860a': 'Скопировать ключ',
  'settings.SecretsListModal.no_keys_yet_a_key.9c87ddf6':
    'Ключей пока нет. Здесь появятся все ключи, введённые в настройках плагина.',
  'settings.SecretsListModal.copy_all.96e3f09a': 'Скопировать все',
  'settings.SecretsListModal.put_every_key_on_the.a26cf3c7':
    'После предупреждения скопировать все ключи в буфер обмена',
  'settings.SecretsListModal.no_key_is_set.f4f5b239': 'Ни один ключ не задан',
  'settings.SecretsListModal.copy_every_key.2f918de3': 'Скопировать все ключи',
  'settings.SecretsListModal.on_this_device.38b9d88c': 'На этом устройстве',
  'settings.SecretsListModal.synced.5da22fe4': 'Синхронизировано',
  'settings.SecretsListModal.differs_from_keychain.922767e7':
    'Значение отличается от сохранённого в связке ключей',
  'settings.SecretsListModal.only_in_the_store.9bb2ce40': 'Только в хранилище ключей',
  'settings.SecretsListModal.not_in_the_store.507fd6ce': 'Нет в хранилище ключей',
  'settings.SecretsListModal.store_locked.d47ee0fe': 'Хранилище ключей заблокировано',
  'settings.SecretsListModal.not_set.4895f731': 'Не задан',
  'settings.SecretsListModal.this_device_s_keychain_holds.1b27e956':
    'В связке ключей этого устройства другое значение: его изменили вне плагина. Используется значение из хранилища ключей.',
  'settings.SecretsListModal.in_the_store_but_not.5e27c94a':
    'Ключ есть в хранилище ключей, но не в связке ключей этого устройства. Плагин всё равно его использует.',
  'settings.SecretsListModal.set_on_this_device_and.db43f1dd':
    'Ключ задан на этом устройстве, но его нет в хранилище ключей. Чтобы добавить его туда, введите ключ заново.',
  'settings.SecretsListModal.not_used_by_any_setting.85faf2ac':
    'Не используется ни одной настройкой на этом устройстве',
  'settings.SecretsListModal.updated_value.51194723': 'Обновлено {value0}',
  'settings.SecretsListModal.every_key_that_is_set.19a2b157':
    'Все заданные ключи в формате «имя = значение», по одному на строку. Их можно вставить в менеджер паролей или другое приложение.',
  'settings.SecretsListModal.every_key_listed_here_value.a6aac65e':
    'Все ключи из списка ({value0}) будут скопированы в буфер обмена открытым текстом. Их сможет прочитать любое приложение на этом устройстве. ',
  'settings.SecretsListModal.it_is_cleared_from_the.06480e6f':
    'Если через минуту ключи ещё будут в буфере обмена, плагин удалит их оттуда.',
  'settings.SecretsListModal.on_this_device_it_stays.57af8178':
    'На этом устройстве ключи останутся в буфере обмена, пока вы не скопируете что-нибудь ещё.',
  'settings.SecretsListModal.synced_keys_are_out_of.408b671b':
    'Синхронизированные ключи здесь устарели',
  'settings.SecretsListModal.synced_keys_are_locked_on.3cab7b24':
    'Синхронизированные ключи заблокированы на этом устройстве',
  'settings.SecretsListModal.that_passphrase_does_not_open.525fb3a8':
    'Эта парольная фраза не открывает хранилище ключей.',
  'settings.SecretsListModal.the_store_may_hold_keys.5b2f6105':
    'В хранилище ключей могут быть ключи, которых нет на этом устройстве. Их имена тоже зашифрованы, поэтому они появятся в списке после разблокировки.',
  'settings.SecretsListModal.the_store_could_not_be.bafdcd54':
    'Не удалось разблокировать хранилище ключей.',
  'settings.SyncSettings.waiting_for_you.9f760ab2': 'Ждёт вашего решения',
  'settings.SyncSettings.code_that_came_from_another.89b6b46f':
    'Код с другого устройства и личные файлы, на которые ссылается общая заметка.',

  'settings.SyncSettings.view_the_exact_incoming_version.6497a546':
    'Посмотреть именно ту версию, которая пришла',

  'settings.SyncSettings.allow_or_deny_this_file.5d819259':
    'Разрешить или запретить этот файл для этого подключения',
  'settings.SyncSettings.connections.dc273117': 'Подключения',
  'settings.SyncSettings.each_connection_works_on_its.4a88585e':
    'Каждое подключение работает само по себе. При отключении все файлы остаются на этом устройстве.',
  'settings.SyncSettings.no_connections_yet.8697571e': 'Пока нет подключений',
  'settings.SyncSettings.paste_a_token_or_scan.257b9a79':
    'Чтобы подключиться, вставьте токен или отсканируйте QR-код.',
  'settings.SyncSettings.sync_this_connection_now.52cd5ea4':
    'Синхронизировать это подключение сейчас',
  'settings.SyncSettings.pause_share_deleted_files_disconnect.20903c85':
    'Пауза, общий доступ, удалённые файлы, отключение',
  'settings.SyncSettings.connect_to_a_server.232ac7de': 'Подключиться к серверу',
  'settings.SyncSettings.by_a_token_you_were.d2dab8e7':
    'По полученному токену: вставьте его или отсканируйте.',
  'settings.SyncSettings.connect.c0e20f6d': 'Подключиться…',
  'settings.SyncSettings.paste_a_token_for_a.256b8463': 'Вставить токен сервера, папки или группы',
  'settings.SyncSettings.file_exchange_is_opening_connections.980fe6d6':
    'Обмен файлами открывается. Файлы подключений, требующих внимания, остаются на этом устройстве.',
  'settings.SyncSettings.sync_is_opening_if_it.1225ed54':
    'Синхронизация открывается. Если она не откроется, перезапустите Obsidian и попробуйте снова.',
  'settings.SyncSettings.the_whole_vault.0a409543': 'всё хранилище',
  'settings.SyncSettings.deleted_value_from_the_server.70376e92':
    'Удалено с сервера: {value0}. Файлы остались на этом устройстве.',
  'settings.SyncSettings.keep_syncing_into_the_same.12873e9a':
    'Продолжить синхронизацию в ту же локальную папку',
  'settings.SyncSettings.follow_moved_folder.bba3cc92': 'Синхронизировать перемещённую папку',
  'settings.SyncSettings.restore_from_the_server.6186b8b7': 'Восстановить с сервера',
  'settings.SyncSettings.resume.d640c742': 'Возобновить',
  'settings.SyncSettings.pause.858e4ba7': 'Приостановить',
  'settings.SyncSettings.share.51fc2d24': 'Поделиться…',
  'settings.SyncSettings.deleted_files.5352e2e9': 'Удалённые файлы',
  'settings.SyncSettings.what_this_device_syncs.979d00ce': 'Что синхронизирует это устройство',
  'settings.SyncSettings.disconnect.f1142965': 'Отключить…',
  'settings.SyncSettings.delete_from_the_server.b3acd04d': 'Удалить с сервера…',
  'settings.SyncSettings.delete_from_the_server_read.5f7e4370':
    'Удалить с сервера: доступ только для чтения',
  'settings.SyncSettings.delete_from_the_server_unavailable.516a170e':
    'Удалить с сервера: недоступно; проверьте подключение к серверу и его версию',
  'settings.SyncSettings.the_file_could_not_be.accad798':
    'Не удалось открыть файл. Его содержимое сохранено. Повторите, когда сервер будет доступен.',
  'settings.SyncSettings.incoming_changes_could_not_be.24745c6e':
    'Не удалось открыть входящие изменения. Снова откройте настройки синхронизации и повторите попытку.',
  'settings.TaskLabelsSettings.labels.934b8899': 'Метки',
  'settings.TaskLabelsSettings.labels_are_read_from_a.310aa3b6':
    'Свойство задачи может содержать одну метку или список. Каждой метке можно назначить цвет. По умолчанию метки серые.',
  'settings.TaskLabelsSettings.label_property.2b08cac9': 'Свойство меток',
  'settings.TaskLabelsSettings.the_task_property_labels_are.5b8a2eb7':
    'Свойство задачи, из которого берутся метки. По умолчанию — labels.',
  'settings.TaskLabelsSettings.priority_property.1588ceb0': 'Свойство приоритета',
  'settings.TaskLabelsSettings.the_task_property_priority_is.19d87f4b':
    'Свойство задачи для чтения и записи приоритета. По умолчанию — priority. Настройка не влияет на то, у каких свойств есть виджеты.',
  'settings.TaskLabelsSettings.priority.3092a5f0': 'priority',
  'settings.TaskLabelsSettings.add_a_label.43db67d6': 'Добавить метку',
  'settings.TaskLabelsSettings.to_colour_a_label_before.7f8888f5':
    'Здесь можно выбрать цвет метки ещё до того, как она появится в задачах.',
  'settings.TaskLabelsSettings.label.0e66373f': 'Метка',
  'settings.TaskLabelsSettings.add.9fd728c6': 'Добавить',
  'settings.TaskLabelsSettings.add_this_label_to_the.b2c3c5b9': 'Добавить метку в список',
  'settings.TasksSettings.tasks_folder.9c703cd1': 'Папка задач',
  'settings.TasksSettings.optional_folder_path_to_store.68deedd3':
    'Необязательный путь к папке для файлов задач (по умолчанию: "Tasks").',
  'settings.TasksSettings.enter_tasks_folder_path.685fec4a': 'Введите путь к папке задач',
  'settings.TasksSettings.tasks_time_choices.97d2bb52': 'Варианты времени для задач',
  'settings.TasksSettings.optional_comma_separated_list_of.352a5929':
    'Необязательный список вариантов времени для задач через запятую (например, "09:00,12:00,18:00").',
  'settings.TasksSettings.e_g.4c04e29e': 'например, {literal0}',
  'settings.TasksSettings.tasks_date_choices.56987dbf': 'Варианты даты для задач',
  'settings.TasksSettings.optional_comma_separated_list_of.8d60bd5e':
    'Необязательный список вариантов дат для задач через запятую (например, "Today,Tomorrow,Next Week").',
  'settings.TasksSettings.e_g_today_tomorrow_next.675fc3c0': 'например, {literal0}',
  'settings.TasksSettings.tasks_recurrence_choices.5933e491': 'Варианты повторения задач',
  'settings.TasksSettings.optional_comma_separated_list_of.f364b641':
    'Необязательный список вариантов повторения для задач через запятую (например, "Daily,Weekly,Monthly").',
  'settings.TasksSettings.e_g_daily_weekly_monthly.1a1c72f3': 'например, {literal0}',
  'settings.TasksSettings.busy_day_threshold.ebd745bf': 'Порог загруженности дня',
  'settings.TasksSettings.number_of_tasks_in_a.def227ff':
    'Сколько задач должно быть запланировано на день, чтобы он считался загруженным.',
  'settings.TasksSettings.e_g.8c2fb766': 'например, {literal0}',
  'settings.TasksSettings.week_starts_on_monday.1e6c3ee3': 'Неделя начинается в понедельник',
  'settings.TasksSettings.set_the_first_day_of.0426b53c':
    'С какого дня начинается неделя при расчёте дат.',
  'settings.TasksSettings.birth_date.5164b245': 'Дата рождения',
  'settings.TasksSettings.where_the_life_layout_of.291ea708':
    'Дата, с которой отсчитываются недели в режиме «Жизнь» календаря. Применяется ко всем базам.',
  'settings.TasksSettings.life_expectancy.da8e9e4d': 'Ожидаемая продолжительность жизни',
  'settings.TasksSettings.the_years_the_life_layout.4cd598a4':
    'Сколько лет показывать в режиме «Жизнь». В настройках представления каждой базы можно задать своё значение.',
  'settings.TimeTrackingSettings.time_entry_path_template.b06163ff': 'Шаблон пути записи времени',
  'settings.TimeTrackingSettings.template_for_new_time_entry.ef1556e8':
    'Шаблон пути для файлов новых записей времени. Переменные: {literal0}, {literal1}, {literal2}, {literalDate}.',
  'settings.TimeTrackingSettings.e_g_time_date_yyyy.dfcd03ce': 'например, {literal2}',
  'settings.TimeTrackingSettings.trackable_note_types.4b331926': 'Типы заметок с таймером',
  'settings.TimeTrackingSettings.comma_separated_note_types_that.e5d132fd':
    'Укажите через запятую типы заметок, в заголовках которых нужна кнопка таймера, например задача, проект.',
  'settings.TimeTrackingSettings.e_g_task.1c985447': 'например, {literal0}',
  'settings.TimeTrackingSettings.track_all_notes.41a2243c': 'Таймер для всех заметок',
  'settings.TimeTrackingSettings.show_the_timer_button_in.983d0303':
    'Показывать кнопку таймера в заголовке всех заметок, независимо от типа.',
  'settings.TransferSettings.send_to_another_device.71ef2876': 'Отправить на другое устройство',
  'settings.TransferSettings.tick_what_should_travel_what.be4e856b':
    'Выберите настройки для переноса. Их можно передать в виде QR-кода, текста или файла.',
  'settings.TransferSettings.include_keys.f7508fd4': 'Вместе с ключами',
  'settings.TransferSettings.api_keys_travel_with_whatever.8cb769f9':
    'Ключи API передаются вместе с настройками, которым они нужны. Если в передаче есть ключи, она защищена одноразовым кодом. Введите показанный здесь код на другом устройстве.',
  'settings.TransferSettings.what_to_send.bceb988a': 'Что отправить',
  'settings.TransferSettings.clear.83b12c22': 'Снять выделение',
  'settings.TransferSettings.select_all.1fc9a387': 'Выбрать всё',
  'settings.TransferSettings.send_nothing.1bc92d8a': 'Ничего не отправлять',
  'settings.TransferSettings.send_everything_listed_here.f1ac2a00':
    'Отправить всё, что перечислено здесь',
  'settings.TransferSettings.send_everything_under_value.1db19fa3':
    'Отправить всё из раздела «{value0}»',
  'settings.TransferSettings.send_value.c229d699': 'Отправить {value0}',
  'settings.TransferSettings.carries_a_key.0d090cb4': 'Содержит ключ',
  'settings.TransferSettings.send_all_of_the_value.f01a8818': 'Отправить всё из раздела «{value0}»',
  'settings.TransferSettings.nothing_here_can_be_transferred.49a46df4':
    'Здесь пока ничего нельзя перенести.',
  'settings.TransferSettings.preview.324b134f': 'Предпросмотр',
  'settings.TransferSettings.see_exactly_what_would_be.5a694fa9':
    'Посмотреть, что будет отправлено',
  'settings.TransferSettings.choose_something_to_send_first.5fde4c03':
    'Сначала выберите, что отправить',
  'settings.TransferSettings.send.f6f4688f': 'Отправить',
  'settings.TransferSettings.hand_what_you_chose_to.f4aa3506':
    'Передать выбранные настройки на другое устройство',
  'settings.TransferSettings.receive_from_another_device.955f97bb': 'Получить с другого устройства',
  'settings.TransferSettings.read_the_codes_the_other.7d52f77b':
    'Отсканируйте коды с экрана другого устройства. Перед сохранением вы сможете проверить полученные настройки.',
  'settings.TransferSettings.read_a_transfer.da2dcc0f': 'Получить настройки',
  'settings.TransferSettings.camera_a_photo_of_the.d9996865':
    'Используйте камеру, фотографию кода, файл или текст.',
  'settings.TransferSettings.scan.ea1c510d': 'Сканировать',
  'settings.TransferSettings.read_a_transfer_from_another.60d1c2f6':
    'Получить настройки с другого устройства',
  'settings.TransferSettings.notes.8a7525b1': 'Заметки',
  'settings.TransferSettings.money_and_time.ebb5a49d': 'Деньги и время',
  'settings.TransferSettings.agents.279b44d2': 'Агенты',
  'settings.TransferSettings.buttons.d452583a': 'Кнопки',
  'settings.TransferSettings.data.cec3a9b8': 'Данные',
  'settings.TransferSettings.nothing_selected_yet.d6f9822a': 'Пока ничего не выбрано.',
  'settings.TransferSettings.fits_in_one_code.324a2a38': 'Помещается в один код.',
  'settings.TransferSettings.takes_value_codes_shown_one.8b7b80a4':
    'Потребуется кодов: {value0}. Они появятся по очереди.',
  'settings.TransferSettings.takes_value_codes_too_many.304d8234':
    'Потребуется кодов: {value0}. Это слишком много для съёмки, поэтому настройки можно передать текстом или файлом.',
  'settings.TransferSettings.applied_value.d4ffb612': 'Применено: {value0}.',
  'settings.TransferSettings.value_could_not_be_stored.cf4fe457':
    'Не удалось сохранить {value0}: Obsidian не принимает имя, под которым это хранится здесь.',
  'settings.TransferSettings.value_could_not_be_written.93eaa96e': 'Не удалось записать {value0}.',
  'settings.ai.AgentEditorModal.agent_value.c67844d1': 'Агент: {value0}',
  'settings.ai.AgentEditorModal.agent.11b39c93': 'Агент',
  'settings.ai.AgentEditorModal.name.dcd1d522': 'Имя',
  'settings.ai.AgentEditorModal.shown_in_the_agent_picker.fad20e51':
    'Показывается в списке агентов.',
  'settings.ai.AgentEditorModal.description.526e0087': 'Описание',
  'settings.ai.AgentEditorModal.tells_other_agents_what_this.f64bf342':
    'Объясняет другим агентам, для чего нужен этот.',
  'settings.ai.AgentEditorModal.utility_agent.e8384fe8': 'Служебный агент',
  'settings.ai.AgentEditorModal.hidden_from_the_chat_picker.a9f2b9dc':
    'Скрыт в списке агентов чата. Доступен для скриптов, делегирования и проверки черновиков.',
  'settings.ai.AgentEditorModal.model.5e2c614c': 'Модель',
  'settings.ai.AgentEditorModal.the_model_this_agent_runs.d092d7ab':
    'Модель, на которой работает этот агент.',
  'settings.ai.AgentEditorModal.fallback_model.ed293bb6': 'Резервная модель',
  'settings.ai.AgentEditorModal.offered_as_a_retry_when.3264a4a0':
    'При ошибке запроса можно повторить его с этой моделью. При делегировании она используется автоматически, поскольку нажать кнопку некому.',
  'settings.ai.AgentEditorModal.background_model.905a0833': 'Фоновая модель',
  'settings.ai.AgentEditorModal.for_naming_and_compacting_this.772ec428':
    'Для заголовков, кратких содержаний и итогов чатов этого агента. Если модель не выбрана, используется фоновая модель плагина. Если и она не задана, используется модель чата.',
  'settings.ai.AgentEditorModal.they_read_this_agent_s.81992c4a':
    'Перехватчики обрабатывают сообщения до передачи агенту, ответы до сохранения в чате или и то и другое. Каждый получает результат предыдущего по порядку в списке. Агент даёт оценку, а скрипт принимает решение. У чата может быть свой список.',
  'settings.ai.AgentEditorModal.blocks_are_joined_in_order.b7a98cc9':
    'Блоки соединяются по порядку, между ними остаётся пустая строка. Вместо {value0} подставляется сегодняшняя дата.',
  'settings.ai.AgentEditorModal.block_value.dd05ec6a': 'Блок {value0}',
  'settings.ai.AgentEditorModal.move_up.c66feb5e': 'Вверх',
  'settings.ai.AgentEditorModal.move_down.40bb50da': 'Вниз',
  'settings.ai.AgentEditorModal.remove.c3812fc4': 'Удалить',
  'settings.ai.AgentEditorModal.path_to_note.ef6763e6': 'Путь к заметке…',
  'settings.ai.AgentEditorModal.instructions_for_this_agent.6ef9a0d2':
    'Инструкции для этого агента…',
  'settings.ai.AgentEditorModal.no_prompt_blocks_this_agent.856efff4':
    'Блоков промпта нет. У этого агента нет собственных инструкций.',
  'settings.ai.AgentEditorModal.add_text_block.4b0903f4': 'Добавить текстовый блок',
  'settings.ai.AgentEditorModal.append_a_block_of_instructions.b6b6e5b8':
    'Добавить в конец блок с инструкциями, написанными здесь',
  'settings.ai.AgentEditorModal.add_note_block.34512584': 'Добавить блок из заметки',
  'settings.ai.AgentEditorModal.append_a_block_read_from.f3396cf7':
    'Добавить в конец блок, который читается из заметки в хранилище',
  'settings.ai.AgentEditorModal.permission_mode.c7a8e6db': 'Режим разрешений',
  'settings.ai.AgentEditorModal.what_this_agent_may_do.5022e01c':
    'Что этому агенту можно делать без вопросов.',
  'settings.ai.AgentEditorModal.github_connections.e95944e1': 'Подключения к GitHub',
  'settings.ai.AgentEditorModal.off_no_access_ask_approve.d4da8c61':
    '«Выкл.» — доступа нет. «Спрашивать» — подтверждать каждую операцию в чате. «Вкл.» — использовать без подтверждения. На любом сервере доступ к новым подключениям по умолчанию выключен. Эти настройки не включают отключённые инструменты.',
  'settings.ai.AgentEditorModal.github_com.3aeb0024': 'github.com',
  'settings.ai.AgentEditorModal.unavailable_connection_value.795252e1':
    'Недоступное подключение: {value0}',
  'settings.ai.AgentEditorModal.this_agent_refers_to_a.48e627ef':
    'На этом устройстве нет подключения, указанного у агента. Перенесите подключение или оставьте доступ выключенным.',
  'settings.ai.AgentEditorModal.scope.b073f6c6': 'Область доступа',
  'settings.ai.AgentEditorModal.where_this_agent_works_by.08d21d74':
    'Где агент работает по умолчанию. При делегировании ему также доступно всё, что было открыто в передавшем задачу чате.',
  'settings.ai.AgentEditorModal.tools.ea93d6a2': 'Инструменты',
  'settings.ai.AgentEditorModal.off_unavailable_ask_needs_approval.845b7983':
    '«Выкл.» — инструмент недоступен. «Спрашивать» — требуется подтверждение. «Авто» — запуск без подтверждения. Файловые инструменты доступны всегда и подчиняются выбранному выше режиму разрешений.',
  'settings.ai.AgentEditorModal.offer_tools.677c3882': 'Доступные инструменты',
  'settings.ai.AgentEditorModal.by_section_the_agent_sees.636028d7':
    'По разделам — агент видит названия и назначение разделов и открывает их по мере необходимости. Все сразу — агенту сразу доступны все включённые инструменты.',
  'settings.ai.AgentEditorModal.skills.66d0f523': 'Навыки',
  'settings.ai.AgentEditorModal.which_skills_this_agent_can.a35316d3':
    'Какие навыки доступны этому агенту. Включённый здесь навык работает, где бы ни лежала его заметка.',

  'settings.ai.AgentEditorModal.delegation_depth.29ea0156': 'Глубина делегирования',
  'settings.ai.AgentEditorModal.how_far_this_agent_may.3ae4d41e':
    'На сколько уровней этот агент может передавать задачи дальше. При 0 инструмента делегирования у него нет.',
  'settings.ai.AgentEditorModal.basic.0e35f6e9': 'Основные',
  'settings.ai.AgentEditorModal.prompts.5f2e66e6': 'Промпты',
  'settings.ai.AgentEditorModal.memory.c3963aed': 'Память',
  'settings.ai.AgentEditorModal.access.ec5ba0ab': 'Доступ',
  'settings.ai.AgentEditorModal.delegation.a6d910ba': 'Делегирование',
  'settings.ai.AgentEditorModal.text.71988c4d': 'Текст',
  'settings.ai.AgentEditorModal.note.d8da2c49': 'Заметка',
  'settings.ai.AgentEditorModal.all_skills.78abcbbf': 'Все навыки',
  'settings.ai.AgentEditorModal.no_skills.5083cd4b': 'Нет навыков',
  'settings.ai.AgentEditorModal.only_selected.c1792bfe': 'Только выбранные',
  'settings.ai.AgentEditorModal.cannot_delegate.6a16ca61': 'Без делегирования',
  'settings.ai.AgentEditorModal.level.3292ae98': '1 уровень',
  'settings.ai.AgentEditorModal.levels.8b7cdd29': '2 уровня',
  'settings.ai.AgentEditorModal.levels.93b1554a': '3 уровня',
  'settings.ai.AgentEditorModal.off.ca7981b4': 'Выкл.',
  'settings.ai.AgentEditorModal.ask.b8c209cd': 'Спрашивать',
  'settings.ai.AgentEditorModal.on.13001175': 'Вкл.',
  'settings.ai.AgentMemoryEditor.what_this_agent_was_asked.66974c2c':
    'Здесь хранится то, что вы попросили агента запомнить. Эти записи видит только он. Они добавляются в его системный промпт по шаблону памяти из общих настроек ИИ. Агент добавляет и изменяет записи инструментом remember, удаляет инструментом forget. Оба можно отключить на вкладке «Доступ».',
  'settings.ai.AgentMemoryEditor.added_value.29f396e2': 'Добавлено {value0}',
  'settings.ai.AgentMemoryEditor.forget_this_item.5fddee9d': 'Забыть эту запись',
  'settings.ai.AgentMemoryEditor.nothing_remembered_yet_ask_the.bc8e1ea6':
    'Пока ничего не запомнено. Попросите агента в чате что-нибудь запомнить или добавьте запись здесь.',
  'settings.ai.AgentMemoryEditor.something_this_agent_should_remember.d49c6b77':
    'Что этому агенту нужно помнить…',
  'settings.ai.AgentMemoryEditor.add.9fd728c6': 'Добавить',
  'settings.ai.AgentMemoryEditor.add_this_line_to_the.7ca78ec8':
    'Добавить эту строку в память агента',
  'settings.ai.AgentsSettings.an_agent_is_a_model.148349b4':
    'У каждого агента есть модель, инструкции и разрешения. В каждом чате работает один агент. Скрипты и другие агенты могут передавать ему задачи.',
  'settings.ai.AgentsSettings.default.37a8eec1': 'по умолчанию',
  'settings.ai.AgentsSettings.utility.57ffcc28': 'служебный',
  'settings.ai.AgentsSettings.duplicate_this_agent.1e1d9501': 'Дублировать этого агента',
  'settings.ai.AgentsSettings.the_last_agent_cannot_be.c57e2a82':
    'Последнего агента удалить нельзя: чату нужен хотя бы один',
  'settings.ai.AgentsSettings.delete_this_agent.0ba11bd2': 'Удалить этого агента',
  'settings.ai.AgentsSettings.add_agent.d3e039d4': 'Добавить агента',
  'settings.ai.AgentsSettings.create_an_agent_and_open.fd458de1':
    'Создать агента и открыть его настройки',
  'settings.ai.AgentsSettings.delete_agent.602cc4da': 'Удалить агента',
  'settings.ai.AgentsSettings.delete_value_chats_still_running.80b7b7d4':
    'Удалить {value0}? Чаты с этим агентом переключатся на агента по умолчанию. Отменить удаление нельзя.',
  'settings.ai.AgentsSettings.a_utility_agent_cannot_be.3315c30d':
    'Служебный агент не может быть агентом по умолчанию: он скрыт в чатах',
  'settings.ai.AgentsSettings.already_the_default_agent.28842ed7': 'Уже агент по умолчанию',
  'settings.ai.AgentsSettings.make_this_the_default_agent.4e646862':
    'Сделать агентом по умолчанию для новых чатов',
  'settings.ai.AgentsSettings.no_model.f62c7d17': 'нет модели',
  'settings.ai.AgentsSettings.whole_vault.18d9a3b5': 'всё хранилище',
  'settings.ai.AgentsSettings.no_scope.cc0ca29a': 'без доступа',

  'settings.ai.GeneralSettings.ai_agent.b48c8be3': 'ИИ-агент',
  'settings.ai.GeneralSettings.enable_ai_agent_features_including.f1bb9425':
    'Включить функции ИИ-агента, в том числе чат на боковой панели.',
  'settings.ai.GeneralSettings.the_ai_agent_is_off.e967af23':
    'ИИ-агент выключен. Включите его в разделе «Общие».',
  'settings.ai.GeneralSettings.keep_running_in_background_while.32440789':
    'Работать в фоне, пока агенты заняты',
  'settings.ai.GeneralSettings.play_silent_audio_while_a.325ce1f2':
    'Пока агент отвечает, воспроизводится аудио без звука. Это может ускорить разрядку аккумулятора. Возможность работы в фоне зависит от системы.',
  'settings.ai.GeneralSettings.keep_running_in_background_always.ea405fee':
    'Всегда работать в фоне',
  'settings.ai.GeneralSettings.play_silent_audio_even_when.1582869f':
    'Воспроизводить аудио без звука, даже когда агенты не работают. По умолчанию выключено. Может ускорить разрядку аккумулятора.',
  'settings.ai.GeneralSettings.key_destinations.fe672569': 'Куда разрешено отправлять ключи',
  'settings.ai.GeneralSettings.review_addresses_changed_outside_this.3108ccee':
    'Посмотрите, куда отправляются ключи, и разрешите сохранённым ключам другие адреса.',
  'settings.ai.GeneralSettings.review.aff0766a': 'Проверить',
  'settings.ai.GeneralSettings.review_and_confirm_where_this.d9c7c591':
    'Проверить и подтвердить адреса для отправки ключей с этого устройства',
  'settings.ai.GeneralSettings.chat_storage.b1ad73cf': 'Хранение чатов',
  'settings.ai.GeneralSettings.chat_path_template.306fa23b': 'Шаблон пути к чату',
  'settings.ai.GeneralSettings.path_template_for_chat_files.68eb138e':
    'Шаблон пути для файлов чата. Переменные: {value0}, {value1}.',
  'settings.ai.GeneralSettings.ai_chats.f579b34b': 'ИИ/Чаты',
  'settings.ai.GeneralSettings.rewind_space_mb.a3eaae55': 'Место для отката файлов (МБ)',
  'settings.ai.GeneralSettings.how_much_room_on_this.f5c80989':
    'Сколько места на устройстве могут занимать копии файлов, изменённых агентом. Они нужны для отката файлов из чата. Сначала удаляются копии из чатов, в которые дольше всего не писали. При значении 0 копии не сохраняются и откат недоступен.',
  'settings.ai.GeneralSettings.migrate_chats.cd7a094d': 'Перенос чатов',
  'settings.ai.GeneralSettings.move_existing_chat_files_to.6ae0ce3b':
    'Переместить существующие файлы чатов по текущему шаблону пути.',
  'settings.ai.GeneralSettings.migrating.e3c84baf': 'Перенос…',
  'settings.ai.GeneralSettings.migrate.f988ed29': 'Перенести',
  'settings.ai.GeneralSettings.move_existing_chat_files_to.2048cf22':
    'Переместить существующие файлы чатов по шаблону выше',
  'settings.ai.GeneralSettings.comment_agent.42067bbf': 'Агент комментариев',
  'settings.ai.GeneralSettings.which_agent_answers_comment_chats.d8ddd0b0':
    'Какой агент отвечает в чатах комментариев. Можно выбрать и служебного агента, в том числе созданного специально для комментариев.',
  'settings.ai.GeneralSettings.comment_folder.0f39b86a': 'Папка комментариев',
  'settings.ai.GeneralSettings.where_comment_chats_are_stored.dcd58501':
    'Где хранятся чаты комментариев',
  'settings.ai.GeneralSettings.ai_comments.e01654c6': 'ИИ/Комментарии',
  'settings.ai.GeneralSettings.skills.66d0f523': 'Навыки',
  'settings.ai.GeneralSettings.skills_folder.bc563bf9': 'Папка навыков',
  'settings.ai.GeneralSettings.skills_here_are_offered_to.32a3926b':
    'Навыки из этой папки доступны всем агентам. Из других папок предлагаются только навыки в области доступа чата. Для загрузки остальных нужно подтверждение. Выбор навыков в настройках агента по-прежнему учитывается.',
  'settings.ai.GeneralSettings.ai_skills.cebb9b9a': 'ИИ/Навыки',
  'settings.ai.GeneralSettings.integrations.090512d9': 'Интеграции',
  'settings.ai.GeneralSettings.brave_search_api_key.309e5bff': 'API-ключ Brave Search',
  'settings.ai.GeneralSettings.stored_securely_in_keychain.0d11e7d5':
    'Надёжно хранится в связке ключей.',
  'settings.ai.GeneralSettings.secrets.d8707d41': 'Секреты',

  'settings.ai.GeneralSettings.unnamed.9edb143e': '(безымянный)',
  'settings.ai.GeneralSettings.secret_name.5cdf573b': 'Имя секрета',
  'settings.ai.GeneralSettings.value.fb2e2c72': 'Значение...',
  'settings.ai.GeneralSettings.allowed_addresses.0479f7eb': 'Разрешённые адреса',
  'settings.ai.GeneralSettings.add_an_address_from_a.f1ab507c':
    'Адрес можно добавить при подтверждении запроса. Каждый запрос с сохранённым ключом по-прежнему требует подтверждения.',
  'settings.ai.GeneralSettings.remove.c3812fc4': 'Удалить',
  'settings.ai.GeneralSettings.remove_this_address_from_the.e14aba72':
    'Удалить адрес из списка разрешённых для этого ключа',
  'settings.ai.GeneralSettings.none_yet.adb85cf2': 'Пока нет',
  'settings.ai.GeneralSettings.remove_this_secret.42b31675': 'Удалить этот секрет',
  'settings.ai.GeneralSettings.cancel_leave_the_stored_value.ab838eaa':
    'Отмена — оставить сохранённое значение как есть',
  'settings.ai.GeneralSettings.add_secret.f57a23c6': 'Добавить секрет',
  'settings.ai.GeneralSettings.add_another_named_secret.16c8806f':
    'Добавить ещё один именованный секрет',
  'settings.ai.GeneralSettings.providers.996c32b3': 'Провайдеры',
  'settings.ai.GeneralSettings.base_url.70589413': 'Базовый URL',
  'settings.ai.GeneralSettings.openai_compatible_api_endpoint.7e47af2e':
    'Адрес API, совместимого с OpenAI.',
  'settings.ai.GeneralSettings.fetch_models_from_api.f5eaa7ef': 'Получить модели из API',
  'settings.ai.GeneralSettings.add_model_manually.c42ee506': 'Добавить модель вручную',

  'settings.ai.GeneralSettings.filter_models.e91fd9af': 'Фильтр моделей…',
  'settings.ai.GeneralSettings.reasoning.0c4d01e8': 'рассуждения',
  'settings.ai.GeneralSettings.no_models_yet.36604ff4': 'Моделей пока нет.',
  'settings.ai.GeneralSettings.add_another_provider.91f9cd40': 'Добавить другого провайдера',
  'settings.ai.GeneralSettings.no_providers_yet.55327313': 'Пока нет провайдеров',
  'settings.ai.GeneralSettings.any_service_that_speaks_the.e99bc8c8':
    'Любой сервис, использующий OpenAI API: его адрес, ключ и модели.',
  'settings.ai.GeneralSettings.add_provider.8cd1856b': 'Добавить провайдера',
  'settings.ai.GeneralSettings.add_another_openai_compatible_provider.14842bd7':
    'Добавить ещё одного провайдера, совместимого с OpenAI',
  'settings.ai.GeneralSettings.background_model.eefa747e': 'Фоновая модель',
  'settings.ai.GeneralSettings.chat_models_are_chosen_per.1867a8fa':
    'Модель чата выбирается для каждого агента на вкладке «Агенты». Эту модель плагин использует для фоновых задач — создания заголовков, кратких содержаний и итогов чатов.',
  'settings.ai.GeneralSettings.auxiliary_model.6c245762': 'Вспомогательная модель',
  'settings.ai.GeneralSettings.used_for_chat_titles_and.d3db0143':
    'Используется для заголовков, кратких содержаний и итогов чатов. Если не выбрана, используется модель самого чата. Вспомогательная модель, указанная в настройках агента, имеет приоритет.',
  'settings.ai.GeneralSettings.sequential_auxiliary.f9fb6da7':
    'Последовательное выполнение вспомогательных задач',
  'settings.ai.GeneralSettings.run_auxiliary_tasks_after_the.d26cd159':
    'Выполнять вспомогательные задачи после завершения основной модели. Включите для локальных моделей с небольшой производительностью.',
  'settings.ai.GeneralSettings.when_a_request_fails.8adc1690': 'При ошибке запроса',
  'settings.ai.GeneralSettings.retry_builtin_and_patterns':
    'Повторять запрос при временных сбоях и ошибках, текст которых соответствует шаблону.',
  'settings.ai.GeneralSettings.retry_no_limit': 'Без ограничения',
  'settings.ai.GeneralSettings.retry_no_limit_desc':
    'Повторять, пока вы не остановите запрос или не отправите другое сообщение.',
  'settings.ai.GeneralSettings.retry_wait_seconds':
    'Сколько секунд ждать до следующей попытки. Ноль — повторить сразу.',
  'settings.ai.GeneralSettings.retry_increase_wait': 'Увеличивать ожидание каждый раз',
  'settings.ai.GeneralSettings.retry_increase_wait_desc':
    'Удваивать ожидание после каждой попытки, максимум 60 секунд.',
  'settings.ai.GeneralSettings.retry_patterns': 'Шаблоны текста ошибки',
  'settings.ai.GeneralSettings.retry_patterns_desc':
    'По одному регулярному выражению на строку, без учёта регистра. Пустое поле — только временные ошибки.',
  'settings.ai.GeneralSettings.retry_invalid_line':
    'Строка {line}: неверное регулярное выражение. Остальные строки работают.',
  'settings.ai.GeneralSettings.only_failures_that_pass_on.40e2ce33':
    'Запрос повторяется только при временных сбоях, например при превышении лимита запросов, перегрузке провайдера или обрыве связи. Если ключ отклонён или запрос составлен неверно, повторов не будет.',
  'settings.ai.GeneralSettings.try_again_automatically.84c6a3e7': 'Повторять автоматически',
  'settings.ai.GeneralSettings.how_many_further_tries_after.21ca31fd':
    'Сколько ещё попыток сделать после первой.',
  'settings.ai.GeneralSettings.first_wait.548b0480': 'Задержка перед первым повтором',
  'settings.ai.GeneralSettings.seconds_before_the_first_retry.60ee00fb':
    'Время до первого повтора в секундах. С каждой попыткой задержка удваивается, но не превышает минуты.',
  'settings.ai.GeneralSettings.request_timeout_seconds.1b1b1d08': 'Тайм-аут запроса (секунды)',
  'settings.ai.GeneralSettings.wait_for_the_model_to.230c11b5':
    'Время ожидания подключения или следующей части ответа модели. От 1 до 3600 секунд, по умолчанию 60. Применяется к моделям чата и фоновым моделям без собственного тайм-аута.',
  'settings.ai.GeneralSettings.voice_input.8748f239': 'Голосовой ввод',
  'settings.ai.GeneralSettings.dictate_into_the_chat_or.6ffa829a':
    'Запись отправляется модели чата, которая умеет распознавать речь.',
  'settings.ai.GeneralSettings.model.5e2c614c': 'Модель',
  'settings.ai.GeneralSettings.what_turns_speech_into_text.7083143f':
    'Модель, которая превращает речь в текст.',
  'settings.ai.GeneralSettings.model_id.7789530b': 'Идентификатор модели',
  'settings.ai.GeneralSettings.any_model_that_accepts_audio.ee899177':
    'Укажите название модели с поддержкой аудио так, как оно записано у провайдера.',
  'settings.ai.GeneralSettings.vendor_model.ba723767': 'vendor/model',
  'settings.ai.GeneralSettings.endpoint.3df9726c': 'Адрес API',
  'settings.ai.GeneralSettings.left_empty_openrouter_s_chat.cfc34cb7':
    'Если поле пусто, используется Chat Completions от OpenRouter.',
  'settings.ai.GeneralSettings.language.a4fe6526': 'Язык',
  'settings.ai.GeneralSettings.told_to_the_model_as.35170cef':
    'Подсказка для модели. Если поле пусто, модель определит язык по записи.',
  'settings.ai.GeneralSettings.russian.5bcc40ad': 'Русский',
  'settings.ai.GeneralSettings.client_name.b6626cd7': 'Имя клиента',
  'settings.ai.GeneralSettings.default.21b111cb': 'По умолчанию',
  'settings.ai.GeneralSettings.openrouter_api_key.89616b71': 'API-ключ OpenRouter',
  'settings.ai.GeneralSettings.stored_in_the_keychain_shared.26300c21':
    'Хранится в связке ключей. Этот же ключ используется для генерации изображений.',
  'settings.ai.GeneralSettings.image_generation.8f4716e6': 'Генерация изображений',
  'settings.ai.GeneralSettings.short_identifier_used_in_model.1846b226':
    'Короткий идентификатор, используемый в ключах модели (например, openai, openrouter).',
  'settings.ai.GeneralSettings.e_g_openai.e3ce2f3c': 'например, {literal0}',
  'settings.ai.GeneralSettings.api_type.72e7cc4c': 'Тип API',
  'settings.ai.GeneralSettings.openai_uses_v_images_generations.12e3117d':
    'OpenAI использует /v1/images/generations, а OpenRouter — Chat Completions.',
  'settings.ai.GeneralSettings.leave_empty_for_default.ac9c8df3': 'Если пусто, используется: ',
  'settings.ai.GeneralSettings.add_model.b2609f7d': 'Добавить модель',
  'settings.ai.GeneralSettings.add_another_image_provider.fac89d72':
    'Добавить другого провайдера изображений',
  'settings.ai.GeneralSettings.no_image_providers_yet.03ad87ca': 'Провайдеров изображений пока нет',
  'settings.ai.GeneralSettings.a_service_that_makes_pictures.a39241cb':
    'Сервис, с помощью которого агент создаёт изображения по описанию.',
  'settings.ai.GeneralSettings.add_image_provider.858726bf': 'Добавить провайдера изображений',
  'settings.ai.GeneralSettings.add_another_image_generation_provider.8a3f2ea9':
    'Добавить ещё одного провайдера генерации изображений',
  'settings.ai.GeneralSettings.default_image_model.164d9980': 'Модель изображений по умолчанию',
  'settings.ai.GeneralSettings.used_when_agent_doesn_t.a37bbc88':
    'Используется, когда агент не указывает модель.',
  'settings.ai.GeneralSettings.prompts.5f2e66e6': 'Промпты',
  'settings.ai.GeneralSettings.what_the_plugin_says_to.b62716b4':
    'Промпты, которые плагин отправляет моделям для своих задач. Изначально используются встроенные тексты. Измените промпт, если хотите изменить результат соответствующей задачи.',
  'settings.ai.GeneralSettings.tool_descriptions.eb258712': 'Описание инструментов',
  'settings.ai.GeneralSettings.what_each_tool_tells_the.577cc136':
    'Описания инструментов для модели общие для всех агентов. Доступ к инструментам настраивается отдельно для каждого агента.',
  'settings.ai.GeneralSettings.value_changed_from_the_plugin.6bb25106':
    'Отличаются от встроенных: {value0}',
  'settings.ai.GeneralSettings.change_what_the_tools_tell.4a192e39':
    'Изменить описания инструментов для модели',
  'settings.ai.GeneralSettings.changed_from_the_plugin_s.5eaba5ab':
    'Отличается от встроенного текста',
  'settings.ai.GeneralSettings.change_the_value_prompt.e3b3d921': 'Изменить промпт «{value0}»',
  'settings.ai.GeneralSettings.use_the_default.76f7faf5': 'Использовать по умолчанию',
  'settings.ai.GeneralSettings.go_back_to_the_plugin.03eb09fb': 'Вернуть встроенный текст',
  'settings.ai.GeneralSettings.cancel.19766ed6': 'Отмена',
  'settings.ai.GeneralSettings.close_this_and_change_nothing.80f7e492': 'Закрыть без изменений',
  'settings.ai.GeneralSettings.save.1509f561': 'Сохранить',
  'settings.ai.GeneralSettings.use_these_words_from_now.0d2b4a3d':
    'Сохранить и использовать этот текст',
  'settings.ai.GeneralSettings.done.11a6767d': 'Готово',
  'settings.ai.GeneralSettings.close_this_window.3f02fc8e': 'Закрыть это окно',
  'settings.ai.GeneralSettings.migrated_value_chat_s.9cf610c9': 'Перенесено чатов: {value0}',
  'settings.ai.GeneralSettings.migration_failed_value.109b5f7f':
    'Не удалось перенести чаты: {value0}',
  'settings.ai.GeneralSettings.default_agent.94da52ec': 'Агент по умолчанию',
  'settings.ai.GeneralSettings.enter_seconds_this_value_has.ec39a7c9':
    'Введите от 1 до 3600 секунд. Это значение не сохранено.',
  'settings.ai.GeneralSettings.something_else.b4768d66': 'Другое…',
  'settings.ai.GeneralSettings.remove_secret.1422ca6e': 'Удалить секрет',

  'settings.ai.GeneralSettings.saved_value_to_the_keychain.9ec0f101':
    '{value0}: сохранено в связке ключей',
  'settings.ai.GeneralSettings.agent_memory.f3cd4df6': 'Память агента',
  'settings.ai.GeneralSettings.how_what_an_agent_was.45d8f0ab':
    'Как добавить записи из памяти агента в его системный промпт. Вместо {value0} подставляются записи.',
  'settings.ai.GeneralSettings.chat_titles.950a9874': 'Заголовки чатов',
  'settings.ai.GeneralSettings.names_a_chat_from_its.b2ea780a':
    'Даёт чату название по первым сообщениям. Вместо {value0} подставляются эти сообщения.',
  'settings.ai.GeneralSettings.chat_titles_system.2f3fd2f9': 'Заголовки чатов, системный промпт',
  'settings.ai.GeneralSettings.what_the_model_that_names.4a08978e':
    'Системная инструкция для модели, которая даёт названия чатам.',
  'settings.ai.GeneralSettings.chat_recap.adaaf80a': 'Итог чата',
  'settings.ai.GeneralSettings.the_sentence_on_a_chat.af42907c':
    'Предложение на карточке чата под заметкой, которую он изменил. Вместо {value0} подставляются сообщения.',
  'settings.ai.GeneralSettings.chat_summary.b82dab10': 'Краткое содержание чата',
  'settings.ai.GeneralSettings.the_short_line_under_a.c81696a8':
    'Короткая строка под заголовком чата в истории. Вместо {value0} подставляются сообщения.',
  'settings.ai.GeneralSettings.compacting.df77799c': 'Сжатие контекста',
  'settings.ai.GeneralSettings.how_a_long_conversation_is.fb14c886':
    'Как кратко изложить длинный разговор, чтобы его можно было продолжить. Вместо {value0} подставляется текст разговора.',
  'settings.ai.InterceptorList.interceptors.803987ac': 'Перехватчики',
  'settings.ai.InterceptorList.off.ca7981b4': 'Выкл.',
  'settings.ai.InterceptorList.close_its_settings.de0fd0fb': 'Закрыть настройки',
  'settings.ai.InterceptorList.edit_what_it_reads_and.86412c66':
    'Настроить, какие сообщения проверять и как',
  'settings.ai.InterceptorList.on_runs_in_its_turn.baf521d9': 'Включён — запускается по очереди',
  'settings.ai.InterceptorList.off_skipped_keeps_its_place.28162216':
    'Выключен — пропускается, но сохраняет место в списке',
  'settings.ai.InterceptorList.move_or_remove.ca447e47': 'Переместить или удалить',
  'settings.ai.InterceptorList.who_reads_an_agent_says.0ff03e5e':
    'Кто проверяет сообщения. Агент даёт оценку, а скрипт принимает решение.',
  'settings.ai.InterceptorList.add_interceptor.36b0eb2d': 'Добавить перехватчик',
  'settings.ai.InterceptorList.add_one_at_the_end.98a5c813':
    'Добавить перехватчик в конец списка. Он будет работать последним.',
  'settings.ai.InterceptorList.an_agent_or_a_script.92a06c1a':
    'Агент или скрипт, который читает сообщения раньше агента',
  'settings.ai.InterceptorList.everything.75304cf7': 'Всё',
  'settings.ai.InterceptorList.they_run_in_this_order.7b624feb':
    'Каждый перехватчик получает результат предыдущего по порядку в списке. Агент читает текст последнего перехватчика.',
  'settings.ai.InterceptorList.script_value_missing.31a4f5d0': 'Скрипт: {value0} · отсутствует',
  'settings.ai.InterceptorList.missing_agent.4eeff6c3': 'Агент не найден',
  'settings.ai.InterceptorList.nobody.3fad99b5': 'Никто',
  'settings.ai.InterceptorList.move_up.c66feb5e': 'Вверх',
  'settings.ai.InterceptorList.move_down.40bb50da': 'Вниз',
  'settings.ai.InterceptorList.remove.c3812fc4': 'Удалить',
  'settings.ai.InterceptorSettings.interceptor.e7123168': 'Перехватчик',
  'settings.ai.InterceptorSettings.checks.de07d072': 'Проверки',
  'settings.ai.InterceptorSettings.only_messages_matching.a6b95968': 'Только подходящие сообщения',
  'settings.ai.InterceptorSettings.a_regular_expression_bare_or.23b7cedb':
    'Укажите регулярное выражение в обычном виде или в формате /pattern/flags. Перехватчик проверит только подходящие сообщения. Если поле пусто, проверяются все сообщения.',

  'settings.ai.InterceptorSettings.reply_only.df23f4c5': 'Только ответ',
  'settings.ai.InterceptorSettings.send_your_messages_unchanged_straight.58a7f839':
    'Ваши сообщения сразу поступают основному агенту без изменений. Перехватчик может ответить рядом с каждым сообщением, но не задерживает и не переписывает его и не решает, разрешать ли вызов инструмента.',
  'settings.ai.InterceptorSettings.interceptor_context.4b7f6f53': 'Контекст перехватчика',
  'settings.ai.InterceptorSettings.how_much_of_the_conversation.5cbc2856':
    'Какую часть разговора видит перехватчик.',
  'settings.ai.InterceptorSettings.everything.75304cf7': 'Всё',
  'settings.ai.InterceptorSettings.your_messages_before_the_agent.4c538aec':
    'Ваши сообщения, до того как их прочитает агент.',
  'settings.ai.InterceptorSettings.the_agent_s_answers_once.69a4059d':
    'Готовые ответы агента. Текст перехватчика заменяет ответ, а оригинал можно открыть одним нажатием.',
  'settings.ai.InterceptorSettings.your_messages_before_the_agent.1b910706':
    'Ваши сообщения до того, как агент их прочитает, и его ответы после завершения. Место ответа занимает новый текст от перехватчика.',
  'settings.ai.McpServerModal.add_mcp_server.0e3e58f9': 'Добавить MCP-сервер',
  'settings.ai.McpServerModal.edit_mcp_server.35d90caa': 'Изменить MCP-сервер',
  'settings.ai.McpServerModal.name.dcd1d522': 'Имя',
  'settings.ai.McpServerModal.e_g_context.e900fc3c': 'например, {literal0}',
  'settings.ai.McpServerModal.another_server_already_has_this.8e96ea34':
    'Сервер с таким именем уже есть. Имя должно быть уникальным, так как входит в названия инструментов.',
  'settings.ai.McpServerModal.the_server_s_mcp_endpoint.d96fdd59':
    'MCP-адрес сервера, доступный по HTTP.',
  'settings.ai.McpServerModal.on.13001175': 'Вкл.',
  'settings.ai.McpServerModal.off_keeps_it_here_and.3cab2a37':
    'Если выключить сервер, он останется в списке, но его инструменты станут недоступны всем агентам.',
  'settings.ai.McpServerModal.token.d2089be6': 'Токен',
  'settings.ai.McpServerModal.sent_as_authorization_bearer_stored.954f00f3':
    'Отправляется как Authorization: Bearer. Хранится в связке ключей, а не в файле настроек.',
  'settings.ai.McpServerModal.optional.59be7133': 'Необязательно',
  'settings.ai.McpServerModal.forget_the_stored_token_when.4af3d436':
    'Удалить токен при сохранении',
  'settings.ai.McpServerModal.headers.194e9fe6': 'Заголовки',
  'settings.ai.McpServerModal.tools.ea93d6a2': 'Инструменты',
  'settings.ai.McpServerModal.what_agents_are_told_is.7591a661':
    'Агенты получают список в том виде, в котором он загружен. Чтобы обновить его, загрузите список здесь ещё раз и сохраните.',
  'settings.ai.McpServerModal.fetch_tools.4788d40d': 'Получить инструменты',
  'settings.ai.McpServerModal.connect_to_the_server_and.db04f00f':
    'Подключиться к серверу и посмотреть список его инструментов',
  'settings.ai.McpServerModal.needs_the_server_url_first.9616ba6f':
    'Сначала нужен URL-адрес сервера',
  'settings.ai.McpServerModal.save.1509f561': 'Сохранить',
  'settings.ai.McpServerModal.keep_this_server_and_close.f4798cef': 'Сохранить сервер и закрыть',
  'settings.ai.McpServerModal.needs_a_name_of_its.7be3e1cc': 'Нужны уникальное имя и URL',
  'settings.ai.McpServerModal.delete.e2d0a549': 'Удалить',
  'settings.ai.McpServerModal.remove_this_server_agents_lose.6709241c':
    'Удалить сервер и отключить его инструменты у всех агентов',
  'settings.ai.McpServerModal.delete_mcp_server.1a969bef': 'Удалить MCP-сервер',
  'settings.ai.McpServerModal.delete_value_every_agent_loses.cf787f8d':
    'Удалить {value0}? Инструменты этого сервера станут недоступны всем агентам.',

  'settings.ai.McpServerModal.also_the_start_of_its.6f23c597':
    'Также начало названий инструментов: mcp_{value0}_<tool>.',
  'settings.ai.McpServerModal.fetching.8d0738c8': 'Получение…',
  'settings.ai.McpServerModal.not_fetched_yet.d17fdec2': 'Ещё не получено',
  'settings.ai.McpSettings.servers_that_give_agents_more.67631550':
    'Серверы предоставляют агентам дополнительные инструменты по HTTP, в том числе на телефоне. На устройстве ничего не запускается. Инструменты доступны только после включения на вкладке «Доступ» в настройках агента. По умолчанию каждый вызов требует подтверждения.',
  'settings.ai.McpSettings.delete_this_server.e42cb344': 'Удалить этот сервер',
  'settings.ai.McpSettings.no_mcp_servers_yet.cf5e91ef': 'Серверов MCP пока нет.',
  'settings.ai.McpSettings.add_server.1099b2a9': 'Добавить сервер',
  'settings.ai.McpSettings.connect_an_mcp_server_by.60c5ad42': 'Подключить MCP-сервер по адресу',
  'settings.ai.McpSettings.delete_mcp_server.1a969bef': 'Удалить MCP-сервер',
  'settings.ai.McpSettings.delete_value_every_agent_loses.cf787f8d':
    'Удалить {value0}? Инструменты этого сервера станут недоступны всем агентам.',
  'settings.ai.McpSettings.off.ca7981b4': 'Выкл.',
  'settings.ai.McpSettings.on.13001175': 'Вкл.',
  'settings.ai.McpSettings.on_tools_not_fetched_yet.28d5069f': 'Вкл., инструменты ещё не загружены',
  'settings.ai.ProviderSettings.unnamed_provider.1b003656': 'Провайдер без названия',
  'settings.ai.ProviderSettings.change_this_provider_and_its.6b743289':
    'Изменить этого провайдера и его модели',
  'settings.ai.ProviderSettings.new_provider.38a96a6a': 'Новый провайдер',
  'settings.ai.ProviderSettings.name.dcd1d522': 'Имя',
  'settings.ai.ProviderSettings.client_name.b6626cd7': 'Имя клиента',
  'settings.ai.ProviderSettings.default.21b111cb': 'По умолчанию',
  'settings.ai.ProviderSettings.api_key.16f0ee47': 'API-ключ',
  'settings.ai.ProviderSettings.kept_in_the_keychain_of.27a8c578':
    'Хранится в связке ключей этого устройства.',
  'settings.ai.ProviderSettings.models.d17d2d78': 'Модели',
  'settings.ai.ProviderSettings.delete.e2d0a549': 'Удалить',
  'settings.ai.ProviderSettings.remove_this_provider_and_its.e1aeea6b':
    'Удалить этого провайдера и его модели',
  'settings.ai.ProviderSettings.done.11a6767d': 'Готово',
  'settings.ai.ProviderSettings.close_this_window_changes_are.91342d87':
    'Закрыть окно. Изменения сохраняются автоматически.',
  'settings.ai.ToolDescriptions.value_of_value.ca6c5e5f': '{value0} из {value1}',
  'settings.ai.ToolDescriptions.changed_from_the_plugin_s.5eaba5ab':
    'Отличается от встроенного текста',
  'settings.ai.ToolDescriptions.change_what_value_tells_the.fafe989d':
    'Изменить описание инструмента {value0} для модели',
  'settings.ai.ToolDescriptions.what_this_tool_tells_the.28c8e7d7':
    'Что этот инструмент сообщает о себе модели.',
  'settings.ai.ToolDescriptions.what_value_tells_the_model.1e2b22a7':
    'Что {value0} сообщает модели',
  'settings.ai.ToolDescriptions.use_the_default.76f7faf5': 'Использовать по умолчанию',
  'settings.ai.ToolDescriptions.go_back_to_the_plugin.03eb09fb': 'Вернуть встроенный текст',
  'settings.ai.ToolDescriptions.cancel.19766ed6': 'Отмена',
  'settings.ai.ToolDescriptions.close_this_and_change_nothing.80f7e492': 'Закрыть без изменений',
  'settings.ai.ToolDescriptions.save.1509f561': 'Сохранить',
  'settings.ai.ToolDescriptions.use_these_words_from_now.0d2b4a3d':
    'Сохранить и использовать этот текст',
  'settings.ai.interceptorList.reply_only.37786db8': 'только ответ',
  'settings.ai.options.ask_before_every_change.f5fb08f2': 'Спрашивать перед каждым изменением',
  'settings.ai.options.edit_files_without_asking.08674c9f': 'Редактировать файлы без подтверждения',
  'settings.ai.options.everything_without_asking.d14adf38': 'Всё без вопросов',
  'settings.ai.options.value_utility.6fb6bae8': '{value0} · служебный',
  'settings.ai.options.script_value_value.97c5d924': 'Скрипт: {value0}{value1}',
  'settings.scripts.AutomationsEditor.automations.ad1fb9ec': 'Автоматизация',

  'settings.scripts.AutomationsEditor.no_automations_yet.4c27eb15': 'Автоматизаций пока нет.',
  'settings.scripts.AutomationsEditor.off.ca7981b4': 'Выкл.',
  'settings.scripts.AutomationsEditor.delete_this_automation.76539f9f': 'Удалить эту автоматизацию',
  'settings.scripts.AutomationsEditor.run_this_automation.25a70adc': 'Запустить эту автоматизацию',
  'settings.scripts.AutomationsEditor.off_keeps_it_set_up.c8be185f':
    'Если выключить автоматизацию, она останется в списке, но не будет запускаться.',
  'settings.scripts.AutomationsEditor.name.dcd1d522': 'Название',
  'settings.scripts.AutomationsEditor.what_it_is_called_here.9bc212fc':
    'Как она называется здесь и в списке запусков скриптов.',
  'settings.scripts.AutomationsEditor.e_g_log_completed_tasks.4209ebe8': 'например, {literal0}',
  'settings.scripts.AutomationsEditor.when.cf9c7aa2': 'Когда',
  'settings.scripts.AutomationsEditor.what_has_to_happen_for.b243f2cf':
    'Что должно произойти, чтобы скрипт запустился.',
  'settings.scripts.AutomationsEditor.note_types.52d728fb': 'Типы заметок',
  'settings.scripts.AutomationsEditor.comma_separated_only_notes_whose.e9a69ad4':
    'Укажите типы через запятую. Подойдут только заметки с одним из этих значений свойства type. Оставьте поле пустым для всех заметок.',
  'settings.scripts.AutomationsEditor.e_g_movie_book.f621e5b4': 'например, {literal0}',
  'settings.scripts.AutomationsEditor.folders.c4d6bb20': 'Папки',
  'settings.scripts.AutomationsEditor.comma_separated_only_notes_anywhere.bc2a8774':
    'Укажите папки через запятую. Подойдут заметки в этих папках и их подпапках. Оставьте поле пустым для всех папок.',
  'settings.scripts.AutomationsEditor.e_g_tasks_work.3001dc3d': 'например, {literal0}',
  'settings.scripts.AutomationsEditor.property.40040cb1': 'Свойство',
  'settings.scripts.AutomationsEditor.only_notes_with_this_frontmatter.dd3e2c04':
    'Только заметки с этим свойством. Поле можно оставить пустым.',
  'settings.scripts.AutomationsEditor.e_g_area.95b1c988': 'например, {literal0}',
  'settings.scripts.AutomationsEditor.equals.f939ae3d': 'Равно',
  'settings.scripts.AutomationsEditor.holding_this_value_or_one.1f11ec5f':
    'Свойство должно иметь это значение или содержать его в списке. Если поле пусто, подойдёт любое значение.',
  'settings.scripts.AutomationsEditor.e_g_home.a9f31279': 'например, {literal0}',
  'settings.scripts.AutomationsEditor.script.102acc10': 'Скрипт',
  'settings.scripts.AutomationsEditor.script_the_automation_runs.3c0b9704':
    'Скрипт, который запускает автоматизация.',
  'settings.scripts.AutomationsEditor.choose_script.e582e7b2': 'Выбрать скрипт…',
  'settings.scripts.AutomationsEditor.search_the_scripts_for_the.ea85d26d':
    'Найти скрипт для этой автоматизации',
  'settings.scripts.AutomationsEditor.this_script_takes_no_parameters.c613d6f9':
    'У этого скрипта нет параметров.',
  'settings.scripts.AutomationsEditor.at_most_every_seconds.5cdb8590':
    'Минимальный интервал (секунды)',
  'settings.scripts.AutomationsEditor.for_one_note_changes_in.6ad4faaf':
    'Интервал для каждой заметки. Изменения за это время обрабатываются за один запуск в конце интервала. При значении 0 скрипт запускается при каждом изменении.',
  'settings.scripts.AutomationsEditor.also_for_changes_from_other.40be4225':
    'Также для изменений с других устройств',
  'settings.scripts.AutomationsEditor.off_a_change_that_arrives.ab733ca2':
    'Если выключить, изменения, полученные при синхронизации, не запустят скрипт повторно. Он уже выполнился на устройстве, где внесли изменения.',
  'settings.scripts.AutomationsEditor.add_automation.537c3ee4': 'Добавить автоматизацию',
  'settings.scripts.AutomationsEditor.add_another_automation.78aa262d':
    'Добавить ещё одну автоматизацию',
  'settings.scripts.AutomationsEditor.delete_automation.f71084e7': 'Удалить автоматизацию',
  'settings.scripts.AutomationsEditor.delete_value_its_script_stops.dc5e80a0':
    'Удалить {value0}? Скрипт перестанет запускаться автоматически. Отменить удаление нельзя.',
  'settings.scripts.AutomationsEditor.no_script_chosen_yet.1662385a': 'Скрипт ещё не выбран',
  'settings.scripts.AutomationsEditor.no_description.06a69482': 'Нет описания.',
  'settings.scripts.AutomationsEditor.value_defaults_to_value.e824e925':
    '{value0} · по умолчанию {value1}',
  'settings.scripts.HeaderButtonsEditor.header_buttons.1d80ae78': 'Кнопки заголовка',

  'settings.scripts.HeaderButtonsEditor.unnamed_button.06e343d4': 'Кнопка без названия',

  'settings.scripts.HeaderButtonsEditor.move_earlier_already_the_first.eafd3275':
    'Переместить выше — кнопка уже первая',
  'settings.scripts.HeaderButtonsEditor.move_earlier_in_the_header.8dc04f10':
    'Переместить ближе к началу заголовка',
  'settings.scripts.HeaderButtonsEditor.move_later_already_the_last.a265fd45':
    'Переместить ниже — кнопка уже последняя',
  'settings.scripts.HeaderButtonsEditor.move_later_in_the_header.ab6bf94d':
    'Переместить ближе к концу заголовка',
  'settings.scripts.HeaderButtonsEditor.change_this_button.8467d30e': 'Изменить эту кнопку',
  'settings.scripts.HeaderButtonsEditor.add_another_button.1a22c516': 'Добавить ещё одну кнопку',
  'settings.scripts.HeaderButtonsEditor.no_header_buttons_yet.429fc6f3':
    'Кнопок в заголовке пока нет',
  'settings.scripts.HeaderButtonsEditor.a_command_or_a_script.e4b5be3f':
    'Команда или скрипт в выбранных вами заметках.',
  'settings.scripts.HeaderButtonsEditor.add_button.c0f290f3': 'Добавить кнопку',
  'settings.scripts.HeaderButtonsEditor.add_a_header_button_and.959ddec8':
    'Добавить и настроить кнопку заголовка',
  'settings.scripts.HeaderButtonsEditor.new_button.c499cbe3': 'Новая кнопка',
  'settings.scripts.HeaderButtonsEditor.what_it_runs.ba619d80': 'Действие кнопки',
  'settings.scripts.HeaderButtonsEditor.runs.848f54e8': 'Что запускает',
  'settings.scripts.HeaderButtonsEditor.a_command_from_anywhere_in.2b8a7412':
    'Любая команда Obsidian или один из ваших скриптов.',
  'settings.scripts.HeaderButtonsEditor.name.dcd1d522': 'Название',
  'settings.scripts.HeaderButtonsEditor.shown_as_the_button_s.a52b2eef':
    'Название видно в подсказке и в меню, куда попадают кнопки, не поместившиеся в заголовке.',
  'settings.scripts.HeaderButtonsEditor.shown_on_the_button_or.18bb181b':
    'Название отображается на кнопке. Если виден только значок, название появится в подсказке.',
  'settings.scripts.HeaderButtonsEditor.e_g_fetch_details.9c250ebd': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.icon.a35abcd6': 'Значок',
  'settings.scripts.HeaderButtonsEditor.shown_on_the_button_in.bf9242b8':
    'Значок на кнопке в заголовке.',
  'settings.scripts.HeaderButtonsEditor.choose_the_icon_from_the.9fd0ec06':
    'Выбрать значок по картинке или по названию',
  'settings.scripts.HeaderButtonsEditor.command.71316697': 'Команда',
  'settings.scripts.HeaderButtonsEditor.command_the_button_runs.e980230f':
    'Команда, которую запускает кнопка.',
  'settings.scripts.HeaderButtonsEditor.choose_command.ea49d680': 'Выбрать команду…',
  'settings.scripts.HeaderButtonsEditor.search_every_command_obsidian_has.4ef0ca77':
    'Найти команду Obsidian для этой кнопки',
  'settings.scripts.HeaderButtonsEditor.icon_only.7a047008': 'Только значок',
  'settings.scripts.HeaderButtonsEditor.leave_the_name_off_the.b9311fa5':
    'Скрыть название кнопки, чтобы сэкономить место в заголовке.',
  'settings.scripts.HeaderButtonsEditor.script.102acc10': 'Скрипт',
  'settings.scripts.HeaderButtonsEditor.script_the_button_runs.bd6df80c':
    'Скрипт, который запускает кнопка.',
  'settings.scripts.HeaderButtonsEditor.choose_script.e582e7b2': 'Выбрать скрипт…',
  'settings.scripts.HeaderButtonsEditor.search_the_scripts_for_the.dcae2ff4':
    'Найти скрипт для этой кнопки',
  'settings.scripts.HeaderButtonsEditor.this_script_takes_no_parameters.c613d6f9':
    'У этого скрипта нет параметров.',
  'settings.scripts.HeaderButtonsEditor.where_it_shows.3397c2f1': 'Где показывать кнопку',
  'settings.scripts.HeaderButtonsEditor.on_every_note.d761c688': 'В каждой заметке',
  'settings.scripts.HeaderButtonsEditor.whatever_its_type_tags_or.ed398572':
    'Независимо от типа, тегов и папки.',
  'settings.scripts.HeaderButtonsEditor.note_types.52d728fb': 'Типы заметок',
  'settings.scripts.HeaderButtonsEditor.e_g_movie_book.f621e5b4': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.folders.c4d6bb20': 'Папки',
  'settings.scripts.HeaderButtonsEditor.e_g_films_library_books.2cdb7bb5': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.tags.1331275b': 'Теги',
  'settings.scripts.HeaderButtonsEditor.comma_separated_with_or_without.3c0cedc4':
    'Укажите теги через запятую, с # или без него. Кнопка появится и в заметках с любым из этих тегов или его вложенным тегом.',
  'settings.scripts.HeaderButtonsEditor.e_g_work_project_site.e87aea15': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.also_on_other_files.9f988318': 'Также в других файлах',
  'settings.scripts.HeaderButtonsEditor.pdfs_canvases_books_and_other.b562d03c':
    'Показывать кнопку и в открытых на вкладке PDF, холстах, книгах и других файлах, подходящих по папкам и тегам. У них нет типа и свойств заметки.',
  'settings.scripts.HeaderButtonsEditor.only_when_its_properties.488c8e87':
    'Условия по свойствам заметки',
  'settings.scripts.HeaderButtonsEditor.the_note_must_also_have.6119d754':
    'У заметки должны быть ещё и такие свойства.',
  'settings.scripts.HeaderButtonsEditor.show_it_only_on_notes.d5cbb9eb':
    'Показывать кнопку только в заметках с подходящими свойствами, например с определённым статусом или заполненной датой.',
  'settings.scripts.HeaderButtonsEditor.add_condition.60a0d835': 'Добавить условие',
  'settings.scripts.HeaderButtonsEditor.ask_for_one_more_property.20378dfa':
    'Добавить условие ещё по одному свойству заметки',
  'settings.scripts.HeaderButtonsEditor.conditions_needed.9e17c43b': 'Сколько условий нужно',
  'settings.scripts.HeaderButtonsEditor.whether_the_note_has_to.997bc0f1':
    'Должны ли выполняться все условия ниже или достаточно любого.',
  'settings.scripts.HeaderButtonsEditor.property.40040cb1': 'Свойство',
  'settings.scripts.HeaderButtonsEditor.e_g_status.be5a95ab': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.e_g_todo.f74eec56': 'например, {literal0}',
  'settings.scripts.HeaderButtonsEditor.remove_this_condition.3b23e189': 'Удалить это условие',
  'settings.scripts.HeaderButtonsEditor.delete.e2d0a549': 'Удалить',
  'settings.scripts.HeaderButtonsEditor.delete_this_button.3a238ae9': 'Удалить эту кнопку',
  'settings.scripts.HeaderButtonsEditor.done.11a6767d': 'Готово',
  'settings.scripts.HeaderButtonsEditor.close_this_window_changes_are.91342d87':
    'Закрыть окно; изменения сохраняются сразу',
  'settings.scripts.HeaderButtonsEditor.delete_header_button.bf829880': 'Удалить кнопку заголовка',
  'settings.scripts.HeaderButtonsEditor.delete_value_it_disappears_from.c2d5da26':
    'Удалить {value0}? Кнопка исчезнет из заголовков всех заметок, где она отображалась. Отменить удаление нельзя.',
  'settings.scripts.HeaderButtonsEditor.a_command.18e6a3ee': 'Команда',
  'settings.scripts.HeaderButtonsEditor.a_script.1ccd820b': 'Скрипт',
  'settings.scripts.HeaderButtonsEditor.no_command_chosen_yet.114ca4e7': 'Команда ещё не выбрана',
  'settings.scripts.HeaderButtonsEditor.no_script_chosen_yet.1662385a': 'Скрипт ещё не выбран',
  'settings.scripts.HeaderButtonsEditor.comma_separated_notes_whose_type.15826848':
    'Укажите типы через запятую. Кнопка появится в заметках с одним из этих значений свойства type.',
  'settings.scripts.HeaderButtonsEditor.no_note_in_this_vault.c4ccaca3':
    'В этом хранилище нет заметок типа {value0}.',
  'settings.scripts.HeaderButtonsEditor.no_note_in_this_vault.0477bd78':
    'В хранилище нет заметок следующих типов: {value0}.',
  'settings.scripts.HeaderButtonsEditor.value_types_in_use_value.165f7815':
    '{value0} Используемые типы: {value1}.',
  'settings.scripts.HeaderButtonsEditor.comma_separated_notes_anywhere_under.e213df44':
    'Укажите папки через запятую. Кнопка появится и в заметках во всех их подпапках. Символ * означает ',
  'settings.scripts.HeaderButtonsEditor.any_one_folder_for_any.d06e9c0a':
    'одну любую папку, а ** — любой уровень вложенности. Пример: {literal0}.',
  'settings.scripts.HeaderButtonsEditor.no_folder_value_in_this.046d41b9':
    'В этом хранилище нет папки {value0}.',
  'settings.scripts.HeaderButtonsEditor.no_folders_value_in_this.c62c6ef1':
    'В этом хранилище нет папок {value0}.',
  'settings.scripts.HeaderButtonsEditor.is.fa51fd49': 'равно',
  'settings.scripts.HeaderButtonsEditor.is_not.e1bf1560': 'не равно',
  'settings.scripts.HeaderButtonsEditor.is_filled_in.855a94e1': 'заполнено',
  'settings.scripts.HeaderButtonsEditor.is_empty.86aaa00d': 'пусто',
  'settings.scripts.HeaderButtonsEditor.all_of_them.29c88933': 'Все условия',
  'settings.scripts.HeaderButtonsEditor.any_one.4013adf2': 'Любое условие',
  'settings.scripts.HeaderButtonsEditor.no_description.06a69482': 'Нет описания.',
  'settings.scripts.HeaderButtonsEditor.value_defaults_to_value.e824e925':
    '{value0} · по умолчанию {value1}',
  'settings.scripts.HeaderButtonsEditor.name_a_frontmatter_property_until.b0812819':
    'Укажите имя свойства заметки. До этого условие не учитывается.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_filled.031bfe7b':
    'Заметки, у которых заполнено {value0}.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_empty.18f1876a':
    'Заметки, у которых {value0} пусто или отсутствует.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_anything.292370b0':
    'Заметки, в которых свойство {value0} не равно «{value1}» или отсутствует.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_value.20728e9f':
    'Заметки, в которых свойство {value0} равно «{value1}» или содержит это значение в списке.',
  'settings.scripts.HeaderButtonsEditor.type_the_value_value_must.eb364908':
    'Укажите, чему должно быть равно {value0}.',
  'settings.scripts.ScriptLibrary.library.dc20b3d5': 'Библиотека',

  'settings.scripts.ScriptLibrary.scripts_are_switched_off_turn.13205644':
    'Скрипты отключены. Включите их в разделе «Общие», чтобы увидеть, что находится в папке.',
  'settings.scripts.ScriptLibrary.filter.638e249f': 'Фильтр',
  'settings.scripts.ScriptLibrary.by_name_or_description.95a3575e': 'По названию или описанию.',
  'settings.scripts.ScriptLibrary.e_g_archive.a525e8b2': 'например, {literal0}',
  'settings.scripts.ScriptLibrary.no_script_matches_that.547f44e0': 'Подходящих скриптов нет.',
  'settings.scripts.ScriptLibrary.no_scripts_in_the_folder.361e62fa': 'В папке пока нет скриптов.',
  'settings.scripts.ScriptLibrary.refused.66b87354': 'Отклонено',
  'settings.scripts.ScriptLibrary.waiting_to_be_confirmed.8d2c8168': 'Ждёт подтверждения',
  'settings.scripts.ScriptLibrary.off.ca7981b4': 'Выкл.',
  'settings.scripts.ScriptLibrary.toolbar.451aa51a': 'Панель инструментов',
  'settings.scripts.ScriptLibrary.startup.65d48235': 'Автозапуск',
  'settings.scripts.ScriptLibrary.it_changed_without_being_written.9f37bd87':
    'Скрипт изменён на другом устройстве. Проверьте и подтвердите его.',
  'settings.scripts.ScriptLibrary.review_execution_trust_on_this.1dc6af3c':
    'Проверить разрешение на запуск на этом устройстве без выполнения скрипта',
  'settings.scripts.ScriptLibrary.run_this_script_now.ef501cea': 'Запустить скрипт сейчас',
  'settings.scripts.ScriptLibrary.add_a_header_button_that.00d00d3b':
    'Добавить кнопку в заголовок, которая запускает этот скрипт',
  'settings.scripts.ScriptLibrary.no_description_yet_add_a.df1a932d':
    'Описания пока нет — добавьте строку {literal0} в начало файла.',
  'settings.scripts.ScriptLibrary.no_parameters.3a7003b7': 'Нет параметров',
  'settings.scripts.ScriptLibrary.on_the_toolbar_by_its.523a3a4d':
    'На панели инструментов из-за строки {literal0} в заголовке скрипта',
  'settings.scripts.ScriptLibrary.take_it_off_the_toolbar.aeab7aed': 'Убрать с панели инструментов',
  'settings.scripts.ScriptLibrary.put_it_on_the_toolbar.00b0cd91':
    'Добавить скрипт на панель слева на компьютере и над клавиатурой на телефоне',
  'settings.scripts.ScriptLibrary.runs_at_startup_by_its.a6064a2b':
    'Запускается вместе с Obsidian из-за строки {literal0} в заголовке скрипта',
  'settings.scripts.ScriptLibrary.stop_running_it_when_obsidian.82244aa9':
    'Больше не запускать вместе с Obsidian',
  'settings.scripts.ScriptLibrary.run_it_each_time_obsidian.2c1778ac':
    'Запускать при каждом запуске Obsidian',
  'settings.scripts.ScriptsGeneral.enable_scripts.4fe25ff6': 'Включить скрипты',
  'settings.scripts.ScriptsGeneral.allow_javascript_scripts_stored_in.1e5b4bf9':
    'Разрешить скриптам JavaScript из папки хранилища работать как команды и инструменты ИИ.',
  'settings.scripts.ScriptsGeneral.synced_script_policy.a4d283f1':
    'Политика синхронизированных скриптов',
  'settings.scripts.ScriptsGeneral.personal_sync_until_confirmed_on.6340833f':
    'При личной синхронизации запуск доступен после подтверждения на этом устройстве. При общих и агентских подключениях запуск запрещён. Чтобы проверить точное содержимое скрипта, запустите его вручную. Если сведения о происхождении отсутствуют, требуется восстановление. Подтверждения не синхронизируются.',
  'settings.scripts.ScriptsGeneral.scripts_folder.fd88dd8d': 'Папка скриптов',
  'settings.scripts.ScriptsGeneral.vault_folder_containing_js_script.d5c97d89':
    'Папка хранилища с файлами скриптов .js.',
  'settings.scripts.ScriptsGeneral.e_g_system_scripts.f729b48b': 'например, {literal0}',
  'settings.scripts.ScriptsGeneral.reviewScripts': 'Проверять скрипты перед запуском',
  'settings.scripts.ScriptsGeneral.reviewScriptsDesc':
    'Скрипт, который написал агент, и шаблон, который запускает команды или методы плагинов, ждут, пока вы не посмотрите их точный текст и не подтвердите его. Если выключить, любой скрипт и шаблон запускается как есть, кто бы его ни написал или изменил и откуда бы он ни пришёл. Настройка общая для всех ваших устройств.',
  'settings.scripts.ScriptsGeneral.confirm_scripts_from_other_devices.ba3bb6ea':
    'Подтверждать скрипты с других устройств',
  'settings.scripts.ScriptsGeneral.script_waits_to_be_confirmed.97d74aac':
    'Ждёт подтверждения на этом устройстве: 1 скрипт.',
  'settings.scripts.ScriptsGeneral.value_scripts_wait_to_be.7d9d81b9':
    'Ждут подтверждения на этом устройстве, скриптов: {value0}.',
  'settings.scripts.ScriptsGeneral.review.aff0766a': 'Проверить',

  'settings.scripts.ScriptsGeneral.ai_agent_default_tool_modes.18eb6e27':
    'ИИ-агент → Режимы инструментов по умолчанию',

  'settings.scripts.ScriptsGeneral.a_script_that_appears_or.cef15a6e':
    'Скрипт, который появился или изменился не на этом устройстве — через Obsidian Sync, iCloud, Syncthing или git, — ждёт, пока вы не посмотрите его и не подтвердите здесь. До этого его не запускают ни кнопки, ни автоматизации, ни автозапуск, ни агенты. Скрипты, которые вы пишете на этом устройстве, в редакторе или через Abele, считаются подтверждёнными. При включении все скрипты, которые сейчас есть в папке, принимаются как есть. Подтверждения хранятся только на этом устройстве; если выключить настройку, они будут забыты, и только здесь.',
  'settings.scripts.SelectionScriptsSettings.scripts_on_selected_words.1698fbec':
    'Скрипты для выделенных слов',
  'settings.scripts.SelectionScriptsSettings.scripts_pinned_to_the_book.f58bed5f':
    'Скрипты в меню выделенного текста книги отображаются в этом порядке. Для первых трёх есть отдельные кнопки, остальные закреплённые скрипты собраны в одном меню. Другие скрипты доступны в разделе «Другой скрипт…».',
  'settings.scripts.SelectionScriptsSettings.scripts_chosen_for_the_chat.db9d7d44':
    'Скрипты для меню выделенного текста в чате выбираются отдельно от книг. Запуск из чата пока недоступен.',
  'settings.scripts.SelectionScriptsSettings.there_are_no_scripts_yet.3ac66fc7':
    'Скриптов пока нет: сначала добавьте хотя бы один в папку скриптов.',
  'settings.scripts.SelectionScriptsSettings.nothing_on_the_menu_yet.e30d6c11':
    'В меню пока ничего нет.',
  'settings.scripts.SelectionScriptsSettings.script_value.804f5354': 'Скрипт: {value0}',
  'settings.scripts.SelectionScriptsSettings.script_value_not_found.48b085e0':
    'Скрипт: {value0} — не найден',
  'settings.scripts.SelectionScriptsSettings.name_on_the_bar.6c09f682': 'Название на панели',
  'settings.scripts.SelectionScriptsSettings.choose_the_icon_it_has.ebff10d4':
    'Выбрать значок для панели',
  'settings.scripts.SelectionScriptsSettings.already_the_first.eab62d41': 'Уже первый',
  'settings.scripts.SelectionScriptsSettings.move_it_up_the_menu.20938d10':
    'Переместить выше в меню',
  'settings.scripts.SelectionScriptsSettings.already_the_last.a6ec4b12': 'Уже последний',
  'settings.scripts.SelectionScriptsSettings.move_it_down_the_menu.dc508335':
    'Переместить ниже в меню',
  'settings.scripts.SelectionScriptsSettings.take_it_off_the_menu.c979b889': 'Убрать из меню',
  'settings.scripts.SelectionScriptsSettings.on_the_menu_by_its.9695bd79':
    'Скрипт попадает в меню благодаря строке {value0} в заголовке и идёт после скриптов из списка. Чтобы изменить его название или положение, добавьте его в список.',
  'settings.scripts.SelectionScriptsSettings.add_to_the_list.6b62dd0b': 'Добавить в список',
  'settings.scripts.SelectionScriptsSettings.put_value_in_the_list.ab3d4711':
    'Добавить {value0} в список выше, чтобы переименовать или переместить',
  'settings.scripts.SelectionScriptsSettings.add_a_script.c4526bc4': 'Добавить скрипт',
  'settings.scripts.SelectionScriptsSettings.search_your_scripts_for_one.702cfb4f':
    'Найти скрипт, чтобы добавить его в меню',
  'settings.scripts.SelectionScriptsSettings.take_off_the_menu.c4b604ec': 'Убрать из меню',
  'settings.scripts.SelectionScriptsSettings.take_value_off_the_menu.66090b83':
    'Убрать {value0} из меню для слов, выделенных в {value1}? Сам скрипт останется.{value2}',
  'settings.scripts.StartupScriptsEditor.startup.65d48235': 'Автозапуск',
  'settings.scripts.StartupScriptsEditor.scripts_run_each_time_obsidian.149c2450':
    'При запуске Obsidian после открытия хранилища скрипты выполняются по очереди в указанном порядке. Используются значения параметров по умолчанию. Если у обязательного параметра такого значения нет, скрипт пропускается. Добавить скрипт можно кнопкой включения на его карточке в библиотеке.',
  'settings.scripts.StartupScriptsEditor.don_t_run_startup_scripts.a287f1aa':
    'Не запускать скрипты автоматически',
  'settings.scripts.StartupScriptsEditor.skips_all_of_them_until.bf97689c':
    'Все скрипты автозапуска пропускаются, пока вы не отключите эту настройку. Если из-за скрипта Obsidian зависнет, при следующем запуске этот скрипт будет автоматически пропущен.',
  'settings.scripts.StartupScriptsEditor.there_are_no_scripts_yet.3ac66fc7':
    'Скриптов пока нет: сначала добавьте хотя бы один в папку скриптов.',
  'settings.scripts.StartupScriptsEditor.no_startup_scripts_yet.30a2445c':
    'Скриптов для автозапуска пока нет.',
  'settings.scripts.StartupScriptsEditor.not_found_in_the_scripts.e5cfdc39':
    'Не найден в папке скриптов',
  'settings.scripts.StartupScriptsEditor.already_the_first.eab62d41': 'Уже первый',
  'settings.scripts.StartupScriptsEditor.run_it_earlier.01c77f4e': 'Запускать раньше',
  'settings.scripts.StartupScriptsEditor.already_the_last.a6ec4b12': 'Уже последний',
  'settings.scripts.StartupScriptsEditor.run_it_later.f2761f7f': 'Запускать позже',
  'settings.scripts.StartupScriptsEditor.stop_running_it_at_startup.7b061cf3':
    'Больше не запускать вместе с Obsidian',
  'settings.scripts.StartupScriptsEditor.runs_at_startup_by_its.2407579f':
    'На {value0} скрипт запускается автоматически после скриптов из списка благодаря строке @startup в заголовке. Чтобы изменить порядок запуска, добавьте скрипт в список.',
  'settings.scripts.StartupScriptsEditor.add_to_the_list.6b62dd0b': 'Добавить в список',
  'settings.scripts.StartupScriptsEditor.put_value_in_the_list.f0c37c74':
    'Добавить {value0} в список выше, чтобы изменить порядок запуска или выбрать устройства',
  'settings.scripts.StartupScriptsEditor.add_a_script.c4526bc4': 'Добавить скрипт',
  'settings.scripts.StartupScriptsEditor.search_your_scripts_for_one.d53e42be':
    'Найти скрипт для автозапуска',
  'settings.scripts.StartupScriptsEditor.every_device.9b626893': 'Каждое устройство',
  'settings.scripts.StartupScriptsEditor.computers.680cb3c6': 'Компьютеры',
  'settings.scripts.StartupScriptsEditor.phones_and_tablets.578553d2': 'Телефоны и планшеты',
  'settings.scripts.StartupScriptsEditor.every_device.17779e2b': 'каждом устройстве',
  'settings.scripts.StartupScriptsEditor.phones_and_tablets.a522653d': 'телефонах и планшетах',
  'settings.sync.ExternalFileRules.keep_only_on_the_server.21caa8b7': 'Держать только на сервере',
  'settings.sync.ExternalFileRules.device_local_rule_it_runs.cc40b724':
    'Правило действует только на этом устройстве и применяется после предварительного просмотра и подтверждения. Закреплённые, изменённые и открытые файлы останутся здесь.',
  'settings.sync.ExternalFileRules.offload_folder.6566fece': 'Выгрузить папку',
  'settings.sync.ExternalFileRules.empty_means_all_folders.c907d956': 'Пусто — все папки.',
  'settings.sync.ExternalFileRules.all_folders.226fd0e5': 'Все папки',
  'settings.sync.ExternalFileRules.file_types.696bc9a7': 'Типы файлов',
  'settings.sync.ExternalFileRules.comma_separated_extensions_empty_means.6af4a62a':
    'Расширения через запятую. Пусто — все типы вложений.',
  'settings.sync.ExternalFileRules.pdf_epub_jpg.aef4166d': 'pdf, epub, jpg',
  'settings.sync.ExternalFileRules.minimum_size_mib.f9c796bb': 'Минимальный размер (МиБ)',
  'settings.sync.ExternalFileRules.not_opened_for_days.42eb5259': 'Дней с последнего открытия',
  'settings.sync.ExternalFileRules.ignores_age_files_without_a.a2dd1ff0':
    'При значении 0 дата открытия не учитывается. Если задан срок, файлы без известной даты открытия исключаются.',
  'settings.sync.ExternalFileRules.review_matching_files.f7400143': 'Посмотреть подходящие файлы',
  'settings.sync.ExternalFileRules.see_every_file_and_the.b398409d':
    'Прежде чем что-то менять, посмотрите список файлов и сколько места освободится.',
  'settings.sync.ExternalFileRules.preview.324b134f': 'Предпросмотр',
  'settings.sync.ExternalFileRules.list_matching_files_and_review.df3d52b2':
    'Показать подходящие файлы и оценить, сколько места освободится',
  'settings.sync.SelectiveSync.what_this_device_syncs.979d00ce':
    'Что синхронизирует это устройство',
  'settings.sync.SelectiveSync.notes_and_canvases_always_travel.395d3522':
    'Заметки и холсты синхронизируются всегда. Остальное можно выбрать для каждого устройства. Например, на телефоне можно пропускать видео, сохраняя все заметки.',
  'settings.sync.SelectiveSync.largest_file.5cd59717': 'Самый большой файл',
  'settings.sync.SelectiveSync.files_bigger_than_this_are.ce27e6e7':
    'Файлы больше указанного размера в мегабайтах пропускаются. Оставьте поле пустым, чтобы снять ограничение.',
  'settings.sync.SelectiveSync.no_limit.f7fcff0d': 'Без ограничений',
  'settings.sync.SelectiveSync.obsidian_settings.b1370814': 'Настройки Obsidian',
  'settings.sync.SelectiveSync.folders_this_device_skips.f47a9f56':
    'Папки, которые это устройство не синхронизирует',
  'settings.sync.SelectiveSync.nothing_under_a_folder_listed.6abc4f89':
    'Это устройство не отправляет и не скачивает содержимое перечисленных папок. На других устройствах оно сохраняется.',
  'settings.sync.SelectiveSync.skipped_by_this_device.a7679073':
    'Не синхронизируется на этом устройстве.',
  'settings.sync.SelectiveSync.sync_this_folder_on_this.b41e686c':
    'Снова синхронизировать эту папку на этом устройстве',
  'settings.sync.SelectiveSync.this_device_syncs_every_folder.5c1a44be':
    'Это устройство синхронизирует все папки.',
  'settings.sync.SelectiveSync.skip_a_folder.1f3e8658': 'Не синхронизировать папку',
  'settings.sync.SelectiveSync.pick_a_folder_this_device.dab71c43':
    'Выберите папку, которую не нужно синхронизировать на этом устройстве.',
  'settings.sync.SelectiveSync.e_g_archive_video.b35fc660': 'например, {literal0}',
  'settings.sync.SelectiveSync.skip.28d03596': 'Пропускать',
  'settings.sync.SelectiveSync.stop_syncing_this_folder_on.a245d063':
    'Больше не синхронизировать эту папку на этом устройстве',
  'settings.sync.SelectiveSync.name_a_folder_to_skip.987a0698': 'Сначала укажите папку',
  'settings.sync.SelectiveSync.images.be7e2f20': 'Изображения',
  'settings.sync.SelectiveSync.screenshots_photos_drawings_and_diagrams.34494a0e':
    'Скриншоты, фотографии, рисунки и схемы.',
  'settings.sync.SelectiveSync.audio.bc1b8890': 'Аудио',
  'settings.sync.SelectiveSync.recordings_and_voice_notes.2bf25181': 'Записи и голосовые заметки.',
  'settings.sync.SelectiveSync.video.d534be82': 'Видео',
  'settings.sync.SelectiveSync.the_heaviest_thing_a_vault.c54886fb':
    'Видеофайлы обычно занимают больше всего места в хранилище.',
  'settings.sync.SelectiveSync.pdfs.211eae3f': 'PDF-файлы',
  'settings.sync.SelectiveSync.papers_manuals_and_scans.55635c99': 'Документы, инструкции и сканы.',
  'settings.sync.SelectiveSync.everything_else.cd6c5f59': 'Всё остальное',
  'settings.sync.SelectiveSync.attachments_of_no_listed_type.d6b34625':
    'Вложения других типов и папка скриптов.',
  'settings.sync.SelectiveSync.app_settings.d43fb8a9': 'Настройки приложения',
  'settings.sync.SelectiveSync.editor_and_file_behaviour_from.0132e8bd':
    'Настройки редактора и работы с файлами из app.json.',
  'settings.sync.SelectiveSync.appearance.3907fa7f': 'Оформление',
  'settings.sync.SelectiveSync.the_theme_its_snippets_and.584f5304':
    'Тема, фрагменты CSS и шрифты.',
  'settings.sync.SelectiveSync.hotkeys.c15f1530': 'Горячие клавиши',
  'settings.sync.SelectiveSync.the_shortcuts_you_have_bound.3f1903d8':
    'Назначенные сочетания клавиш.',
  'settings.sync.SelectiveSync.core_plugins.f2e957b0': 'Встроенные плагины',
  'settings.sync.SelectiveSync.which_of_obsidian_s_own.99bc1676':
    'Какие встроенные плагины Obsidian включены.',
  'settings.sync.SelectiveSync.community_plugins.ab574402': 'Сторонние плагины',
  'settings.sync.SelectiveSync.the_plugins_themselves_so_a.9c0fb58f':
    'Файлы плагинов. На новом устройстве установятся те же плагины, что и на этом.',
  'settings.sync.SelectiveSync.plugin_settings.95d7fb37': 'Настройки плагинов',
  'settings.sync.SelectiveSync.what_each_community_plugin_holds.3087ad5b':
    'Настройки каждого стороннего плагина из его файла data.json.',
  'settings.sync.SelectiveSync.this_device_keeps_its_settings.6f44f3ee':
    'На этом устройстве папка настроек переименована в {value0}. Синхронизация такой папки пока не поддерживается. Настройки Obsidian на устройстве и на сервере останутся без изменений.',
  'settings.sync.SelectiveSync.how_much_of_the_configuration.426f0882':
    'Какие части папки настроек синхронизировать. Рабочее пространство, граф и кэш плагинов остаются на каждом устройстве.',
  'settings.sync.SelectiveSync.nothing_was_changed_value.d24494c2': 'Ничего не изменено: {value0}',
  'settings.transfer.TransferPreviewModal.what_will_be_sent.86f3f00c': 'Что будет отправлено',
  'settings.transfer.TransferPreviewModal.carries_a_key.0d090cb4': 'Содержит ключ',
  'settings.transfer.TransferPreviewModal.keys.f0d66a79': 'Ключи',
  'settings.transfer.TransferPreviewModal.shown_masked_here_they_travel.6de2d018':
    'Значения ключей здесь скрыты, но передаются целиком. Поэтому передача защищена кодом.',
  'settings.transfer.TransferScanModal.read_a_transfer.da2dcc0f': 'Получить настройки',
  'settings.transfer.TransferScanModal.use_the_camera.429bb22e': 'Использовать камеру',
  'settings.transfer.TransferScanModal.point_the_camera_at_the.81f345ce':
    'Навести камеру на коды на другом устройстве',
  'settings.transfer.TransferScanModal.take_a_photo.996e6a73': 'Сделать снимок',
  'settings.transfer.TransferScanModal.photograph_the_code_or_pick.31bb8c87':
    'Сфотографировать код или выбрать его изображение',
  'settings.transfer.TransferScanModal.open_a_file.3b31f677': 'Открыть файл',
  'settings.transfer.TransferScanModal.read_a_transfer_saved_as.0d55f3e7':
    'Прочитать файл с настройками, сохранённый на другом устройстве',
  'settings.transfer.TransferScanModal.paste_the_text.d98782e3': 'Вставить текст',
  'settings.transfer.TransferScanModal.paste_the_transfer_as_text.5455e7aa':
    'Вставить настройки в виде текста вместо сканирования кода',
  'settings.transfer.TransferScanModal.abl.c834a09f': 'ABL1:…',
  'settings.transfer.TransferScanModal.codes_read.99b98121': 'кодов считано',

  'settings.transfer.TransferScanModal.nothing_read_yet_the_other.eab29908':
    'Пока ни один код не считан. Сканируйте коды с экрана другого устройства в любом порядке.',
  'settings.transfer.TransferScanModal.this_transfer_carries_a_key.fd9c3a91':
    'В передаче есть ключ, поэтому она защищена. Введите код с экрана другого устройства.',
  'settings.transfer.TransferScanModal.characters.2ad81da8': '8 символов',

  'settings.transfer.TransferScanModal.what_to_do_with_what.99215800':
    'Что делать с тем, что уже есть',
  'settings.transfer.TransferScanModal.keep_value.c1cdcb02': 'Оставить {value0}',
  'settings.transfer.TransferScanModal.not_on_this_device_yet.591f425a':
    'Пока нет на этом устройстве',
  'settings.transfer.TransferScanModal.replaces_the_one_already_on.a7c76324':
    'Заменит то, что уже есть на этом устройстве',
  'settings.transfer.TransferScanModal.already_here_the_same.1f75ca0c':
    'Уже есть на этом устройстве без изменений',
  'settings.transfer.TransferScanModal.unlock.4ac709aa': 'Разблокировать',
  'settings.transfer.TransferScanModal.open_the_transfer_with_this.2ad88253':
    'Открыть переданные настройки с этим кодом',
  'settings.transfer.TransferScanModal.reviewStaysOn':
    'В этом переносе проверка скриптов выключена. Здесь она останется включённой: выключить её можно самостоятельно в настройках, в разделе «Скрипты».',
  'settings.transfer.TransferScanModal.apply.31e392d1': 'Применить',
  'settings.transfer.TransferScanModal.that_transfer_did_not_arrive.1b9bb186':
    'Настройки получены не целиком. Считайте коды заново.',
  'settings.transfer.TransferScanModal.that_code_does_not_open.de6ab3a4':
    'Этот код не открывает передачу.',
  'settings.transfer.TransferScanModal.anything_here_that_the_transfer.589d08a0':
    'Настройки, которых нет в передаче, останутся без изменений.',
  'settings.transfer.TransferScanModal.nothing_here_would_be_removed.319450b4':
    'Ничего не будет удалено. В передаче есть все настройки этого раздела.',
  'settings.transfer.TransferScanModal.value_value_scripts_skills_and.11b87876':
    '{value0}: {value1}. Скрипты, навыки и промпты никогда не удаляются.',

  'settings.transfer.TransferScanModal.value_to_store_for_the.22f67128':
    'Для выбранных настроек нужно сохранить {value0}.',
  'settings.transfer.TransferScanModal.no_keys_to_store_for.40b27ff7':
    'Для выбранных настроек не нужно сохранять ключи.',
  'settings.transfer.TransferScanModal.just_now.7ddb44d8': 'только что',
  'settings.transfer.TransferScanModal.today_at_value.c0d04ee3': 'сегодня в {value0}',
  'settings.transfer.TransferScanModal.already_applied.ca602d60': 'Уже применено',
  'settings.transfer.TransferScanModal.applying.3329a9bb': 'Применение…',
  'settings.transfer.TransferScanModal.write_these_into_this_vault.1d9ecead':
    'Сохранить в настройках этого хранилища',
  'settings.transfer.TransferScanModal.tick_something_to_apply_first.c9effb7d':
    'Сначала выберите, что применить',
  'settings.transfer.TransferScanModal.these_settings_could_not_be.77e9b53e':
    'Не удалось применить эти настройки.',
  'settings.transfer.TransferScanModal.no_camera_here_take_a.1f89f870':
    'Камера недоступна. Используйте фотографию кода или вставьте настройки в виде текста.',
  'settings.transfer.TransferScanModal.no_transfer_in_that_file.f0c76a1f':
    'В этом файле нет передачи настроек.',
  'settings.transfer.TransferScanModal.no_code_in_that_picture.34801264': 'На картинке нет кода.',
  'settings.transfer.TransferSendModal.send_to_another_device.71ef2876':
    'Отправить на другое устройство',
  'settings.transfer.TransferSendModal.name_for_the_other_device.33a35391':
    'Имя для другого устройства',
  'settings.transfer.TransferSendModal.the_server_makes_a_device.e8785846':
    'Сервер зарегистрирует другое устройство под этим именем. Оно появится в списке устройств хранилища.',
  'settings.transfer.TransferSendModal.other_device.76d065a6': 'Другое устройство',
  'settings.transfer.TransferSendModal.asking_the_server_for_a.efc54b48':
    'Регистрация другого устройства на сервере…',
  'settings.transfer.TransferSendModal.type_this_on_the_other.ebbcbff7':
    'Введите это на другом устройстве',
  'settings.transfer.TransferSendModal.transfer_code_value_of_value.62240606':
    'Код передачи {value0} из {value1}',
  'settings.transfer.TransferSendModal.previous_code.9073b55e': 'Предыдущий код',
  'settings.transfer.TransferSendModal.next_code.2924d04c': 'Следующий код',
  'settings.transfer.TransferSendModal.stop_moving_through_the_codes.333446f8':
    'Остановить смену кодов',
  'settings.transfer.TransferSendModal.move_through_the_codes_on.e5a80219':
    'Переключать коды автоматически',
  'settings.transfer.TransferSendModal.make_the_codes.05fce439': 'Создать коды',
  'settings.transfer.TransferSendModal.have_the_server_make_the.26277032':
    'Зарегистрировать другое устройство на сервере и показать коды',
  'settings.transfer.TransferSendModal.give_the_other_device_a.62f36130':
    'Сначала дайте имя другому устройству',
  'settings.transfer.TransferSendModal.save_a_file.637ed29a': 'Сохранить файл',
  'settings.transfer.TransferSendModal.save_the_transfer_as_a.5b9056e0':
    'Сохранить настройки в файл вне синхронизируемых папок, чтобы передать его удобным способом',
  'settings.transfer.TransferSendModal.show_the_codes.1eb16a33': 'Показать коды',

  'settings.transfer.TransferSendModal.copy_the_text.a9c0e598': 'Скопировать текст',
  'settings.transfer.TransferSendModal.copy_the_whole_transfer_to.c3ca218d':
    'Скопировать все данные для вставки на другом устройстве',
  'settings.transfer.TransferSendModal.the_code_above_unlocks_it.868154f8':
    ' Для разблокировки на другом устройстве понадобится код выше.',
  'settings.transfer.TransferSendModal.read_the_code_or_copy.1530b601':
    'Считайте код или скопируйте текст.{value0}',
  'settings.transfer.TransferSendModal.value_codes_shown_one_after.2e23aff2': {
    one: '{count} код, показ по очереди. Можно скопировать текст и обойтись без камеры.{value1}',
    few: '{count} кода, показ по очереди. Можно скопировать текст и обойтись без камеры.{value1}',
    many: '{count} кодов, показ по очереди. Можно скопировать текст и обойтись без камеры.{value1}',
    other: '{count} кода, показ по очереди. Можно скопировать текст и обойтись без камеры.{value1}',
  },
  'settings.transfer.TransferSendModal.this_one_takes_value_codes.0c640e1f': {
    one: 'Для этой передачи нужно кодов: {count} — слишком много, чтобы фотографировать каждый. Скопируйте текст в сообщение или сохраните его в файл и отправьте файл.{value1}',
    few: 'Для этой передачи нужно кодов: {count} — слишком много, чтобы фотографировать каждый. Скопируйте текст в сообщение или сохраните его в файл и отправьте файл.{value1}',
    many: 'Для этой передачи нужно кодов: {count} — слишком много, чтобы фотографировать каждый. Скопируйте текст в сообщение или сохраните его в файл и отправьте файл.{value1}',
    other:
      'Для этой передачи нужно кодов: {count} — слишком много, чтобы фотографировать каждый. Скопируйте текст в сообщение или сохраните его в файл и отправьте файл.{value1}',
  },
  'settings.transfer.TransferSendModal.could_not_copy_the_text.0545a659':
    'Не удалось скопировать текст. Выделите его ниже и скопируйте или сохраните в файл.',
  'settings.transfer.TransferSendModal.transfer_copied_paste_it_on.e525bf9c':
    'Настройки скопированы. Вставьте их на другом устройстве.',
  'settings.transfer.TransferSendModal.open_it_under_read_a.eb80ca07':
    'Откройте файл в разделе «Получить настройки» на другом устройстве',
  'settings.transfer.TransferSendModal.saved_to_value_value.fdb8f6e2':
    'Сохранено в {value0}. {value1}.',
  'settings.transfer.TransferSendModal.saved_as_value_in_a.6994b91d':
    'Файл сохранён под именем {value0} в скрытой папке хранилища, которую Abele Sync не синхронизирует. ',
  'settings.transfer.TransferSendModal.value_and_delete_it_once.ed61f2ef':
    '{value0} и удалите файл, когда настройки будут прочитаны.',
  'settings.transfer.TransferSendModal.could_not_save_it_value.14315a58':
    'Не удалось сохранить: {value0}',
  'settings.rich.bc6ba5473fff4aa8':
    'Скрипт, в первых строках которого есть {slot0}, — это правило: он возвращает {slot1}, список нарушений, и может вернуть {slot2}, новый текст заметки. Он показан выше вместе с остальными. Пример есть на странице документации о скриптах.',
  'settings.rich.ae545f75ff9437be': 'В этом хранилище нет навыков. Навыки — это заметки с {slot0}.',
  'settings.rich.3cf5061d7d4aaae2':
    'Ключи и токены для запросов к API хранятся в связке ключей. В запросах fetch ИИ-агент указывает {slot0}. Перед отправкой плагин подставляет вместо него значение секрета.',
  'settings.rich.59db234df027f515':
    'Скрипты запускаются автоматически при изменениях в заметках, например при завершении задачи или изменении заметки определённого типа. Данные о событии доступны в {slot0}. В параметрах можно использовать {slot1} и любое свойство заметки. Скрипт запускается на устройстве, где произошло изменение. Его собственные правки не запускают ту же автоматизацию повторно.',
  'settings.rich.5c124ccc61dc59ea':
    'Кнопки над текстом заметки, которые запускают команду или скрипт, в выбранных вами заметках и в этом порядке. Скрипту можно передать значения заметки: {slot0} или любое свойство, {slot1}.',
  'settings.rich.225479f70a17e374':
    'Все скрипты из папки скриптов. В начале файла скрипта есть блок комментариев с описанием: {slot0}, {slot1}, {slot2} и по строке {slot3} для каждого параметра. Значок булавки или строка {slot4} в заголовке добавляет скрипт на панель слева на компьютере или над клавиатурой на телефоне. Кнопка включения или строка {slot5} в заголовке запускает скрипт при каждом открытии Obsidian. Порядок запуска задаётся на вкладке «Автозапуск».',
  'settings.rich.82dd523dc663e313':
    'Найдено скриптов: {slot0}. Режимы инструментов настраиваются в {slot1} или отдельно для каждого чата в окне разрешений.',
  'settings.terms.keySaved': 'Ключ сохранён',
  'settings.terms.noKeyYet': 'Ключа пока нет',
  'settings.terms.thisKey': 'этот ключ',
  'settings.terms.none': 'нет',
  'settings.terms.theSecret': 'секрет',
  'settings.terms.unnamedAutomation': 'эта автоматизация без названия',
  'settings.terms.unnamedButton': 'эта безымянная кнопка',
  'settings.terms.password': 'пароль',
  'settings.terms.link': 'ссылка',
  'settings.terms.book': 'книге',
  'settings.terms.chat': 'чате',
  'settings.terms.missingSuffix': ' · отсутствует',
  'settings.terms.resetsSuffix': ' · сброс в ',
  'settings.metadata.c99cb7557b2bd7cb': 'Чтение данных',
  'settings.metadata.ba35eb1f0c41c920': 'Анализ данных',
  'settings.metadata.93b5e95f0841a6c1': 'Выделения в книгах',
  'settings.metadata.9b9ab66d2dc6d4e6': 'Выделить в книге',
  'settings.metadata.836cba1ac2f246a0': 'Изменить выделение',
  'settings.metadata.6bbd1e58f841181f': 'Удалить выделение',
  'settings.metadata.1d5729de03eb270a': 'Закладка в книге',
  'settings.metadata.d9e8263863cd7c1a': 'Вкладки книг',
  'settings.metadata.c8e5758cffa93be0': 'Содержание книги',
  'settings.metadata.3e6c3299627e72e5': 'Читать книгу',
  'settings.metadata.efb806b8e248de86': 'Поиск в книге',
  'settings.metadata.973b70df8c6835ab': 'Показать в книге',
  'settings.metadata.e1b19c0fcc092bb5': 'Список книг',
  'settings.metadata.3824a9f4dafe92c6': 'Холст',
  'settings.metadata.ca58ee75a82eb866': 'Документация по графикам',
  'settings.metadata.1f104d4e483afe57': 'Копировать файл',
  'settings.metadata.f1eb5a8241e4bf26': 'Создать файл',
  'settings.metadata.016fc69b8f33e22e': 'Документация по API скриптов',
  'settings.metadata.e3de1e15d36b9e54': 'Создать скрипт',
  'settings.metadata.cf8c8078d8db9550': 'Текущее местоположение',
  'settings.metadata.1e814554ca1b586f': 'Прочитать презентацию',
  'settings.metadata.cf31f39501ec79cc': 'Презентации',
  'settings.metadata.07bcab5dd6c2b3ac': 'Создать презентацию',
  'settings.metadata.a34f02e3fb7f55ab': 'Редактировать слайд',
  'settings.metadata.ee9a26182331bd59': 'Проверить, помещается ли содержимое слайдов',
  'settings.metadata.4c3cd91f9873a96b': 'Открыть презентацию',
  'settings.metadata.3ecb6f7da6cd8b57': 'Делегировать агенту',
  'settings.metadata.e1e5fe2043bd3003': 'Удалить файл',
  'settings.metadata.072bcdf480cf935b': 'Редактировать документ Word',
  'settings.metadata.3a2860ece5a4ee0b': 'Word',
  'settings.metadata.d62c5e04e2041963': 'Вкладки Word',
  'settings.metadata.fdbd5cb0402f63f0': 'Читать документ Word',
  'settings.metadata.abcfc9b08f141d57': 'Поиск в документе Word',
  'settings.metadata.8fc231e28ab03931': 'Скачать изображение',
  'settings.metadata.d5501e84dd2baf5a': 'Скачать файл',
  'settings.metadata.c3df84ddf2927d7f': 'Посмотреть рисунок',
  'settings.metadata.c769c50ec11b66ce': 'Редактировать файл',
  'settings.metadata.5597753f9c2ffeb8': 'Редактировать изображение',
  'settings.metadata.b9aca9af90312aa4': 'Изменить выделенное',
  'settings.metadata.529285444d7e58bf': 'Выполнить JavaScript',
  'settings.metadata.e663529b7a08617b': 'Перенести рисунки Excalidraw',
  'settings.metadata.014b08ed6d8976df': 'Загрузить данные по URL',
  'settings.metadata.d20890b1e4db1fa1': 'Найти файлы',
  'settings.metadata.a6bd489d95504499': 'Забыть',
  'settings.metadata.0f44b5601ade4f85': 'Создать изображение',
  'settings.metadata.1606207c55304e06': 'Геокодирование',
  'settings.metadata.bf4c6dda970987a0': 'Найти места',
  'settings.metadata.06cc7177f48987cc': 'Построить маршрут',
  'settings.metadata.abce462b78197fc5': 'Проверить содержимое вкладки',
  'settings.metadata.1f728b52096a2eb0': 'Проверить заметки',
  'settings.metadata.f0c84f13ed58b1d6': 'Исправить найденное при проверке',
  'settings.metadata.ede087fd8f5ce83a': 'Список открытых вкладок',
  'settings.metadata.535843b2c2fee0eb': 'Содержимое папки',
  'settings.metadata.002cc66337cf3764': 'Переместить/переименовать файл',
  'settings.metadata.7ac362063b9f2046': 'Ноды',
  'settings.metadata.1e8d18f62f2d2a2f': 'Открыть файл',
  'settings.metadata.c0d019c19251efca': 'Поиск в документации',
  'settings.metadata.9a72221a27476f3e': 'Вопросы',
  'settings.metadata.fb9b615c6b482637': 'Чтение файла',
  'settings.metadata.6562fb21e7fbb468': 'Читать изображение',
  'settings.metadata.7b4a3b51f8248d49': 'Чтение журналов',
  'settings.metadata.75ce2bbc2da8977a': 'Чтение обратных ссылок',
  'settings.metadata.a50358c35c21caf0': 'Чтение операций',
  'settings.metadata.6f987478bf258d46': 'Чтение задач',
  'settings.metadata.8096a7bd9a09e11f': 'Запомнить',
  'settings.metadata.95e154398a4bc009': 'Заменить',
  'settings.metadata.ddf641f9a5ee4177': 'Предложить правку ответа',
  'settings.metadata.029320ad166c1807': 'Скриншот',
  'settings.metadata.40945d7914b5838d': 'Форма ответа',
  'settings.metadata.17434a9251409137': 'Чтение настроек',
  'settings.metadata.7fe866d491ae7890': 'Запись настроек',
  'settings.metadata.6df1bb18a59ab97d': 'Навык',
  'settings.metadata.118469284c824130': 'Документация по шаблонам',
  'settings.metadata.f7b314c3f5d5dcea': 'Список шаблонов',
  'settings.metadata.23febe05ea52c943': 'Применить шаблон',
  'settings.metadata.d04fc7d7e19702f8': 'Веб-поиск',
  'settings.metadata.d78cd87c20261047': 'Записать файл',
  'settings.metadata.ff4e3889f363a511': 'Записать данные в ячейки книги',
  'settings.metadata.48d53635551c8fd4': 'Excel',
  'settings.metadata.9a8eb492fd32afbe': 'Листы книги',
  'settings.metadata.51feedc6468c9521': 'Чтение диапазона книги',
  'settings.metadata.6b11523da566fd08': 'Поиск в книге',
  'settings.metadata.8463eb4799ceda94': 'Создать ZIP-архив',
  'settings.metadata.ee52497854a67e54': 'Чтение файла GitHub',
  'settings.metadata.7ba6f2c8e75022bd': 'Коммиты GitHub',
  'settings.metadata.c97212ae47ab4694': 'Поиск по коду в выбранной версии',
  'settings.metadata.eff04b0872a1b825': 'Прочитать элемент GitHub',
  'settings.metadata.9632f6701a8ca357': 'Файлы запроса на слияние',
  'settings.metadata.ff48a92c96b73fa8': 'Поиск на GitHub',
  'settings.metadata.f5db8240ba9c07c2': 'Вкладки GitHub',
  'settings.metadata.0a876c393a858219': 'Показать на вкладке GitHub',
  'settings.metadata.47659c3dccc86dc6': 'Чтение файла',
  'settings.metadata.abc7e9892806b047': 'Файлы',
  'settings.metadata.9608dd142d9b10d7': 'Редактировать файл',
  'settings.metadata.997357233881bfb9': 'Записать файл',
  'settings.metadata.6990d3217b7749c8': 'Создать файл',
  'settings.metadata.28e18dc9db382d81': 'Удалить файл',
  'settings.metadata.f83e6d79cd9c3e10': 'Переместить файл',
  'settings.metadata.b60f1c7ad15c2b04': 'Копировать файл',
  'settings.metadata.930a81591b83ad25': 'Содержимое папки',
  'settings.metadata.15d12bc10296dc2d': 'Найти файлы',
  'settings.metadata.87bb59ba2f92f2a5': 'Рабочее пространство',
  'settings.metadata.d515d2ee195fa943': 'Читать изображение',
  'settings.metadata.4190c0c7ec727064': 'Открыть файл',
  'settings.metadata.693ba7f5f3d9f77d': 'Вид приложения',
  'settings.metadata.dc37f2f4529c4136': 'Проверить содержимое вкладки',
  'settings.metadata.7711faa74a10416c': 'Веб-поиск',
  'settings.metadata.2975104784a401e3': 'Интернет',
  'settings.metadata.3ac575dcce244f93': 'Скачать изображение',
  'settings.metadata.9de4149fb9716cfc': 'Скачать файл',
  'settings.metadata.f911e414cf6bdfc5': 'GitHub',
  'settings.metadata.f7f0f6218e3ab3ce': 'Прочитать задачу или запрос на слияние',
  'settings.metadata.046ceaf4f065a500': 'Файлы запроса на слияние',
  'settings.metadata.d09648c6058a4c84': 'Коммиты',
  'settings.metadata.49c266baaaa70981': 'Поиск',
  'settings.metadata.b2cfbf5af10d5b5d': 'Показать во вкладке',
  'settings.metadata.9da7f76bc81d2f4e': 'Книги',
  'settings.metadata.119e66d117ae8f0c': 'Карты',
  'settings.metadata.1c9c87eec07e453b': 'Создать изображение',
  'settings.metadata.be7e2f20129365c2': 'Изображения',
  'settings.metadata.d9d12b04b3831c32': 'Редактировать изображение',
  'settings.metadata.6bea010c8fb418a4': 'Выполнить JS',
  'settings.metadata.8fdd2ee8475e29bc': 'Основы',
  'settings.metadata.760ed96061ace03e': 'Делегировать',
  'settings.metadata.a6d910ba93b7f894': 'Делегирование',
  'settings.metadata.c3963aedaac6c83c': 'Память',
  'settings.metadata.2e19427030d9d43c': 'Документация по графикам',
  'settings.metadata.7af023c43013b9a5': 'Документация',
  'settings.metadata.5afdd3f5b60d4d59': 'Документация по шаблонам',
  'settings.metadata.9d45317393ff2163': 'Чтение журналов',
  'settings.metadata.19b88504fa831ce1': 'Данные заметок',
  'settings.metadata.8c87f5ea162d2e65': 'Чтение обратных ссылок',
  'settings.metadata.692a437039f64732': 'Чтение операций',
  'settings.metadata.b696d75511dc16f2': 'Финансы',
  'settings.metadata.d340a6c01b6f5fee': 'Чтение задач',
  'settings.metadata.b3a60e61a5233d05': 'Задачи',
  'settings.metadata.a249b2df7cba7a38': 'Список шаблонов',
  'settings.metadata.56b564b75c7fdb48': 'Шаблоны',
  'settings.metadata.a0859ef85c0a0934': 'Применить шаблон',
  'settings.metadata.6dc2a1098225593e': 'Документация по API скриптов',
  'settings.metadata.74a883a037bc227f': 'Настройки',
  'settings.metadata.ea59135c1811dd4d': 'Создать скрипт',
  'settings.metadata.8d0e6b4ab60543cf': 'Скрипты',
  'settings.metadata.7000d0dc57ecf4be': 'Чтение результата',
  'settings.metadata.d9e66d2ce531344c': 'Файлы нод',
  'settings.metadata.e93372533f323b2f': 'Нода',
  'settings.metadata.6ded9685b4a797e6': 'Чтение файлов и поиск',
  'settings.metadata.562123f8976fe819': 'Редактировать файлы',
  'settings.metadata.aec2f93d67b7c4c5': 'Рабочие деревья',
  'settings.metadata.e90a0f8d49e203ea': 'Передать работу агенту ноды',
  'settings.metadata.b907a91b588b818c': 'Запуски отладчика',
  'settings.metadata.befc6e918047c85b': 'Ваши сообщения',
  'settings.metadata.f39b199601422405': 'Ответы агента',
  'settings.metadata.b6c1d862f9f75ec3': 'И те, и другие',
  'settings.metadata.0ca9f9fe82be9456': 'Только черновик',
  'settings.metadata.65c3ce1551b7fdc4': 'Последние 4 сообщения',
  'settings.metadata.87e460223959d06f': 'Последние 10 сообщений',
  'settings.metadata.27ba0224f1937dcd': 'Весь разговор',
  'settings.metadata.abc9eb2fc4a07abf':
    'Заголовок User-Agent для этого подключения. Оставьте поле пустым для значения по умолчанию. При потоковой передаче на мобильных устройствах заголовок может игнорироваться.',
  'settings.metadata.fcc01b1454819dec': 'По теме оформления',
  'settings.metadata.17ed08435ee39aec': 'Liberty',
  'settings.metadata.e4378e9c551f7f9c': 'Bright',
  'settings.metadata.437b56da751ee02a': 'Positron, спокойный',
  'settings.metadata.60acc53f13a5d1bf': 'Тёмный',
  'settings.metadata.2620b9ac0d72c634': 'Fiord, тёмно-синий',
  'settings.metadata.3d5b0ed33cbfc204': 'Свой стиль по URL',
  'settings.metadata.a57b3a3a34957437': 'Блок свойств',
  'settings.metadata.fdd539aca215e393': 'Заметка начинается с блока свойств (--- в первой строке).',
  'settings.metadata.a9aeaf057d72407f': 'Свойства можно прочитать',
  'settings.metadata.048c4415ef41ad0a': 'Обязательные свойства',
  'settings.metadata.ae43692b2a310b8e': 'Свойства',
  'settings.metadata.079647a8b86e4378':
    'Через запятую. Укажите «имя: значение по умолчанию», чтобы при исправлении свойство заполнялось автоматически.',
  'settings.metadata.3c0c64e0fd626bca': 'Указан тип заметки',
  'settings.metadata.a628c83f6a069d90':
    'Свойство типа указывает, что это за заметка, например задача, человек или встреча. Если задан список типов, значение должно быть из этого списка.',
  'settings.metadata.40040cb181f7f0ee': 'Свойство',
  'settings.metadata.853362b96c0c33a4': 'В каком свойстве указан тип заметки.',
  'settings.metadata.2b04790e11e9360e': 'Разрешённые типы',
  'settings.metadata.fc2ba0dd4e23cdd0':
    'Через запятую. Если поле пусто, допускается любое значение.',
  'settings.metadata.21b111cbfe6e8fca': 'По умолчанию',
  'settings.metadata.0482acc3c6913a87':
    'При исправлении это значение добавляется в заметки без типа. Если поле пусто, тип не добавляется.',
  'settings.metadata.147e6bba43829675': 'Нет тегов',
  'settings.metadata.c03ca2fe828c431e':
    'Для хранилищ без тегов. При исправлении удаляется свойство tags. Теги в тексте отмечаются для ручного исправления.',
  'settings.metadata.d4743e63e45dde22': 'Теги в тексте',
  'settings.metadata.587ccd181c91d2a8': 'Искать #теги и в тексте заметки.',
  'settings.metadata.fdca3c91c0898bd4': 'Нежелательные свойства',
  'settings.metadata.a4ef39b33278f6ef':
    'В заметке не должно быть перечисленных свойств. При исправлении они удаляются.',
  'settings.metadata.0a26d2a3c07531d9': 'Через запятую.',
  'settings.metadata.29a015b0a78abcc6': 'Пустая строка после свойств',
  'settings.metadata.56bae77505677e3c':
    'Между свойствами и текстом стоит ровно одна пустая строка.',
  'settings.metadata.6ca1bd19ad8e5df4': 'Без заголовка первого уровня',
  'settings.metadata.a5b697a0a2aa9674':
    'Название заметки — это имя файла, поэтому заголовка # в тексте нет. При исправлении заголовок, повторяющий имя, удаляется, а любой другой становится ##.',
  'settings.metadata.93df69cc2eaf6ff1': 'Даты записаны как даты',
  'settings.metadata.7ef1f2a6ca083e8a':
    'В перечисленных свойствах дата записана как YYYY-MM-DD. При исправлении переписываются 2026-9-5, 05.09.2026 и [[2026-09-05]].',
  'settings.metadata.9024c197d84940e4': 'Ссылки',
  'settings.metadata.1d80ae7836ce9902': 'Кнопки заголовка',
  'settings.metadata.ad1fb9ec0cb3c7a4': 'Автоматизация',
  'settings.metadata.c20c37564e3f3409': 'Дневники',
  'settings.metadata.e95944e1c3c81e4c': 'Подключения к GitHub',
  'settings.CalendarsSettings.value_h_ago.d5aa4bb8': '{value0} ч назад',
  'settings.CalendarsSettings.value_d_ago.0f70078c': '{value0} дн. назад',
  'settings.CalendarsSettings.value_from_value_kept.419ae64a':
    '{value0}, сохранены {value1}; обновить не удалось',
  'settings.CalendarsSettings.value_read_value.6e58c8af': '{value0}, загружено {value1}',
  'settings.GithubSettings.account_not_checked.d2a6562d': 'Аккаунт не проверен',
  'settings.GithubSettings.token_expires_within_seven_days.1b81c28c':
    'Срок действия токена истекает в ближайшие семь дней',
  'settings.LinterSettings.in_value.b63d3a91': 'в {value0}',
  'settings.LinterSettings.where_value_value.e534e0d0': 'если {value0}{value1}',
  'settings.LinterSettings.script_value.c5efe1d1': ' Скрипт: {value0}.',
  'settings.LinterSettings.only_value.e2625151': ' Только {value0}.',

  'settings.SecretsListModal.value_set.f4c8f3b4': 'Задано: {value0}',
  'settings.SecretsListModal.value_synced.1785a4d0': 'Синхронизировано: {value0}',
  'settings.TransferSettings.value_of_value.ca6c5e5f': '{value0} из {value1}',
  'settings.TransferSettings.value_selected.975acbfe': 'Выбрано: {value0}',

  'settings.ai.interceptorList.matching_value.b4ca1a61': 'подходят под {value0}',

  'settings.transfer.TransferPreviewModal.value_value_value_characters.3394d986':
    '{value0}…{value1} (символов: {value2})',
  'settings.transfer.TransferScanModal.value_at_value.92c9c89a': '{value0} в {value1}',
  'settings.count.item': {
    one: '{count} элемент',
    few: '{count} элемента',
    many: '{count} элементов',
    other: '{count} элемента',
  },
  'settings.count.key': {
    one: '{count} ключ',
    few: '{count} ключа',
    many: '{count} ключей',
    other: '{count} ключа',
  },
  'settings.count.file': {
    one: '{count} файл',
    few: '{count} файла',
    many: '{count} файлов',
    other: '{count} файла',
  },
  'settings.count.code': {
    one: '{count} код',
    few: '{count} кода',
    many: '{count} кодов',
    other: '{count} кода',
  },
  'settings.count.prompt': {
    one: '{count} промпт',
    few: '{count} промпта',
    many: '{count} промптов',
    other: '{count} промпта',
  },
  'settings.count.scopeEntry': {
    one: '{count} запись области',
    few: '{count} записи области',
    many: '{count} записей области',
    other: '{count} записи области',
  },
  'settings.count.event': {
    one: '{count} событие',
    few: '{count} события',
    many: '{count} событий',
    other: '{count} события',
  },
  'settings.count.model': {
    one: '{count} модель',
    few: '{count} модели',
    many: '{count} моделей',
    other: '{count} модели',
  },
  'settings.count.button': {
    one: '{count} кнопка',
    few: '{count} кнопки',
    many: '{count} кнопок',
    other: '{count} кнопки',
  },
  'settings.count.tool': {
    one: '{count} инструмент',
    few: '{count} инструмента',
    many: '{count} инструментов',
    other: '{count} инструмента',
  },

  'settings.parts.fa11c9afc868fc1e': ' · сброс в {value0}',

  'settings.parts.520a5d3ab1d92888': ' = {value0}',
  'settings.parts.9edb143e79ddd491': '(безымянный)',

  'settings.parts.951aaf14e2b23dff':
    ' Из-за строки {value0} в заголовке скрипт останется в меню. Чтобы скрыть скрипт, удалите эту строку.',
  'settings.parts.195dc73d2db93bf8': 'Будет удалено',
  'settings.parts.778541341fcda9aa': 'Будут удалены',

  'settings.metadata.86ed522daec49399': 'Общие настройки ИИ',
  'settings.metadata.8748f23993a86245': 'Голосовой ввод',
  'settings.metadata.2c4aed90f68a9826': 'Провайдеры ИИ',
  'settings.metadata.d110fe793fa72de1': 'Провайдеры изображений',
  'settings.metadata.279b44d2ab4b40c0': 'Агенты',
  'settings.metadata.22a7559f09bf8f82': 'MCP-серверы',
  'settings.metadata.e5f4cb8707719fbd': 'Сохранённые ключи',
  'settings.metadata.5f2e66e6539797d0': 'Промпты',
  'settings.metadata.f46ee86a068c4c22': 'Настройки скриптов',
  'settings.metadata.66d0f523a379b2de': 'Навыки',
  'settings.metadata.f6a1fdbcca54b2f8': 'Заметки с промптами',
  'settings.metadata.71fea45d263e0906': 'Задача выполнена',
  'settings.metadata.968a994a15bd991a': 'Задача снова открыта',
  'settings.metadata.a3e3e968c40e5951': 'Задача создана',
  'settings.metadata.ba3078bec8c60a69': 'Задача изменена',
  'settings.metadata.98acf0d427bd63b5': 'Дата задачи изменена',
  'settings.metadata.d41c129fb8fdf353': 'Заметка создана',
  'settings.metadata.e6a78804e128667f': 'Заметка изменена',
  'settings.metadata.4a33279d562ffb24': 'Заметка переименована',
  'settings.metadata.81f7d1888d5a03be': 'Заметка удалена',
  'commands.external-file-evict': 'Держать только на сервере',
  'commands.external-file-pin': 'Держать на этом устройстве',
  'commands.external-file-hydrate': 'Скачать на это устройство',
  'settings.ordinal.first': 'первым',
  'settings.ordinal.second': 'вторым',
  'settings.ordinal.third': 'третьим',
  'settings.ordinal.number': '{count}-м',
  'settings.terms.script': 'скрипт',
  'settings.CalendarsSettings.new_link.f9e84245': 'Новая ссылка…',
  'settings.CalendarsSettings.save_the_link.7b19a248': 'Сохранить ссылку',
  'settings.CalendarsSettings.the_link.f0fb533a': 'Ссылка',
  'settings.CalendarsSettings.new_password.1abebe85': 'Новый пароль…',
  'settings.CalendarsSettings.save_the_password.acd9c185': 'Сохранить пароль',
  'settings.CalendarsSettings.the_password.3f4e5252': 'Пароль',
  'settings.FinanceSettings.new_token.564f08bc': 'Новый токен…',
  'settings.FinanceSettings.save_the_token.8326f085': 'Сохранить токен',
  'settings.FinanceSettings.the_token.d22bffce': 'Токен',
  'settings.GithubConnectionEditor.new_token.564f08bc': 'Новый токен…',
  'settings.GithubConnectionEditor.use_this_token_when_saving.7cc96882':
    'Использовать этот токен при сохранении подключения',
  'settings.GithubConnectionEditor.the_token.d22bffce': 'Токен',
  'settings.GithubSettings.new_token.564f08bc': 'Новый токен…',
  'settings.GithubSettings.save_the_notifications_token.d4a25b6f': 'Сохранить токен уведомлений',
  'settings.GithubSettings.the_notifications_token.266dfc35': 'Токен уведомлений',
  'settings.ai.InterceptorList.runs_value.fe51da79': 'Запускается {value0}',
  'settings.ai.McpServerModal.new_token.564f08bc': 'Новый токен…',
  'settings.ai.McpServerModal.save_the_token.8326f085': 'Сохранить токен',
  'settings.ai.McpServerModal.the_token.d22bffce': 'Токен',
  'settings.transfer.TransferPreviewModal.what_goes.39dde11f': 'что отправляется',
  'settings.GithubSettings.delete_this_connection_and_forget.1a526c31':
    'Удалить подключение и его локальный токен',
  'settings.GithubSettings.forget.a6bd489d': 'Удалить',
  'settings.GithubSettings.remove_the_notifications_token_from.d1453607':
    'Удалить токен уведомлений из связки ключей',
  'settings.ImageModelEditModal.delete_value.8782b778': 'Удалить {value0}',
  'settings.ModelEditModal.delete_value.8782b778': 'Удалить {value0}',
  'settings.QuickButtonSettings.take_out.a7fc33e3': 'Убрать',
  'settings.QuickButtonSettings.take_value_out_of_the.8b01b719': 'Убрать {value0} из меню',
  'settings.SecretsListModal.put_every_key_on_the.8118968c':
    'Скопировать все ключи в буфер обмена открытым текстом',
  'settings.ai.AgentsSettings.delete_value.8782b778': 'Удалить {value0}',
  'settings.ai.McpServerModal.delete_value.8782b778': 'Удалить {value0}',
  'settings.ai.McpSettings.delete_value.8782b778': 'Удалить {value0}',
  'settings.scripts.AutomationsEditor.delete_value.8782b778': 'Удалить {value0}',
  'settings.scripts.HeaderButtonsEditor.delete_value.8782b778': 'Удалить {value0}',
  'settings.scripts.SelectionScriptsSettings.take_off.c2ed15e8': 'Убрать',
  'settings.scripts.SelectionScriptsSettings.take_value_off_the_menu.83b6400c':
    'Убрать {value0} из меню',
  'settings.startup.computers': 'компьютерах',
  'settings.transfer.itemsToApply': {
    one: 'Применить {count} элемент',
    few: 'Применить {count} элемента',
    many: 'Применить {count} элементов',
    other: 'Применить {count} элемента',
  },
  'settings.calendar.found': {
    one: 'Найден {count} календарь.',
    few: 'Найдено {count} календаря.',
    many: 'Найдено {count} календарей.',
    other: 'Найдено {count} календаря.',
  },
  'settings.mcp.fetched': '{tools}, получено {when}',
  'settings.sentence.2de766f4c2331579':
    'Сохранённые значения подставляются в запрос и никогда не показываются здесь. Разрешение запоминает этот адрес для {value0} на этом устройстве: здесь повторного запроса не будет. На других устройствах разрешение всё ещё потребуется.',
  'settings.sentence.c93c0ada01c57a48': 'Доступно моделей: {value0}',
  'settings.sentence.cdb07f66a428a0ed': 'Не сохранено: {value0}',
  'settings.sentence.4f7ec121b15ac5e4': 'Нигде не отображается · {value0}',
  'settings.sentence.7caf85c3282be170': 'ещё осталось найти: {value0}',
  'settings.sentence.2d2a1f1b3800ab01': 'Создано: {value0}. Отметьте, что сохранить.',
  'settings.secrets.removeNamed':
    'Удалить {name}? Все вызовы fetch, использующие это имя, перестанут работать, а сохранённое значение будет удалено из связки ключей.',
  'settings.providers.removeTitle': 'Удалить провайдера',
  'settings.providers.unnamed': 'этого провайдера',
  'settings.providers.removeChat':
    'Удалить {name} и модели этого провайдера ({models})? Агенты, которые их используют, останутся без модели, пока не будет выбрана другая.',
  'settings.providers.removeImage':
    'Удалить {name} и модели этого провайдера ({models})? Это действие нельзя отменить.',
  'settings.mcp.headersDescription':
    'По одному заголовку на строку в формате Name: value. Заголовки с ключами автоматически сохраняются в связке ключей. Также можно использовать {example} для ключа из раздела ИИ → Общие → Секреты.',
  'settings.mcp.headerKeyMissing': 'На этом устройстве нет значения ключа для этого заголовка MCP.',
  'settings.sync.presentation.e159b06187d369a0': 'Приостановлено',
  'settings.sync.presentation.857a66dd7a6dfe32': ' · {completed} из {total}',
  'settings.sync.presentation.265ec42c10960f4e': ' · Требуется внимание',
  'settings.sync.presentation.a3e3205316b64477': 'Сервер недоступен, повторная попытка',
  'settings.sync.presentation.c70acece009d71d9': 'Файлов: {completed} из {total}',
  'settings.sync.presentation.5c8b9e1ce0a2bc31': 'Синхронизация',
  'settings.sync.presentation.0d60f3335d21fa2b': {
    one: '{count} конфликтная копия',
    few: '{count} конфликтные копии',
    many: '{count} конфликтных копий',
    other: '{count} конфликтной копии',
  },
  'settings.sync.presentation.96f22a9119067884': {
    one: '{count} файл не отправлен',
    few: '{count} файла не отправлены',
    many: '{count} файлов не отправлено',
    other: '{count} файла не отправлено',
  },
  'settings.sync.presentation.9e1b70e3f4abbe8e': 'Синхронизировано {when}',
  'settings.sync.presentation.c10529851ad89bd3': 'Ещё не синхронизировано',
  'settings.sync.presentation.2512ef45cc838dc2':
    'Нужно восстановить синхронизацию. Файлы и подключение сохранены.',
  'settings.sync.presentation.fbcbda4833c5c0b7':
    'Ответ сервера оборвался. Попробуйте синхронизировать ещё раз.',
  'settings.sync.presentation.fd2175ceceb4c39f':
    'Этот токен повреждён или вставлен не полностью. Вставьте его ещё раз целиком.',
  'settings.sync.presentation.93754bdbbee0e2c4':
    'Сервер недоступен. Проверьте подключение и повторите попытку.',
  'settings.sync.presentation.f58e7749a37e75de': 'Доступ закрыт. Запросите новый токен.',
  'settings.sync.presentation.c3dbee340e1c8ed3': 'Группа ещё готовится. Обмен файлами не начался.',
  'settings.sync.presentation.753e9b392eca8228':
    'На сервере закончилось место. Неотправленные файлы остаются на этом устройстве.',
  'settings.sync.presentation.7584f523308d5d6d':
    'Этот файл слишком велик для сервера. Он остаётся на этом устройстве.',
  'settings.sync.presentation.9036c8e0dc30cc74':
    'На сервере закончилось место. Файл остаётся здесь и будет отправлен, когда место появится.',
  'settings.sync.presentation.bbb4cbf36ea63cbd':
    'Это подключение не позволяет выполнить это действие.',
  'settings.sync.presentation.110ec9023ae84ee7':
    'Ответу сервера нельзя доверять; синхронизация остановлена. Локальные файлы сохранены.',
  'settings.sync.presentation.9259b3f2e2f72c08': 'Эта папка или группа больше недоступна.',
  'settings.sync.presentation.0303e18246708180': 'Не подключено',
  'settings.sync.presentation.fe7c4c6f414c4083': 'Группа вне этого подключения',
  'settings.sync.presentation.97c769d2eaf4ca1c': 'Папка вне этого подключения',
  'settings.sync.presentation.f56643958aeae61b': 'Группа: {name}',
  'settings.sync.presentation.7dd20272337b469c': 'Открыть историю версий · {name}',
  'settings.sync.presentation.cb44fe2561afccff': 'Всё хранилище',
  'settings.sync.presentation.5c802e6401aca4d2': 'Папка: {path}',
  'settings.sync.presentation.5fa7aac5375c5815': 'Готово',
  'settings.sync.presentation.b0f398a57ea3ca38': 'Сервер недоступен',
  'settings.sync.presentation.c1ebc7817870e5be': 'Требуется внимание',
  'settings.sync.presentation.9b7e4ca97f057cbc': 'Нужен токен',
  'settings.sync.presentation.d403c686f6a10480': 'Подключение',
  'settings.sync.presentation.58b1510f8abae1f2': 'Нет доступа',
  'settings.sync.presentation.5514efec066cba3e': 'Обновление доступа',
  'settings.sync.presentation.ae9cea791e9bc09c': 'Удалено на сервере',
  'settings.sync.presentation.013c681e65af3ea9':
    'Сервер восстановлен из резервной копии — проверка файлов',
  'settings.sync.presentation.43edbd9fcb4f94a4': 'Проверка восстановленных файлов',
  'settings.sync.presentation.ceb8c1fa2307911c':
    'Общая папка переименована на сервере: {from} → {to}; синхронизация остановлена',
  'settings.sync.presentation.d0be29aeb27cd431':
    'Папку переместили в {path}; синхронизация остановлена',
  'settings.sync.presentation.b1241ef8763e3062': 'Папки больше нет; синхронизация остановлена',
  'settings.sync.presentation.41920972f6474234':
    'Папка или группа на сервере недоступна; локальные файлы сохранены',
  'settings.sync.presentation.54f2a3375e5dd52d': 'Доступ закрыт; локальные файлы сохранены',
  'settings.sync.presentation.fc135b7008d458b4': '{stage}… {completed}/{total}{attention}',
  'settings.sync.presentation.a90a62a0bc219ded': 'Проверяем хранилище… {completed}/{total}',
  'settings.sync.presentation.ec5aa287907706b6': 'Сравнение файлов {completed}/{total}',
  'settings.sync.presentation.63ec9d9ac51fa025': 'Ответ сервера прерван',
  'settings.sync.presentation.27a38f81837d5e05': {
    one: '{count} папка',
    few: '{count} папки',
    many: '{count} папок',
    other: '{count} папки',
  },
  'settings.sync.presentation.63352fdc2cd6bbbf': {
    one: '{count} файл',
    few: '{count} файла',
    many: '{count} файлов',
    other: '{count} файла',
  },
  'settings.sync.presentation.7c907ab73773e102': {
    one: '{completed} из как минимум {count} папки',
    few: '{completed} из как минимум {count} папок',
    many: '{completed} из как минимум {count} папок',
    other: '{completed} из как минимум {count} папки',
  },
  'settings.sync.presentation.7438a7b7fe1ef4bb': {
    one: '{completed} из как минимум {count} файла',
    few: '{completed} из как минимум {count} файлов',
    many: '{completed} из как минимум {count} файлов',
    other: '{completed} из как минимум {count} файла',
  },
  'settings.sync.presentation.20a1cd5ccd38098a': {
    one: '{completed} из {count} папки',
    few: '{completed} из {count} папок',
    many: '{completed} из {count} папок',
    other: '{completed} из {count} папки',
  },
  'settings.sync.presentation.9a139983ae1196bc': {
    one: '{completed} из {count} файла',
    few: '{completed} из {count} файлов',
    many: '{completed} из {count} файлов',
    other: '{completed} из {count} файла',
  },
  'settings.sync.presentation.608ec17db8dff1ba': ' · передано {bytes} {unit}',
  'settings.sync.presentation.4336b4a9e578c6ce': ' · {bytes} из {total} {unit}',
  'settings.sync.presentation.4a9aad432626cdc4': ' · осталось меньше минуты',
  'settings.sync.presentation.c42b56810e72964d': ' · осталось около {minutes} мин',
  'settings.sync.presentation.11a6767d5674c7e4': 'Готово',
  'settings.sync.presentation.88fe20810f158d65':
    'Сохранено; очистка на этом устройстве ещё не закончена',
  'settings.sync.presentation.2011abd185905fbc':
    'Файл закреплён на этом устройстве. Сначала разрешите его убрать',
  'settings.sync.presentation.cf6ecbdf93a4cbd4':
    'Файл открыт или сейчас используется. Закройте его и повторите',
  'settings.sync.presentation.ba084f0f0f3f2d81':
    'Неотправленные изменения остаются на этом устройстве. Сначала синхронизируйте',
  'settings.sync.presentation.1450568cbc3989de': 'Версия изменилась. Откройте предпросмотр ещё раз',
  'settings.sync.presentation.bfad3113a6082ae4':
    'Файл больше не подходит под это правило. Откройте предпросмотр ещё раз',
  'settings.sync.presentation.c257dbbbf04763fe': 'Недоступно без сети',
  'settings.sync.presentation.8d4a166ba65e8cac': 'Этого файла нет на сервере',
  'settings.sync.presentation.6d48d4d60ba51073':
    'Этой версии ещё нет на сервере. Сначала синхронизируйте; файл останется здесь',
  'settings.sync.presentation.3b110b3b8a0affae':
    'Синхронизация не приняла этот файл. Сначала разберитесь с его состоянием синхронизации; файл останется здесь',
  'settings.sync.presentation.3123f064bd232e76':
    'Этот сервер не поддерживает хранение файлов только на сервере',
  'settings.sync.presentation.4b9c0b68c8009214':
    'Хранилище этого устройства не позволяет безопасно убрать локальную копию',
  'settings.sync.presentation.67e22f73b49e31ce': 'Недостаточно места, чтобы безопасно скачать файл',
  'settings.sync.presentation.8925063fc75cd16d':
    'На этом месте уже есть другой файл. Оба файла сохранены',
  'settings.sync.presentation.e2f0da1e1e6f9fdb':
    'Для этого файла нельзя оставить копию только на сервере',
  'settings.sync.presentation.a88ffdf4720bfc95': 'Уже хранится только на сервере',
  'settings.sync.presentation.2cfe6717c6efa346': 'Исполняемые файлы остаются на этом устройстве',
  'settings.sync.presentation.f3912c33c1e7e094':
    'Перед удалением локальной копии нужна проверка доступа к этому подключению',
  'settings.sync.presentation.4d77018e2e63b109':
    'Нужно восстановить синхронизацию. Файл останется здесь',
  'settings.sync.presentation.54272d517782b52a': 'Проверка хранилища',
  'settings.sync.presentation.6a534e2d9b68ac18': 'Сравнение файлов',
  'settings.sync.presentation.committing': 'Сохранение изменений',
  'settings.sync.presentation.0b398fdee3be023a': 'Подготовка папок',
  'settings.sync.presentation.f8cc26b4a73ec961': 'Получение файлов',
  'settings.sync.presentation.37b345555d7ea6c1': 'Загрузка',
  'settings.sync.presentation.8b898ca34ce71371': 'Отправка',
  'settings.sync.presentation.d9351cf978606788': 'Чтение токена',
  'settings.sync.presentation.a11acbbb551a6ddc': 'Проверка сервера',
  'settings.sync.presentation.dc4552a7de803f44': 'Открытие папки',
  'settings.sync.presentation.dfe7d0dd9f350fd8': 'Подготовка подключения',
  'settings.sync.presentation.be0e89cc19c4cf38':
    'Удалено на сервере. Все файлы остаются на этом устройстве.',
  'settings.sync.codeSource': 'Код с {host} · {when}',
  'settings.sync.privateQuestion': 'Личный файл · поделиться с {scope}?',
  'settings.components.AiScopeEditor.full_vault_access.e59147d6': 'Полный доступ к хранилищу',
  'settings.components.AiScopeEditor.the_agent_may_read_and.7215c412':
    'Агент может читать и изменять любой файл в хранилище.',
  'settings.components.AiScopeEditor.the_agent_sees_only_what.dd8d63d0':
    'Агент видит только то, что указано ниже.',
  'settings.components.AiScopeEditor.counting_group_members.6cf29d46': 'Подсчёт участников группы',
  'settings.components.AiScopeEditor.what_the_agent_can_reach.9e1cc9cb':
    'К чему у агента есть доступ',
  'settings.components.AiScopeEditor.remove_value_from_scope.5306ceeb':
    'Убрать {value0} из доступа',
  'settings.components.AiScopeEditor.loading_group_members.64b5fef7': 'Загрузка участников группы',
  'settings.components.AiScopeEditor.show_more.f5c9bd13': 'Показать больше',
  'settings.components.AiScopeEditor.nothing_yet_the_agent_sees.83352aaa':
    'Пока ничего: агент не видит файлов.',
  'settings.components.AiScopeEditor.add_to_what_the_agent.ba420695': 'Расширить доступ агента',
  'settings.components.AiScopeEditor.add_a_note_folder_group.0a52ba05':
    'Добавить заметку, папку, группу или шаблон…',
  'settings.components.AiScopeEditor.could_not_count_group_members.58d42889':
    'Не удалось посчитать участников группы. Откройте «Доступ» снова, чтобы повторить.',
  'settings.components.AiScopeEditor.could_not_load_group_members.9a565298':
    'Не удалось загрузить участников группы. Закройте и снова откройте группу, чтобы повторить попытку.',
  'settings.components.ToolModesEditor.show_core_tools.bea400e8': 'Показать основные инструменты',
  'settings.components.ToolModesEditor.show_always_on_tools_that.841d8a03':
    'Показывать инструменты, которые включены всегда и не отключаются.',
  'settings.components.ToolModesEditor.all_tools.81c151f9': 'Все инструменты',
  'settings.components.ToolModesEditor.sets_every_tool_below_at.54f57dce':
    'Меняет сразу все инструменты ниже. Потом каждый можно настроить отдельно.',
  'settings.components.ToolModesEditor.set_every_tool_to_value.5861bfee':
    'Для всех инструментов: {value0}',
  'settings.components.ToolModesEditor.always_open.67b6ffc1': 'Всегда открыт',
  'settings.components.ToolModesEditor.when_value_is_open.37a2f90a':
    'Когда открывать раздел «{value0}»',
  'settings.components.ToolModesEditor.change_what_value_is_said.5508c12f':
    'Изменить описание раздела «{value0}»',
  'settings.components.ToolModesEditor.reset_to_default.bc5b45ae': 'Вернуть по умолчанию',
  'settings.components.ToolModesEditor.use_the_section_s_own.e02f836f':
    'Вернуть собственное описание раздела',
  'settings.components.ToolModesEditor.done.11a6767d': 'Готово',
  'settings.components.ToolModesEditor.value_tools.a2c9c9bb': 'Инструментов: {value0}',
  'settings.components.ToolModesEditor.hide_its_tools.52db5aef': 'Скрыть инструменты',
  'settings.components.ToolModesEditor.show_its_tools_each_with.3c99bb30':
    'Показать инструменты с отдельными настройками',
  'settings.components.ToolModesEditor.all_in_this_section.3d4eba9d': 'Все в этом разделе',
  'settings.components.ToolModesEditor.set_every_tool_in_value.82231b6a':
    'Для всех инструментов раздела «{value0}»: {value1}',
  'settings.components.ToolModesEditor.use_this_server.8eb48b42': 'Использовать этот сервер',
  'settings.components.ToolModesEditor.gives_every_tool_of_this.daa3c48e':
    'Даёт все инструменты этого сервера; каждый спрашивает перед запуском.',
  'settings.components.ToolModesEditor.always_on.f017032a': 'всегда включён',
  'settings.components.ToolModesEditor.use_the_tool_s_own.520c244d':
    'Вернуть собственное описание инструмента',
  'settings.components.ToolModesEditor.on_request.be820103': 'По запросу',
  'settings.components.ToolModesEditor.off.ca7981b4': 'Выкл.',
  'settings.components.ToolModesEditor.ask.b8c209cd': 'Спрашивать',
  'settings.components.ToolModesEditor.auto.02862497': 'Авто',

  'settings.metadata.354509b1c9ccade8':
    'Файлы, поиск и история Git в папках на ноде, доступ к которым дан этому чату. Доступные папки задаются для каждого чата в разделе доступа к ноде.',
  'settings.metadata.18a90996c684b6b3':
    'Открывать, просматривать и искать файлы; статус, различия и история в git.',
  'settings.metadata.e0b89715205e4ef5':
    'Создавать, изменять, перемещать, копировать и удалять файлы.',
  'settings.metadata.d442700773269772':
    'Просматривать рабочие деревья папки и переключаться между ними.',
  'settings.metadata.29a212809fa10bf3':
    'Дать задачу агенту на ноде, следить за ней, дополнять её и отменять.',
  'settings.metadata.c7ad7ac4793fb440':
    'Читать запуски, записанные отладчиком, отмечать их шаги, добавлять точки записи и составлять описание; читать, сохранять, импортировать и отправлять сохранённые запросы проекта.',
  'settings.metadata.1fd38d5cbd2a997b': 'шаблон',
  'settings.metadata.f2892578274d2e49': 'открытая заметка',
  'settings.metadata.034a0062488256f1': 'папка',
  'settings.scope.groupNotes': {
    one: 'группа · {count} заметка',
    few: 'группа · {count} заметки',
    many: 'группа · {count} заметок',
    other: 'группа · {count} заметки',
  },
  'settings.calendar.urlPlaceholder': 'https://… или webcal://…',
  'settings.transfer.singleQr': 'Показать настройки в виде QR-кода',
  'settings.transfer.multipleQr': {
    one: 'Показать настройки в виде QR-кодов: {count}',
    few: 'Показать настройки в виде QR-кодов: {count}',
    many: 'Показать настройки в виде QR-кодов: {count}',
    other: 'Показать настройки в виде QR-кодов: {count}',
  },
  'settings.metadata.tracePointList': 'Точки записи',
  'settings.metadata.bf774e203130976f': 'Добавить точку записи',
  'settings.metadata.ed11479db97b1ec2': 'Отменить задачу на ноде',
  'settings.metadata.ce884b28082de708': 'Передать задачу ноде',
  'settings.metadata.47cbd67f4decc509': 'Найти в запуске',
  'settings.metadata.20c3a692f1425939': 'Проследить значение',
  'settings.metadata.a63e38b5ef9d8acc': 'Продолжить задачу на ноде',
  'settings.metadata.3dcb2cb134c18f1a': 'Импортировать запросы',
  'settings.metadata.a657f2eaf9177c2b': 'Рабочие деревья ноды',
  'settings.metadata.3f577c263389d695': 'Отметить в запуске',
  'settings.metadata.f40ad2a69f110e1a': 'Копирование файлов на ноде',
  'settings.metadata.4c55f1221ca27657': 'Куда можно передавать задачи на нодах',
  'settings.metadata.19d5a1e505698a8d': 'Редактирование файлов на ноде',
  'settings.metadata.58bab54373681382': 'Папки ноды',
  'settings.metadata.0887cebecaa90ad8': 'Авторство строк Git на ноде',
  'settings.metadata.7d99864f0651cf16': 'Ветки Git на ноде',
  'settings.metadata.c6d22695c2b49792': 'Различия Git на ноде',
  'settings.metadata.2e62cdbaa5ee98f0': 'История Git на ноде',
  'settings.metadata.74cd294db7d3e719': 'Состояние Git на ноде',
  'settings.metadata.0c7411b73901f6c2': 'Список файлов ноды',
  'settings.metadata.e5b0c93478880755': 'Перемещение файлов на ноде',
  'settings.metadata.c5dfe7e400c6f227': 'Список нод',
  'settings.metadata.fe2b5c47256ac07e': 'Чтение файлов на ноде',
  'settings.metadata.b0dc611264fca372': 'Замена текста на ноде',
  'settings.metadata.d3d7043d61bb21c8': 'Авторство строк в репозитории ноды',
  'settings.metadata.34feb0cfc058ccff': 'Изменения в репозитории ноды',
  'settings.metadata.dd2e41d38b7838e9': 'Коммит в репозитории ноды',
  'settings.metadata.074e769d80fde34e': 'Коммиты репозитория ноды',
  'settings.metadata.c4806722ba66e903': 'Сравнить версии в репозитории ноды',
  'settings.metadata.ab004772e1b71ba8': 'Файл репозитория ноды',
  'settings.metadata.6544b43fdfe3320e': 'Поиск в репозитории ноды',
  'settings.metadata.a9c6586ae9f11964': 'Открыть репозиторий ноды',
  'settings.metadata.81ac4cdc952990d9': 'Предложить изменение в репозитории ноды',
  'settings.metadata.44812fcb9883ac9d': 'Дерево файлов репозитория ноды',
  'settings.metadata.b74af9f786625504': 'Вкладки репозитория ноды',
  'settings.metadata.cc00c9b3261b6896': 'Удаление файлов на ноде',
  'settings.metadata.f864b17e206c9949': 'Поиск файлов на ноде',
  'settings.metadata.01bce5e752a4e282': 'Смена рабочего дерева ноды',
  'settings.metadata.82a9c46ffa478994': 'Коммит',
  'settings.metadata.ca8a5f3bee55b125': 'Удалить рабочее дерево…',
  'settings.metadata.6c91d7b86793064a': 'Запись файлов на ноде',
  'settings.metadata.aa2463736b28728a': 'Заметка о запуске',
  'settings.metadata.f659e2e6ad7c78ad': 'Прочитать сохранённый запрос',
  'settings.metadata.bac5871a628ca72b': 'Состояние задачи на ноде',
  'settings.metadata.7616d1f9f0eb2abe': 'Записанные запуски',
  'settings.metadata.62b2137489d32412': 'Результат отправки',
  'settings.metadata.87c059b1fd800819': 'Ход запуска',
  'settings.metadata.93f46c6131a98750': 'Сохранить запрос',
  'settings.metadata.49813efc30da7138': 'Сохранённые запросы',
  'settings.metadata.0d50b621a3f98f5d': 'Отправить сохранённый запрос',
  'settings.metadata.a4b757018683f41d': 'Изменения значения',
  'settings.metadata.ae1b1551ec65814d': 'Структура значения',
  'settings.metadata.7a6f44b8094e0625': 'Фрагмент значения',
  'settings.metadata.da9b697a15683606': 'Создать холст',
  'settings.metadata.841ee7bd4aeb25a6': 'Настроить обзор холста',
  'settings.metadata.aab4922458b14785': 'Изменить холст',
  'settings.metadata.97fd18d398003c79': 'Экспортировать весь холст',
  'settings.metadata.1fe56b7b323305fc': 'Расположить элементы холста',
  'settings.metadata.6f53a1ddd68b0c2b': 'Посмотреть холст',
  'settings.metadata.2b046175f5077346': 'Прочитать холст',
  'settings.tools.openSection': 'Открыть раздел «{section}»',
  'settings.ModelEditModal.default.21b111cb': 'По умолчанию',
  'settings.ModelEditModal.low.f793de20': 'Низкий',
  'settings.ModelEditModal.medium.8e588cd1': 'Средний',
  'settings.ModelEditModal.high.c4ebc6d4': 'Высокий',
  'settings.ai.AgentEditorModal.none.dc937b59': 'Нет',
  'settings.ai.AgentEditorModal.follow_the_setting.ead899ca': 'Как в настройках',
  'settings.ai.AgentEditorModal.by_section.2c8a0eb5': 'По разделам',
  'settings.ai.AgentEditorModal.all_at_once.f9068371': 'Все сразу',
  'settings.ai.GeneralSettings.same_as_the_chat.3e206eff': 'Как в чате',
  'settings.ai.GeneralSettings.off.ca7981b4': 'Выкл.',
  'settings.ai.GeneralSettings.once.d88f6d83': 'Один раз',
  'settings.ai.GeneralSettings.twice.cc1b4c8d': 'Два раза',
  'settings.ai.GeneralSettings.three_times.13b6376c': 'Три раза',
  'settings.ai.GeneralSettings.five_times.ee32f27e': 'Пять раз',
  'settings.ai.GeneralSettings.not_configured.dd1841d2': 'Не настроено',
  'settings.transfer.TransferScanModal.keep_it_and_add_these.b6bd0311':
    'Сохранить существующее и добавить новое',
  'settings.transfer.TransferScanModal.replace_it_with_these.c489d0d8':
    'Заменить существующее этим',
  'settings.components.ToolModesEditor.mixed.f340b6d6': 'Разные',
  'settings.metadata.6fd575b1876b0d59':
    'Блок свойств начинается с первой строки, закрыт, содержит корректный YAML и не повторяет имена свойств. Блок, оказавшийся ниже в заметке, переносится в начало; повтор свойства с одинаковым значением удаляется.',
  'settings.metadata.36317c6ed2cd7dbe':
    'Перечисленные свойства присутствуют и заполнены. После двоеточия можно указать значение по умолчанию: «created: {{ctime}}» подставляет дату создания файла, {{today}} — сегодняшнюю дату. Исправляются только эти свойства.',
  'settings.components.reader.ReaderSettingsForm.this_book_s_pages_are.f094ff7e':
    'Страницы этой книги свёрстаны заранее, как в комиксе, поэтому настраивать здесь нечего. Масштаб меняется клавишами Mod и плюс или минус, щипком или через меню вкладки.',
  'settings.components.reader.ReaderSettingsForm.layout.a5119091': 'Режим чтения',
  'settings.components.reader.ReaderSettingsForm.turn_pages_one_at_a.8c26479f':
    'Листать по одной странице или прокручивать каждую главу. В режиме E-ink на этом устройстве всегда страницы.',
  'settings.components.reader.ReaderSettingsForm.turn_pages_one_at_a.c0f95f4f':
    'Листать по одной странице или прокручивать каждую главу.',
  'settings.components.reader.ReaderSettingsForm.font.64d0b3ad': 'Шрифт',
  'settings.components.reader.ReaderSettingsForm.fonts_folder.cb89bd22': 'Папка шрифтов',
  'settings.components.reader.ReaderSettingsForm.a_folder_in_the_vault.92bd812c':
    'Папка хранилища с файлами шрифтов: .ttf, .otf, .woff или .woff2. Каждое семейство из неё появится в списке шрифтов выше и вместе с хранилищем попадёт на другие ваши устройства. Obsidian Sync переносит их, если включена синхронизация всех остальных типов файлов. Пусто: без шрифтов из хранилища.',
  'settings.components.reader.ReaderSettingsForm.text_size.d68761cc': 'Размер текста',
  'settings.components.reader.ReaderSettingsForm.line_spacing.0db45da1': 'Межстрочный интервал',
  'settings.components.reader.ReaderSettingsForm.margins.eea8d245': 'Поля',
  'settings.components.reader.ReaderSettingsForm.the_space_around_the_text.0315d33b':
    'Пустое место вокруг текста и между колонками.',
  'settings.components.reader.ReaderSettingsForm.column_width.86f4e582': 'Ширина колонки',
  'settings.components.reader.ReaderSettingsForm.the_widest_a_column_of.f684dbab':
    'Максимальная ширина колонки текста.',
  'settings.components.reader.ReaderSettingsForm.two_columns.ff4a0135': 'Две колонки',
  'settings.components.reader.ReaderSettingsForm.two_pages_side_by_side.4fa3abc2':
    'Две страницы рядом, если вкладка достаточно широкая.',
  'settings.components.reader.ReaderSettingsForm.theme_colours.c75350b1': 'Цвета темы',
  'settings.components.reader.ReaderSettingsForm.draw_the_book_in_your.2f7ab7ee':
    'Показывать книгу в цветах текста и фона вашей темы, включая тёмную тему. Выкл.: собственные цвета книги на светлой странице.',
  'settings.components.reader.ReaderSettingsForm.book_s_own_styles.67266f8d':
    'Собственные стили книги',
  'settings.components.reader.ReaderSettingsForm.the_book_s_own_layout.a674d8a8':
    'Использовать оформление книги — таблицы, отступы, выравнивание и буквицы. Ваши настройки размера текста, интервала, шрифта и цветов имеют приоритет. Внешние ресурсы не загружаются.',
  'settings.components.reader.ReaderSettingsForm.open_pdf_files_in_the.d806dd32':
    'Открывать PDF в читалке Abele',
  'settings.components.reader.ReaderSettingsForm.pdfs_open_here_instead_of.3f90cb9b':
    'Читалка Abele позволяет листать PDF, видеть оглавление рядом со страницами и запоминает место чтения. Если отключить эту настройку, PDF будут открываться в Obsidian. Открыть отдельный файл в Abele можно через меню PDF.',
  'settings.components.reader.ReaderSettingsForm.one_continuous_scroll_page_under.0ef1ee8f':
    'Одна непрерывная лента страниц или перелистывание по одной.',
  'settings.components.reader.ReaderSettingsForm.page_size.bd69e66e': 'Размер страницы',
  'settings.components.reader.ReaderSettingsForm.automatic_is_the_page_s.b16d03bb':
    'Автоматически: по ширине страницы при прокрутке, целая страница при перелистывании. Можно также вписать страницу целиком, по ширине или выбрать фиксированный масштаб.',
  'settings.components.reader.ReaderSettingsForm.two_pages_side_by_side.594104bc':
    'Две страницы рядом',
  'settings.components.reader.ReaderSettingsForm.when_the_tab_is_wide.f46590d6':
    'Если вкладка достаточно широкая, страницы показываются рядом, как разворот печатной книги.',
  'settings.components.reader.ReaderSettingsForm.dark_pages_in_a_dark.93ab09cd':
    'Тёмные страницы в тёмной теме',
  'settings.components.reader.ReaderSettingsForm.the_page_s_light_and.d827fce3':
    'В тёмной теме Obsidian светлые и тёмные цвета меняются местами, чтобы белая страница не слепила. Фотографии отображаются в негативе.',
  'settings.components.reader.ReaderSettingsForm.pen_thickness.6cfc015f': 'Толщина пера',
  'settings.components.reader.ReaderSettingsForm.how_thick_the_pen_and.ed066925':
    'Толщина линий пера и маркера в PDF. Её также можно изменить кнопкой рядом с цветами под страницей.',
  'settings.components.reader.ReaderSettingsForm.pen_thickness_on_drawings.cf146856':
    'Толщина пера на рисунках',
  'settings.components.reader.ReaderSettingsForm.how_thick_the_pen_and.cb33f16a':
    'Толщина линий пера и маркера на рисунках и изображениях. Её также можно изменить кнопкой рядом с цветами на панели.',
  'settings.components.reader.ReaderSettingsForm.e_ink_on_this_device.c30db2fc':
    'E-ink на этом устройстве',
  'settings.components.reader.ReaderSettingsForm.for_a_reader_with_an.85f96337':
    'Для читалок с экраном E-ink, например Boox. Действует только на этом устройстве: на телефоне и компьютере чтение не изменится.',
  'settings.components.reader.ReaderSettingsForm.e_ink_mode.42a01801': 'Режим E-ink',
  'settings.components.reader.ReaderSettingsForm.pages_turned_never_scrolled_or.98803e3d':
    'Страницы, в том числе в PDF, перелистываются без прокрутки и анимации. Чёрный текст на белом фоне, без полутонов, линии утолщены. Цвет выделения обозначается формой линии. Листайте страницы нажатием на левую или правую треть экрана, кнопками или клавишами перелистывания.',
  'settings.components.reader.ReaderSettingsForm.full_refresh.9322071a': 'Полное обновление',
  'settings.components.reader.ReaderSettingsForm.the_page_flashes_black_and.d072717f':
    'Через заданное число страниц экран на мгновение становится чёрным, затем белым. Это убирает следы предыдущих страниц на экране E-ink.',
  'settings.components.reader.ReaderSettingsForm.show_the_keys_the_reader.ea82694e':
    'Показывать нажатия клавиш в читалке',
  'settings.components.reader.ReaderSettingsForm.over_the_page_the_name.ff90557a':
    'Над страницей показываются имя и код последней нажатой клавиши или кнопки и результат перелистывания; каждое нажатие также записывается в консоль. Это помогает узнать, что отправляют кнопки читалки, если они не перелистывают страницы.',
  'settings.components.reader.ReaderSettingsForm.reading_aloud.044c9986': 'Чтение вслух',
  'settings.components.reader.ReaderSettingsForm.voice.87bf2bc0': 'Голос',
  'settings.components.reader.ReaderSettingsForm.the_voices_this_device_has.fbb10a8e':
    'Голоса, которые есть на этом устройстве. На iPhone они находятся в «Настройки → Универсальный доступ → Устный контент». Если выбранного на другом устройстве голоса здесь нет, используется голос по умолчанию.',
  'settings.components.reader.ReaderSettingsForm.speed.c372fee9': 'Скорость',
  'settings.components.reader.ReaderSettingsForm.where_books_were_left.28aed7a8': 'Позиции чтения',
  'settings.components.reader.ReaderSettingsForm.reading_places_file.e1c4bfc7':
    'Файл позиций чтения',
  'settings.components.reader.ReaderSettingsForm.a_json_file_in_the.601687c5':
    'Файл .json в хранилище с последней позицией чтения каждой книги: на всех устройствах книга откроется на ней. В списке файлов Obsidian он не виден. Obsidian Sync переносит его, как и чаты, если включена синхронизация всех остальных типов файлов. При смене пути позиции переносятся в новый файл. Пусто: {value0}.',
  'settings.components.reader.ReaderSettingsForm.every_value_pages.95a857a4':
    'Каждые {value0} стр.',
  'settings.components.reader.ReaderSettingsForm.never.6300ef80': 'Никогда',
  'settings.components.reader.ReaderSettingsForm.pages.9046da16': 'Страницы',
  'settings.components.reader.ReaderSettingsForm.scrolling.9b976293': 'Прокрутка',
  'settings.components.reader.ReaderSettingsForm.theme_s_text_font.60cc69f0': 'Шрифт темы',
  'settings.components.reader.ReaderSettingsForm.serif.1b5e747e': 'С засечками',
  'settings.components.reader.ReaderSettingsForm.sans_serif.07e77255': 'Без засечек',
  'settings.components.reader.ReaderSettingsForm.the_book_s_own.e5eed055': 'Как в книге',
  'settings.components.reader.ReaderSettingsForm.value_not_in_the_fonts.a0bd3d6c':
    '{value0} (нет в папке шрифтов)',
  'settings.components.reader.ReaderSettingsForm.the_font_of_the_text.d4417807':
    'Шрифт текста. Шрифт темы совпадает со шрифтом заметок; после собственного шрифта книги перечислены шрифты из вашей папки шрифтов.',
  'settings.components.reader.ReaderSettingsForm.the_font_of_the_text.b3dc0358':
    'Шрифт текста. Шрифт темы совпадает со шрифтом заметок. Добавьте файлы шрифтов в папку шрифтов, чтобы читать с выбранным вами шрифтом.',
  'settings.components.reader.ReaderSettingsForm.narrow.ba227109': 'Узкие',
  'settings.components.reader.ReaderSettingsForm.normal.a7248eeb': 'Обычные',
  'settings.components.reader.ReaderSettingsForm.wide.147170e7': 'Широкие',
  'settings.components.reader.ReaderSettingsForm.continuous_scroll.39e14ae6':
    'Непрерывная прокрутка',
  'settings.components.reader.ReaderSettingsForm.automatic.d461a493': 'Автоматически',
  'settings.components.reader.ReaderSettingsForm.whole_page.d9799e4c': 'Вся страница',
  'settings.components.reader.ReaderSettingsForm.page_width.217fbef1': 'По ширине страницы',
  'settings.components.reader.ReaderSettingsForm.the_device_s_voice_for.7aa4eae4':
    'Голос устройства на языке книги',
  'settings.components.reader.ReaderSettingsForm.a_voice_from_another_device.f2965a24':
    'Голос с другого устройства',
  'settings.components.reader.BookNotesSettings.highlights_of_this_book.1202b037':
    'Выделения из этой книги',
  'settings.components.reader.BookNotesSettings.highlights.6e517828': 'Выделения',
  'settings.components.reader.BookNotesSettings.where_they_go.e7d3bea7': 'Куда сохранять',
  'settings.components.reader.BookNotesSettings.for_this_book_alone_as.cc47dd64':
    'Только для этой книги. «Как в настройках» использует выбор из раздела «Настройки → Книги».',
  'settings.components.reader.BookNotesSettings.a_note_of_each_book.198e675e':
    'Отдельная заметка рядом с каждой книгой или одна общая заметка для всех книг. Для конкретной книги можно выбрать иначе через кнопку Aa.',
  'settings.components.reader.BookNotesSettings.note.d8da2c49': 'Заметка',
  'settings.components.reader.BookNotesSettings.note_for_all_books.105d496e':
    'Заметка для всех книг',
  'settings.components.reader.BookNotesSettings.the_note_this_book_s.47b93fc6':
    'Заметка, куда сохраняются выделения из этой книги. Пусто: {value0}.',
  'settings.components.reader.BookNotesSettings.made_with_the_first_highlight.21e4557d':
    'Создаётся при первом выделении; выделения разных книг различаются по ссылкам. Пусто: {value0}.',
  'settings.components.reader.BookNotesSettings.template.0575f29d': 'Шаблон',
  'settings.components.reader.BookNotesSettings.a_note_to_make_this.fe9815bd':
    'Заметка-шаблон для создания заметки с выделениями из этой книги. Пусто: как в настройках.',
  'settings.components.reader.BookNotesSettings.a_note_a_new_highlights.a56f13fc':
    'Заметка-шаблон для новой заметки с выделениями. Между {literal0} и {literal1} задаётся то, что добавляет каждое выделение; {literal2} — само выделение. Можно использовать {literal3} и {literal4}, чтобы разделить цитату и комментарий; также доступны {literal5}, {literal6}, {literal7}, {literal8}, {literal9}. Пусто: без шаблона.',
  'settings.components.reader.BookNotesSettings.none.dc937b59': 'Нет',
  'settings.components.reader.BookNotesSettings.a_note_of_the_book.6c1f2ec2':
    'Отдельная заметка для каждой книги',
  'settings.components.reader.BookNotesSettings.one_note_for_every_book.698e6f78':
    'Одна заметка для всех книг',
  'settings.components.reader.BookNotesSettings.as_in_settings_value.7686ad0c':
    'Как в настройках ({value0})',
  'settings.components.reader.BookNotesSettings.a_note_you_name.09402a6f': 'Указанная вами заметка',
  'settings.reader.stroke.fine': 'Тонкая',
  'settings.reader.stroke.medium': 'Средняя',
  'settings.reader.stroke.bold': 'Толстая',
  'settings.GithubAccessReport.an_access_token.14f95c33': 'токен доступа',
  'settings.GithubConnectionEditor.add_git_connection.9e359dd8': 'Добавить подключение к Git',
  'settings.GithubConnectionEditor.edit_git_connection.1e73be5f': 'Изменить подключение к Git',
  'settings.GithubConnectionEditor.service.d677190e': 'Сервис',
  'settings.GithubConnectionEditor.choose_the_service_before_entering.1fbb0dd8':
    'Выберите сервис перед вводом адреса сервера и токена.',
  'settings.GithubConnectionEditor.full_forgejo_address_including_any.4aacc3e1':
    'Полный адрес Forgejo, включая порт и путь установки, если они есть.',
  'settings.GithubConnectionEditor.access_token.9a911b08': 'Токен доступа',
  'settings.GithubConnectionEditor.sample_org_sample_org_project.51d1a47b':
    'sample-org\nsample-org/project',
  'settings.GithubConnectionEditor.owner_repo_or_a_forgejo.5bdaf9f1':
    'владелец/репозиторий или ссылка на Forgejo',
  'settings.GithubConnectionEditor.access_details.abe1adac': 'Подробности доступа',
  'settings.GithubConnectionEditor.forgejo.f4e62146': 'Forgejo',
  'settings.GithubConnectionEditor.signed_in_as_value.682769b2': 'Вошёл как {value0}',
  'settings.GithubConnectionEditor.the_host_did_not_accept.71ef1e9a':
    'Сервер не принял этот токен (401).',
  'settings.GithubConnectionEditor.the_account_could_not_be.71de8f27':
    'Аккаунт не удалось проверить. {value0}',
  'settings.GithubConnectionEditor.public_access_without_a_token.35b758c0':
    'Публичный доступ без токена',
  'settings.GithubConnectionEditor.choose_a_repository_to_check.0ea16edc':
    'Выберите репозиторий, чтобы проверить доступ на чтение.',
  'settings.GithubConnectionEditor.the_connection_token_changed_check.225dffc8':
    'Токен подключения изменился. Проверьте доступ ещё раз.',
  'settings.GithubConnectionEditor.the_stored_token_belongs_to.6fe37376':
    'Сохранённый токен принадлежит прежнему серверу. Введите новый токен для этого адреса.',
  'settings.GithubConnectionEditor.give_owner_repo_or_a.08ecfbf3':
    'Укажите владелец/репозиторий или ссылку на репозиторий на сервере этого подключения.',
  'settings.GithubConnectionEditor.asking_forgejo.f46aa9ff': 'Запрос к Forgejo…',
  'settings.GithubSettings.git_hosting.a3002011': 'Git-хостинг',
  'settings.GithubSettings.default.2ae2ecc2': 'По умолчанию · ',
  'settings.GithubSettings.edit_connection.047f9f95': 'Изменить подключение',
  'settings.GithubSettings.connection_actions.9e1bbb65': 'Действия с подключением',
  'settings.GithubSettings.public_access_without_a_token.35b758c0': 'Публичный доступ без токена',
  'settings.GithubSettings.forgejo.f4e62146': 'Forgejo',
  'settings.GithubSettings.token_unavailable_on_this_device.0bd03b33':
    'Токен недоступен на этом устройстве',
  'settings.GithubSettings.the_token_has_expired.0b52627f': 'Срок действия токена истёк',
  'settings.GithubSettings.the_server_did_not_accept.1d7560a4':
    'Сервер не принял токен при последней проверке доступа',
  'settings.GithubSettings.the_last_access_check_failed.72f4e393':
    'Последняя проверка доступа не удалась',
  'settings.GithubSettings.some_repository_access_checks_failed.1b573ceb':
    'Не удалось проверить доступ к некоторым репозиториям',
  'settings.GithubSettings.access_checked.d2518d23': 'Доступ проверен',
  'settings.GithubSettings.not_checked_yet.881d23f6': 'Ещё не проверено',
  'settings.GithubSettings.check_access.abb9a172': 'Проверить доступ',
  'settings.GithubSettings.make_default_for_value.ded3e105':
    'Использовать по умолчанию для {value0}',
  'settings.git.serverAddressError':
    'Только адрес: без имени пользователя, параметров запроса и части после #',
  'settings.git.noteLabel': 'заметка',
  'settings.transfer.oneKeyToStore': 'Для выбранных настроек нужно сохранить один ключ.',
  'settings.git.nativeAddress': 'Полный адрес {service}, включая порт и путь установки.',
  'settings.git.useCodeberg': 'Использовать Codeberg',
  'settings.git.useCodebergTooltip': 'Использовать Codeberg как сервер Forgejo',
  'settings.git.nativeRepoLink': 'владелец/репозиторий или ссылка {service}',
  'settings.git.gitea': 'Gitea',
  'settings.git.githubId': 'github',
  'settings.git.askingNative': 'Запрос к {service}…',
  'settings.git.accessCheckCancelled': 'Проверка доступа отменена.',
  'settings.git.repositoryConnections': 'Подключения Git',
  'settings.metadata.ca4a628311f7879a': 'Git-репозитории',
  'settings.metadata.b9227122bad532e6': 'Вкладки репозиториев',
  'debuggerAccess.title': 'Доступ агента к отладчику',
  'debuggerAccess.request': 'Разрешить агенту пользоваться отладчиком в {folder}',
  'debuggerAccess.chatFolder': 'папке этого чата',
  'debuggerAccess.scope':
    'Только этот запуск и программа. Для вычисления выражений нужно отдельное разрешение.',
  'debuggerAccess.allowed': 'Доступ к отладчику разрешён. Агент может повторить вызов.',
  'debuggerAccess.denied': 'Доступ к отладчику отклонён.',
  'debuggerAccess.expiredRequest': 'Срок запроса истёк. Попросите агента повторить попытку.',
  'debuggerAccess.allow': 'Разрешить',
  'debuggerAccess.deny': 'Отклонить',
  'debuggerAccess.issued':
    'Разрешения, выданные вами на этом устройстве. Доступ прекращается при завершении запуска.',
  'debuggerAccess.issuerOnly':
    'Разрешения других владельцев скрыты. Отозвать или удалить разрешение может только тот, кто его выдал.',
  'debuggerAccess.refresh': 'Обновить',
  'debuggerAccess.updateNode': 'Обновите ноду, чтобы управлять доступом агента к отладчику.',
  'debuggerAccess.empty': 'Вы ещё не выдавали разрешений на доступ к отладчику.',
  'debuggerAccess.revoke': 'Отозвать доступ к отладчику',
  'debuggerAccess.deleteTip':
    'Удалить разрешение. Можно удалять только выданные вами разрешения. История операций сохранится.',
  'debuggerAccess.grantsUnavailable': 'Разрешения на доступ к отладчику недоступны',
  'debuggerAccess.changeFailed': 'Не удалось изменить разрешение на доступ к отладчику',
  'debuggerAccess.state.revoked': 'Отозвано',
  'debuggerAccess.state.expired': 'Срок истёк',
  'debuggerAccess.state.active': 'Действует',
  'debuggerAccess.grantDescription': '{state} · {actions} · {mode} · {conversation} · До {expires}',
  'debuggerAccess.refreshRequests': 'Обновить запросы к отладчику',
  'debuggerAccess.unavailable': 'Доступ к отладчику недоступен',
  'debuggerAccess.stale':
    'Этот запрос к отладчику больше не ожидает решения. Список ожидающих запросов обновлён.',
  'debuggerAccess.action.read': 'чтение',
  'debuggerAccess.action.step': 'шаг',
  'debuggerAccess.action.continue': 'продолжение',
  'debuggerAccess.action.pause': 'пауза',
  'debuggerAccess.action.breakpoints': 'точки останова',
  'debuggerAccess.action.launch': 'запуск',
  'debuggerAccess.action.attach': 'подключение',
  'debuggerAccess.action.detach': 'отключение',
  'debuggerAccess.action.terminate': 'завершение',
  'debuggerAccess.action.expressions': 'выражения',
  'debuggerAccess.action.evaluate': 'вычисление / изменение переменной',
  'debuggerAccess.mode.ask': 'запрашивать',
  'debuggerAccess.mode.allowAll': 'разрешить всё',
  'settings.git.reloadService': 'Загрузить заново из Git-сервиса',
  'settings.git.openBrowser': 'Открыть в браузере',
  'settings.metadata.gitHosting': 'Git-хостинг',
  'maps.viewName': 'Карта Abele',
  'maps.coordinates': 'Свойство с координатами',
  'maps.markerIcon': 'Значок места',
  'maps.markerColor': 'Цвет значка',
  'maps.center': 'Координаты центра',
  'maps.defaultZoom': 'Начальный масштаб',
  'maps.minZoom': 'Минимальный масштаб',
  'maps.maxZoom': 'Максимальный масштаб',
  'maps.mapHeight': 'Высота встроенной карты',
  'maps.groupNearby': 'Группировать близкие места',
  'maps.mapTiles': 'Подложки карты',
  'maps.mapTilesDark': 'Подложки в тёмной теме',
  'maps.copied': 'Координаты скопированы',
  'maps.copyFailed': 'Не удалось скопировать координаты',
  'maps.delete': 'Удалить заметку',
  'maps.createFailed': 'Не удалось создать заметку',
  'maps.saveFailed': 'Не удалось сохранить подложки',
  'maps.locationDenied': 'Нет разрешения на геопозицию',
  'maps.locationTimeout': 'Время определения геопозиции истекло',
  'maps.locationUnavailable': 'Геопозиция недоступна',
  'maps.locating': 'Определяем геопозицию…',
  'commands.copy-current-map-location': 'Скопировать текущие координаты',
  'maps.zoomIn': 'Приблизить',
  'maps.zoomOut': 'Отдалить',
  'maps.north': 'Север сверху',
  'maps.locationOff': 'Геопозиция для Obsidian выключена',
  'maps.following': 'Следим за вами. Нажмите, чтобы остановить',
  'maps.showLocation': 'Моя геопозиция',
  'maps.exitFull': 'Выйти из полного экрана',
  'maps.full': 'Полный экран',
  'maps.fitPlaces': 'Показать все места',
  'maps.defaultBackground': 'По умолчанию',
  'maps.background': 'Подложка',
  'maps.tab': 'Открыть в новой вкладке',
  'maps.split': 'Открыть справа',
  'maps.window': 'Открыть в новом окне',
  'maps.card': 'Карточка места',
  'maps.copy': 'Скопировать координаты',
  'maps.newHere': 'Новая заметка здесь',
  'maps.setCenter': 'Сделать центром вида',
  'maps.manage': 'Настроить подложки…',
  'maps.noCoordinates': 'Нет координат',
  'maps.unreadable': 'Координаты не распознаны',
  'maps.formulaError': 'Ошибка формулы',
  'maps.noProperty': 'Где координаты?',
  'maps.pickProperty': 'Выберите свойство или формулу с координатами места.',
  'maps.configure': 'Настроить вид',
  'maps.noRecords': 'В базе пока нет заметок',
  'maps.hold': 'Удерживайте точку карты, чтобы добавить место.',
  'maps.rightClick': 'Нажмите правой кнопкой на карту, чтобы добавить место.',
  'maps.filtered': 'Нет мест по этим фильтрам',
  'maps.filtersEmpty': 'Фильтры исключили все места.',
  'maps.filters': 'Фильтры',
  'maps.nothing': 'Ничего не найдено',
  'maps.addCoordinates': 'Добавьте координаты или выберите другое свойство в настройках вида.',
  'maps.showNotes': 'Показать заметки',
  'maps.loadFailed': 'Карта не загрузилась',
  'maps.offline': 'Нет связи с сервером карты. Места остаются доступны.',
  'maps.retry': 'Повторить',
  'maps.noWebgl': 'Устройство не может отобразить карту',
  'maps.graphics': 'Графическое ускорение выключено или недоступно.',
  'maps.stopped': 'Карта перестала отображаться',
  'maps.lostContext': 'Видеокарта перестала её рисовать, часто так бывает после сна.',
  'maps.drawAgain': 'Перерисовать',
  'maps.backgrounds': 'Подложки',
  'maps.up': 'Выше',
  'maps.down': 'Ниже',
  'maps.edit': 'Изменить',
  'maps.remove': 'Удалить',
  'maps.add': 'Добавить',
  'maps.addBackground': 'Добавить подложку',
  'maps.newBackground': 'Новая подложка',
  'maps.editBackground': 'Изменить подложку',
  'maps.name': 'Название',
  'maps.light': 'Светлая тема',
  'maps.dark': 'Тёмная тема',
  'maps.cancel': 'Отмена',
  'maps.save': 'Сохранить',
  'maps.giveName': 'Укажите название',
  'maps.needAddress': 'Нужен хотя бы один адрес',
  'maps.createNote': 'Создать заметку',
  'maps.formulaWhy':
    'В формулу нельзя записать значение. Выберите свойство заметки для координат перед созданием.',
  'maps.skipped': 'Заметок вне карты: {count}',
  'maps.noneCoordinates': 'Заметок без координат: {count}',
  'maps.copyValue': 'Скопировать {value}',
  'maps.saveZoom': 'Открывать с масштабом {value}',
  'maps.placesHere': 'Мест здесь: {count}',
  'maps.searchEmpty': 'Нет мест по запросу «{query}».',
  'maps.backgroundHint': 'Именованные подложки карт в базах.',
  'maps.noBackgrounds': 'Своих подложек нет',
  'maps.addressHint': 'Адрес стиля или шаблоны тайлов, отображаемые слоями.',
  'maps.darkHint': 'Необязательно. Иначе в тёмной теме используется светлая подложка.',
  'maps.fromMaps': 'Подложки Obsidian Maps',
  'maps.copyBackgrounds': 'Скопировать подложки',
  'maps.importHint': 'Скопировать, не меняя настройки Obsidian Maps.',
  'maps.tileLayers': 'Слоёв тайлов: {count}',
  'maps.style': 'Стиль',
  'maps.lightOnly': 'Только светлая; для обеих тем',
  'maps.bothThemes': 'Светлая и тёмная',
  'maps.deleteFailed': 'Не удалось удалить заметку',
  'maps.fullUnavailable': 'Полный экран недоступен на этом устройстве',
  'maps.showList': 'Показать списком',
  'maps.listBeside': 'Список рядом с картой',
  'maps.placeGone': 'Эта заметка больше недоступна',
  'maps.attribution': 'Показать авторство карты',
  'maps.feedback': 'Сообщить о карте',
  'maps.touchHelp': 'Перемещайте карту двумя пальцами',
  'maps.scrollHelp': 'Используйте {key} и прокрутку для масштаба карты',
  'maps.currentLocation': 'Текущая геопозиция',
  'maps.backList': 'Назад к списку',
  'maps.cardGone': 'Этой заметки больше нет',
  'maps.cardGoneText': 'Её удалили или переместили после того, как карта была показана.',
  'maps.cardError': 'Не удалось прочитать заметку',
  'maps.cardErrorText': 'Место осталось на карте. Откройте заметку, чтобы проверить её.',
  'maps.imageMissing': 'Не удалось загрузить {path}',
  'maps.openPicture': 'Открыть фото: {caption}',
  'maps.open': 'Открыть',
  'maps.openNote': 'Открыть заметку',
  'maps.showMap': 'Показать на карте',
  'maps.more': 'Ещё',
  'maps.straightLine': '{distance} по прямой',
  'maps.mapFace': 'Показать карту',
  'maps.hideList': 'Скрыть список',
  'maps.sortLabel': 'Сортировка: {order}',
  'maps.resort': 'Карта перемещена. Пересчитать от нового центра',
  'maps.placeCount': 'Мест: {count}',
  'maps.listSearchEmpty': 'Нет мест по этому запросу',
  'maps.listEmpty': 'Нет мест с координатами',
  'maps.sortBase': 'Порядок базы',
  'maps.sortMe': 'Ближайшие ко мне',
  'maps.sortCentre': 'Ближайшие к центру карты',
  'maps.metres': '{value} м',
  'maps.kilometres': '{value} км',
  'maps.distanceCentre': 'По прямой от центра карты',
  'maps.distanceMe': 'По прямой от вашего местоположения',
  'debug.open': 'Отладка',
  'debug.run': 'Запустить программу',
  'debug.attach': 'Подключиться к запущенной программе',
  'debug.checking': 'Проверяем поддержку отладчика…',
  'debug.offline': 'Подключитесь к ноде',
  'debug.off': 'Отладчик на этой ноде выключен',
  'debug.update': 'Обновите ноду, чтобы запускать отладку прямо из папки',
  'debug.install': 'На ноде не установлен отладчик JavaScript',
  'debug.noFolder': 'Сначала выберите папку на ноде',
  'debug.pathKind': 'Путь в этой папке',
  'debug.programPlaceholder': 'Файл JavaScript для отладки: src/main.js',
  'debug.programEmpty': 'Введите путь к файлу JavaScript в этой папке',
  'debug.thisFolder': 'Эта папка',
  'debug.insideFolder': 'Работает в этой папке',
  'debug.outsideFolder': 'Работает вне этой папки: подключение потребует подтверждения',
  'debug.executionTitle': 'Разрешить выполнение кода в этой папке?',
  'debug.executionMessage':
    'Разрешить выполнение кода в {path}? Проект станет доверенным, а для этой папки или рабочего дерева будет разрешено выполнение программ отладчика и агентов.',
  'debug.empty': 'Откройте отладчик из меню папки на ноде или чата.',
  'debug.outsideTitle': 'Подключиться к программе вне этой папки?',
  'debug.outsideMessage':
    '{command} работает в {path}, а не в выбранной папке. Отладчик может приостанавливать её и читать значения. После отключения она продолжит работать.',
  'debug.sourceUpdate': 'Обновите ноду, чтобы ставить точки остановки в этом файле',
  'debug.sourceMap':
    'Нода пока не связала этот файл с запущенной программой. Точки остановки остаются в ожидании. Для повторной попытки перезапустите программу или заново подключите отладчик. Если это не поможет, проверьте карты исходного кода программы.',
  'debug.sourceChanged':
    'Файл изменился после запуска программы. Верните прежнее содержимое или пересоберите и перезапустите программу.',
  'debug.sourceOutside': 'Файл находится вне папки отладки',
  'debug.filePending':
    'Нажмите на номер строки, чтобы поставить ожидающую точку остановки. Чтобы применить её, запустите сессию отладки для этой папки или подключите отладчик к уже работающей программе.',
  'debug.sourceUnavailable':
    'Не удалось добавить файл в отладчик. Проверьте подключение к ноде, затем заново откройте файл для повторной попытки.',
  'debug.entryPlaceholder':
    'Найти входной файл или скрипт пакета; или ввести путь к исходному файлу или собранному JavaScript',
  'debug.entryEmpty':
    'Ничего не найдено. Можно ввести путь к исходному файлу или собранному JavaScript.',
  'debug.sourceConflict': 'Файл конфликтует с уже добавленным исходным файлом',
  'debug.sourceLimit': 'Достигнут предел числа исходных файлов в сессии',
  'debug.sourceUnreadable': 'Файл недоступен или не читается',
  'debug.launchConfiguration': 'Среда запуска',
  'debug.launchRuntimeArgs': 'Аргументы среды выполнения',
  'debug.launchRuntimeArgsHint': 'Передаются Node перед входным файлом, например --import=tsx.',
  'debug.launchCwd': 'Рабочая папка',
  'debug.launchCwdHint':
    'Относительно выбранной папки. Если пусто — ближайшая папка пакета входного файла.',
  'debug.launchEnv': 'Переменные окружения',
  'debug.launchEnvHint':
    'По одной KEY=value на строку. Значения буквальные и сохраняются на этом устройстве.',
  'debug.launchEnvInvalid': 'Укажите переменные окружения по одной KEY=value на строку.',
  'debug.launchExitCode': 'Код завершения: {code}',
  'debug.launchTitle': 'Запустить программу',
  'debug.launchProgram': 'Программа',
  'debug.launchProgramHint':
    'Путь относительно этой папки. Исходный TypeScript можно запускать с аргументами среды, например --import=tsx; собранный JavaScript тоже работает.',
  'debug.launchArgs': 'Аргументы',
  'debug.launchArgsHint':
    'Разделяйте аргументы пробелами; значения с пробелами заключайте в кавычки. Выражения оболочки не выполняются.',
  'debug.launchArgsInvalid': 'Закройте кавычки и завершите экранирование в аргументах.',
  'debug.launchFailed': 'Не удалось запустить программу: {detail}',
  'debug.launchExitedEarly': 'Программа завершилась до подключения отладчика.',
  'debug.launchFailedPlain':
    'Не удалось запустить программу. Дополнительная информация — в подробностях.',
  'debug.sourceDeclaration':
    'В файле деклараций нет исполняемого кода. Откройте реализацию, чтобы поставить точку остановки.',
  'debug.sourceTest':
    'Запущенная программа не загружает этот тестовый файл. Запустите тесты с отладкой, чтобы остановиться здесь.',
  'debug.sourceGenerated':
    'Этот собранный файл здесь недоступен. Для отладки откройте его исходный код.',
  'debug.breakpointDisabled': 'Точка остановки отключена',
  'debug.removeBreakpoints': 'Удалить все точки остановки',
  'debug.breakpointOptions': 'Действия с точкой остановки',
  'debug.caughtExceptions': 'Перехваченные исключения',
  'debug.uncaughtExceptions': 'Неперехваченные исключения',
  'debug.editCondition': 'Изменить условие',
  'debug.editLogMessage': 'Сообщение в журнал',
  'debug.editHitCount': 'Число срабатываний',
  'debug.hitCountUnavailable': 'Эта нода не поддерживает счётчик срабатываний',
  'debug.disableBreakpoint': 'Отключить точку остановки',
  'debug.enableBreakpoint': 'Включить точку остановки',
  'debug.approvalPending': 'Ожидает подтверждения в отладчике',
  'debug.recordPointRefused': 'Не удалось подтвердить сохранение точки записи: {reason}',
  'debug.breakpointUnbound':
    'Программа пока не загрузила код для этой строки. Проверьте карту исходного кода или дождитесь загрузки.',
  'debug.watchLastValue': 'Последнее значение: {value}',
  'debug.logPoint': 'Сообщение в журнал: {message}',
  'node.delegation.ownerStopped': 'Остановлено вами. Запустите снова из его чата.',
  'node.delegation.paused': 'Приостановлен; можно продолжить',
  'node.delegation.ownerAnswer':
    'Ожидается ваше разрешение. Ответьте на запрос на этой карточке или откройте дочерний чат. Менеджер не может ответить за вас.',
  'node.delegation.pausedPrompt':
    'Достигнут лимит времени в ожидании вашего ответа. Ответьте на сохранённый запрос и продолжите работу разработчика.',
  'node.delegation.pausedLimit':
    'Достигнут лимит времени. Отправьте сообщение, чтобы продолжить в том же чате и рабочем дереве.',
  'node.manager.session': 'Сессия',
  'node.manager.sourceWorktree': 'Исходное рабочее дерево',
  'node.manager.command': 'Команда',
  'node.manager.invalidCommand':
    'Укажите либо argv, либо command и одну цель: project_id или worktree_id. Проверьте диапазоны timeout_ms и output_bytes.',
  'node.manager.invalidIntegration':
    'Для слияния нужны ID исходного и целевого рабочих деревьев, имена обеих веток и свежие полные хеши их коммитов.',
  'node.manager.invalidCancel': 'Укажите session_id и run_id команды для отмены.',
  'node.manager.branches': 'Ветки',
  'node.manager.folder': 'Папка',
  'node.manager.sourceHead': 'Исходный коммит',
  'node.manager.targetHead': 'Целевой коммит',
  'node.manager.evidence': 'Точные данные запроса',
  'node.manager.exitCode': 'Код завершения: {code}',
  'node.manager.output': 'Вывод',
  'node.manager.truncated': 'Начало вывода сокращено.',
  'settings.metadata.nodeManagerRun': 'Запустить команду',
  'settings.metadata.nodeManagerStatus': 'Проверить команду',
  'settings.metadata.manageBackgroundTasks': 'Фоновые задачи',
  'settings.metadata.nodeManagerCancel': 'Отменить команду',
  'settings.metadata.nodeManagerIntegrate': 'Влить ветку',
  'node.manager.pending': 'Ожидает подтверждения',
  'node.manager.exited': 'Завершено',
  'node.manager.timedOut': 'Достигнут лимит времени',
  'node.manager.denied': 'Отклонено',
  'node.error.backpressure':
    'Подключение не успело получить весь вывод ноды. Переподключитесь, чтобы догрузить остальное.',
  'node.manager.folderMissing': 'Эта папка недоступна для команд на ноде.',
  'node.manager.bypassDisabled':
    'Нода требует подтверждения: режим «Без вопросов» на ней выключен.',
  'node.manager.integrateBypassUpdate':
    'Эта нода не умеет сливать ветки без вопросов. Нужно обновить ноду до версии с поддержкой режима владельца; запрос не отправлен.',
  'node.manager.resultExit': '{state} · код {code}',
  'node.manager.integrationLegacyApproval':
    'Эта версия ноды всё ещё спрашивает перед слиянием. Обновите ноду, чтобы сливать ветки без вопросов.',
  'node.manager.integrationContextUpdate':
    'Обновите ноду до 0.4.49 или новее, чтобы сливать ветки из этого чата без сессии менеджера.',
  'settings.metadata.checkDiagram': 'Проверить диаграмму',
  'sync.status.notSynced': {
    one: '{count} файл не синхронизирован',
    other: '{count} файлов не синхронизировано',
    few: '{count} файла не синхронизированы',
    many: '{count} файлов не синхронизировано',
  },
  'sync.status.notSyncedLine': {
    one: '{count} файл не синхронизирован — проверьте подключение',
    other: '{count} файлов не синхронизировано — проверьте подключение',
    few: '{count} файла не синхронизированы — проверьте подключение',
    many: '{count} файлов не синхронизировано — проверьте подключение',
  },
  'sync.notSynced.title': 'Не синхронизировано · {count}',
  'sync.notSynced.titleBare': 'Не синхронизировано',
  'sync.notSynced.unreadable': 'Не удалось прочитать список несинхронизированных файлов.',
  'sync.notSynced.out': 'На этом устройстве, ещё не отправлены',
  'sync.notSynced.in': 'Есть на других устройствах, но отсутствуют здесь',
  'sync.notSynced.reveal': 'Показать в файловом менеджере',
  'sync.notSynced.retry': 'Повторить',
  'sync.notSynced.retryAll': 'Повторить всё',
  'sync.notSynced.more': 'Ещё {count}',
  'sync.notSynced.on': 'на устройствах: {devices}',
  'sync.notSynced.since': 'с {when}',
  'sync.notSynced.retryFailed':
    'Не удалось завершить повторную попытку. Синхронизация этих файлов по-прежнему приостановлена.',
  'sync.notSynced.heldTitle': 'Приостановлено для защиты файлов',
  'sync.notSynced.heldDesc':
    'Не удалось определить, что произошло с этими файлами. Верните их в прежнее состояние и повторите попытку.',
  'sync.notSynced.serverTitle': 'Сервер отклонил файлы',
  'sync.notSynced.serverDesc': 'Сервер не принял эти файлы. Устраните причину и повторите попытку.',
  'sync.notSynced.largeTitle': 'Слишком большие файлы',
  'sync.notSynced.largeDesc':
    'Размер каждого из этих файлов превышает лимит сервера. Они останутся на этом устройстве.',
  'sync.notSynced.nameTitle': 'Недопустимые имена файлов',
  'sync.notSynced.nameDesc':
    'Из-за имён эти файлы нельзя сохранить на этом устройстве. Переименуйте их на другом устройстве, чтобы они появились здесь.',
  'settings.sync.presentation.notSynced': {
    one: '{count} файл не синхронизирован',
    other: '{count} файлов не синхронизировано',
    few: '{count} файла не синхронизированы',
    many: '{count} файлов не синхронизировано',
  },
  'settings.sync.presentation.notSyncedUnreadable':
    'Не удалось проверить, какие файлы не синхронизированы',
  'sync.notSynced.waitingHeading': 'В очереди · {count}',
  'sync.notSynced.waitingTitle': 'Ожидание сервера',
  'sync.notSynced.waitingDesc':
    'Файлы останутся на этом устройстве и будут отправлены, когда сервер сможет их принять.',
  'settings.sync.presentation.waiting': {
    one: '{count} файл в очереди',
    other: '{count} файлов в очереди',
    few: '{count} файла в очереди',
    many: '{count} файлов в очереди',
  },
  'sync.status.filesWaiting': {
    one: '{count} файл в очереди',
    other: '{count} файлов в очереди',
    few: '{count} файла в очереди',
    many: '{count} файлов в очереди',
  },
  'sync.status.waitingCount': {
    one: 'В очереди: {count}',
    other: 'В очереди: {count}',
    few: 'В очереди: {count}',
    many: 'В очереди: {count}',
  },
  'settings.sync.presentation.waitingCount': {
    one: 'В очереди: {count}',
    other: 'В очереди: {count}',
    few: 'В очереди: {count}',
    many: 'В очереди: {count}',
  },
  'sync.notSynced.serverOffline': 'сервер недоступен',
  'sync.notSynced.serverBusy': 'сервер занят',
} satisfies TranslationCatalog
