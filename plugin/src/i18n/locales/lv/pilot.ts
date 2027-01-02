import type { TranslationCatalog } from '../../catalogs'
export const lv = {
  'settings.ai.AgentEditorModal.compactionThreshold': 'Konteksta saspiešanas slieksnis (tokeni)',
  'settings.ai.AgentEditorModal.compactionThresholdHint':
    'Atstāj tukšu, lai izmantotu 300 000 tokenu. Slieksnis nepārsniedz 75 % no modeļa konteksta loga. Ievadi 0, lai izslēgtu proaktīvo saspiešanu.',
  'settings.keyAddress.waitTitle': 'Atslēga gaida atļauju',
  'settings.keyAddress.allow': 'Atļaut šo adresi',
  'settings.keyAddress.allowAndContinue': 'Atļaut un turpināt',
  'settings.keyAddress.allowTooltip': 'Ļaut {name} sūtīt atslēgu uz {origin}',
  'settings.keyAddress.services': 'Pakalpojumu adreses',
  'settings.keyAddress.allowedBySettings': '{origin} — atļauta iestatījumos',
  'settings.voice.unfinished': 'Nepabeigts atšifrējums',
  'settings.voice.afterFinish': 'Teksts parādīsies pēc ieraksta beigām.',
  'settings.voice.useUnfinished': 'Izmantot nepabeigto tekstu',
  'settings.voice.emptyLocal': 'Runa netika atpazīta.',
  'settings.voice.damagedDownload': 'Lejupielāde ir bojāta. Mēģiniet vēlreiz.',
  'settings.voice.transcript': 'Diktāta teksts',
  'settings.voice.local': 'Šajā ierīcē',
  'settings.voice.localModel': 'Runas atpazīšanas modelis',
  'settings.voice.localDelete': 'Dzēst modeli',
  'settings.voice.localRetry': 'Atkārtot lejupielādi',
  'settings.voice.localDownload': 'Lejupielādēt modeli',
  'settings.voice.localUnsupported':
    'Vietējai diktēšanai nepieciešams WebAssembly, darbinieki un ierīces krātuve.',
  'settings.voice.localProgress': 'Lejupielādē {percent}%',
  'settings.voice.localReady': 'Gatavs · {size} MB',
  'settings.voice.localMissing': 'Nepieciešams modelis · {size} MB no {host}',
  'settings.voice.localDefault': 'Izmantot diktēšanas vai lietotnes valodu',
  'settings.voice.connection': 'Savienojuma veids',
  'settings.voice.chat': 'Sarunas modelis',
  'settings.voice.speech': 'Runas serveris',
  'settings.voice.description': 'Diktējiet sarunā vai piezīmēs.',
  'settings.voice.baseUrl': 'Servera URL',
  'settings.voice.baseUrlHint':
    'Ievadiet HTTPS pamata URL, kas parasti beidzas ar /v1, vai pilnu /audio/transcriptions adresi.',
  'settings.voice.languageHint':
    'Neobligāts valodas kods. Atstājiet tukšu automātiskai noteikšanai.',
  'settings.voice.keyHint':
    'Glabājas atslēgu saišķī. Atstājiet tukšu, ja serverim atslēga nav vajadzīga.',
  'settings.voice.forgetKey': 'Noņemt atslēgu',
  'settings.metadata.tracePointRemove': 'Dzēst ieraksta punktu',
  'requests.file.formUnsupported': 'Šo formas lauku nevar attēlot Bruno failā',
  'requests.file.secretPending':
    'Vides saglabāšanā radās konflikts vai rezultāts vēl nav zināms; pirms atkārtošanas atsvaidziniet',
  'requests.file.secretChecked':
    'Iepriekšējā noslēpuma pārvietošana ir pārbaudīta; pirms atkārtošanas pārskatiet atjaunināto vidi',
  'requests.file.sensitiveUnavailable': 'Sensitīvu failu ierakstīšana nav pieejama',
  'requests.file.pendingEdit': 'Vispirms pārskatiet gaidošo faila labojumu',
  'requests.file.methodProblem': 'Jānorāda HTTP metode un adrese',
  'requests.changedElsewhere': 'Šis pieprasījums ir mainīts citā ierīcē.',
  'requests.takeTheirs': 'Izmantot mezgla versiju',
  'requests.takeTheirsHint': 'Jūsu nesaglabātais labojums tiks atmests',
  'requests.keepMine': 'Paturēt manu',
  'requests.keepMineHint': 'Jūsu labojums aizstās versiju mezglā',
  'requests.env.changedToo':
    'Pa to laiku mainīts citur: {names}. Saglabājiet vēlreiz, lai paturētu savas vērtības.',
  'requests.valuesNotKept':
    'Nosūtīts, atbilde saņemta, bet skripta vērtības nav saglabātas: {reason}',
  'requests.unfilledValue':
    '{name} satur {variable}, kas tur netiek aizstāts. Ierakstiet {variable} pašā pieprasījumā.',
  'requests.file.environmentProblem': '{file} nav derīgs vides fails',
  'requests.import.bodyFile':
    'Pamatteksts tiek lasīts no faila {file} un nav importēts: ielīmējiet to pieprasījumā.',
  'requests.import.multipart':
    'Multipart veidlapa nav importēta: pievienojiet pieprasījuma pamattekstu pats.',
  'requests.import.scripts': '{name}: pieprasījuma skripti nav importēti.',
  'requests.import.valuesNotAdded': 'Šīs vērtības nav pievienotas videi: {names}. {reason}',
  'requests.file.headerProblem': 'Jānorāda galvenes nosaukums un kols',

  'requests.file.sending': 'sūta…',
  'requests.file.notSent': 'nav nosūtīts',
  'requests.file.openAnswer': 'Atvērt {name} ar atbildi',

  'requests.file.problem': 'Daļu faila neizdevās nolasīt',
  'requests.file.sendAll': 'Sūtīt visus pēc kārtas',
  'requests.file.open': 'Atvērt failu',
  'requests.file.line': '{line}. rinda: {text}',
  'requests.file.openLine': 'Atvērt failu {line}. rindā',
  'requests.file.at': '{file} · {line}. rinda',
  'requests.file.gone': '{file} vairs nav',
  'requests.capture.title': 'No atbildēm',
  'requests.env.exposed': 'noslēpums ierakstīts failā {file}',
  'requests.env.toKeys': 'Pārvietot uz atslēgām',
  'requests.capture.notSent': '{name} vēl nav nosūtīts',
  'requests.capture.sendFirst': 'Sūtīt {name}',
  'requests.capture.blocked': 'Vispirms sūtiet {name}: šis pieprasījums izmanto tā atbildi',
  'requests.file.saveCopy': 'Saglabāt kopiju pieprasījumos',
  'requests.file.openPanel': 'Atvērt pieprasījumos',
  'requests.file.scriptShown': 'Skripts ir parādīts kā pirmkods un netiek izpildīts.',

  'settings.ai.apiMode': 'API',
  'settings.ai.apiModeDescription':
    'Šī pakalpojumu sniedzēja API. Esošie savienojumi izmanto Chat Completions.',
  'settings.ai.chatCompletions': 'Chat Completions',
  'settings.ai.responses': 'Responses',

  'node.analysis.contentUnavailable': 'Faila saturs analīzei nav pieejams.',

  'node.analysis.nodeUnsupported': 'Šajā mezglā koda analīze nav pieejama.',
  'node.analysis.fileTooLarge': 'Fails ir pārāk liels analīzei (ierobežojums: 512 KiB).',
  'node.analysis.noServers': 'Neviens valodas serveris nepieņēma šo failu.',
  'node.analysis.noConnection': 'Nav pieejams savienojums ar šo mezglu.',
  'node.analysis.pastRevision': 'Šajā skatā ir atvērta iepriekšēja versija.',
  'node.analysis.comparison': 'Lai analizētu kodu, atveriet faila skatu.',
  'node.analysis.unsupportedFile': 'Koda analīze neatbalsta šo faila tipu.',
  'node.analysis.documentLimit':
    'Mezglā sasniegts analīzes dokumentu ierobežojums. Aizveriet citus koda failus un mēģiniet vēlreiz.',

  'node.loading.changes': 'Ielādē izmaiņas…',
  'node.loading.history': 'Ielādē vēsturi…',
  'node.loading.files': 'Ielādē failus…',
  'node.loading.updatingChanges': 'Atjaunina izmaiņas…',
  'node.loading.updatingFiles': 'Atjaunina failus…',
  'node.loading.slow': 'Vēl lasa failus… līdz šim {loaded}',

  'node.error.readingFile': 'Lasa {path}',
  'node.log.truncated': 'Tiek rādīta tikai žurnāla pēdējā daļa.',
  'node.log.missing': 'Šajā mezglā nav pieejamu žurnāla failu.',
  'node.log.unavailable': 'Mezgls nevarēja nolasīt žurnāla failus.',
  'node.log.unknownTime': 'Nezināms laiks',
  'node.state.offline': 'Mezgls ir bezsaistē.',
  'node.state.reconnecting': 'Mezgls ir bezsaistē. Atjauno savienojumu…',
  'node.state.slow': 'Mezgls atbild lēni. Gaida…',
  'node.action.retry': 'Mēģināt vēlreiz',
  'node.action.refresh': 'Atsvaidzināt',
  'node.action.reconnect': 'Atjaunot savienojumu',
  'node.action.trust': 'Uzticēties šai mapei…',
  'node.action.pair': 'Pievienot vēlreiz',
  'node.action.settings': 'Mezgla iestatījumi',
  'node.action.update': 'Kā atjaunināt',
  'node.action.install': 'Kā instalēt',
  'node.error.copyDetails': 'Kopēt informāciju',
  'node.error.code': 'Kods',
  'node.error.what': 'Darbība',
  'node.error.where': 'Vieta',
  'node.error.when': 'Laiks',
  'node.error.original': 'Sākotnējā darbība',
  'node.log.title': 'Mezgla žurnāls',
  'node.log.all': 'Visas rindas',
  'node.log.warnings': 'Brīdinājumi un kļūdas',
  'node.log.filter': 'Kuras rindas',
  'node.log.copy': 'Kopēt redzamo',
  'node.log.offline': 'Žurnālu var lasīt, kad mezgls ir tiešsaistē. Zemāk ir iepriekš ielādētais.',
  'node.log.empty': 'Žurnālā nav ierakstu.',
  'node.log.loading': 'Ielādē mezgla žurnālu…',
  'node.error.ownerOnly': 'Tikai mezgla īpašnieks var uzticēties šai mapei.',
  'node.error.gitTimeout':
    'Git mezglā neatbildēja laikus. Dators, kurā darbojas mezgls, var būt aizņemts.',
  'node.error.operationTimeout':
    'Darbība mezglā netika pabeigta laikus. Dators, kurā darbojas mezgls, var būt aizņemts.',
  'node.error.connectionTimeout':
    'Savienojums ar mezglu netika izveidots laikus. Dators, kurā darbojas mezgls, var būt aizņemts.',
  'node.error.controlTimeout':
    'Lokālā mezgla vadība neatbildēja laikus. Dators, kurā darbojas mezgls, var būt aizņemts.',
  'node.error.tooOld': 'Šī mezgla versija neatbalsta šo darbību. Atjauniniet mezglu.',
  'node.error.providerMissing':
    'Nepieciešamais pakalpojuma sniedzējs mezglā nav pieejams. Pārbaudiet, vai tas ir instalēts un konfigurēts.',
  'node.file.waitingForNode': 'Fails tiks atvērts, kad mezgls atkal būs pieejams.',
  'node.file.retry': 'Mēģināt vēlreiz',
  'node.error.details': 'Sīkāka informācija',
  'node.analysis.restart': 'Restartēt analīzi',
  'node.analysis.stopped': 'apturēts: {reason}',

  'node.analysis.title': 'Koda analīze',
  'node.analysis.untrusted': 'mape nav uzticama',
  'node.analysis.notSetUp': 'šajā projektā nav iestatīts',
  'node.analysis.failed': 'kļūda',
  'node.analysis.starting': 'tiek palaists',
  'node.analysis.running': 'darbojas',
  'node.analysis.loading': 'Koda analīze tiek palaista…',
  'node.analysis.off': 'Šim failam koda analīze ir izslēgta',
  'node.analysis.error': 'Koda analīze neizdevās',
  'node.analysis.trustNeeded': 'Koda analīze: mape nav uzticama',
  'node.analysis.typescriptOnly': 'Koda analīze: tikai TypeScript. ESLint nav iestatīts.',
  'node.analysis.summary': 'Koda analīze: {names}',
  'node.analysis.trust': 'Uzticēties šai mapei…',
  'node.analysis.eslintHelp': 'Kā iestatīt ESLint',

  'node.manager.failed': 'Komanda neizdevās',
  'node.manager.applied': 'Izmaiņas piemērotas',
  'node.manager.cancelled': 'Atcelts',
  'node.manager.running': 'Darbojas',
  'node.commit.refresh': 'Atjaunot',
  'node.manager.contextUpdate':
    'Atjauniniet mezglu uz 0.4.47 vai jaunāku versiju, lai palaistu komandas no šīs sarunas.',
  'node.manager.notSubmitted': 'Komanda netika nodota izpildei: {reason}',
  'node.manager.permissionChanged': 'Komandu atļaujas ir mainījušās. Pieprasiet komandu vēlreiz.',

  'requests.refresh': 'Atjaunot pieprasījumus',
  'debug.launchUnknown':
    'Palaišanas rezultāts nav zināms. Atjaunojiet savienojumu un pirms atkārtotas palaišanas pārbaudiet atkļūdošanas sesijas.',
  'debug.launchMissing': 'Programma nav atrasta. Pārbaudiet ceļu attiecībā pret mapi.',
  'debug.followNoMatches': 'Ierakstītajos soļos šī vērtība nav atrasta.',
  'node.chat.deleteHint':
    'Dzēst šo sesiju un tās vēsturi no mezgla? Faili tās mapē paliks nemainīti.',
  'node.search.invalidRegex': 'Pārbaudiet regulāro izteiksmi un mēģiniet vēlreiz.',
  'node.lsp.locations': 'Vietas kodā: {count}',
  'node.lsp.noLocations': 'Nav atbilstošu vietu',
  'node.lsp.count': 'Diagnostika: {count}',
  'node.lsp.loading': 'Analizē kodu…',
  'node.lsp.error': 'Koda analīze nav pieejama: {message}',
  'node.lsp.retry': 'Mēģināt vēlreiz',
  'node.lsp.untrusted': 'Valodu serveriem ir vajadzīga atļauja izpildīt projekta kodu šajā mapē.',
  'node.lsp.trust': 'Uzticēties mapei',
  'node.lsp.missing': 'Valodas serveris nav instalēts. Instalējiet mezglā:',
  'node.lsp.copy': 'Kopēt komandu',
  'node.lsp.install': 'Instalēt populāros serverus',
  'node.lsp.eslintMissing':
    'Šajā projektā ESLint nav instalēts vai konfigurēts. TypeScript analīze joprojām ir pieejama.',
  'node.lsp.noDiagnostics': 'Nav diagnostikas ziņojumu',
  'node.lsp.references': 'Meklēt {name} lietojumus',

  'debug.stopAtStart': 'Apturēt sākumā',
  'debug.pausedAtStart': 'Apturēts sākumā',
  'node.disconnectRevokeNotice':
    'Atvienot šo ierīci un atsaukt tās atslēgu mezglā? Citas ierīces paliks savienotas.',
  'node.tools.callPlace': 'ierīcē {device}',
  'node.tools.askedAgent': 'Lūdza {agent}',
  'node.tools.runner': 'Darbojas Obsidian ierīcē {device}',
  'node.tools.noRunner': 'Mezglam pašlaik nav pievienota neviena ierīce ar Obsidian',
  'node.tools.nodeAgent': 'Mezgla aģents',
  'node.tools.modes':
    'Izslēgts = nav pieejams. Jautāt = vajadzīgs apstiprinājums. Auto = izpilda patstāvīgi.',
  'node.tools.waiting': 'Gaida Obsidian',
  'node.tools.executing': 'Darbojas Obsidian',
  'node.tools.unknown':
    'Darbības rezultātu nevarēja apstiprināt. Pirms atkārtota pieprasījuma pārbaudiet skartos failus.',
  'node.actionDeniedByOwner': 'Lietotājs noraidīja šo darbību',
  'streamB.runSummary.renameChat.done': 'Pārdēvēja sarunu',
  'streamB.runSummary.renameChat.running': 'Pārdēvē sarunu',
  'streamB.runSummary.renameChat.waiting': 'Lūdza pārdēvēt sarunu',
  'streamB.runSummary.move.done': 'Pārvietots',
  'streamB.runSummary.move.running': 'Pārvieto',
  'streamB.runSummary.move.waiting': 'Pieprasīta pārvietošana',
  'node.disconnectTokenNotice':
    'Noņemt šīs ierīces saglabāto savienojumu? Tās atslēga mezglā paliks aktīva. Lai liegtu turpmāku piekļuvi ar šo atslēgu, atsauciet ierīces atslēgu mezgla tokenu sarakstā.',
  'node.error.requestMissing': 'Šī pieprasījuma mezglā vairs nav.',
  'debug.frameSourceUnavailable': 'Šim kadram šajā mapē nav pieejams pirmkods.',
  'node.delegation.updateRequired':
    'Šis mezgls jāatjaunina, lai tas varētu pieņemt uzdevumus no sarunām',
  'node.files.directoryDeleteSummary': 'Dzēst mapi {path} ar tās saturu: {files}, {folders}?',
  'node.files.directoryMoveSummary':
    'Pārvietot mapi {path} ar tās saturu ({files}, {folders}) uz {destination}?',
  'node.files.showFiles': 'Rādīt failus',
  'node.files.uncommitted': 'Nav komitēts',
  'node.files.untracked': 'Netiek izsekots',
  'node.files.gitStatusUnavailable': 'Git statuss nav pieejams',
  'node.files.gitRecoveryWarning': 'Nekomitētu un neizsekotu saturu nevar atjaunot no Git.',
  'node.files.fileCount': { zero: '{count} failu', one: '{count} fails', other: '{count} faili' },
  'node.files.folderCount': { zero: '{count} mapju', one: '{count} mape', other: '{count} mapes' },
  'node.files.renameAction': 'Pārdēvēt',
  'node.files.moveAction': 'Pārvietot',
  'node.files.directoryConfirm': 'Dzēst mapi {path}? Tiks dzēsti visi tālāk norādītie ieraksti:',
  'node.files.directoryMoveConfirm':
    'Pārvietot mapi {path} uz {destination}? Tiks pārvietoti visi tālāk norādītie ieraksti:',
  'node.files.gitLock': 'Git darba koka bloķējums',
  'node.localRunning': 'AbeleNode darbojas šajā datorā',
  'node.files.nameOnly': 'Ievadiet faila nosaukumu bez mapēm.',
  'node.files.attachMessage':
    'Parādīt pārējos repozitorija darba kokus un atļaut failu rediģēšanu izvēlētajā kokā? Aģentu palaišanai joprojām vajadzīga atsevišķa atļauja.',
  'node.files.saveLocked': 'Saglabāšana šeit ir bloķēta',
  'node.files.newFile': 'Jauns fails…',
  'node.files.newFolder': 'Jauna mape…',
  'node.files.rename': 'Pārdēvēt…',
  'node.files.move': 'Pārvietot…',
  'node.files.delete': 'Dzēst…',
  'node.files.deleteConfirm': 'Dzēst {path}? Fails tiks noņemts no šīs mapes.',
  'node.files.allowEditing':
    'Atļaut šajā darba kokā veidot, rediģēt, pārvietot un dzēst failus? Tas neatļauj aģentu palaišanu.',
  'node.files.worktreeBusyTitle': 'Darba koks tiek izmantots',
  'node.files.worktreeBusy':
    'Šo darba koku izmanto: {holders}. Pirms dzēšanas apturiet tā sesijas.',
  'node.files.unknownHolder': 'cita darbība mezglā',
  'node.files.stopSessions': 'Apturēt šīs sesijas',
  'node.files.sessionsStopped':
    'Sesijas apturētas. Kad apturēšana pabeigta, vēlreiz izvēlieties darba koka dzēšanu.',
  'node.error.busy':
    'Šis resurss tiek izmantots. Uzgaidiet, līdz pašreizējā darbība beidzas, un mēģiniet vēlreiz.',
  'node.error.busyStage':
    'Failus nevarēja pievienot indeksam, jo darba koks ir aizņemts. Uzgaidiet, līdz pašreizējā darbība beidzas, un mēģiniet vēlreiz.',
  'node.error.busyChat':
    'Jaunu sarunu nevarēja sākt, jo mape vai darba koks ir aizņemts. Uzgaidiet, līdz pašreizējā darbība beidzas, un mēģiniet vēlreiz.',
  'node.error.busyRead':
    'Rediģēšana apturēta. Failu nevarēja atjaunināt, jo darba koks ir aizņemts. Atjauniniet pēc pašreizējās darbības beigām.',
  'node.error.workspaceDirty':
    'Darba kokā ir nekomitētas izmaiņas. Pirms dzēšanas komitējiet vai atmetiet tās.',
  'node.codeLineUnavailable': 'Saistītās rindas šajā failā vairs nepastāv.',
  'image.timeLimit.label': 'Attēlu ģenerēšanas laika ierobežojums',
  'image.timeLimit.unlimited': 'Bez ierobežojuma',
  'image.timeLimit.minutes': '{minutes} min',
  'image.timeLimit.error':
    'Attēla pieprasījums sasniedza {minutes} min ierobežojumu. Mainiet to sadaļā Iestatījumi → MI → Modeļi → Attēlu ģenerēšanas laika ierobežojums.',

  'node.delegation.activity': 'Darbība un pārskati',
  'node.delegation.done': 'Pabeigts',
  'node.delegation.working': 'Strādā',
  'node.delegation.unknown': 'Apturēts; rezultāts nav zināms',
  'maps.lightAddressExample': 'https://tiles.example.com/{z}/{x}/{y}.png',
  'maps.darkAddressExample': 'https://tiles.example.com/dark/{z}/{x}/{y}.png',
  'node.error.size': 'Pieprasījums ir pārāk liels. Samaziniet tā izmēru un mēģiniet vēlreiz.',
  'node.error.route':
    'Mezgla adrese tika noraidīta. Pārbaudiet pāra izveides uzaicinājumā atļauto adresi.',

  'node.error.tls':
    'Neizdevās droši sasniegt mezglu. Pārbaudiet adresi, sertifikātu un savienojumu.',
  'node.error.access': 'Mezgls liedza piekļuvi. Savienojiet pārī vēlreiz vai pārbaudiet atļaujas.',
  'node.error.unknownOutcome':
    'Rezultāts nav zināms. Pirms atkārtota mēģinājuma atsvaidziniet un pārbaudiet, kas notika.',
  'node.error.outputLimit':
    'Mezgls atgrieza pārāk daudz datu. Sašauriniet pieprasījumu vai izmantojiet lappuses.',
  'node.error.limit': 'Mezgls sasniedza ierobežojumu. Pirms atkārtota mēģinājuma uzgaidiet.',
  'node.error.debugger':
    'Atkļūdotājs nav pieejams. Pārbaudiet atkļūdošanas iestatījumus un izveidojiet savienojumu vēlreiz.',
  'node.error.generic':
    'Mezgls nevarēja pabeigt pieprasījumu. Pirms atkārtota mēģinājuma pārbaudiet informāciju.',
  'node.error.connection': 'Mezgls ir atvienots. Pārbaudiet savienojumu un izveidojiet to vēlreiz.',
  'node.error.pairing':
    'Neizdevās pabeigt pāra izveidi. Pārbaudiet uzaicinājumu un mēģiniet vēlreiz.',
  'node.error.identity':
    'Mezgls vai mērķis ir mainījies. Pārbaudiet identitāti un izveidojiet savienojumu vēlreiz.',
  'node.error.stale': 'Dati ir mainījušies. Pirms atkārtota mēģinājuma atsvaidziniet tos.',
  'node.error.staleResource':
    'Mape vai darba koks ir mainījies. Atsvaidziniet sarakstu un izvēlieties to vēlreiz.',
  'node.error.folderUnavailable':
    'Šī mape mezglā vairs nav pieejama. Iespējams, tā ir noņemta vai vairs nav repozitorijs.',
  'node.error.folderIdentityChanged':
    'Diska mape vairs neatbilst mezgla saglabātajai identitātei. Apstipriniet mapi, lai to atkal lietotu.',
  'node.folderConfirmIdentity': 'Apstiprināt mapi',
  'node.files.holderWorktree': 'darba koks {name}',
  'node.files.holderSession': 'sesija {title}',
  'node.files.holderRun': 'aktīva palaišana {title}',
  'node.files.holderDeletion': 'darba koka dzēšanas darbība',
  'node.files.folderRemovalBusy':
    'Mapi nevar noņemt, kamēr to izmanto: {holders}. Apturiet sesijas vai dzēsiet darba kokus un mēģiniet vēlreiz.',
  'node.folderRefreshed':
    'Mape tika atsvaidzināta. Nospiediet Izveidot vēlreiz, lai izveidotu norādīto mapi.',
  'node.error.trust':
    'Šī mape nav uzticama. Pirms turpināšanas pārbaudiet uzticamības iestatījumus.',
  'node.error.unavailable': 'Šī funkcija nav pieejama. Pārbaudiet mezgla iestatījumus un versiju.',

  'kit.cancel': 'Atcelt',
  'kit.delete': 'Dzēst',
  'kit.deleteTooltip': 'Dzēst šo vienumu',
  'kit.cancelTooltip': 'Aizvērt bez izmaiņām',
  'kit.filename': 'faila nosaukums',
  'kit.create': 'Izveidot',
  'kit.submitTooltip': 'Turpināt ar šo tekstu',
  'kit.where': 'Atrašanās vieta',
  'kit.allLevels': 'Rādīt visus līmeņus',
  'kit.empty': 'Vēl nav vienumu',
  'kit.noMatches': 'Nav atbilstību',
  'kit.loading': 'Ielādē…',
  'kit.loadError': 'Neizdevās ielādēt vienumus',
  'kit.details': 'Sīkāka informācija',
  'kit.noEvents': 'Vēl nav notikumu',
  'kit.sourceMissing': 'Avots nav pieejams',
  'kit.saveError': 'Neizdevās saglabāt',
  'kit.progress': 'Norise',
  'kit.clear': 'Notīrīt',
  'kit.selectAll': 'Atlasīt visu',
  'kit.chooseNone': 'Noņemt atlasi visiem',
  'kit.chooseAll': 'Atlasīt visus vienumus',
  'kit.chooseIcon': 'Izvēlēties ikonu',
  'kit.searchIcons': 'Meklēt ikonas, piem., calendar',
  'kit.noIcon': 'Nav ikonas ar nosaukumu, kas līdzīgs “{query}”.',
  'kit.refreshing': 'Atjaunina…',
  'kit.objectMissing': 'Objekts nav pieejams',
  'kit.objectError': 'Neizdevās ielādēt objektu',
  'kit.waiting': 'Gaida jūsu atbildi',
  'kit.closeSearch': 'Aizvērt meklēšanu',
  'kit.folder': 'Mape',
  'kit.scope': 'Tvērums',
  'kit.unknown': 'Nezināms',
  'kit.removeNote': 'Izņemt šo piezīmi',
  'kit.copyPath': 'Kopēt pilnu ceļu',
  'kit.reveal': 'Rādīt failu pārlūkā',
  'kit.targetMissing': 'Mērķis nav pieejams',
  'kit.vaultRoot': 'Krātuves sakne',
  'kit.previousMonth': 'Iepriekšējais mēnesis',
  'kit.dateRange': 'Izvēlēties datumu diapazonu',
  'kit.nextMonth': 'Nākamais mēnesis',
  'kit.noQuote': 'Nav citēta teksta',
  'kit.collapseQuote': 'Sakļaut citātu',
  'kit.expandQuote': 'Izvērst citātu',
  'kit.exactTime': 'Precīzs laiks',
  'kit.working': 'Darbojas',
  'kit.done': 'Pabeigts',
  'kit.failed': 'Neizdevās',
  'kit.skipped': 'Atstāts nemainīts',
  'kit.errors': 'Kļūdas',
  'kit.moreBelow': 'Vairāk zemāk',
  'kit.selection': 'Atlase',
  'kit.moreActions': 'Citas darbības',
  'kit.showRest': 'Rādīt pārējo sarakstu',
  'kit.showMore': {
    zero: 'Rādīt vēl {count}',
    one: 'Rādīt vēl {count}',
    other: 'Rādīt vēl {count}',
  },
  'kit.underlineOn': 'Pasvītrojums ieslēgts',
  'kit.underlineOff': 'Pasvītrojums izslēgts',
  'kit.underline': 'Pasvītrot anotāciju',
  'kit.savingColour': 'Saglabā krāsu',
  'kit.selectionMissing': 'Atlase nav pieejama',
  'kit.noColour': 'Bez krāsas',
  'kit.savingNamedColour': 'Saglabā: {colour}…',
  'kit.colourDisabled': 'Šeit nevar mainīt krāsu',
  'kit.waveform': 'Viļņa forma',
  'kit.colour.grey': 'Pelēks',
  'kit.colour.red': 'Sarkans',
  'kit.colour.orange': 'Oranžs',
  'kit.colour.yellow': 'Dzeltens',
  'kit.colour.green': 'Zaļš',
  'kit.colour.cyan': 'Ciāns',
  'kit.colour.blue': 'Zils',
  'kit.colour.purple': 'Violets',
  'kit.colour.pink': 'Rozā',
  'settings.tabs.tasks': 'Uzdevumi',
  'settings.tabs.logs': 'Notikumu žurnāli',
  'settings.tabs.journals': 'Dienasgrāmatas',
  'settings.tabs.calendars': 'Kalendāri',
  'settings.tabs.finance': 'Finanses',
  'settings.tabs.timeTracking': 'Laika uzskaite',
  'settings.tabs.ai': 'MI aģents',
  'settings.tabs.scripts': 'Skripti',
  'settings.tabs.links': 'Saites',
  'settings.tabs.github': 'Git hostings',
  'settings.tabs.nodes': 'Mezgli',
  'settings.tabs.reader': 'Grāmatas',
  'settings.tabs.quickButton': 'Ātrā poga',
  'settings.tabs.headerButtons': 'Galvenes pogas',
  'settings.tabs.linter': 'Piezīmju pārbaude',
  'settings.tabs.transfer': 'Pārsūtīšana',
  'settings.tabs.sync': 'Sinhronizācija',
  'settings.tabs.other': 'Citi',
  'settings.groups.notes': 'Piezīmes',
  'settings.groups.moneyTime': 'Nauda un laiks',
  'settings.groups.agents': 'Aģenti',
  'settings.groups.buttons': 'Pogas',
  'settings.groups.data': 'Dati',
  'settings.documentation': 'Dokumentācija',
  'settings.documentationTooltip': 'Aizvērt iestatījumus un lasīt par šo cilni',
  'settings.englishDocs': 'Dokumentācija ir angļu valodā',
  'kit.imageMissing': 'Attēls nav pieejams',
  'kit.loadingImage': 'Ielādē attēlu…',
  'kit.deviceMissing': 'Nav pieejams šajā ierīcē',
  'kit.hideDetail': 'Paslēpt: {label}',
  'kit.showDetail': 'Rādīt: {label}',
  'kit.description': 'apraksts',
  'kit.openSource': 'Atvērt avotu: {title}',
  'kit.retry': 'Mēģināt vēlreiz: {title}',
  'kit.moreIcons': 'Zemāk vēl ikonas: {count}',
  'kit.image': 'attēls',
  'kit.imageMissingNamed': 'Attēls nav pieejams: {name}',
  'kit.previewImage': 'Priekšskatīt: {name}',
  'kit.inputLoading': 'Ielādē',
  'kit.partOf': '{shown} no {total}',
  'kit.workspace': 'Darbvieta: {name}',
  'kit.qrCode': 'QR kods',
  'kit.askSelection': 'Jautāt aģentam par šo jaunā sarunā',
  'kit.addSelection': 'Pievienot atvērtajai sarunai',
  'node.trust.title': 'Vai uzticēties šai mapei aģentu darbam?',
  'node.trust.message':
    'Aģenti varēs izpildīt komandas un mainīt failus mapē {path}. Uzticieties šai mapei tikai tad, ja zināt tās saturu. Aģenta darbam varat sekot sarunā un tur to apturēt.',
  'node.trust.allow': 'Uzticēties mapei',
  'node.chat.closeTab':
    'Aizvērt cilni — sesija paliek mezglā. Atveriet to no jauna mezgla panelī, lai sekotu darbam vai to apturētu.',
  'kit.noteSelection': 'Ievietot pēdējā atvērtajā piezīmē',
  'kit.linkSelection': 'Kopēt saiti uz šīm rindām',
  'kit.saving': 'Saglabā…',
  'commands.convert-drawings-to-canvases': 'Pārvērst vecos zīmējumus audeklos',
  'drawing.conversion-result':
    'Zīmējumi: pārveidoti {converted}, jau pārveidoti {existing}, kļūdas {failed}. Oriģināli saglabāti.',
  'commands.migrate-excalidraw-drawing': 'Pārvietot šo Excalidraw zīmējumu uz audeklu',
  'commands.migrate-excalidraw-vault': 'Pārvietot visus Excalidraw zīmējumus uz audekliem',
  'commands.new-canvas': 'Jauns audekls',
  'commands.open-canvas-viewer': 'Atvērt pašreizējo audeklu diagrammu skatītājā',
  'commands.open-changelog': 'Atvērt izmaiņu žurnālu',
  'commands.cycle-checkbox-state': 'Pārslēgt izvēles rūtiņas stāvokli',
  'commands.insert-columns': 'Ievietot kolonnas',
  'commands.column-options': 'Kolonnu opcijas',
  'commands.remove-columns': 'Noņemt kolonnas',
  'commands.add-text-comment': 'Pievienot komentāru',
  'commands.open-node-repository': 'Atvērt mezgla repozitoriju',
  'commands.chat-about-github-item': 'Apspriest šo GitHub vienumu',
  'commands.open-github-repository': 'Atvērt GitHub repozitoriju…',
  'commands.show-github-notifications': 'Rādīt GitHub paziņojumus',
  'commands.open-github-link': 'Atvērt GitHub saiti vai vienumu',
  'commands.copy-link-to-lines': 'Kopēt saiti uz atlasītajām rindām',
  'commands.copy-link-with-text': 'Kopēt saiti ar tekstu',
  'commands.linter-open': 'Atvērt piezīmju pārbaudi',
  'commands.linter-lint-note': 'Pārbaudīt pašreizējo piezīmi',
  'commands.linter-lint-folder': 'Pārbaudīt mapi…',
  'commands.linter-lint-vault': 'Pārbaudīt krātuvi',
  'commands.sync-now': 'Sinhronizēt tagad',
  'commands.sync-pause-resume': 'Pauzēt vai atsākt sinhronizāciju',
  'commands.sync-log': 'Atvērt sinhronizācijas iestatījumus',
  'commands.sync-deleted-files': 'Atvērt izdzēstos failus',
  'commands.reader-toggle-eink': 'Pārslēgt grāmatu e-tintes režīmu šajā ierīcē',
  'commands.reader-toggle-zen': 'Pārslēgt grāmatu Zen režīmu šajā ierīcē',
  'commands.open-requests': 'Atvērt pieprasījumus',
  'commands.import-requests': 'Importēt pieprasījumus no starpliktuves',
  'commands.new-presentation': 'Jauna prezentācija',
  'commands.open-presentation': 'Atvērt prezentāciju',
  'commands.preview-presentation': 'Priekšskatīt prezentāciju blakus redaktoram',
  'commands.play-presentation': 'Sākt prezentāciju',
  'commands.present-presentation': 'Rādīt prezentāciju ar prezentētāja skatu',
  'commands.show-open-chats': 'Rādīt atvērtās sarunas',
  'commands.agents': 'Aģenti',
  'ribbon.agents': 'Aģenti',
  'commands.comment-here': 'Komentēt šeit',
  'commands.show-ai-sidebar': 'Rādīt MI sarunas sānu paneli',
  'commands.find-in-chat': 'Meklēt pašreizējā sarunā',
  'commands.search-all-chats': 'Meklēt visās sarunās',
  'commands.chat-close-tab': 'Aizvērt pašreizējo sarunas cilni',
  'commands.chat-reopen-tab': 'Atvērt pēdējo aizvērto sarunas cilni',
  'commands.chat-next-tab': 'Pāriet uz nākamo sarunas cilni',
  'commands.chat-previous-tab': 'Pāriet uz iepriekšējo sarunas cilni',
  'ribbon.show-ai-chat': 'Rādīt MI sarunu',
  'commands.voice-input': 'Diktēt piezīmē',
  'commands.show-script-runs': 'Rādīt skriptu izpildes',
  'commands.open-documentation': 'Atvērt dokumentāciju',
  'commands.open-quick-menu': 'Atvērt ātro izvēlni',
  'commands.show-script-api': 'Rādīt skriptu API uzziņu',
  'commands.review-key-destinations': 'Pārskatīt atslēgu galamērķus',
  'commands.create-task': 'Izveidot jaunu uzdevumu',
  'commands.create-task-and-insert-link': 'Izveidot jaunu uzdevumu un ievietot pašreizējā piezīmē',
  'commands.find-and-replace':
    'Meklēt un aizstāt visu nosacījumiem atbilstošo piezīmju priekšdaļā un saturā',
  'commands.import-files': 'Importēt failus krātuvē',
  'commands.save-media': 'Saglabāt attālos multivides failus krātuvē',
  'commands.shrink-pictures': 'Samazināt attēlus glabātavā',
  'commands.unused-media': 'Atrast un izdzēst neizmantotos multivides failus',
  'commands.deduplicate-media': 'Noņemt multivides pielikumu dublikātus',
  'commands.migrate-from-dataview': 'Pārvietot uzdevumus no Dataview',
  'commands.migrate-from-firefly': 'Pārvietot datus no Firefly III',
  'commands.create-transaction': 'Izveidot jaunu darījumu',
  'commands.create-transaction-and-insert-link':
    'Izveidot jaunu darījumu un ievietot pašreizējā piezīmē',
  'commands.show-timeline-sidebar': 'Rādīt laika skalas sānu paneli',
  'commands.migrate-dataview-fields': 'Pārvietot Dataview laukus',
  'commands.show-todo-sidebar': 'Rādīt uzdevumu sānu paneli',
  'commands.show-finance-sidebar': 'Rādīt finanšu sānu paneli',
  'commands.show-accounts-sidebar': 'Rādīt kontu sānu paneli',
  'commands.migrate-from-toggl': 'Pārvietot laika ierakstus no Toggl',
  'commands.show-time-tracking-sidebar': 'Rādīt laika uzskaites sānu paneli',
  'commands.start-timer': 'Sākt taimeri pašreizējai piezīmei',
  'commands.stop-timer': 'Apturēt aktīvo taimeri',
  'commands.paste-from-clipboard': 'Ielīmēt no starpliktuves kursora vietā',
  'commands.create-note-from-template': 'Izveidot piezīmi no veidnes',
  'commands.create-note-in-group': 'Izveidot piezīmi grupā',
  'commands.replace-note-with-template': 'Aizstāt pašreizējo piezīmi ar veidni',
  'commands.insert-template-at-cursor': 'Ievietot veidni kursora vietā',
  'commands.insert-gallery': 'Ievietot attēlu galeriju',
  'commands.convert-images-to-galleries': 'Pārveidot lapas attēlus galerijās',
  'commands.reindex-footnotes': 'Pārnumurēt zemsvītras piezīmes',
  'commands.insert-highlight': 'Ievietot krāsainu izcēlumu',
  'commands.remove-highlight': 'Noņemt krāsaino izcēlumu',
  'commands.set-cover-from-first-media': 'Iestatīt vāku no pirmā attēla vai video piezīmē',
  'commands.open-today-daily-note': 'Atvērt šodienas dienas piezīmi',
  'commands.create-css-snippet': 'Izveidot CSS fragmentu',
  'commands.reload-css-snippets': 'Pārlādēt CSS fragmentus',
  'commands.create-script': 'Izveidot skriptu',
  'ribbon.show-timeline-sidebar': 'Rādīt laika skalas sānu paneli',
  'ribbon.show-todo-sidebar': 'Rādīt uzdevumu sānu paneli',
  'ribbon.show-finance-sidebar': 'Rādīt finanšu sānu paneli',
  'ribbon.show-time-tracking': 'Rādīt laika uzskaiti',
  'ribbon.show-script-runs': 'Rādīt skriptu izpildes',
  'commands.open-node': 'Atvērt mezglu',
  'ribbon.node': 'Mezgls',
  'commands.toggle-zen-mode': 'Pārslēgt Zen režīmu',
  'commands.add-to-agent-context': 'Pievienot aģenta kontekstam',
  'commands.chat-about-current-note': 'Apspriest sarunā',
  'commands.attach-note-to-chat': 'Pievienot sarunai',
  'commands.attach-chat-to-current-note': 'Pievienot sarunu piezīmei',
  'commands.copy-note-wikilink': 'Kopēt vikisaiti',
  'commands.review-scripts': 'Pārskatīt skriptus, kas gaida apstiprinājumu',
  'commands.script': 'Skripts: {name}',
  'settings.nodes.title': 'Mezgli',
  'settings.nodes.description':
    'Datori, kuros aģents var strādāt jūsu labā: atveriet mezglu, izvēlieties projektu, vērojiet un atbildiet šeit. To atslēgas un vēsture paliek šajā ierīcē.',
  'settings.nodes.check': 'Pārbaudīt šīs ierīces savienojumu ar mezglu',
  'settings.nodes.open': 'Atvērt sesiju',
  'settings.nodes.openTip': 'Izvēlēties sesiju vai pārvaldīt projektus un darbvietas',
  'settings.nodes.more': 'Savienošana pārī, atkļūdotāja piekļuve, noņemšana',
  'settings.nodes.pairTitle': 'Savienot pārī mezglu citā datorā',
  'settings.nodes.pairDesc':
    'Attāls dators vai serveris, izmantojot tā uzaicinājumu. Ierīci, kurai piekļuve atsaukta, tāpat var savienot pārī no jauna.',
  'settings.nodes.pair': 'Savienot pārī',
  'settings.nodes.pairTip':
    'Skenēt vai ielīmēt uzaicinājumu; savienot pārī atkārtoti vai pārbaudīt mainītu mezgla atslēgu',
  'settings.nodes.addTitle': 'Pievienot mezglu šajā datorā',
  'settings.nodes.addDesc': 'Šeit darbojošos mezglu, izmantojot tā izsniegto marķieri.',
  'settings.nodes.add': 'Pievienot',
  'settings.nodes.addTip': 'Piešķirt mezglam nosaukumu un ielīmēt tā marķieri',
  'settings.nodes.traceTitle': 'Piezīmes par ierakstītām izpildēm',
  'settings.nodes.traceDesc':
    'Mape piezīmei par atkļūdotāja ierakstītu jūsu vai aģenta izpildi: krātuves mape vai datorā jebkura mape ar pilnu ceļu. Pati izpilde paliek mezglā.',
  'settings.nodes.traceExample': 'piem., Trace',
  'settings.nodes.traceFolder': 'Mape piezīmēm par ierakstītām izpildēm',
  'settings.nodes.chooseFolderTip': 'Izvēlēties mapi šajā datorā, krātuvē vai ārpus tās',
  'settings.nodes.chooseFolder': 'Izvēlēties mapi piezīmēm par ierakstītām izpildēm',
  'settings.nodes.name': 'Nosaukums',
  'settings.nodes.nameDesc': 'Šī mezgla nosaukums šajā ierīcē.',
  'settings.nodes.localPlaceholder': 'Lokālais mezgls',
  'settings.nodes.label': 'Mezgla nosaukums',
  'settings.nodes.address': 'Adrese',
  'settings.nodes.addressDesc': 'Tikai šī datora adrese; citu datoru savieno pārī.',
  'settings.nodes.url': 'Mezgla URL',
  'settings.nodes.token': 'Marķieris',
  'settings.nodes.tokenDesc':
    'Marķieris, ko izvada abele-node token create. Glabājas tikai šīs ierīces atslēgu saišķī.',
  'settings.nodes.pasteToken': 'Ielīmēt marķieri',
  'settings.nodes.installationToken': 'Mezgla instalācijas marķieris',
  'settings.nodes.cancel': 'Atcelt',
  'settings.nodes.cancelTip': 'Aizvērt, neko nepievienojot',
  'settings.nodes.authenticateTip':
    'Autentificēties un piesaistīt lokālā mezgla identitāti šai ierīcei',
  'settings.nodes.untitledChat': 'Nenosaukta saruna',
  'settings.nodes.unavailable': 'Mezgls nav pieejams',
  'settings.nodes.added': 'Savienots. Atveriet sesiju šeit vai jaunās sarunas izvēlnē.',
  'settings.nodes.connected': 'Savienots',
  'settings.nodes.connecting': 'Savienojas…',
  'settings.nodes.disconnected': 'Nav savienots',
  'settings.nodes.repair': 'Savienošana pārī / atkārtota savienošana',
  'settings.nodes.remove': 'Noņemt',
  'settings.nodes.removed':
    'Savienojums noņemts no šīs ierīces. Mezgla vēsture un dēmona akreditācijas dati nav mainīti.',
  'commands.insert-columns-two': 'Ievietot divas vienādas kolonnas',
  'commands.insert-columns-three': 'Ievietot trīs vienādas kolonnas',
  'commands.insert-columns-aside': 'Ievietot tekstu ar sānu sleju',
  'ribbon.agentsStatus': 'Aģenti · Jāpievērš uzmanība: {attention}. Strādā: {running}',
  'ribbon.agentsStatusIncomplete':
    'Aģenti · Jāpievērš uzmanība: {attention}. Strādā: {running} · Dažas sarunas neizdevās pārbaudīt',
  'settings.AiSettings.general.c910d474': 'Vispārīgi',
  'settings.AiSettings.models.d17d2d78': 'Modeļi',
  'settings.AiSettings.agents.279b44d2': 'Aģenti',
  'settings.AiSettings.prompts.5f2e66e6': 'Uzvednes',
  'settings.AttachmentRulesSettings.attachment_folders.4ec7937c': 'Pielikumu mapes',
  'settings.AttachmentRulesSettings.files_pasted_or_dropped_into.8c0c906d':
    'Faili, kas ielīmēti vai ievilkti piezīmē no kādas no šīm mapēm, nonāk noteikumā norādītajā mapē. Spēkā ir visdziļākās mapes noteikums.',
  'settings.imageImport.title': 'Saspiest ielīmētos attēlus',
  'settings.imageImport.description':
    'Saglabājot ārējos attēlus kā pielikumus, saspiež tos un patur tikai mazāko versiju.',
  'settings.imageImport.largestSide': 'Garākā mala',
  'settings.imageImport.pixels': '{value} px',
  'settings.imageImport.keepSize': 'Saglabāt izmēru',
  'settings.AttachmentRulesSettings.add_a_rule.bed79361': 'Pievienot noteikumu',
  'settings.AttachmentRulesSettings.notes_in.af0c6387': 'Piezīmes mapē',
  'settings.AttachmentRulesSettings.notes_folder.b8c1e974': 'Piezīmju mape',
  'settings.AttachmentRulesSettings.folder.74ccd433': 'Mape',
  'settings.AttachmentRulesSettings.remove_this_rule.00612239': 'Noņemt šo noteikumu',
  'settings.AttachmentRulesSettings.attachments_go_to.7b114ade': 'Pielikumus glabāt',
  'settings.AttachmentRulesSettings.attachment_folder.fce49098': 'Pielikumu mape',
  'settings.AttachmentRulesSettings.subfolder_name.f381c5ab': 'Apakšmapes nosaukums',
  'settings.AttachmentRulesSettings.no_rules_attachments_follow_obsidian.e2ae55a7':
    'Noteikumu nav: pielikumi tiek glabāti pēc Obsidian iestatījuma.',
  'settings.AttachmentRulesSettings.add_a_folder_rule.879a8360': 'Pievienot mapes noteikumu',
  'settings.AttachmentRulesSettings.same_folder_as_the_note.32781177':
    'Tajā pašā mapē, kur piezīme',
  'settings.AttachmentRulesSettings.in_the_folder_specified_below.952cbb55':
    'Tālāk norādītajā mapē',
  'settings.AttachmentRulesSettings.in_subfolder_under_the_note.86da3483':
    'Apakšmapē piezīmes mapē',
  'settings.AttachmentRulesSettings.whole_vault.cb44fe25': 'Visa krātuve',
  'settings.CalendarsSettings.calendars.e0b2b00c': 'Kalendāri',
  'settings.CalendarsSettings.events_from_google_icloud_outlook.9b493b4b':
    'Notikumi no Google, iCloud, Outlook vai jebkura CalDAV servera, kas tiek rādīti blakus uzdevumiem: sānjoslas kalendārā, laika skalā un dienas piezīmē. Tikai lasīšanai — kalendārā nekad nekas netiek ierakstīts, un piezīme tiek izveidota tikai tad, ja to pieprasāt no notikuma.',
  'settings.CalendarsSettings.read_every_minutes.f4ca625e': 'Nolasīt ik pēc (minūtēs)',
  'settings.CalendarsSettings.when_obsidian_starts_then_this.44513cbf':
    'Startējot Obsidian un pēc tam ar šādu intervālu, kamēr tas ir atvērts. Vismaz {value0}; pats Google saiti atjaunina tikai ik pēc dažām stundām.',
  'settings.CalendarsSettings.read_now.20d8b246': 'Nolasīt tagad',
  'settings.CalendarsSettings.read_every_calendar_that_is.7c3924c9':
    'Tūlīt vēlreiz nolasīt visus rādītos kalendārus',
  'settings.CalendarsSettings.no_calendar_is_shown_yet.ab997e6f':
    'Vēl netiek rādīts neviens kalendārs',
  'settings.CalendarsSettings.your_calendars.80ca6c5e': 'Jūsu kalendāri',
  'settings.CalendarsSettings.not_read.e4f441c4': 'Nav nolasīts: ',
  'settings.CalendarsSettings.change_this_calendar.a6ced910': 'Mainīt šo kalendāru',
  'settings.CalendarsSettings.add_another_calendar.744b9f9c': 'Pievienot citu kalendāru',
  'settings.CalendarsSettings.no_calendars_yet.0097b3fe': 'Vēl nav neviena kalendāra',
  'settings.CalendarsSettings.a_secret_link_from_google.21e49135':
    'Slepena saite no Google, iCloud vai Outlook vai arī CalDAV konts.',
  'settings.CalendarsSettings.add_calendar.9067e0e8': 'Pievienot kalendāru',
  'settings.CalendarsSettings.add_a_calendar_to_show.6973ff63':
    'Pievienot kalendāru, ko rādīt blakus uzdevumiem',
  'settings.CalendarsSettings.name.dcd1d522': 'Nosaukums',
  'settings.CalendarsSettings.shown_beside_each_of_its.c8dbf6ee':
    'Rāda blakus katram šī kalendāra notikumam.',
  'settings.CalendarsSettings.e_g_work.7f2ce0de': 'piem. {literal0}',
  'settings.CalendarsSettings.colour.3a9dfa58': 'Krāsa',
  'settings.CalendarsSettings.its_events_are_marked_with.16eafb54':
    'Ar to tiek iezīmēti šī kalendāra notikumi.',
  'settings.CalendarsSettings.connected_by.9952ce52': 'Savienojuma veids',
  'settings.CalendarsSettings.a_secret_link_to_the.9b051a7d':
    'Slepena saite uz kalendāru vai CalDAV konts ar tā lietotājvārdu un paroli.',
  'settings.CalendarsSettings.link.a6a32dbc': 'Saite',
  'settings.CalendarsSettings.forget_the_link.45aee758': 'Aizmirst saiti',
  'settings.CalendarsSettings.server.aef7de28': 'Serveris',
  'settings.CalendarsSettings.the_caldav_address_https_caldav.b4d38d72':
    'CalDAV adrese: {literal0} — iCloud, {literal1} — Fastmail; Nextcloud gadījumā jūsu Nextcloud adrese.',
  'settings.CalendarsSettings.username.e3b89e9d': 'Lietotājvārds',
  'settings.CalendarsSettings.for_icloud_the_email_of.c5355f7f':
    'iCloud gadījumā Apple konta e-pasta adrese.',
  'settings.CalendarsSettings.password.e7cf3ef4': 'Parole',
  'settings.CalendarsSettings.app_specific_password.ffcc8f77': 'Lietotnes parole',
  'settings.CalendarsSettings.forget_the_password.9d745dd0': 'Aizmirst paroli',
  'settings.CalendarsSettings.calendar.d5d0a30b': 'Kalendārs',
  'settings.CalendarsSettings.one_calendar_of_the_account.562ef915':
    'Viens konta kalendārs vai visi. “Atrast kalendārus” pajautā serverim, kādi kalendāri ir.',
  'settings.CalendarsSettings.find_calendars.d59c2286': 'Atrast kalendārus',
  'settings.CalendarsSettings.set_the_server_the_username.111eaa0a':
    'Vispirms iestatiet serveri, lietotājvārdu un paroli',
  'settings.CalendarsSettings.ask_the_server_which_calendars.f73e27cb':
    'Jautāt serverim, kuri kalendāri ir šim kontam',
  'settings.CalendarsSettings.delete.e2d0a549': 'Dzēst',
  'settings.CalendarsSettings.delete_this_calendar_from_the.f4c43787':
    'Dzēst šo kalendāru no iestatījumiem un tā atslēgu no atslēgu saišķa',
  'settings.CalendarsSettings.done.11a6767d': 'Gatavs',
  'settings.CalendarsSettings.close_this_window_changes_are.91342d87':
    'Aizvērt šo logu; izmaiņas tiek saglabātas uzreiz',
  'settings.CalendarsSettings.delete_the_calendar.e601c301': 'Dzēst kalendāru',
  'settings.CalendarsSettings.delete_value_its_events_leave.e651a9e0':
    'Vai dzēst {value0}? Tā notikumi pazudīs no sarakstiem, un no atslēgu saišķa tiks noņemts: {value1}. Pats kalendārs netiks mainīts.',
  'settings.CalendarsSettings.google_the_calendar_s_settings.065b586e':
    'Google: kalendāra iestatījumi, “Secret address in iCal format”. iCloud: kopīgojiet kalendāru kā publisku un nokopējiet tā saiti. Outlook: publicējiet kalendāru un nokopējiet ICS saiti. Glabājas atslēgu saišķī — ikviens, kam ir saite, var lasīt kalendāru.',
  'settings.CalendarsSettings.for_icloud_an_app_specific.7d624f48':
    'iCloud gadījumā — lietotnes parole, kas izveidota vietnē account.apple.com, nevis konta parole. Glabājas atslēgu saišķī, nekad iestatījumu failā.',
  'settings.CalendarsSettings.secret_link_ics.a3f8db65': 'Slepenā saite (ICS)',
  'settings.CalendarsSettings.caldav_account.bb860701': 'CalDAV konts',
  'settings.CalendarsSettings.the_value_could_not_be.3daaa765':
    'Neizdevās saglabāt atslēgu saišķī ({value0}): {value1}',
  'settings.CalendarsSettings.asking_the_server.fb689559': 'Jautā serverim…',

  'settings.CalendarsSettings.the_account_has_no_calendar.a059bc95':
    'Kontā nav neviena kalendāra ar notikumiem.',
  'settings.CalendarsSettings.all_calendars_of_the_account.3b138d44': 'Visi konta kalendāri',
  'settings.CalendarsSettings.just_now.7ddb44d8': 'tikko',
  'settings.CalendarsSettings.value_min_ago.c85acd7d': 'pirms {value0} min',
  'settings.CalendarsSettings.not_shown.a08f0f94': 'Netiek rādīts',
  'settings.CalendarsSettings.reading.874bfa5b': 'Lasa…',
  'settings.CalendarsSettings.no_password_yet.11f1e05e': 'Paroles vēl nav',
  'settings.CalendarsSettings.no_link_yet.60e5be61': 'Vēl nav saites',
  'settings.CalendarsSettings.could_not_be_read.51a02791': 'Neizdevās nolasīt',
  'settings.CalendarsSettings.not_read_yet.fbe841ea': 'Vēl nav nolasīts',
  'settings.CalendarsSettings.reading_the_calendars.b8ec37a1': 'Nolasa kalendārus…',
  'settings.CalendarsSettings.value_of_the_calendars_could.c86147d0':
    'Neizdevās nolasīt kalendārus: {value0}. Iemesli norādīti zemāk.',
  'settings.CalendarsSettings.read_every_calendar_again_now.d8b13597':
    'Nolasīt visus kalendārus vēlreiz tūlīt, negaidot nākamo intervālu.',
  'settings.FinanceSettings.transactions.3e5136fd': 'Darījumi',
  'settings.FinanceSettings.transaction_path_template.39b564b9': 'Darījuma ceļa veidne',
  'settings.FinanceSettings.template_for_new_transaction_file.0e3740ec':
    'Jaunu darījumu failu ceļu veidne. Atstājiet tukšu, lai saglabātu esošos ceļus; jaunie darījumi tad izmanto savus nosaukumus krātuves saknē. Mainīgie: {literal0}, {literalDate}, {literal1}, {literal2}, {literal3}, {literal4}.',
  'settings.FinanceSettings.e_g_finance_transactions_date.1fe69c45': 'piem. {literal1}',
  'settings.FinanceSettings.transaction_template_note.010eab6c': 'Darījuma veidnes piezīme',
  'settings.FinanceSettings.path_to_a_template_note.397b813a':
    'Ceļš uz veidnes piezīmi, ko izmanto, veidojot jaunus darījumus.',
  'settings.FinanceSettings.path_to_template_note.18b70a08': 'Ceļš uz veidnes piezīmi',
  'settings.FinanceSettings.default_currency.67e65877': 'Noklusējuma valūta',
  'settings.FinanceSettings.default_currency_code_for_new.7d536f52':
    'Noklusējuma valūtas kods jauniem darījumiem.',
  'settings.FinanceSettings.e_g_eur.00afdaf5': 'piem. {literal0}',
  'settings.FinanceSettings.pinned_currencies.b882d6bc': 'Piespraustas valūtas',
  'settings.FinanceSettings.comma_separated_currencies_to_show.c63a2698':
    'Ar komatu atdalītas valūtas, kuru atlikumu kopsavilkumi redzami sānjoslā. Secība tiek saglabāta.',
  'settings.FinanceSettings.e_g_eur_usd_gbp.768ebc64': 'piem. {literal0}',
  'settings.FinanceSettings.exchange_rates.a1875e41': 'Valūtas kursi',
  'settings.FinanceSettings.fetch_today_s_rates.c175748e': 'Iegūt šodienas kursus',
  'settings.FinanceSettings.once_a_day_from_a.73d47942':
    'Valūtu kursi reizi dienā tiek iegūti no publiskas tabulas bez atslēgas. Krātuves dati netiek sūtīti. Kursus izmanto dažādu valūtu summēšanai un kontu kārtošanai pēc atlikuma.',
  'settings.FinanceSettings.show_sums_in.86b3b3d2': 'Rādīt summas',
  'settings.FinanceSettings.the_currency_a_sum_of.42c9988d':
    'Valūta, kurā tiek parādīta vairāku valūtu summa.',
  'settings.FinanceSettings.rates.54dd2169': 'Valūtu kursi',
  'settings.FinanceSettings.fetch_today_s_rates_now.68e35189': 'Iegūt šodienas valūtu kursus tagad',
  'settings.FinanceSettings.firefly_iii_migration.59031cf7': 'Firefly III migrācija',
  'settings.FinanceSettings.firefly_iii_url.3050cc31': 'Firefly III URL',
  'settings.FinanceSettings.base_url_of_your_firefly.f8d2bb5a':
    'Jūsu Firefly III instances pamata URL.',
  'settings.FinanceSettings.e_g_https_firefly_example.6999e343': 'piem. {literal1}',
  'settings.FinanceSettings.firefly_iii_token.45c3acb2': 'Firefly III marķieris',
  'settings.FinanceSettings.personal_access_token_for_firefly.7deff96a':
    'Firefly III API personiskās piekļuves marķieris (Personal Access Token). Glabājas atslēgu saišķī, nekad iestatījumu failā.',
  'settings.FinanceSettings.enter_your_firefly_iii_token.c1c8a788':
    'Ievadiet savu Firefly III marķieri',
  'settings.FinanceSettings.forget_the_token.961a44b9': 'Noņemt marķieri',
  'settings.FinanceSettings.accounts_folder.8f9b5bf3': 'Kontu mape',
  'settings.FinanceSettings.folder_for_account_notes_created.dab1fa98':
    'Mape kontu piezīmēm, kas izveidotas migrācijas laikā.',
  'settings.FinanceSettings.enter_accounts_folder_path.93935780': 'Ievadīt kontu mapes ceļu',
  'settings.FinanceSettings.categories_folder.60253c7c': 'Kategoriju mape',
  'settings.FinanceSettings.folder_for_category_notes_created.9f0764fe':
    'Mape kategoriju piezīmēm, kas izveidotas migrācijas laikā.',
  'settings.FinanceSettings.enter_categories_folder_path.306fac3f': 'Ievadīt kategoriju mapes ceļu',
  'settings.FinanceSettings.fetching_today_s_rates.1182bcb9': 'Iegūst šodienas valūtu kursus…',
  'settings.FinanceSettings.could_not_fetch_value.ae250f78': 'Neizdevās iegūt: {value0}',
  'settings.FinanceSettings.not_fetched_yet.21ca804f': 'Vēl nav iegūti.',
  'settings.FinanceSettings.could_not_update_since_value.9af0a0fc':
    'Nav izdevies atjaunināt kopš {value0}{value1}',
  'settings.FinanceSettings.from_value_value.11c05045': 'No {value0}, {value1}',
  'settings.FinanceSettings.no_rate_for_value_left.b8718978':
    'Valūtai {value0} nav kursa. To neiekļauj summās.',
  'settings.GithubAccessReport.token.d2089be6': 'Marķieris',
  'settings.GithubAccessReport.sent.c16bc82b': 'Nosūtīts',
  'settings.GithubAccessReport.not_sent.cd5f943d': 'Nav nosūtīts',
  'settings.GithubAccessReport.refused.66b87354': 'Noraidīts',
  'settings.GithubAccessReport.skipped.12698ce1': 'Izlaists',
  'settings.GithubAccessReport.a_fine_grained_personal_access.04646cce':
    'detalizēts (fine-grained) personiskās piekļuves marķieris',
  'settings.GithubAccessReport.a_classic_personal_access_token.a9fcbcbc':
    'klasisks personiskās piekļuves marķieris',
  'settings.GithubAccessReport.an_oauth_token.4e87c03e': 'OAuth marķieris',
  'settings.GithubAccessReport.a_github_app_s_token.911c13a3': 'GitHub lietotnes marķieris',
  'settings.GithubAccessReport.a_token_of_a_kind.7af25278': 'marķieris, kura veidu GitHub nenorāda',
  'settings.GithubAccessReport.sent_with_every_request_value.a8affe59':
    'Tiek sūtīts ar katru pieprasījumu: {value0}, {value1} rakstzīmes.',
  'settings.GithubAccessReport.no_token_was_sent_with.8d5461bf':
    'Ar šiem pieprasījumiem netika nosūtīts neviens marķieris.',
  'settings.GithubAccessReport.token_is_set_for_value.2c01fdf9': 'Marķieris ir iestatīts: {value0}',
  'settings.GithubAccessReport.repository_value_value_on_value.b4b9db3e':
    'Repozitorijs: {value0}/{value1} vietnē {value2}',
  'settings.GithubAccessReport.belongs_to_value.d316930d': 'Pieder {value0}.',
  'settings.GithubAccessReport.expires_value.f820bc15': 'Derīgs līdz {value0}.',
  'settings.GithubAccessReport.scopes_value.1d42883b': 'Tvērumi: {value0}.',
  'settings.GithubAccessReport.api_value.011cfaea': 'API: {value0}',
  'settings.GithubAccessReport.needs_value.9e07998c': 'Nepieciešams: {value0}',
  'settings.GithubAccessReport.github_said_value.cc7a0df5': 'GitHub atbilde: "{value0}"',
  'settings.GithubConnectionEditor.add_github_connection.a8b1ed9f': 'Pievienot GitHub savienojumu',
  'settings.GithubConnectionEditor.edit_github_connection.ca1cc639': 'Rediģēt GitHub savienojumu',
  'settings.GithubConnectionEditor.account.7e1b0d56': 'Konts',
  'settings.GithubConnectionEditor.name.dcd1d522': 'Nosaukums',
  'settings.GithubConnectionEditor.a_name_for_this_connection.1c5554f0':
    'Šī savienojuma nosaukums; nav saistīts ar kontu, kas noteikts pēc marķiera.',
  'settings.GithubConnectionEditor.connection_name.686d4d5d': 'Savienojuma nosaukums',
  'settings.GithubConnectionEditor.server.aef7de28': 'Serveris',
  'settings.GithubConnectionEditor.empty_is_github_com_for.0f201123':
    'Tukšs nozīmē github.com. GitHub Enterprise norādiet pilnu adresi, arī portu, ja tāds ir.',
  'settings.GithubConnectionEditor.github_com.3aeb0024': 'github.com',
  'settings.GithubConnectionEditor.token.d2089be6': 'Marķieris',
  'settings.GithubConnectionEditor.github_pat.94238580': 'github_pat_...',
  'settings.GithubConnectionEditor.forget_the_token.961a44b9': 'Noņemt marķieri',
  'settings.GithubConnectionEditor.default_for_this_server.c7a4b365': 'Noklusējums šim serverim',
  'settings.GithubConnectionEditor.used_when_no_repository_owner.4af29859':
    'Izmanto, ja repozitorija īpašnieka noteikums neizvēlas citu savienojumu.',
  'settings.GithubConnectionEditor.repository_owners.89c91e93': 'Repozitoriju īpašnieki',
  'settings.GithubConnectionEditor.one_per_line_sample_org.335517a9':
    'Pa vienam rindā: sample-org, sample-org/*, sample-* vai sample-org/project. Priekšroka ir konkrētākajam noteikumam.',
  'settings.GithubConnectionEditor.sample_org_nsample_org_project.9045ecd8':
    'sample-org\\nsample-org/project',
  'settings.GithubConnectionEditor.check_access.abb9a172': 'Pārbaudīt piekļuvi',
  'settings.GithubConnectionEditor.checks_only_this_connection_leave.71a745a0':
    'Pārbauda tikai šo savienojumu. Atstājiet repozitoriju tukšu, lai noteiktu kontu.',
  'settings.GithubConnectionEditor.owner_repo_or_a_github.b6c51009': 'owner/repo vai GitHub saite',
  'settings.GithubConnectionEditor.send_read_requests_with_this.e6f0e799':
    'Nosūtīt lasīšanas pieprasījumus ar šī melnraksta marķieri, to nesaglabājot',
  'settings.GithubConnectionEditor.another_connection_uses_the_same.db8b1327':
    'Cits savienojums šajā serverī izmanto to pašu kontu. Tik un tā varat saglabāt.',
  'settings.GithubConnectionEditor.cancel.19766ed6': 'Atcelt',
  'settings.GithubConnectionEditor.discard_this_draft_without_changing.e8faacff':
    'Atmest šo melnrakstu, nemainot iestatījumus un atslēgu saišķi',
  'settings.GithubConnectionEditor.save.1509f561': 'Saglabāt',
  'settings.GithubConnectionEditor.store_this_connection_and_its.1cf41364':
    'Saglabāt šo savienojumu un tā marķieri, pēc tam aizvērt redaktoru',
  'settings.GithubConnectionEditor.the_token_will_be_forgotten.370b78f6':
    'Saglabājot marķieris tiks izdzēsts.',
  'settings.GithubConnectionEditor.a_token_is_stored_on.cf14633e':
    'Šajā ierīcē ir saglabāts marķieris. Ievadiet jaunu vai atstājiet tukšu, lai paturētu esošo. Izmaiņas stājas spēkā tikai pēc pogas Saglabāt.',
  'settings.GithubConnectionEditor.synced_keys_are_locked_unlock.aeb37d60':
    'Sinhronizētās atslēgas ir bloķētas; atbloķējiet tās, lai izmantotu marķieri, vai ievadiet jaunu.',
  'settings.GithubConnectionEditor.no_token_on_this_device.6ad3dfbf':
    'Šajā ierīcē marķiera nav. Tas nonāks atslēgu saišķī tikai tad, kad saglabāsiet.',
  'settings.GithubConnectionEditor.give_owner_repo_or_a.5007d209':
    'Norādiet owner/repo vai repozitorija saiti.',
  'settings.GithubConnectionEditor.this_repository_is_on_another.3dfb442d':
    'Šis repozitorijs ir citā serverī. Izvēlieties tā savienojumu.',
  'settings.GithubConnectionEditor.this_repository_is_on_a.2f633da4':
    'Šim repozitorijam ir cita servera adrese, shēma vai ports. Izmantojiet šī savienojuma serveri.',
  'settings.GithubConnectionEditor.asking_github.5becc057': 'Jautā GitHub…',
  'settings.GithubConnectionEditor.the_access_check_failed.90fa9dca':
    'Piekļuves pārbaude neizdevās.',
  'settings.GithubSettings.open_github_issues_pull_requests.ad94cf5c':
    'Atveriet cilnēs GitHub, Forgejo un Gitea repozitorijus, problēmas, izmaiņu pieprasījumus, komitus un failus, bet paziņojumus — sānjoslā. Pieejamās darbības ir atkarīgas no pakalpojuma.',
  'settings.GithubSettings.open_github_links_in_obsidian.815b1959': 'Atvērt Git saites Obsidian',
  'settings.GithubSettings.a_click_on_a_supported.f005fa1f':
    'Atbalstīta repozitorija saite atveras cilnē. Citas saites un saites, uz kurām noklikšķina ar nospiestu Alt, atveras pārlūkā.',
  'settings.GithubSettings.default_repository.525a8366': 'Noklusējuma repozitorijs',
  'settings.GithubSettings.where_the_command_open_github.750aa580':
    'Kur komanda Open GitHub link or item meklē objektu, ja nav repozitorija cilnes konteksta. Norādiet owner/repo vai saiti; ja nosaukums nav viennozīmīgs, izvēlieties savienojumu.',
  'settings.GithubSettings.owner_repo.65e817ee': 'owner/repo',
  'settings.GithubSettings.pinned_repositories.03dccfeb': 'Piespraustie repozitoriji',
  'settings.GithubSettings.first_in_open_github_repository.067f8a9c':
    'Pirmie sarakstā Open GitHub repository…; tiek pārsūtīti kopā ar iestatījumiem. Piespraudiet repozitoriju šajā izvēlnē (Alt+Enter) vai repozitorija cilnes izvēlnē.',
  'settings.GithubSettings.nothing_pinned_yet.0b27e4d1': 'Vēl nekas nav piesprausts.',
  'settings.GithubSettings.unpin_this_repository.91038877': 'Atspraust šo repozitoriju',
  'settings.GithubSettings.connections.dc273117': 'Savienojumi',
  'settings.GithubSettings.a_fine_grained_personal_access.d3f9cea9':
    'Katram savienojumam ir savs pakalpojums, serveris un konts; katram serverim izvēlieties vienu noklusējuma savienojumu. Pārlūkošanai izmantojiet marķieri ar repozitorija lasīšanas piekļuvi. GitHub paziņojumiem vajadzīgs klasiskais marķieris ar notifications tvērumu.',
  'settings.GithubSettings.no_connections_public_github_com.534d40f4':
    'Nav savienojumu. Publiskie github.com repozitoriji tiek lasīti anonīmi.',
  'settings.GithubSettings.default.2a7e0b7b': ' · Noklusējums',
  'settings.GithubSettings.check.9d60841e': 'Pārbaudīt',
  'settings.GithubSettings.check_this_connection_s_account.64de4945':
    'Pārbaudīt šī savienojuma kontu un piekļuvi repozitorijiem',
  'settings.GithubSettings.edit.464c4ffd': 'Rediģēt',
  'settings.GithubSettings.edit_this_connection_s_name.de8cb86e':
    'Rediģēt šī savienojuma nosaukumu, serveri, marķieri un īpašnieku noteikumus',
  'settings.GithubSettings.delete.e2d0a549': 'Dzēst',
  'settings.GithubSettings.remove_this_connection_after_confirmation.f3a7dd7f':
    'Noņemt šo savienojumu (vispirms jautās apstiprinājumu)',
  'settings.GithubSettings.public_github_com_anonymous.c18bb859': 'Publiskais github.com (anonīmi)',
  'settings.GithubSettings.value_of_value_requests_remaining.037c7ebe':
    'Atlikuši pieprasījumi: {value0} no {value1}{value2}',
  'settings.GithubSettings.quota_not_observed_yet_normally.b802706a':
    'Limits vēl nav zināms; parasti 60 pieprasījumi stundā šai ierīcei.',
  'settings.GithubSettings.add_connection.685f88ae': 'Pievienot savienojumu',
  'settings.GithubSettings.create_a_connection_with_its.a4245461':
    'Izveidot savienojumu ar savu marķieri atslēgu saišķī',
  'settings.GithubSettings.notifications.78801183': 'Paziņojumi',
  'settings.GithubSettings.a_fine_grained_personal_access.259d3619':
    'Detalizēts (fine-grained) personiskās piekļuves marķieris var lasīt repozitorija saturu, taču paziņojumus GitHub izsniedz tikai klasiskajam marķierim ar notifications tvērumu. Iestatiet zemāk paziņojumu marķieri vienotajai iesūtnei. Tas paliek piesaistīts serverim, kuram tika iestatīts.',
  'settings.GithubSettings.notifications_token.e314ce9b': 'Paziņojumu marķieris',
  'settings.GithubSettings.optional_a_classic_personal_access.0e7b2561':
    'Neobligāts. Klasiskais personiskās piekļuves marķieris ar notifications tvērumu, ko izmanto tikai paziņojumu panelis: ar detalizētu marķieri GitHub paziņojumus lasīt neļauj. Ja tukšs, panelis izmanto noklusējuma savienojumu. Glabājas atslēgu saišķī.',
  'settings.GithubSettings.ghp.ff475c83': 'ghp_...',
  'settings.GithubSettings.forget_the_notifications_token.5f48625d': 'Noņemt paziņojumu marķieri',
  'settings.GithubSettings.pages.9046da16': 'Lapas',
  'settings.GithubSettings.how_a_github_tab_lays.f030133b':
    'Kā GitHub cilnē tiek izkārtots saturs.',
  'settings.GithubSettings.page_width.217fbef1': 'Lapas platums',
  'settings.GithubSettings.how_wide_the_text_of.8d0e20a7':
    'Cik plats ir cilnes teksts: sarunas, komitu ziņojumi, formatēts Markdown un mapju lapas. Salīdzinājumi un kods vienmēr aizņem visu cilni.',
  'settings.GithubSettings.width_in_pixels.b3f8f713': 'Platums pikseļos',
  'settings.GithubSettings.from_value_to_value_a.87f8c5fb':
    'No {value0} līdz {value1}. Šaurāka cilne izmanto visu savu platumu.',
  'settings.GithubSettings.markdown_files_open_as.5541a0b8': 'Markdown failus atvērt kā',
  'settings.GithubSettings.preview_rendered_and_a_link.7f27338b':
    'Priekšskatījums: formatēts teksts; saite uz faila rindām iezīmē rindkopas, sarakstus vai koda blokus, kuros tās atrodas. Kods: fails, kā tas uzrakstīts, rindu pa rindai. Slēdzis virs faila to maina tikai šai cilnei.',
  'settings.GithubSettings.people.7db20897': 'Cilvēki',
  'settings.GithubSettings.who_wrote_an_issue_a.deb19dbb':
    'Kas rakstījis problēmu, komentāru, recenziju vai komitu, kopā ar attēlu. Vārdus un attēlus GitHub prasa vienreiz un nedēļu glabā šajā ierīcē.',
  'settings.GithubSettings.show_people_by.989a820c': 'Rādīt cilvēkus pēc',
  'settings.GithubSettings.their_name_as_their_profile.2452b5a6':
    'Vārds, kāds norādīts profilā, vai lietotājvārds. Otrs redzams paskaidrē, un klikšķis vai pieskāriens personai tos turpat apmaina. Ja profilā vārda nav, vienmēr tiek rādīts lietotājvārds.',
  'settings.GithubSettings.kept_names_and_pictures.586c5b5f': 'Saglabātie vārdi un attēli',
  'settings.GithubSettings.clear.83b12c22': 'Notīrīt',
  'settings.GithubSettings.forget_every_kept_name_and.ddf1b164':
    'Dzēst visus saglabātos vārdus un attēlus; tie tiks pieprasīti no jauna, kad cilvēki tiks rādīti',
  'settings.GithubSettings.nothing_is_kept_yet.7287d9c8': 'Nekas vēl nav saglabāts',
  'settings.GithubSettings.code_search.ca5e7167': 'Koda meklēšana',
  'settings.GithubSettings.search_the_code_of_the.1ce06300':
    'Meklējiet cilnē redzamās versijas kodu un atveriet definīcijas turpat cilnē. Šīs versijas repozitorijs sesijā tiek lejupielādēts vienu reizi, un meklēšana notiek šeit.',
  'settings.GithubSettings.largest_repository_to_download_mb.c4edc368':
    'Lielākais lejupielādējamais repozitorijs (MB)',
  'settings.GithubSettings.its_files_at_that_version.5d039cfc':
    'Failu kopējais izmērs šajā versijā. Lielākiem GitHub repozitorijiem izmanto servera koda meklēšanu noklusējuma zarā; tai vajadzīgs marķieris. Forgejo un Gitea tā vietā ziņo par arhīva ierobežojumu.',
  'settings.GithubSettings.delete_github_connection.e4dfa050': 'Dzēst Git savienojumu',
  'settings.GithubSettings.delete_connection.e960651b': 'Dzēst savienojumu',
  'settings.GithubSettings.delete_value_its_local_token.b78722f1':
    'Vai dzēst {value0}? Tā marķieris šajā ierīcē tiks izdzēsts; citi savienojumi paliks.',
  'settings.GithubSettings.remove_the_notifications_token_from.5b3f8312':
    'Vai noņemt paziņojumu marķieri no atslēgu saišķa? Paziņojumu panelis atkal izmantos galveno marķieri.',
  'settings.GithubSettings.token_available_on_this_device.8141399a':
    'Marķieris ir pieejams šajā ierīcē',
  'settings.GithubSettings.synced_keys_locked.1673153c': 'Sinhronizētās atslēgas ir bloķētas',
  'settings.GithubSettings.no_token_on_this_device.a87b4f4f': 'Šajā ierīcē nav marķiera',
  'settings.GithubSettings.this_connection_changed_elsewhere_close.7283b1d4':
    'Šis savienojums ir mainīts citur. Aizveriet šo melnrakstu un rediģējiet pašreizējos iestatījumus.',
  'settings.GithubSettings.could_not_save_the_token.8edbb7d6':
    'Neizdevās saglabāt marķieri atslēgu saišķī. Nekas netika mainīts; mēģiniet vēlreiz.',
  'settings.GithubSettings.readable_line_width_like_notes.526184e3':
    'Lasāms rindas platums, kā piezīmēs',
  'settings.GithubSettings.full_width.d34008d2': 'Pilns platums',
  'settings.GithubSettings.preview.324b134f': 'Priekšskatījums',
  'settings.GithubSettings.code.340f4630': 'Kods',
  'settings.GithubSettings.name.dcd1d522': 'Nosaukums',
  'settings.GithubSettings.login.9d6322c1': 'Lietotājvārds',
  'settings.GithubSettings.value_value_kept_on_this.ceefdd92': {
    zero: 'Šajā ierīcē saglabāto personu skaits: {count}. Notīriet sarakstu, lai vārdus un attēlus iegūtu no jauna, piemēram, ja kāds tos ir mainījis.',
    one: 'Šajā ierīcē saglabāta {count} persona. Notīriet sarakstu, lai vārdus un attēlus iegūtu no jauna, piemēram, ja kāds tos ir mainījis.',
    other:
      'Šajā ierīcē saglabātas {count} personas. Notīriet sarakstu, lai vārdus un attēlus iegūtu no jauna, piemēram, ja kāds tos ir mainījis.',
  },
  'settings.GithubSettings.none_kept_on_this_device.bfb58c42':
    'Šajā ierīcē vēl neviens nav saglabāts.',
  'settings.ImageModelEditModal.add_image_model.6b3a2d66': 'Pievienot attēla modeli',
  'settings.ImageModelEditModal.edit_image_model.ca72d086': 'Rediģēt attēla modeli',
  'settings.ImageModelEditModal.model_id.089ef2b6': 'Modeļa ID',
  'settings.ImageModelEditModal.api_model_identifier_e_g.c112d31d':
    'API modeļa identifikators (piemēram, gpt-image-1, flux-pro).',
  'settings.ImageModelEditModal.e_g_gpt_image.c781dc87': 'piem. {literal0}',
  'settings.ImageModelEditModal.display_name.2b7f6a84': 'Rādāmais nosaukums',
  'settings.ImageModelEditModal.optional_label_shown_in_model.3bf6fb7f':
    'Neobligāts nosaukums, ko rāda modeļu izvēlē.',
  'settings.ImageModelEditModal.e_g_gpt_image.5ae53afd': 'piem. {literal0}',
  'settings.ImageModelEditModal.size.1af85190': 'Izmērs',
  'settings.ImageModelEditModal.image_dimensions.1a4bb2f3': 'Attēla izmēri.',
  'settings.ImageModelEditModal.quality.1b2c08a8': 'Kvalitāte',
  'settings.ImageModelEditModal.output_format.93c53d37': 'Izvades formāts',
  'settings.ImageModelEditModal.delete_image_model.f28aaecc': 'Dzēst attēla modeli',
  'settings.ImageModelEditModal.delete_value_agents_using_it.c65217d0':
    'Vai dzēst {value0}? Aģentiem, kas to izmanto, nebūs modeļa, līdz izvēlēsieties citu.',
  'settings.ImageModelEditModal.save.1509f561': 'Saglabāt',
  'settings.ImageModelEditModal.keep_these_settings_and_close.88a64dfa':
    'Saglabāt šos iestatījumus un aizvērt',
  'settings.ImageModelEditModal.delete.e2d0a549': 'Dzēst',
  'settings.ImageModelEditModal.remove_this_image_model_from.c139edec':
    'Noņemt šo attēla modeli no pakalpojuma sniedzēja',
  'settings.ImageModelEditModal.landscape.caa8642b': '1536×1024 (ainava)',
  'settings.ImageModelEditModal.portrait.29d9d2d0': '1024×1536 (portrets)',
  'settings.ImageModelEditModal.auto.02862497': 'Automātiski',
  'settings.ImageModelEditModal.low.f793de20': 'Zema',
  'settings.ImageModelEditModal.medium.8e588cd1': 'Vidēja',
  'settings.ImageModelEditModal.high.c4ebc6d4': 'Augsta',
  'settings.JournalsSettings.value_journal.cc8a4dd5': 'Žurnāls: {value0}',
  'settings.JournalsSettings.journal_value.06b87038': 'Žurnāls #{value0}',
  'settings.JournalsSettings.remove_this_journal.c3a84c0a': 'Noņemt šo žurnālu',
  'settings.JournalsSettings.default_journal.b54bf1fd': 'Noklusējuma žurnāls',
  'settings.JournalsSettings.journal_name.4a021433': 'Žurnāla nosaukums',
  'settings.JournalsSettings.journal_type_property_value_or.04441eaf':
    'Žurnāla tipa īpašības vērtība vai faila nosaukuma RegExp',
  'settings.JournalsSettings.type_or_regexp.241a5ad0': 'Tips vai RegExp',
  'settings.JournalsSettings.date_property_name.8e90965d': 'Datuma īpašības nosaukums',
  'settings.JournalsSettings.optional.59be7133': 'Neobligāti',
  'settings.JournalsSettings.new_journal_note_path_template.862462e1':
    'Jaunas žurnāla piezīmes ceļa veidne',
  'settings.JournalsSettings.path_template.ec234daf': 'Ceļa veidne',
  'settings.JournalsSettings.day_of_reccurence_period_when.ae1517a9':
    'Atkārtošanās perioda diena, kurā tiek izveidota piezīme',
  'settings.JournalsSettings.optional_default_to_first.e58c831d':
    'Neobligāts. Noklusējums ir “first”.',
  'settings.JournalsSettings.template_note_path.de4db36f': 'Veidnes piezīmes ceļš',
  'settings.JournalsSettings.journal_reccurence.8957b0f1': 'Žurnāla atkārtošanās',
  'settings.JournalsSettings.add_journal.f49ae75e': 'Pievienot žurnālu',
  'settings.JournalsSettings.add_another_journal.0d345224': 'Pievienot citu žurnālu',
  'settings.JournalsSettings.daily.b36c2611': 'Katru dienu',
  'settings.JournalsSettings.weekly.29751324': 'Katru nedēļu',
  'settings.JournalsSettings.monthly.9b11f6b7': 'Katru mēnesi',
  'settings.JournalsSettings.yearly.6e69b59e': 'Katru gadu',
  'settings.KeyDestinationsModal.review_key_destinations.2058c462': 'Pārskatīt atslēgu saņēmējus',
  'settings.KeyDestinationsModal.choose_a_key_and_recipient.25b7b597':
    'Izvēlieties atslēgu un saņēmēju. Apstiprinājums un HTTP atļauja attiecas tikai uz šo ierīci.',
  'settings.KeyDestinationsModal.saved_key.85ec79d9': 'Saglabāta atslēga',
  'settings.KeyDestinationsModal.recipient_address.454d0391': 'Saņēmēja adrese',
  'settings.KeyDestinationsModal.recipient_url.59ef2635': 'Saņēmēja URL',
  'settings.KeyDestinationsModal.new_key_name.0e18145f': 'Jaunās atslēgas nosaukums',
  'settings.KeyDestinationsModal.new_key_value.7a7e9552': 'Jaunās atslēgas vērtība',
  'settings.KeyDestinationsModal.protected_storage_saved_only_when.86338477':
    'Aizsargāta glabātava; saglabā tikai tad, kad apstiprināt.',
  'settings.KeyDestinationsModal.key_permissions.1f24b6b7': 'Atslēgu nosūtīšanas atļaujas',
  'settings.KeyDestinationsModal.let_value_be_sent_to.3057160b':
    'Atļaut no šīs ierīces sūtīt {value0} uz {value1}',
  'settings.KeyDestinationsModal.remove_key_permission.60713985': 'Noņemt atslēgas atļauju',
  'settings.KeyDestinationsModal.stop_sending_value_to_value.c158dbdd':
    'Pārtraukt sūtīt {value0} uz {value1}; atslēga paliek saglabāta',
  'settings.KeyDestinationsModal.service_destinations_to_confirm.e397cae5':
    'Apstiprināmās pakalpojumu adreses',
  'settings.KeyDestinationsModal.let_value_receive_its_key.90e1b8f2':
    'Atļaut no šīs ierīces sūtīt {value0} atslēgu uz {value1}',
  'settings.KeyDestinationsModal.http_transport_on_this_device.caafbfd3':
    'HTTP savienojumi šajā ierīcē',
  'settings.KeyDestinationsModal.unencrypted_transport_only_each_key.82a7923f':
    'Attiecas tikai uz nešifrētu savienojumu; katrai atslēgai joprojām vajadzīga sava saņēmēja atļauja.',
  'settings.KeyDestinationsModal.remove_http_exception.ae72ff92': 'Noņemt HTTP izņēmumu',
  'settings.KeyDestinationsModal.stop_allowing_unencrypted_key_transport.0b903e28':
    'Vairs neatļaut nešifrētu atslēgu sūtīšanu uz {value0}',
  'settings.KeyDestinationsModal.allow_key_and_address.5e3ba2cc': 'Atļaut atslēgu un adresi',
  'settings.KeyDestinationsModal.save_this_key_permission_on.38e5eb82':
    'Saglabāt šo atslēgas atļauju šajā ierīcē; tagad nekas netiek nosūtīts',
  'settings.KeyDestinationsModal.unencrypted_anyone_on_the_network.a467237d':
    ' — Nešifrēts: atslēgu var nolasīt ikviens tīkla ceļā.',
  'settings.KeyDestinationsModal.public_http_cannot_receive_keys.9151a1c1':
    ' — Publiskais HTTP nevar saņemt atslēgas. Nomainiet adresi uz HTTPS.',
  'settings.KeyDestinationsModal.choose_a_key.68bb8fb8': 'Izvēlēties atslēgu',
  'settings.KeyDestinationsModal.save_a_new_named_key.7982a2de':
    'Saglabāt jaunu atslēgu ar nosaukumu…',
  'settings.KeyDestinationsModal.save_this_new_key_in.9a0a7afb':
    ' Saglabājiet šo jauno atslēgu aizsargātajā glabātavā.',
  'settings.KeyDestinationsModal.choose_a_saved_key_and.065702b0':
    'Izvēlieties saglabātu atslēgu un ievadiet saņēmēja adresi.',
  'settings.KeyDestinationsModal.allowed_on_this_device.bac894b7': 'Atļauts šajā ierīcē',
  'settings.KeyDestinationsModal.needs_confirmation_on_this_device.55badbda':
    'Šajā ierīcē jāapstiprina',
  'settings.KeyDestinationsModal.allow_unencrypted_http.e905502b': 'Atļaut nešifrētu HTTP',
  'settings.KeyDestinationsModal.allow_on_this_device.a92ce243': 'Atļaut šajā ierīcē',
  'settings.KeyDestinationsModal.the_store_key_cannot_be.61f3c9e8':
    'Sinhronizēto atslēgu krātuves atslēgu nevar nosūtīt saņēmējam.',
  'settings.KeyDestinationsModal.allowed_value_value_retry_the.61f6ca46':
    'Atļauts {value0} → {value1}. Palaidiet sākotnējo skriptu vēlreiz; automātiski nekas netika nosūtīts.',
  'settings.KeyDestinationsModal.allowed_value_value_retry_the.a9933642':
    'Atļauts {value0} → {value1}. Palaidiet sākotnējo skriptu vēlreiz.',
  'settings.KeyDestinationsModal.removed_value_value_the_saved.a1ac62ad':
    'Noņemts {value0} → {value1}. Saglabātā atslēga un pārējās atļaujas paliek.',
  'settings.KeyDestinationsModal.confirmed_value_value.b96426a6':
    'Apstiprināts {value0} → {value1}.',
  'settings.KeyDestinationsModal.http_exception_removed_keys_cannot.07f54f86':
    'HTTP izņēmums ir noņemts. Atslēgas uz šo nešifrēto adresi sūtīt nevar.',
  'settings.LinksSettings.links_that_run_things.6849bb37': 'Saites komandu un skriptu palaišanai',
  'settings.LinksSettings.each_one_is_an_obsidian.bcfd9260':
    'Katra no tām ir obsidian:// adrese, kuru atverot — no grāmatzīmes, citas lietotnes vai saīsnes — tiek palaists skripts vai komanda.',
  'settings.LinksSettings.untitled_link.be1c93df': 'Saite bez nosaukuma',
  'settings.LinksSettings.copy_the_link_s_address.331a3bd9': 'Kopēt saites adresi',
  'settings.LinksSettings.change_this_link.f6aa89bf': 'Mainīt šo saiti',
  'settings.LinksSettings.add_another_link.a8b73866': 'Pievienot citu saiti',
  'settings.LinksSettings.no_links_yet.30d3e862': 'Vēl nav saišu',
  'settings.LinksSettings.a_name_for_the_address.f36bdc5a':
    'Adreses nosaukums un skripts vai komanda, ko tā palaiž.',
  'settings.LinksSettings.add_link.dfe9ca4d': 'Pievienot saiti',
  'settings.LinksSettings.add_a_link_and_set.5eb68448': 'Pievienot saiti un iestatīt to',
  'settings.LinksSettings.new_link.98ee0dfb': 'Jauna saite',
  'settings.LinksSettings.name.dcd1d522': 'Nosaukums',
  'settings.LinksSettings.the_part_of_the_address.2929fc21':
    'Adreses daļa aiz name=, tikai ar vienkāršiem burtiem un defisēm.',
  'settings.LinksSettings.add_movie.2f79eca6': 'pievieno-filma',
  'settings.LinksSettings.runs.848f54e8': 'Palaiž',
  'settings.LinksSettings.script.102acc10': 'Skripts',
  'settings.LinksSettings.choose_a_script.d8ff6dd0': 'Izvēlēties skriptu…',
  'settings.LinksSettings.search_the_scripts_for_the.e5119ad8':
    'Meklēt starp skriptiem to, ko palaiž šī saite',
  'settings.LinksSettings.command.71316697': 'Komanda',
  'settings.LinksSettings.search_the_commands_for_the.ebe2fa5b':
    'Meklēt starp komandām to, ko palaiž šī saite',
  'settings.LinksSettings.wait_for_sync.8d3efbd1': 'Gaidīt sinhronizāciju',
  'settings.LinksSettings.run_only_once_obsidian_sync.91ba259b':
    'Palaist tikai tad, kad Obsidian Sync ir atjauninājis krātuvi.',
  'settings.LinksSettings.address.56ef8f20': 'Adrese',
  'settings.LinksSettings.add_param_value_to_hand.2c89675e':
    'Pievienojiet &param=value, lai nodotu skriptam tā vērtības.',
  'settings.LinksSettings.delete.e2d0a549': 'Dzēst',
  'settings.LinksSettings.remove_this_link.d7173cb1': 'Noņemt šo saiti',
  'settings.LinksSettings.done.11a6767d': 'Gatavs',
  'settings.LinksSettings.close_this_window_changes_are.91342d87':
    'Aizvērt šo logu; izmaiņas tiek saglabātas uzreiz',
  'settings.LinksSettings.choose_a_command.58e501e1': 'Izvēlēties komandu…',
  'settings.LinksSettings.runs_the_script_value.c5e5c031': 'Palaiž skriptu {value0}',
  'settings.LinksSettings.runs_a_script_none_chosen.1b6f1723':
    'Palaiž skriptu — neviens vēl nav izvēlēts',
  'settings.LinksSettings.runs_the_command_value.c397fa11': 'Palaiž komandu {value0}',
  'settings.LinksSettings.runs_a_command_none_chosen.67edb64d':
    'Palaiž komandu — neviena vēl nav izvēlēta',
  'settings.LinksSettings.link_copied.d12860c2': 'Saite nokopēta',
  'settings.LintRuleModal.on.13001175': 'Ieslēgts',
  'settings.LintRuleModal.switched_off_the_rule_checks.db75c03b':
    'Kad izslēgts, noteikums neko nepārbauda.',
  'settings.LintRuleModal.how_bad.016a19df': 'Nopietnība',
  'settings.LintRuleModal.an_error_or_a_warning.ea93bb11':
    'Kļūda vai brīdinājums; tā tas redzams sarakstā.',
  'settings.LintRuleModal.where_it_applies.39e44cbf': 'Kur attiecas',
  'settings.LintRuleModal.left_empty_everywhere_lists_are.5675de53':
    'Ja tukšs, attiecas visur. Vērtības atdala ar komatu.',
  'settings.LintRuleModal.only_in.aed9f516': 'Tikai',
  'settings.LintRuleModal.folders_or_globs_like_projects.3f2b32ac':
    'Mapes vai ceļu maskas, piemēram, Projects/*/Tasks.',
  'settings.LintRuleModal.everywhere.dcc10bfd': 'Visur',
  'settings.LintRuleModal.not_in.1bc8651b': 'Izņemot',
  'settings.LintRuleModal.folders_or_globs_left_alone.a5983464':
    'Mapes vai ceļu maskas, kas tajās jāizlaiž.',
  'settings.LintRuleModal.nowhere.7e32434d': 'Nekur',
  'settings.LintRuleModal.note_types.52d728fb': 'Piezīmju tipi',
  'settings.LintRuleModal.only_notes_whose_type_is.a3e5cd66':
    'Tikai piezīmes, kuru tips ir viens no šiem.',
  'settings.LintRuleModal.any_type.b05fc1fe': 'Jebkurš tips',
  'settings.LintRuleModal.having_a_property.07dd0569': 'Ar īpašību',
  'settings.LintRuleModal.only_notes_with_this_property.adbc72b9':
    'Tikai piezīmes ar šo īpašību; ja norādīta vērtība — ar tieši šādu vērtību.',
  'settings.LintRuleModal.property.40040cb1': 'Īpašība',
  'settings.LintRuleModal.any_value.004f62d2': 'Jebkura vērtība',
  'settings.LintRuleModal.settings_of_the_rule.99e57b0c': 'Noteikuma iestatījumi',
  'settings.LintRuleModal.as_it_ships.be4ca4de': 'Atjaunot noklusējumu',
  'settings.LintRuleModal.put_this_rule_back_the.6e2ebc57':
    'Atjaunot šī noteikuma sākotnējos spraudņa iestatījumus',
  'settings.LintRuleModal.done.11a6767d': 'Gatavs',
  'settings.LintRuleModal.close_this_the_changes_are.459403b0': 'Aizvērt; izmaiņas ir saglabātas',
  'settings.LintRuleModal.error.54a0e8c1': 'Kļūda',
  'settings.LintRuleModal.warning.e981ddae': 'Brīdinājums',
  'settings.LinterSettings.the_linter_checks_notes_against.67baa82b':
    'Pārbaude salīdzina piezīmes — vienu piezīmi, mapi vai visu krātuvi — ar tālāk norādītajiem noteikumiem un atsevišķā cilnē uzskaita neatbilstības. Daudzas tur var izlabot uzreiz visas; pārējās atveras attiecīgajā rindā, lai labotu ar roku.',
  'settings.LinterSettings.linter.99bede8d': 'Piezīmju pārbaude',
  'settings.LinterSettings.the_tab_with_what_the.e019607d':
    'Cilne ar pēdējās pārbaudes rezultātiem.',
  'settings.LinterSettings.open_linter.72c54acd': 'Atvērt piezīmju pārbaudi',
  'settings.LinterSettings.close_the_settings_and_open.125786ff':
    'Aizvērt iestatījumus un atvērt piezīmju pārbaudes cilni',
  'settings.LinterSettings.folders_to_skip.ad324780': 'Izlaižamās mapes',
  'settings.LinterSettings.no_rule_looks_in_these.2a478951':
    'Noteikumi tajās neko nepārbauda, ja vien piezīme nav pārbaudīta atsevišķi. Atdala ar komatu; mape vai ceļa maska, piemēram, Archive/**.',
  'settings.LinterSettings.templates_attachments.2440bdba': 'Templates, Attachments',
  'settings.LinterSettings.rules.4228aeb0': 'Noteikumi',
  'settings.LinterSettings.each_can_be_switched_off.240786af':
    'Katru var izslēgt, tam var noteikt nopietnību, ierobežot to ar mapēm vai piezīmju tipiem un piešķirt savus iestatījumus.',
  'settings.LinterSettings.set_up_value.45578254': 'Iestatīt {value0}',
  'settings.LinterSettings.rules_of_your_own.f29b0461': 'Jūsu pašu noteikumi',

  'settings.LinterSettings.no_script_rules_yet.37cf496e': 'Vēl nav skriptu noteikumu.',
  'settings.LinterSettings.not_in_value.d95a4831': 'izņemot {value0}',
  'settings.LinterSettings.for_value_notes.670a9ee4': 'piezīmēm ar tipu {value0}',
  'settings.LinterSettings.is_set.c7d5e11f': ' ir iestatīts',
  'settings.LinterSettings.error.54a0e8c1': 'Kļūda',
  'settings.LinterSettings.warning.e981ddae': 'Brīdinājums',
  'settings.desktopIncidents.title': 'Darbvirsmas incidenti',
  'settings.desktopIncidents.copy': 'Kopēt informāciju',
  'settings.desktopIncidents.crashed': 'Logs avarēja',
  'settings.desktopIncidents.likelyOom': 'Iespējams, nepietika atmiņas',
  'settings.desktopIncidents.oom': 'Nepietika atmiņas',
  'settings.desktopIncidents.abnormal': 'Logs negaidīti aizvērās',
  'settings.desktopIncidents.evicted': 'Sistēma atbrīvoja atmiņu',
  'settings.desktopIncidents.killed': 'Sistēma apturēja logu',
  'settings.desktopIncidents.gpu': 'Grafikas process apstājās',
  'settings.desktopIncidents.when': '{time} · {reason}',
  'settings.desktopIncidents.sample':
    'JavaScript atmiņa {used} / {limit} · Aktīvās sarunas {working} · Mērījums {age} s iepriekš',
  'settings.desktopIncidents.noSample': 'Nav agrāka mērījuma',
  'settings.desktopIncidents.recovered': 'Logs automātiski atjaunojās',
  'settings.desktopIncidents.unconfirmed': 'Automātiska atjaunošana nav apstiprināta',
  'settings.desktopIncidents.mib': '{value} MiB',
  'settings.desktopIncidents.unavailable': 'Nav datu',
  'settings.desktopIncidents.details':
    'Atvērtās sarunu cilnes {tabs} · Deleģētie zari {branches} · Lielākā atvērtā saruna {largest} baiti · Privātā atmiņa {privateMemory} · Pēdējā darbība {action} ({age} s pirms mērījuma)',
  'settings.LogsSettings.logs_note_types.0793e6f2': 'Notikumu žurnāla piezīmju tipi',
  'settings.LogsSettings.optional_comma_separated_list_of.8730c2d2':
    'Neobligāts, ar komatu atdalīts saraksts ar piezīmju tipiem, kas uzskatāmi par notikumu žurnāla piezīmēm.',
  'settings.LogsSettings.e_g_journal_log_daily.a54faefe': 'piem. {literal0}',
  'settings.ModelEditModal.add_model.7060e824': 'Pievienot modeli',
  'settings.ModelEditModal.edit_model.e76cc0ba': 'Rediģēt modeli',
  'settings.ModelEditModal.model_id.089ef2b6': 'Modeļa ID',
  'settings.ModelEditModal.api_model_identifier_e_g.5c0e2892':
    'API modeļa identifikators (piemēram, gpt-4o, claude-sonnet-4-20250514).',
  'settings.ModelEditModal.e_g_gpt_o.c6a41eb7': 'piem. {literal0}',
  'settings.ModelEditModal.display_name.2b7f6a84': 'Rādāmais nosaukums',
  'settings.ModelEditModal.optional_label_shown_in_model.3bf6fb7f':
    'Neobligāts nosaukums, ko rāda modeļu izvēlē.',
  'settings.ModelEditModal.e_g_gpt_o.c9f23b2e': 'piem. {literal0}',
  'settings.ModelEditModal.context_window.7696d085': 'Konteksta logs',
  'settings.ModelEditModal.maximum_input_tokens_the_model.c52a6a14':
    'Lielākais modeļa atbalstītais ievades tokenu skaits.',
  'settings.ModelEditModal.max_output_tokens.397dda07': 'Izvades tokenu limits',
  'settings.ModelEditModal.maximum_tokens_in_a_single.476bdff9':
    'Lielākais tokenu skaits vienā atbildē.',
  'settings.ModelEditModal.request_timeout_seconds.1b1b1d08': 'Pieprasījuma noildze (sekundēs)',
  'settings.ModelEditModal.wait_for_the_first_response.08adebcb':
    'Cik ilgi gaidīt pirmo atbildi vai nākamo tās daļu, nevis visu atbildi. 1–3600 sekundes; ja tukšs, izmanto globālo noildzi. Attiecas uz sarunām un fona darbu ar šo modeli.',
  'settings.ModelEditModal.global_timeout.542c2bf3': 'Globālā noildze',
  'settings.ModelEditModal.reasoning.d8211e24': 'Spriešana',
  'settings.ModelEditModal.enable_reasoning_thinking_for_supported.f198e996':
    'Ieslēgt spriešanu/domāšanu modeļiem, kas to atbalsta.',
  'settings.ModelEditModal.thinking_effort.264c28cb': 'Domāšanas piepūle',
  'settings.ModelEditModal.controls_how_much_reasoning_the.cccb2ae5':
    'Nosaka, cik daudz modelis spriež. Atstājiet noklusējumu, lai modelis rīkojas pēc saviem iestatījumiem.',
  'settings.ModelEditModal.delete_model.b7828ba0': 'Dzēst modeli',
  'settings.ModelEditModal.delete_value_agents_using_it.c65217d0':
    'Vai dzēst {value0}? Aģentiem, kas to izmanto, nebūs modeļa, līdz izvēlēsieties citu.',
  'settings.ModelEditModal.save.1509f561': 'Saglabāt',
  'settings.ModelEditModal.keep_these_settings_and_close.88a64dfa':
    'Saglabāt šos iestatījumus un aizvērt',
  'settings.ModelEditModal.delete.e2d0a549': 'Dzēst',
  'settings.ModelEditModal.remove_this_model_from_the.2838dd4b':
    'Noņemt šo modeli no pakalpojuma sniedzēja',
  'settings.ModelEditModal.enter_seconds_correct_this_value.508147a7':
    'Ievadiet 1–3600 sekundes. Pirms saglabāšanas labojiet šo vērtību.',
  'settings.OtherSettings.look.a0de5719': 'Izskats',
  'settings.OtherSettings.full_width_sidebars.bc7a2b4e': 'Pilna platuma sānjoslas',
  'settings.OtherSettings.make_sidebars_take_the_full.15d01abc':
    'Sānjoslas tālrunī aizņem visu ekrāna platumu.',
  'settings.OtherSettings.half_width_sidebars_on_tablet.9c66ca63':
    'Pusplatuma sānjoslas planšetdatorā',
  'settings.OtherSettings.make_sidebars_take_half_the.f915aa8e':
    'Sānjoslas planšetdatorā aizņem pusi ekrāna platuma.',
  'settings.OtherSettings.css_snippets_folder.0f718ada': 'CSS fragmentu mape',
  'settings.OtherSettings.vault_folder_with_css_files.063bfc1c':
    'Krātuves mape ar .css failiem, ko automātiski lietot kā stila fragmentus. Lai izslēgtu, atstājiet tukšu.',
  'settings.OtherSettings.e_g_snippets.d1877812': 'piem. {literal0}',
  'settings.OtherSettings.drawn_by_abele_in_a.3c7dbc19': 'Piezīmju elementi, ko attēlo Abele',
  'settings.OtherSettings.each_one_in_place_of.7bc5aa3f':
    'Šos elementus Obsidian vietā attēlo Abele.',
  'settings.OtherSettings.own_drawing_of_properties.909062a8': 'Abele īpašību attēlojums',
  'settings.OtherSettings.in_a_note_s_properties.769ed541':
    'Piezīmes īpašībās: maka atlikums blakus saitei uz to, summas aprēķins skaitļu laukos un kartītes File un Files īpašībām un vākam. Ja izslēgts, īpašības attēlo pats Obsidian.',
  'settings.OtherSettings.counter_properties.8ebc8e5b': 'Skaitītāju īpašības',
  'settings.OtherSettings.comma_separated_property_names_drawn.054f1654':
    'Ar komatu atdalīti īpašību nosaukumi, ko rāda kā skaitli ar pogām − un +. Tukša vērtība tiek uzskatīta par 0. Jābūt ieslēgtam Abele īpašību attēlojumam.',
  'settings.OtherSettings.e_g_reps_glasses.bcb26756': 'piem. {literal0}',
  'settings.OtherSettings.mermaid_viewer.0fee57c7': 'Attēlot diagrammas',
  'settings.OtherSettings.draw_mermaid_diagrams_at_the.48ca67fa':
    'Attēlo mermaid un pele blokus ar tālummaiņu, pārvietošanu un pilnekrāna skatu. Izslēdziet, lai pirmkodu rādītu kā parastu kodu.',
  'settings.OtherSettings.open_canvases_in_abele.0104f91b': 'Atvērt audeklus ar Abele',
  'settings.OtherSettings.open_diagrams_in_the_read.b48fc66f':
    'Atvērt diagrammas tikai lasāmā skatītājā ar soli pa solim apskatu. Lai diagrammu rediģētu Obsidian audeklā, izmantojiet galvenes pogu Open in Obsidian Canvas.',
  'settings.OtherSettings.editor_syntax_highlighting.9bbd35c2': 'Redaktora sintakses iekrāsošana',
  'settings.OtherSettings.highlight_more_fenced_code_languages.89e723bd':
    'Iekrāso vairāk koda bloku valodu pirmkoda režīmā un tiešajā priekšskatījumā, izmantojot Obsidian motīvu. Obsidian paša iekrāsošana un attēlotie bloki nemainās. Papildu iekrāsošana darbojas blokos līdz 32 768 rakstzīmēm un 1000 rindām.',
  'settings.OtherSettings.opening_notes.d2eceee4': 'Piezīmju atvēršana',
  'settings.OtherSettings.remember_where_notes_were_left.1010d0b2': 'Atcerēties vietu piezīmēs',
  'settings.OtherSettings.open_each_note_at_the.c4f04706':
    'Atver katru piezīmi ar to pašu ritinājumu un kursora vietu, kur to atstājāt; tas glabājas šajā ierīcē. Saite uz virsrakstu vai bloku, meklēšanas rezultāts un grāmatas izcēlums joprojām atver savu vietu.',
  'settings.OtherSettings.maps.119e66d1': 'Kartes',
  'settings.OtherSettings.coordinates_property.afe852a5': 'Koordinātu īpašība',
  'settings.OtherSettings.note_property_holding_a_place.d3b2dd8b':
    'Piezīmes īpašība koordinātām formātā “platums, garums”. Aģents saņem norādi ierakstīt koordinātas šajā īpašībā.',
  'settings.OtherSettings.coordinates.29abdbc9': 'koordinātas',
  'settings.OtherSettings.map_style.62a4d250': 'Kartes stils',
  'settings.OtherSettings.how_maps_in_notes_and.dc2e0608':
    'Kā izskatās kartes piezīmēs un sarunās. Bezmaksas stiliem nav vajadzīga ne atslēga, ne konts.',
  'settings.OtherSettings.style_url.221b2c65': 'Stila URL',
  'settings.OtherSettings.a_maplibre_style_json_of.2c7c7cee':
    'Jūsu pakalpojuma sniedzēja MapLibre style.json.',
  'settings.OtherSettings.the_plugin.cb8c07f4': 'Spraudnis',
  'settings.OtherSettings.changelog.ead07c84': 'Izmaiņu žurnāls',
  'settings.OtherSettings.see_what_changed_in_every.b28c48a6':
    'Izmaiņas katrā spraudņa versijā, jaunākās vispirms.',
  'settings.OtherSettings.open_changelog.f8738613': 'Atvērt izmaiņu žurnālu',
  'settings.OtherSettings.open_the_plugin_changelog.f99c92b8': 'Atvērt spraudņa izmaiņu žurnālu',
  'settings.OtherSettings.keyboard_diagnostics.b559c4cd': 'Tastatūras diagnostika',
  'settings.OtherSettings.show_at_the_top_of.2cad0798':
    'Ekrāna augšā rāda, ko lietotne ziņo par ekrāna tastatūru — ekrānuzņēmumam, ja kāds dialoglodziņš paliek zem tās. Attiecas tikai uz šo ierīci.',
  'settings.OtherSettings.date_properties.9201e6b8': 'Datuma īpašības',
  'settings.OtherSettings.comma_separated_property_names_drawn.2b3d1640':
    'Ar komatu atdalīti īpašību nosaukumi, ko rāda kā datumu ar pogām dienu atpakaļ un uz priekšu, attālumu līdz šim datumam un pogu uz tā dienas piezīmi. Jābūt ieslēgtam Abele īpašību attēlojumam.',
  'settings.OtherSettings.priority_properties.21f4bae9': 'Prioritātes īpašības',
  'settings.OtherSettings.comma_separated_property_names_drawn.b31eb248':
    'Ar komatu atdalīti īpašību nosaukumi, ko rāda kā uzdevuma prioritāti — zema, vidēja vai augsta — ar pogām tās paaugstināšanai un pazemināšanai. Jābūt ieslēgtam Abele īpašību attēlojumam.',
  'settings.OtherSettings.label_properties.7ad8c49d': 'Etiķešu īpašības',
  'settings.OtherSettings.comma_separated_property_names_drawn.fcb4c6c7':
    'Ar komatu atdalīti īpašību nosaukumi, ko rāda kā etiķetes; tās izvēlas no krātuvē jau lietotajām vai ieraksta. Jābūt ieslēgtam Abele īpašību attēlojumam.',
  'settings.OtherSettings.group_properties.23d1a496': 'Grupu īpašības',
  'settings.OtherSettings.comma_separated_property_names_that.cb39dad8':
    'Ar komatu atdalīti īpašību nosaukumi, kuru sarakstam blakus ir poga, kas pievieno kādu no piezīmēm, kuras jau lieto kā grupas. Sarakstā joprojām var rakstīt kā parasti. Jābūt ieslēgtam Abele īpašību attēlojumam.',
  'settings.QuickButtonSettings.a_round_button_at_the.aa095d26':
    'Apaļa poga tālruņa ekrāna malā. Tā atver ātro darbību izvēlni tam, kas ir priekšplānā: jūsu darbības (skat. zemāk), piezīmes galvenes pogas un tas, ko tur piedāvā spraudnis — grāmatas meklēšana un izcēlumi, piezīmes taimeris un saruna. Lasot vai rakstot poga netraucē. Velciet, lai to pārvietotu; tā paliek tajā malā un augstumā, kur to atstājat.',
  'settings.QuickButtonSettings.show_the_quick_button.65b455f7': 'Rādīt ātro pogu',
  'settings.QuickButtonSettings.on_a_phone_it_is.0737337d':
    'Tālrunī. Šī ir izmēģinājuma funkcija, tāpēc sākumā ir izslēgta.',
  'settings.QuickButtonSettings.also_on_a_tablet.5f696152': 'Arī planšetdatorā',
  'settings.QuickButtonSettings.show_it_on_a_tablet.015eac3d':
    'Rādīt to ne tikai tālrunī, bet arī planšetdatorā.',
  'settings.QuickButtonSettings.side.630ef00b': 'Mala',
  'settings.QuickButtonSettings.the_edge_of_the_screen.20ef4e46':
    'Ekrāna mala, pie kuras poga atrodas. Pārvelkot pogu uz otru pusi, mala mainās.',
  'settings.QuickButtonSettings.height.bfe2eca4': 'Augstums',
  'settings.QuickButtonSettings.dragged_higher_than_where_it.8e838ed1':
    'Pārvilkta augstāk par parasto vietu, virs katra ekrāna apakšējās joslas.',
  'settings.QuickButtonSettings.where_it_rests_just_above.3d9aff94':
    'Parastajā vietā: tieši virs katra ekrāna apakšējās joslas.',
  'settings.QuickButtonSettings.put_it_back.55057d7e': 'Atlikt vietā',
  'settings.QuickButtonSettings.move_it_back_down_to.4bb8ca2b':
    'Pārvietot atpakaļ uz leju, parastajā vietā',
  'settings.QuickButtonSettings.it_is_already_where_it.36b74557':
    'Tā jau ir parastajā vietā; velciet, lai paceltu',
  'settings.QuickButtonSettings.your_actions.6c06c355': 'Jūsu darbības',
  'settings.QuickButtonSettings.at_the_top_of_the.b6848b73':
    'Izvēlnes augšdaļā, šādā secībā. Komanda redzama tikai tur, kur to var izpildīt, tāpēc piezīmēm paredzēta komanda grāmatā netiek piedāvāta.',
  'settings.QuickButtonSettings.nothing_of_your_own_yet.3d8c2002': 'Savu darbību vēl nav.',
  'settings.QuickButtonSettings.name_in_the_menu.feca41eb': 'Nosaukums izvēlnē',
  'settings.QuickButtonSettings.choose_the_icon_it_has.e8357476':
    'Izvēlēties ikonu, ko rādīt izvēlnē',
  'settings.QuickButtonSettings.already_the_first.eab62d41': 'Jau ir pirmā',
  'settings.QuickButtonSettings.move_it_up_the_menu.20938d10': 'Pārvietot izvēlnē uz augšu',
  'settings.QuickButtonSettings.already_the_last.a6ec4b12': 'Jau ir pēdējā',
  'settings.QuickButtonSettings.move_it_down_the_menu.dc508335': 'Pārvietot izvēlnē uz leju',
  'settings.QuickButtonSettings.take_it_out_of_the.4a64934c': 'Izņemt no izvēlnes',
  'settings.QuickButtonSettings.add_a_command.b907f252': 'Pievienot komandu',
  'settings.QuickButtonSettings.search_obsidian_s_commands_any.4054c0d7':
    'Meklēt starp Obsidian un spraudņu komandām, ko pievienot izvēlnei',
  'settings.QuickButtonSettings.add_a_script.c4526bc4': 'Pievienot skriptu',
  'settings.QuickButtonSettings.search_your_scripts_for_one.df40b370':
    'Meklēt starp saviem skriptiem, ko pievienot izvēlnei',
  'settings.QuickButtonSettings.take_out_of_the_menu.756bbe6a': 'Izņemt no izvēlnes',
  'settings.QuickButtonSettings.take_value_out_of_the.f628c5a3':
    'Vai izņemt {value0} no ātrās izvēlnes? Pati komanda vai skripts paliek.',
  'settings.QuickButtonSettings.right.883361d5': 'Pa labi',
  'settings.QuickButtonSettings.left.58eb9032': 'Pa kreisi',
  'settings.QuickButtonSettings.unnamed.e504e615': 'Bez nosaukuma',
  'settings.QuickButtonSettings.command_value.b7bcffe4': 'Komanda: {value0}',
  'settings.QuickButtonSettings.script_value.804f5354': 'Skripts: {value0}',
  'settings.ReaderSettings.epub_books_in_the_vault.7574b8de':
    'Krātuves EPUB grāmatas atveras atsevišķā lasītāja cilnē, un PDF faili arī var. Šīs izvēles attiecas uz visām grāmatām; tās var mainīt arī grāmatas cilnē ar pogu Aa.',
  'settings.SavedKeyRequestModal.send_saved_keys.618ddec9': 'Vai nosūtīt saglabātās atslēgas?',
  'settings.SavedKeyRequestModal.key.99a52df3': 'Atslēga',
  'settings.SavedKeyRequestModal.keys.f0d66a79': 'Atslēgas',
  'settings.SavedKeyRequestModal.sent_to.4e7201c7': 'Saņēmējs',

  'settings.SavedKeyRequestModal.cancel.19766ed6': 'Atcelt',
  'settings.SavedKeyRequestModal.send_nothing_and_leave_the.3e8911a8':
    'Neko nesūtīt un atstāt atļaujas nemainītas',
  'settings.SavedKeyRequestModal.allow_address_and_send.47ca9b17': 'Atļaut adresi un nosūtīt',
  'settings.SavedKeyRequestModal.remember_value_for_these_keys.15742eb3':
    'Atcerēties {value0} šīm atslēgām šajā ierīcē un nosūtīt pieprasījumu',
  'settings.SavedKeyRequestModal.could_not_save_this_key.b1ac8a82':
    'Neizdevās saglabāt atslēgas nosūtīšanas atļauju. Nekas netika nosūtīts. Pārbaudiet atslēgu saņēmējus un mēģiniet vēlreiz.',
  'settings.ScriptsSettings.library.dc20b3d5': 'Bibliotēka',
  'settings.ScriptsSettings.every_script_in_the_folder.8e2a3585':
    'Katrs mapē esošais skripts un tā darbība',
  'settings.ScriptsSettings.selection_menus.22601a32': 'Atlasītā teksta izvēlnes',
  'settings.ScriptsSettings.choose_scripts_for_books_and.71bc0ae4':
    'Skriptus grāmatām un sarunām izvēlas atsevišķi',
  'settings.ScriptsSettings.header_buttons.1d80ae78': 'Galvenes pogas',
  'settings.ScriptsSettings.buttons_in_note_headers_that.922a8f0e':
    'Pogas piezīmju galvenēs, kas palaiž skriptu',
  'settings.ScriptsSettings.automations.ad1fb9ec': 'Automatizācijas',
  'settings.ScriptsSettings.scripts_that_run_by_themselves.32dace66':
    'Skripti, kas paši palaižas, kad mainās uzdevums vai piezīme',
  'settings.ScriptsSettings.startup.65d48235': 'Automātiskā palaišana',
  'settings.ScriptsSettings.scripts_that_run_each_time.695fa1cc':
    'Skripti, kas tiek palaisti katrā Obsidian startēšanas reizē',
  'settings.ScriptsSettings.general.c910d474': 'Vispārīgi',
  'settings.ScriptsSettings.turn_scripts_on_and_choose.d4857b2d':
    'Ieslēgt skriptus un izvēlēties to mapi',
  'settings.ScriptsSettings.books.9da7f76b': 'Grāmatas',
  'settings.ScriptsSettings.scripts_on_words_selected_in.862c0f97':
    'Skripti grāmatā atlasītajiem vārdiem',
  'settings.ScriptsSettings.chats.ef5b4049': 'Sarunas',
  'settings.ScriptsSettings.scripts_chosen_for_words_selected.6086fa3b':
    'Skripti sarunā atlasītajiem vārdiem',
  'settings.SecretField.hide_the_key.46a22923': 'Paslēpt atslēgu',
  'settings.SecretField.show_the_key.90d90eb7': 'Rādīt atslēgu',
  'settings.SecretField.copy_the_key.30d7860a': 'Kopēt atslēgu',
  'settings.SecretField.new_key.31ffdeb5': 'Jauna atslēga...',
  'settings.SecretField.save_key.b6e0aef2': 'Saglabāt atslēgu',
  'settings.SecretField.the_key.144976d8': 'Atslēga',
  'settings.SecretStoreSettings.synced_keys.a764d83d': 'Sinhronizētās atslēgas',
  'settings.SecretStoreSettings.every_api_key_and_token.5e8bd0ab':
    'Visas API atslēgas un marķieri glabājas vienā šifrētā krātuvē, kas sinhronizējas kopā ar spraudņa iestatījumiem. Katrā ierīcē vienreiz jāievada tikai ieejas frāze. Bez tās atslēgu krātuve nav nolasāma nevienā ierīcē un nevienā iestatījumu faila kopijā.',
  'settings.SecretStoreSettings.status.920e413c': 'Statuss',
  'settings.SecretStoreSettings.all_keys.9e5c5da4': 'Visas atslēgas',
  'settings.SecretStoreSettings.every_key_the_plugin_uses.f09952da':
    'Visas atslēgas, ko spraudnis izmanto šajā ierīcē: kam tā paredzēta, vai tā tiek sinhronizēta, un iespēja to parādīt vai kopēt.',
  'settings.SecretStoreSettings.show.0df6f1ca': 'Rādīt',
  'settings.SecretStoreSettings.list_every_key_on_this.ab7f11c1':
    'Parādīt visas šīs ierīces atslēgas',
  'settings.SecretStoreSettings.passphrase.e7611f05': 'Ieejas frāze',
  'settings.SecretStoreSettings.at_least_characters_typed_on.fcf5d43e':
    'Vismaz 12 rakstzīmes. Jāievada katrā ierīcē, kurā vajadzīgas atslēgas; aizmirstu frāzi nevar atgūt.',
  'settings.SecretStoreSettings.repeat_the_passphrase.4b93336c': 'Atkārtot ieejas frāzi',
  'settings.SecretStoreSettings.passphrase_again.47b97578': 'Ieejas frāze vēlreiz',
  'settings.SecretStoreSettings.keys_moving_into_the_store.fadc3573':
    'Uz atslēgu krātuvi tiks pārvietotas: {value0}',
  'settings.SecretStoreSettings.cancel.19766ed6': 'Atcelt',
  'settings.SecretStoreSettings.close_this_and_change_nothing.80f7e492': 'Aizvērt bez izmaiņām',
  'settings.SecretStoreSettings.turn_on.5a1f096a': 'Ieslēgt',
  'settings.SecretStoreSettings.encrypt_this_device_s_keys.4fb9ef24':
    'Šifrēt šīs ierīces atslēgas atslēgu krātuvē un sinhronizēt tās',
  'settings.SecretStoreSettings.moves_the_keys_this_device.07bf9910':
    'Pārvieto šīs ierīces atslēgas uz atslēgu krātuvi, ko aizsargā jūsu izvēlēta ieejas frāze.',
  'settings.SecretStoreSettings.set_up.4da10f1f': 'Iestatīt',
  'settings.SecretStoreSettings.choose_a_passphrase_for_the.6f457f5b':
    'Izvēlēties ieejas frāzi sinhronizētajām atslēgām',
  'settings.SecretStoreSettings.unlock_on_this_device.ec7699b7': 'Atbloķēt šajā ierīcē',
  'settings.SecretStoreSettings.unlock.4ac709aa': 'Atbloķēt',
  'settings.SecretStoreSettings.open_the_store_here_and.879288fd':
    'Atvērt atslēgu krātuvi šeit un ievietot tās atslēgas šīs ierīces atslēgu saišķī',
  'settings.SecretStoreSettings.new_passphrase.5cc14549': 'Jauna ieejas frāze',
  'settings.SecretStoreSettings.every_other_device_asks_for.6b298c8e':
    'Visas pārējās ierīces to vienreiz paprasīs, kad saņems jaunos iestatījumus.',
  'settings.SecretStoreSettings.repeat_the_new_passphrase.c0e298be': 'Atkārtot jauno ieejas frāzi',
  'settings.SecretStoreSettings.new_passphrase_again.6ab2f2bb': 'Jaunā ieejas frāze vēlreiz',
  'settings.SecretStoreSettings.change_the_passphrase.a9a3e51b': 'Mainīt ieejas frāzi',
  'settings.SecretStoreSettings.change.c0bf75bd': 'Mainīt',
  'settings.SecretStoreSettings.encrypt_the_store_again_under.d0f767af':
    'Pāršifrēt atslēgu krātuvi ar jauno ieejas frāzi',
  'settings.SecretStoreSettings.change_passphrase.a0ffb851': 'Mainīt ieejas frāzi',
  'settings.SecretStoreSettings.the_keys_are_encrypted_again.78c3db29':
    'Atslēgas tiek šifrētas no jauna. Citās ierīcēs to atslēgas turpina darboties, bet būs jāievada jaunā ieejas frāze.',
  'settings.SecretStoreSettings.choose_a_new_passphrase.bedf8286': 'Izvēlēties jaunu ieejas frāzi',
  'settings.SecretStoreSettings.remove_from_this_device.43b9a522': 'Noņemt no šīs ierīces',
  'settings.SecretStoreSettings.the_passphrase_and_every_key.adebe1d0':
    'Ieejas frāze un visas krātuves atslēgas tiks noņemtas no šīs ierīces. Atslēgu krātuvē un citās ierīcēs tās paliks; lai tās atgūtu, atbloķējiet vēlreiz.',
  'settings.SecretStoreSettings.remove.c3812fc4': 'Noņemt',
  'settings.SecretStoreSettings.take_the_synced_keys_off.537f867f':
    'Noņemt sinhronizētās atslēgas no šīs ierīces',
  'settings.SecretStoreSettings.turn_off.06f0e210': 'Izslēgt',
  'settings.SecretStoreSettings.the_store_leaves_the_settings.617a2df0':
    'Atslēgu krātuve tiks izņemta no iestatījumiem. Atbloķētajās ierīcēs atslēgas paliks to atslēgu saišķī; pārējās ierīcēs tās būs jāievada ar roku.',
  'settings.SecretStoreSettings.stop_syncing_keys_keeping_them.e20ea31d':
    'Pārtraukt atslēgu sinhronizāciju, saglabājot tās katrā ierīcē',
  'settings.SecretStoreSettings.start_over.5eed7e9f': 'Sākt no jauna',
  'settings.SecretStoreSettings.removes_the_store_from_the.2b150d0f':
    'Izņem atslēgu krātuvi no iestatījumiem visās ierīcēs, lai izveidotu jaunu ar jaunu ieejas frāzi. Šīs ierīces atslēgas paliek šeit.',
  'settings.SecretStoreSettings.remove_the_synced_keys_from.8aac0de2':
    'Noņemt sinhronizētās atslēgas no iestatījumiem',
  'settings.SecretStoreSettings.remove_the_synced_keys_from.b2662195':
    'Noņemt sinhronizētās atslēgas no šīs ierīces',
  'settings.SecretStoreSettings.the_passphrase_and_the_value.33ba68ae':
    'Ieejas frāze un krātuves atslēgas ({value0}) tiks noņemtas no šīs ierīces atslēgu saišķa. Funkcijas, kas tās izmanto, šeit nedarbosies, līdz krātuvi atkal atbloķēsiet.',
  'settings.SecretStoreSettings.turn_off_synced_keys.f0438a6c': 'Izslēgt sinhronizētās atslēgas',
  'settings.SecretStoreSettings.the_store_leaves_the_settings.b87b1814':
    'Atslēgu krātuve tiks izņemta no iestatījumiem visās ierīcēs. Atbloķētajās ierīcēs atslēgas paliks; jauna ierīce tās nesaņems.',
  'settings.SecretStoreSettings.the_store_is_removed_from.7d71216a':
    'Atslēgu krātuve tiks izņemta no iestatījumiem visās ierīcēs kopā ar visām tajā esošajām atslēgām, kuru nav nevienā ierīcē. Šīs ierīces atslēgas paliks.',
  'settings.SecretStoreSettings.off.ca7981b4': 'Izslēgts',
  'settings.SecretStoreSettings.each_device_keeps_its_own.02c01692':
    'Katrai ierīcei ir savas atslēgas, kas ievadītas šajā ierīcē.',
  'settings.SecretStoreSettings.locked_on_this_device.e1223c06': 'Bloķēts šajā ierīcē',
  'settings.SecretStoreSettings.another_device_keeps_keys_in.f266e954':
    'Cita ierīce glabā atslēgas atslēgu krātuvē. Ievadiet tās ieejas frāzi, lai tās būtu arī šeit.',
  'settings.SecretStoreSettings.unlocked_on_this_device.09bd8bd4': 'Atbloķēts šajā ierīcē',
  'settings.SecretStoreSettings.out_of_date.c8f1506a': 'Novecojis',
  'settings.SecretStoreSettings.the_passphrase_was_changed_on.43f18603':
    'Ieejas frāze ir nomainīta citā ierīcē. Šeit jau esošās atslēgas turpina darboties; ievadiet jauno ieejas frāzi, lai atkal saņemtu izmaiņas.',
  'settings.SecretStoreSettings.damaged.3604e21d': 'Bojāts',
  'settings.SecretStoreSettings.the_store_in_the_settings.d9c2c3b8':
    'Iestatījumu faila atslēgu krātuvi nevar atšifrēt, lai gan šajā ierīcē ir pareizā ieejas frāze: failu ir mainījis kas cits, nevis spraudnis. Šīs ierīces atslēgas turpina darboties.',
  'settings.SecretStoreSettings.value_in_the_store_a.02db016b':
    'Atslēgu krātuvē: {value0}. Jebkur spraudnī pievienota vai mainīta atslēga nonāk tajā un kopā ar iestatījumiem sasniedz pārējās jūsu ierīces.',
  'settings.SecretStoreSettings.that_passphrase_does_not_open.525fb3a8':
    'Šī ieejas frāze neatver atslēgu krātuvi.',
  'settings.SecretStoreSettings.the_new_passphrase_as_set.f4e9f983':
    'Jaunā ieejas frāze, kas iestatīta otrā ierīcē.',
  'settings.SecretStoreSettings.the_passphrase_chosen_when_synced.27696e36':
    'Ieejas frāze, kas izvēlēta, ieslēdzot sinhronizētās atslēgas.',
  'settings.SecretStoreSettings.the_two_do_not_match.184006b7': 'Ieejas frāzes nesakrīt.',
  'settings.SecretStoreSettings.at_least_value_characters.0bd5b7d6': 'Vismaz {value0} rakstzīmes.',
  'settings.SecretStoreSettings.synced_keys_are_on_value.406e7e86':
    'Sinhronizētās atslēgas ir ieslēgtas. Atslēgas krātuvē: {value0}.',
  'settings.SecretStoreSettings.synced_keys_could_not_be.162ddd6c':
    'Neizdevās ieslēgt sinhronizētās atslēgas',
  'settings.SecretStoreSettings.unlocked_value_keys_on_this.646c741b':
    'Atbloķēts. Atslēgas šajā ierīcē: {value0}.',
  'settings.SecretStoreSettings.the_store_could_not_be.be373a49':
    'Neizdevās atbloķēt atslēgu krātuvi',
  'settings.SecretStoreSettings.the_passphrase_is_changed_other.b8dd49ec':
    'Ieejas frāze ir nomainīta. Pārējās ierīces to paprasīs.',
  'settings.SecretStoreSettings.the_passphrase_could_not_be.61e326c1':
    'Neizdevās nomainīt ieejas frāzi',
  'settings.SecretStoreSettings.the_keys_could_not_be.a70d217b':
    'Neizdevās noņemt atslēgas no šīs ierīces',
  'settings.SecretStoreSettings.synced_keys_could_not_be.ac40cb3f':
    'Neizdevās izslēgt sinhronizētās atslēgas',
  'settings.SecretStoreSettings.the_store_could_not_be.76043571':
    'Neizdevās noņemt atslēgu krātuvi',
  'settings.SecretsListModal.all_keys.9e5c5da4': 'Visas atslēgas',
  'settings.SecretsListModal.passphrase.e7611f05': 'Ieejas frāze',
  'settings.SecretsListModal.unlock.4ac709aa': 'Atbloķēt',
  'settings.SecretsListModal.open_the_store_here_and.6be7e00a':
    'Atvērt atslēgu krātuvi šeit un parādīt tās atslēgas',
  'settings.SecretsListModal.type_the_passphrase_first.397584ff':
    'Vispirms ierakstiet ieejas frāzi',
  'settings.SecretsListModal.the_synced_store_cannot_be.df30eba8':
    'Sinhronizēto atslēgu krātuvi nevar atšifrēt, tāpēc atslēgas, kas ir tikai tajā, nevar parādīt. Zemāk ir šajā ierīcē esošās atslēgas.',
  'settings.SecretsListModal.hide_the_key.46a22923': 'Paslēpt atslēgu',
  'settings.SecretsListModal.show_the_key.90d90eb7': 'Rādīt atslēgu',
  'settings.SecretsListModal.copy_the_key.30d7860a': 'Kopēt atslēgu',
  'settings.SecretsListModal.no_keys_yet_a_key.9c87ddf6':
    'Vēl nav atslēgu. Šeit parādīsies atslēgas, kas ievadītas jebkurā spraudņa iestatījumu vietā.',
  'settings.SecretsListModal.copy_all.96e3f09a': 'Kopēt visu',
  'settings.SecretsListModal.put_every_key_on_the.a26cf3c7':
    'Pēc brīdinājuma kopēt visas atslēgas starpliktuvē',
  'settings.SecretsListModal.no_key_is_set.f4f5b239': 'Nav iestatīta atslēga',
  'settings.SecretsListModal.copy_every_key.2f918de3': 'Kopēt visas atslēgas',
  'settings.SecretsListModal.on_this_device.38b9d88c': 'Šajā ierīcē',
  'settings.SecretsListModal.synced.5da22fe4': 'Sinhronizēts',
  'settings.SecretsListModal.differs_from_keychain.922767e7': 'Atšķiras no atslēgu saišķa',
  'settings.SecretsListModal.only_in_the_store.9bb2ce40': 'Tikai atslēgu krātuvē',
  'settings.SecretsListModal.not_in_the_store.507fd6ce': 'Nav atslēgu krātuvē',
  'settings.SecretsListModal.store_locked.d47ee0fe': 'Atslēgu krātuve bloķēta',
  'settings.SecretsListModal.not_set.4895f731': 'Nav iestatīts',
  'settings.SecretsListModal.this_device_s_keychain_holds.1b27e956':
    'Šīs ierīces atslēgu saišķī ir cita vērtība, kas mainīta ārpus spraudņa. Tiek izmantota atslēgu krātuves vērtība.',
  'settings.SecretsListModal.in_the_store_but_not.5e27c94a':
    'Ir atslēgu krātuvē, bet nav šīs ierīces atslēgu saišķī. Spraudnis to tik un tā izmanto.',
  'settings.SecretsListModal.set_on_this_device_and.db43f1dd':
    'Iestatīta šajā ierīcē, bet nav atslēgu krātuvē. Iestatiet to vēlreiz, lai tā tur nonāktu.',
  'settings.SecretsListModal.not_used_by_any_setting.85faf2ac':
    'Šajā ierīcē to neizmanto neviens iestatījums',
  'settings.SecretsListModal.updated_value.51194723': 'Atjaunināts: {value0}',
  'settings.SecretsListModal.every_key_that_is_set.19a2b157':
    'Visas iestatītās atslēgas rindās “nosaukums = vērtība” — paroļu pārvaldniekam vai ielīmēšanai citā lietotnē.',
  'settings.SecretsListModal.every_key_listed_here_value.a6aac65e':
    'Visas šeit redzamās atslēgas (skaits: {value0}) nonāks starpliktuvē kā vienkāršs teksts, ko var nolasīt jebkura šīs ierīces lietotne. ',
  'settings.SecretsListModal.it_is_cleared_from_the.06480e6f':
    'Pēc minūtes tās tiks izdzēstas no starpliktuves, ja vēl tur būs.',
  'settings.SecretsListModal.on_this_device_it_stays.57af8178':
    'Šajā ierīcē tās paliks starpliktuvē, līdz nokopēsiet ko citu.',
  'settings.SecretsListModal.synced_keys_are_out_of.408b671b':
    'Sinhronizētās atslēgas šeit ir novecojušas',
  'settings.SecretsListModal.synced_keys_are_locked_on.3cab7b24':
    'Sinhronizētās atslēgas šajā ierīcē ir bloķētas',
  'settings.SecretsListModal.that_passphrase_does_not_open.525fb3a8':
    'Šī ieejas frāze neatver atslēgu krātuvi.',
  'settings.SecretsListModal.the_store_may_hold_keys.5b2f6105':
    'Atslēgu krātuvē var būt atslēgas, kuru šajā ierīcē nav. Arī to nosaukumi ir šifrēti, tāpēc sarakstā tie parādīsies pēc atbloķēšanas.',
  'settings.SecretsListModal.the_store_could_not_be.bafdcd54':
    'Neizdevās atbloķēt atslēgu krātuvi.',
  'settings.SyncSettings.waiting_for_you.9f760ab2': 'Gaida jūs',
  'settings.SyncSettings.code_that_came_from_another.89b6b46f':
    'Kods no citas ierīces un privāti faili, uz kuriem ir saites koplietotā piezīmē.',

  'settings.SyncSettings.view_the_exact_incoming_version.6497a546':
    'Skatīt tieši to versiju, kas saņemta',

  'settings.SyncSettings.allow_or_deny_this_file.5d819259':
    'Atļaut vai aizliegt šo failu šim savienojumam',
  'settings.SyncSettings.connections.dc273117': 'Savienojumi',
  'settings.SyncSettings.each_connection_works_on_its.4a88585e':
    'Katrs savienojums darbojas atsevišķi. Atvienojot visi faili paliek šajā ierīcē.',
  'settings.SyncSettings.no_connections_yet.8697571e': 'Pagaidām nav savienojumu',
  'settings.SyncSettings.paste_a_token_or_scan.257b9a79':
    'Lai izveidotu savienojumu, ielīmējiet marķieri vai skenējiet QR kodu.',
  'settings.SyncSettings.sync_this_connection_now.52cd5ea4': 'Sinhronizēt šo savienojumu tūlīt',
  'settings.SyncSettings.pause_share_deleted_files_disconnect.20903c85':
    'Pauze, kopīgošana, izdzēstie faili, atvienošana',
  'settings.SyncSettings.connect_to_a_server.232ac7de': 'Izveidot savienojumu ar serveri',
  'settings.SyncSettings.by_a_token_you_were.d2dab8e7':
    'Ar jums iedotu marķieri: ielīmējiet vai noskenējiet to.',
  'settings.SyncSettings.connect.c0e20f6d': 'Savienot…',
  'settings.SyncSettings.paste_a_token_for_a.256b8463':
    'Ielīmēt servera, mapes vai grupas marķieri',
  'settings.SyncSettings.file_exchange_is_opening_connections.980fe6d6':
    'Tiek atvērta failu apmaiņa. Savienojumi, kuriem jāpievērš uzmanība, savus failus patur šeit.',
  'settings.SyncSettings.sync_is_opening_if_it.1225ed54':
    'Tiek atvērta sinhronizācija. Ja to nevar atvērt, restartējiet Obsidian un mēģiniet vēlreiz.',
  'settings.SyncSettings.the_whole_vault.0a409543': 'visa krātuve',
  'settings.SyncSettings.deleted_value_from_the_server.70376e92':
    '{value0} ir izdzēsts no servera. Faili paliek šajā ierīcē.',
  'settings.SyncSettings.keep_syncing_into_the_same.12873e9a':
    'Turpināt sinhronizēt tajā pašā lokālajā mapē',
  'settings.SyncSettings.follow_moved_folder.bba3cc92': 'Sekot pārvietotajai mapei',
  'settings.SyncSettings.restore_from_the_server.6186b8b7': 'Atjaunot no servera',
  'settings.SyncSettings.resume.d640c742': 'Atsākt',
  'settings.SyncSettings.pause.858e4ba7': 'Pauzēt',
  'settings.SyncSettings.share.51fc2d24': 'Kopīgot…',
  'settings.SyncSettings.deleted_files.5352e2e9': 'Izdzēstie faili',
  'settings.SyncSettings.what_this_device_syncs.979d00ce': 'Ko šī ierīce sinhronizē',
  'settings.SyncSettings.disconnect.f1142965': 'Atvienot…',
  'settings.SyncSettings.delete_from_the_server.b3acd04d': 'Dzēst no servera…',
  'settings.SyncSettings.delete_from_the_server_read.5f7e4370':
    'Dzēst no servera: tikai lasīšanas piekļuve',
  'settings.SyncSettings.delete_from_the_server_unavailable.516a170e':
    'Dzēst no servera: nav pieejams; pārbaudiet savienojumu ar serveri un tā versiju',
  'settings.SyncSettings.the_file_could_not_be.accad798':
    'Failu neizdevās atvērt. Tā saturs ir saglabāts. Mēģiniet vēlreiz, kad serveris būs pieejams.',
  'settings.SyncSettings.incoming_changes_could_not_be.24745c6e':
    'Ienākošās izmaiņas neizdevās atvērt. Lai mēģinātu vēlreiz, no jauna atveriet sinhronizācijas iestatījumus.',
  'settings.TaskLabelsSettings.labels.934b8899': 'Etiķetes',
  'settings.TaskLabelsSettings.labels_are_read_from_a.310aa3b6':
    'Etiķetes tiek nolasītas no uzdevuma īpašības: vienas vērtības vai vērtību saraksta. Katrai etiķetei var piešķirt krāsu; pārējās ir pelēkas.',
  'settings.TaskLabelsSettings.label_property.2b08cac9': 'Etiķešu īpašība',
  'settings.TaskLabelsSettings.the_task_property_labels_are.5b8a2eb7':
    'Uzdevuma īpašība, no kuras nolasa etiķetes. Noklusējums: labels.',
  'settings.TaskLabelsSettings.priority_property.1588ceb0': 'Prioritātes īpašība',
  'settings.TaskLabelsSettings.the_task_property_priority_is.19d87f4b':
    'Uzdevuma īpašība prioritātes nolasīšanai un saglabāšanai. Noklusējums: priority. Tas nemaina īpašības, kurām ir logrīki.',
  'settings.TaskLabelsSettings.priority.3092a5f0': 'priority',
  'settings.TaskLabelsSettings.add_a_label.43db67d6': 'Pievienot etiķeti',
  'settings.TaskLabelsSettings.to_colour_a_label_before.7f8888f5':
    'Lai piešķirtu etiķetei krāsu, pirms to izmanto kāds uzdevums.',
  'settings.TaskLabelsSettings.label.0e66373f': 'Etiķete',
  'settings.TaskLabelsSettings.add.9fd728c6': 'Pievienot',
  'settings.TaskLabelsSettings.add_this_label_to_the.b2c3c5b9': 'Pievienot šo etiķeti sarakstam',
  'settings.TasksSettings.tasks_folder.9c703cd1': 'Uzdevumu mape',
  'settings.TasksSettings.optional_folder_path_to_store.68deedd3':
    'Neobligāts ceļš uz uzdevumu failu mapi (noklusējums: "Tasks").',
  'settings.TasksSettings.enter_tasks_folder_path.685fec4a': 'Ievadīt uzdevumu mapes ceļu',
  'settings.TasksSettings.tasks_time_choices.97d2bb52': 'Uzdevumu laika varianti',
  'settings.TasksSettings.optional_comma_separated_list_of.352a5929':
    'Neobligāts, ar komatu atdalīts uzdevumu laika variantu saraksts (piemēram, "09:00,12:00,18:00").',
  'settings.TasksSettings.e_g.4c04e29e': 'piem. {literal0}',
  'settings.TasksSettings.tasks_date_choices.56987dbf': 'Uzdevumu datuma varianti',
  'settings.TasksSettings.optional_comma_separated_list_of.8d60bd5e':
    'Neobligāts, ar komatu atdalīts uzdevumu datumu variantu saraksts (piemēram, "Today,Tomorrow,Next Week").',
  'settings.TasksSettings.e_g_today_tomorrow_next.675fc3c0': 'piem. {literal0}',
  'settings.TasksSettings.tasks_recurrence_choices.5933e491': 'Uzdevumu atkārtošanas varianti',
  'settings.TasksSettings.optional_comma_separated_list_of.f364b641':
    'Neobligāts, ar komatu atdalīts uzdevumu atkārtošanas variantu saraksts (piemēram, "Daily,Weekly,Monthly").',
  'settings.TasksSettings.e_g_daily_weekly_monthly.1a1c72f3': 'piem. {literal0}',
  'settings.TasksSettings.busy_day_threshold.ebd745bf': 'Noslogotas dienas slieksnis',
  'settings.TasksSettings.number_of_tasks_in_a.def227ff':
    'Uzdevumu skaits, no kura diena tiek uzskatīta par noslogotu.',
  'settings.TasksSettings.e_g.8c2fb766': 'piem. {literal0}',
  'settings.TasksSettings.week_starts_on_monday.1e6c3ee3': 'Nedēļa sākas pirmdien',
  'settings.TasksSettings.set_the_first_day_of.0426b53c': 'Nedēļas pirmā diena datumu aprēķinos.',
  'settings.TasksSettings.birth_date.5164b245': 'Dzimšanas datums',
  'settings.TasksSettings.where_the_life_layout_of.291ea708':
    'No šī datuma kalendāra bāzes izkārtojums Life sāk skaitīt jūsu nedēļas. Izmanto visas bāzes.',
  'settings.TasksSettings.life_expectancy.da8e9e4d': 'Paredzamais mūža ilgums',
  'settings.TasksSettings.the_years_the_life_layout.4cd598a4':
    'Cik gadu attēlo izkārtojums Life. Kalendāra bāzei skata opcijās var norādīt savu vērtību.',
  'settings.TimeTrackingSettings.time_entry_path_template.b06163ff': 'Laika ieraksta ceļa veidne',
  'settings.TimeTrackingSettings.template_for_new_time_entry.ef1556e8':
    'Jaunu laika ierakstu failu ceļu veidne. Mainīgie: {literal0}, {literal1}, {literal2}, {literalDate}.',
  'settings.TimeTrackingSettings.e_g_time_date_yyyy.dfcd03ce': 'piem. {literal2}',
  'settings.TimeTrackingSettings.trackable_note_types.4b331926': 'Uzskaitāmie piezīmju tipi',
  'settings.TimeTrackingSettings.comma_separated_note_types_that.e5d132fd':
    'Ar komatu atdalīti piezīmju tipi, kuru galvenē tiek rādīta taimera poga (piemēram, task,project).',
  'settings.TimeTrackingSettings.e_g_task.1c985447': 'piem. {literal0}',
  'settings.TimeTrackingSettings.track_all_notes.41a2243c': 'Uzskaitīt laiku visām piezīmēm',
  'settings.TimeTrackingSettings.show_the_timer_button_in.983d0303':
    'Rādīt taimera pogu visu piezīmju galvenē neatkarīgi no tipa.',
  'settings.TransferSettings.send_to_another_device.71ef2876': 'Sūtīt uz citu ierīci',
  'settings.TransferSettings.tick_what_should_travel_what.be4e856b':
    'Atzīmējiet, ko pārsūtīt. Izvēlēto var nodot kā QR kodu, ielīmējamu tekstu vai nosūtāmu failu.',
  'settings.TransferSettings.include_keys.f7508fd4': 'Iekļaut atslēgas',
  'settings.TransferSettings.api_keys_travel_with_whatever.8cb769f9':
    'API atslēgas tiek pārsūtītas kopā ar to, kam tās vajadzīgas. Pārsūtījumu ar atslēgu aizsargā vienreizējs kods, ko parāda šeit un ievada otrā ierīcē.',
  'settings.TransferSettings.what_to_send.bceb988a': 'Ko sūtīt',
  'settings.TransferSettings.clear.83b12c22': 'Notīrīt',
  'settings.TransferSettings.select_all.1fc9a387': 'Atlasīt visu',
  'settings.TransferSettings.send_nothing.1bc92d8a': 'Neko nesūtīt',
  'settings.TransferSettings.send_everything_listed_here.f1ac2a00': 'Sūtīt visu šeit norādīto',
  'settings.TransferSettings.send_everything_under_value.1db19fa3': 'Sūtīt visu sadaļā {value0}',
  'settings.TransferSettings.send_value.c229d699': 'Sūtīt {value0}',
  'settings.TransferSettings.carries_a_key.0d090cb4': 'Ietver atslēgu',
  'settings.TransferSettings.send_all_of_the_value.f01a8818': 'Sūtīt visu: {value0}',
  'settings.TransferSettings.nothing_here_can_be_transferred.49a46df4':
    'Šeit vēl neko nevar pārsūtīt.',
  'settings.TransferSettings.preview.324b134f': 'Priekšskatījums',
  'settings.TransferSettings.see_exactly_what_would_be.5a694fa9':
    'Apskatīt, kas tieši tiks nosūtīts',
  'settings.TransferSettings.choose_something_to_send_first.5fde4c03':
    'Vispirms izvēlieties, ko sūtīt',
  'settings.TransferSettings.send.f6f4688f': 'Sūtīt',
  'settings.TransferSettings.hand_what_you_chose_to.f4aa3506': 'Nodot izvēlēto otrai ierīcei',
  'settings.TransferSettings.receive_from_another_device.955f97bb': 'Saņemt no citas ierīces',
  'settings.TransferSettings.read_the_codes_the_other.7d52f77b':
    'Nolasiet kodus, ko rāda otra ierīce. Nekas netiek ierakstīts, kamēr neesat apskatījis saņemto.',
  'settings.TransferSettings.read_a_transfer.da2dcc0f': 'Nolasīt pārsūtījumu',
  'settings.TransferSettings.camera_a_photo_of_the.d9996865':
    'Kamera, koda fotoattēls, fails vai pats teksts.',
  'settings.TransferSettings.scan.ea1c510d': 'Skenēt',
  'settings.TransferSettings.read_a_transfer_from_another.60d1c2f6':
    'Nolasīt pārsūtījumu no citas ierīces',
  'settings.TransferSettings.notes.8a7525b1': 'Piezīmes',
  'settings.TransferSettings.money_and_time.ebb5a49d': 'Nauda un laiks',
  'settings.TransferSettings.agents.279b44d2': 'Aģenti',
  'settings.TransferSettings.buttons.d452583a': 'Pogas',
  'settings.TransferSettings.data.cec3a9b8': 'Dati',
  'settings.TransferSettings.nothing_selected_yet.d6f9822a': 'Vēl nekas nav atlasīts.',
  'settings.TransferSettings.fits_in_one_code.324a2a38': 'Ietilpst vienā kodā.',
  'settings.TransferSettings.takes_value_codes_shown_one.8b7b80a4':
    'Vajadzīgo kodu skaits: {value0}; tie tiks rādīti cits pēc cita.',
  'settings.TransferSettings.takes_value_codes_too_many.304d8234':
    'Vajadzīgo kodu skaits: {value0}. Tas ir par daudz fotografēšanai, tāpēc jāsūta kā teksts vai fails.',
  'settings.TransferSettings.applied_value.d4ffb612': 'Lietots: {value0}.',
  'settings.TransferSettings.value_could_not_be_stored.cf4fe457':
    'Neizdevās saglabāt {value0}: Obsidian nepieņem nosaukumu, ko tam izmanto šī krātuve.',
  'settings.TransferSettings.value_could_not_be_written.93eaa96e': 'Neizdevās ierakstīt {value0}.',
  'settings.ai.AgentEditorModal.agent_value.c67844d1': 'Aģents: {value0}',
  'settings.ai.AgentEditorModal.agent.11b39c93': 'Aģents',
  'settings.ai.AgentEditorModal.name.dcd1d522': 'Nosaukums',
  'settings.ai.AgentEditorModal.shown_in_the_agent_picker.fad20e51': 'Redzams aģenta izvēlē.',
  'settings.ai.AgentEditorModal.description.526e0087': 'Apraksts',
  'settings.ai.AgentEditorModal.tells_other_agents_what_this.f64bf342':
    'Paskaidro citiem aģentiem, kam šis ir paredzēts.',
  'settings.ai.AgentEditorModal.utility_agent.e8384fe8': 'Palīgaģents',
  'settings.ai.AgentEditorModal.hidden_from_the_chat_picker.a9f2b9dc':
    'Sarunas aģenta izvēlē netiek rādīts. Joprojām pieejams skriptiem, deleģēšanai un melnrakstu pārskatīšanai.',
  'settings.ai.AgentEditorModal.model.5e2c614c': 'Modelis',
  'settings.ai.AgentEditorModal.the_model_this_agent_runs.d092d7ab':
    'Modelis, ko izmanto šis aģents.',
  'settings.ai.AgentEditorModal.fallback_model.ed293bb6': 'Rezerves modelis',
  'settings.ai.AgentEditorModal.offered_as_a_retry_when.3264a4a0':
    'Tiek piedāvāts atkārtotam mēģinājumam, ja pieprasījums neizdodas. Deleģētos darbos, kur neviens nevar nospiest pogu, tiek izmantots automātiski.',
  'settings.ai.AgentEditorModal.background_model.905a0833': 'Fona modelis',
  'settings.ai.AgentEditorModal.for_naming_and_compacting_this.772ec428':
    'Šī aģenta sarunu nosaukumiem, kopsavilkumiem un atstāstiem. Ja nav iestatīts, izmanto spraudņa kopīgo fona modeli; ja nav arī tā — pašas sarunas modeli.',
  'settings.ai.AgentEditorModal.they_read_this_agent_s.81992c4a':
    'Tie lasa šī aģenta sarunas šādā secībā, un katrs saņem iepriekšējā rezultātu: jūsu ziņojumus, pirms tos lasa aģents, tā atbildes, pirms tās tiek atstātas, vai abus. Aģents izsaka savu viedokli; skripts pieņem lēmumu. Sarunai var būt savs saraksts.',
  'settings.ai.AgentEditorModal.blocks_are_joined_in_order.b7a98cc9':
    'Bloki tiek savienoti secīgi ar tukšu rindu starp tiem. Šodienas datumam izmantojiet {value0}.',
  'settings.ai.AgentEditorModal.block_value.dd05ec6a': 'Bloks {value0}',
  'settings.ai.AgentEditorModal.move_up.c66feb5e': 'Pārvietot uz augšu',
  'settings.ai.AgentEditorModal.move_down.40bb50da': 'Pārvietot uz leju',
  'settings.ai.AgentEditorModal.remove.c3812fc4': 'Noņemt',
  'settings.ai.AgentEditorModal.path_to_note.ef6763e6': 'Ceļš uz piezīmi...',
  'settings.ai.AgentEditorModal.instructions_for_this_agent.6ef9a0d2': 'Norādījumi šim aģentam...',
  'settings.ai.AgentEditorModal.no_prompt_blocks_this_agent.856efff4':
    'Nav uzvedņu bloku. Šis aģents darbojas bez saviem norādījumiem.',
  'settings.ai.AgentEditorModal.add_text_block.4b0903f4': 'Pievienot teksta bloku',
  'settings.ai.AgentEditorModal.append_a_block_of_instructions.b6b6e5b8':
    'Pievienot šeit rakstītu norādījumu bloku',
  'settings.ai.AgentEditorModal.add_note_block.34512584': 'Pievienot piezīmes bloku',
  'settings.ai.AgentEditorModal.append_a_block_read_from.f3396cf7':
    'Pievienot bloku, ko nolasa no krātuves piezīmes',
  'settings.ai.AgentEditorModal.permission_mode.c7a8e6db': 'Atļauju režīms',
  'settings.ai.AgentEditorModal.what_this_agent_may_do.5022e01c':
    'Ko šis aģents drīkst darīt bez jautāšanas.',
  'settings.ai.AgentEditorModal.github_connections.e95944e1': 'GitHub savienojumi',
  'settings.ai.AgentEditorModal.off_no_access_ask_approve.d4da8c61':
    'Izslēgts — nav piekļuves. Jautāt — katra darbība jāapstiprina interaktīvā sarunā. Ieslēgts — lietot bez jautāšanas. Jauni savienojumi visos serveros sākumā ir izslēgti. Šī izvēle neieslēdz izslēgtu rīku.',
  'settings.ai.AgentEditorModal.github_com.3aeb0024': 'github.com',
  'settings.ai.AgentEditorModal.unavailable_connection_value.795252e1':
    'Nav pieejams savienojums: {value0}',
  'settings.ai.AgentEditorModal.this_agent_refers_to_a.48e627ef':
    'Šis aģents atsaucas uz savienojumu, kura šajā ierīcē nav. Pārsūtiet savienojumu vai atstājiet to izslēgtu.',
  'settings.ai.AgentEditorModal.scope.b073f6c6': 'Tvērums',
  'settings.ai.AgentEditorModal.where_this_agent_works_by.08d21d74':
    'Kur šis aģents strādā pēc noklusējuma. Deleģēts darbs saņem arī visu, kas bija atvērts sarunā, no kuras tas deleģēts.',
  'settings.ai.AgentEditorModal.tools.ea93d6a2': 'Rīki',
  'settings.ai.AgentEditorModal.off_unavailable_ask_needs_approval.845b7983':
    'Izslēgts = nav pieejams. Jautāt = vajadzīgs apstiprinājums. Auto = izpilda patstāvīgi. Failu rīki vienmēr ir pieejami, un tos nosaka iepriekš norādītais atļauju režīms.',
  'settings.ai.AgentEditorModal.offer_tools.677c3882': 'Rīku piedāvāšana',
  'settings.ai.AgentEditorModal.by_section_the_agent_sees.636028d7':
    'Pa sadaļām: aģents redz vienu ierakstu par katru sadaļu ar tās mērķi un atver sadaļu, kad tā vajadzīga. Visi uzreiz: katrs ieslēgtais rīks tiek piedāvāts jau no sākuma.',
  'settings.ai.AgentEditorModal.skills.66d0f523': 'Prasmes',
  'settings.ai.AgentEditorModal.which_skills_this_agent_can.a35316d3':
    'Kuras prasmes šis aģents var izmantot. Šeit ieslēgta prasme darbojas neatkarīgi no tā, kur atrodas tās piezīme.',

  'settings.ai.AgentEditorModal.delegation_depth.29ea0156': 'Deleģēšanas dziļums',
  'settings.ai.AgentEditorModal.how_far_this_agent_may.3ae4d41e':
    'Cik dziļi šis aģents drīkst deleģēt. 0 pilnībā noņem deleģēšanas rīku.',
  'settings.ai.AgentEditorModal.basic.0e35f6e9': 'Pamatiestatījumi',
  'settings.ai.AgentEditorModal.prompts.5f2e66e6': 'Uzvednes',
  'settings.ai.AgentEditorModal.memory.c3963aed': 'Atmiņa',
  'settings.ai.AgentEditorModal.access.ec5ba0ab': 'Piekļuve',
  'settings.ai.AgentEditorModal.delegation.a6d910ba': 'Deleģēšana',
  'settings.ai.AgentEditorModal.text.71988c4d': 'Teksts',
  'settings.ai.AgentEditorModal.note.d8da2c49': 'Piezīme',
  'settings.ai.AgentEditorModal.all_skills.78abcbbf': 'Visas prasmes',
  'settings.ai.AgentEditorModal.no_skills.5083cd4b': 'Nav prasmju',
  'settings.ai.AgentEditorModal.only_selected.c1792bfe': 'Tikai atlasītās',
  'settings.ai.AgentEditorModal.cannot_delegate.6a16ca61': 'Nevar deleģēt',
  'settings.ai.AgentEditorModal.level.3292ae98': '1 līmenis',
  'settings.ai.AgentEditorModal.levels.8b7cdd29': '2 līmeņi',
  'settings.ai.AgentEditorModal.levels.93b1554a': '3 līmeņi',
  'settings.ai.AgentEditorModal.off.ca7981b4': 'Izslēgts',
  'settings.ai.AgentEditorModal.ask.b8c209cd': 'Jautāt',
  'settings.ai.AgentEditorModal.on.13001175': 'Ieslēgts',
  'settings.ai.AgentMemoryEditor.what_this_agent_was_asked.66974c2c':
    'Tas, ko šim aģentam lūgts atcerēties. To redz tikai šis aģents: atmiņa tiek pievienota tā sistēmas uzvednei pēc atmiņas veidnes vispārīgajos MI iestatījumos. Aģents pievieno un maina ierakstus ar rīku remember un noņem tos ar forget; abus var izslēgt cilnē “Piekļuve”.',
  'settings.ai.AgentMemoryEditor.added_value.29f396e2': 'Pievienots {value0}',
  'settings.ai.AgentMemoryEditor.forget_this_item.5fddee9d': 'Dzēst šo ierakstu no atmiņas',
  'settings.ai.AgentMemoryEditor.nothing_remembered_yet_ask_the.bc8e1ea6':
    'Vēl nekas nav iegaumēts. Palūdziet aģentam sarunā kaut ko atcerēties vai pievienojiet to šeit.',
  'settings.ai.AgentMemoryEditor.something_this_agent_should_remember.d49c6b77':
    'Kas šim aģentam jāatceras...',
  'settings.ai.AgentMemoryEditor.add.9fd728c6': 'Pievienot',
  'settings.ai.AgentMemoryEditor.add_this_line_to_the.7ca78ec8':
    'Pievienot šo rindu aģenta atmiņai',
  'settings.ai.AgentsSettings.an_agent_is_a_model.148349b4':
    'Aģents ir modelis, norādījumu kopums un tas, ko tam atļauts darīt. Katra saruna notiek ar kādu aģentu; skripti un citi aģenti var tam deleģēt darbu.',
  'settings.ai.AgentsSettings.default.37a8eec1': 'noklusējums',
  'settings.ai.AgentsSettings.utility.57ffcc28': 'palīgaģents',
  'settings.ai.AgentsSettings.duplicate_this_agent.1e1d9501': 'Dublēt šo aģentu',
  'settings.ai.AgentsSettings.the_last_agent_cannot_be.c57e2a82':
    'Pēdējo aģentu nevar dzēst — sarunām vajadzīgs vismaz viens aģents',
  'settings.ai.AgentsSettings.delete_this_agent.0ba11bd2': 'Dzēst šo aģentu',
  'settings.ai.AgentsSettings.add_agent.d3e039d4': 'Pievienot aģentu',
  'settings.ai.AgentsSettings.create_an_agent_and_open.fd458de1':
    'Izveidot aģentu un atvērt to rediģēšanai',
  'settings.ai.AgentsSettings.delete_agent.602cc4da': 'Dzēst aģentu',
  'settings.ai.AgentsSettings.delete_value_chats_still_running.80b7b7d4':
    'Vai dzēst {value0}? Sarunas, kas to vēl izmanto, pāries uz noklusējuma aģentu. Šo darbību nevar atsaukt.',
  'settings.ai.AgentsSettings.a_utility_agent_cannot_be.3315c30d':
    'Palīgaģents nevar būt noklusējuma aģents — sarunās tas ir paslēpts',
  'settings.ai.AgentsSettings.already_the_default_agent.28842ed7': 'Jau ir noklusējuma aģents',
  'settings.ai.AgentsSettings.make_this_the_default_agent.4e646862':
    'Iestatīt kā noklusējuma aģentu jaunām sarunām',
  'settings.ai.AgentsSettings.no_model.f62c7d17': 'nav modeļa',
  'settings.ai.AgentsSettings.whole_vault.18d9a3b5': 'visa krātuve',
  'settings.ai.AgentsSettings.no_scope.cc0ca29a': 'nav tvēruma',

  'settings.ai.GeneralSettings.ai_agent.b48c8be3': 'MI aģents',
  'settings.ai.GeneralSettings.enable_ai_agent_features_including.f1bb9425':
    'Ieslēgt MI aģenta funkcijas, arī sarunu sānjoslu.',
  'settings.ai.GeneralSettings.the_ai_agent_is_off.e967af23':
    'MI aģents ir izslēgts. Ieslēdziet to cilnē “Vispārīgi”.',
  'settings.ai.GeneralSettings.keep_running_in_background_while.32440789':
    'Turpināt darbu fonā, kamēr aģenti strādā',
  'settings.ai.GeneralSettings.play_silent_audio_while_a.325ce1f2':
    'Atskaņot klusu audio, kamēr aģents strādā. Var patērēt vairāk akumulatora; darbība fonā ir atkarīga no sistēmas.',
  'settings.ai.GeneralSettings.keep_running_in_background_always.ea405fee':
    'Vienmēr turpināt darbu fonā',
  'settings.ai.GeneralSettings.play_silent_audio_even_when.1582869f':
    'Atskaņot klusu audio arī tad, kad aģenti nestrādā. Pēc noklusējuma izslēgts; var patērēt vairāk akumulatora.',
  'settings.ai.GeneralSettings.key_destinations.fe672569': 'Atļautie atslēgu saņēmēji',
  'settings.ai.GeneralSettings.review_addresses_changed_outside_this.3108ccee':
    'Skatiet, kur tiek sūtītas atslēgas, un atļaujiet sūtīt saglabātās atslēgas uz citām adresēm.',
  'settings.ai.GeneralSettings.review.aff0766a': 'Pārskatīt',
  'settings.ai.GeneralSettings.review_and_confirm_where_this.d9c7c591':
    'Pārskatīt un apstiprināt, kur šī ierīce sūta atslēgas',
  'settings.ai.GeneralSettings.chat_storage.b1ad73cf': 'Sarunu glabāšana',
  'settings.ai.GeneralSettings.chat_path_template.306fa23b': 'Sarunas ceļa veidne',
  'settings.ai.GeneralSettings.path_template_for_chat_files.68eb138e':
    'Sarunu failu ceļu veidne. Mainīgie: {value0}, {value1}.',
  'settings.ai.GeneralSettings.ai_chats.f579b34b': 'AI/Chats',
  'settings.ai.GeneralSettings.rewind_space_mb.a3eaae55': 'Vieta failu atjaunošanai (MB)',
  'settings.ai.GeneralSettings.how_much_room_on_this.f5c80989':
    'Vieta, ko šajā ierīcē drīkst aizņemt kopijas, no kurām saruna var atjaunot aģenta mainītos failus. Vispirms kopijas zaudē sarunas, kurās visilgāk nav rakstīts. Ja vērtība ir 0, nekas netiek glabāts un sarunas nevar atgriezt atpakaļ.',
  'settings.ai.GeneralSettings.migrate_chats.cd7a094d': 'Pārvietot sarunas',
  'settings.ai.GeneralSettings.move_existing_chat_files_to.6ae0ce3b':
    'Pārvietot esošos sarunu failus atbilstoši pašreizējai ceļa veidnei.',
  'settings.ai.GeneralSettings.migrating.e3c84baf': 'Pārvieto...',
  'settings.ai.GeneralSettings.migrate.f988ed29': 'Pārvietot',
  'settings.ai.GeneralSettings.move_existing_chat_files_to.2048cf22':
    'Pārvietot esošos sarunu failus atbilstoši iepriekš norādītajai veidnei',
  'settings.ai.GeneralSettings.comment_agent.42067bbf': 'Komentāru aģents',
  'settings.ai.GeneralSettings.which_agent_answers_comment_chats.d8ddd0b0':
    'Kurš aģents atbild komentāru sarunās. Tiek piedāvāti arī palīgaģenti — komentāriem jau izveidotais ir viens no tiem.',
  'settings.ai.GeneralSettings.comment_folder.0f39b86a': 'Komentāru mape',
  'settings.ai.GeneralSettings.where_comment_chats_are_stored.dcd58501':
    'Kur tiek glabātas komentāru sarunas',
  'settings.ai.GeneralSettings.ai_comments.e01654c6': 'AI/Comments',
  'settings.ai.GeneralSettings.skills.66d0f523': 'Prasmes',
  'settings.ai.GeneralSettings.skills_folder.bc563bf9': 'Prasmju mape',
  'settings.ai.GeneralSettings.skills_here_are_offered_to.32a3926b':
    'Šeit esošās prasmes tiek piedāvātas visiem aģentiem. No citām vietām tiek piedāvātas tikai prasmes sarunas tvērumā; pirms citas prasmes ielādes tiek jautāts. Aģenta prasmju izvēle joprojām ir spēkā.',
  'settings.ai.GeneralSettings.ai_skills.cebb9b9a': 'AI/Skills',
  'settings.ai.GeneralSettings.integrations.090512d9': 'Integrācijas',
  'settings.ai.GeneralSettings.brave_search_api_key.309e5bff': 'Brave Search API atslēga',
  'settings.ai.GeneralSettings.stored_securely_in_keychain.0d11e7d5':
    'Droši glabājas atslēgu saišķī.',
  'settings.ai.GeneralSettings.secrets.d8707d41': 'Noslēpumi',

  'settings.ai.GeneralSettings.unnamed.9edb143e': '(bez nosaukuma)',
  'settings.ai.GeneralSettings.secret_name.5cdf573b': 'Noslēpuma nosaukums',
  'settings.ai.GeneralSettings.value.fb2e2c72': 'Vērtība...',
  'settings.ai.GeneralSettings.allowed_addresses.0479f7eb': 'Atļautās adreses',
  'settings.ai.GeneralSettings.add_an_address_from_a.f1ab507c':
    'Adresi var pievienot pieprasījuma apstiprinājumā. Katrs pieprasījums ar saglabātu atslēgu joprojām prasa apstiprinājumu.',
  'settings.ai.GeneralSettings.remove.c3812fc4': 'Noņemt',
  'settings.ai.GeneralSettings.remove_this_address_from_the.e14aba72':
    'Noņemt šo adresi no atslēgai atļauto adrešu saraksta',
  'settings.ai.GeneralSettings.none_yet.adb85cf2': 'Vēl nav',
  'settings.ai.GeneralSettings.remove_this_secret.42b31675': 'Noņemt šo noslēpumu',
  'settings.ai.GeneralSettings.cancel_leave_the_stored_value.ab838eaa':
    'Atcelt — atstāt saglabāto vērtību nemainītu',
  'settings.ai.GeneralSettings.add_secret.f57a23c6': 'Pievienot noslēpumu',
  'settings.ai.GeneralSettings.add_another_named_secret.16c8806f':
    'Pievienot vēl vienu noslēpumu ar nosaukumu',
  'settings.ai.GeneralSettings.providers.996c32b3': 'Pakalpojuma sniedzēji',
  'settings.ai.GeneralSettings.base_url.70589413': 'Bāzes URL',
  'settings.ai.GeneralSettings.openai_compatible_api_endpoint.7e47af2e':
    'Ar OpenAI saderīgs API galapunkts.',
  'settings.ai.GeneralSettings.fetch_models_from_api.f5eaa7ef': 'Ielādēt modeļus no API',
  'settings.ai.GeneralSettings.add_model_manually.c42ee506': 'Pievienot modeli manuāli',

  'settings.ai.GeneralSettings.filter_models.e91fd9af': 'Filtrēt modeļus...',
  'settings.ai.GeneralSettings.reasoning.0c4d01e8': 'spriešana',
  'settings.ai.GeneralSettings.no_models_yet.36604ff4': 'Vēl nav modeļu.',
  'settings.ai.GeneralSettings.add_another_provider.91f9cd40':
    'Pievienot vēl vienu pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.no_providers_yet.55327313': 'Vēl nav pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.any_service_that_speaks_the.e99bc8c8':
    'Jebkurš pakalpojums, kas atbalsta OpenAI API: tā adrese, atslēga un modeļi.',
  'settings.ai.GeneralSettings.add_provider.8cd1856b': 'Pievienot pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.add_another_openai_compatible_provider.14842bd7':
    'Pievienot vēl vienu ar OpenAI saderīgu pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.background_model.eefa747e': 'Fona modelis',
  'settings.ai.GeneralSettings.chat_models_are_chosen_per.1867a8fa':
    'Sarunas modeli izvēlas katram aģentam cilnē “Aģenti”. Šo modeli spraudnis izmanto savam darbam fonā — sarunu nosaukumiem, kopsavilkumiem un atstāstiem.',
  'settings.ai.GeneralSettings.auxiliary_model.6c245762': 'Palīgmodelis',
  'settings.ai.GeneralSettings.used_for_chat_titles_and.d3db0143':
    'Sarunu nosaukumiem, kopsavilkumiem un atstāstiem. Ja nav izvēlēts, tiek izmantots pašas sarunas modelis; aģentam var norādīt savu, un tam ir priekšroka.',
  'settings.ai.GeneralSettings.sequential_auxiliary.f9fb6da7': 'Palīguzdevumi pēc kārtas',
  'settings.ai.GeneralSettings.run_auxiliary_tasks_after_the.d26cd159':
    'Izpildīt palīguzdevumus pēc tam, kad galvenais modelis ir pabeidzis. Ieslēdziet lokāliem modeļiem ar ierobežotu caurlaidspēju.',
  'settings.ai.GeneralSettings.when_a_request_fails.8adc1690': 'Kad pieprasījums neizdodas',
  'settings.ai.GeneralSettings.retry_builtin_and_patterns':
    'Atkārtot pēc īslaicīgām kļūmēm un kļūdām, kuru teksts atbilst paraugam.',
  'settings.ai.GeneralSettings.retry_no_limit': 'Bez ierobežojuma',
  'settings.ai.GeneralSettings.retry_no_limit_desc':
    'Turpināt mēģināt, līdz apturat pieprasījumu vai nosūtāt citu ziņojumu.',
  'settings.ai.GeneralSettings.retry_wait_seconds':
    'Sekundes pirms nākamā mēģinājuma. Nulle nozīmē uzreiz.',
  'settings.ai.GeneralSettings.retry_increase_wait': 'Katru reizi palielināt gaidīšanas laiku',
  'settings.ai.GeneralSettings.retry_increase_wait_desc':
    'Dubultot gaidīšanas laiku pēc katra mēģinājuma, ne vairāk kā 60 sekundes.',
  'settings.ai.GeneralSettings.retry_patterns': 'Kļūdas teksta paraugi',
  'settings.ai.GeneralSettings.retry_patterns_desc':
    'Pa vienai regulārajai izteiksmei katrā rindā, neņemot vērā reģistru. Tukšs lauks — tikai īslaicīgas kļūdas.',
  'settings.ai.GeneralSettings.retry_invalid_line':
    '{line}. rindā ir nederīga regulārā izteiksme. Pārējās rindas darbojas.',
  'settings.ai.GeneralSettings.only_failures_that_pass_on.40e2ce33':
    'Tiek atkārtots tikai pēc kļūmēm, kas pāriet pašas — pieprasījumu limita, pārslogota pakalpojuma sniedzēja, pārtrūkuša savienojuma. Pēc noraidītas atslēgas vai nederīga pieprasījuma mēģinājums netiek atkārtots.',
  'settings.ai.GeneralSettings.try_again_automatically.84c6a3e7': 'Automātiski mēģināt vēlreiz',
  'settings.ai.GeneralSettings.how_many_further_tries_after.21ca31fd':
    'Cik reižu vēl mēģināt pēc pirmās.',
  'settings.ai.GeneralSettings.first_wait.548b0480': 'Pauze pirms pirmā atkārtotā mēģinājuma',
  'settings.ai.GeneralSettings.seconds_before_the_first_retry.60ee00fb':
    'Sekundes pirms pirmā atkārtotā mēģinājuma. Pirms katra nākamā gaidīšana dubultojas, līdz vienai minūtei.',
  'settings.ai.GeneralSettings.request_timeout_seconds.1b1b1d08': 'Pieprasījuma noildze (sekundēs)',
  'settings.ai.GeneralSettings.wait_for_the_model_to.230c11b5':
    'Cik ilgi gaidīt, līdz modelis izveido savienojumu vai atsūta nākamo atbildes daļu, nevis visu atbildi. 1–3600 sekundes; tukša vērtība atjauno 60. Attiecas uz sarunu un fona modeļiem bez savas noildzes.',
  'settings.ai.GeneralSettings.voice_input.8748f239': 'Balss ievade',
  'settings.ai.GeneralSettings.dictate_into_the_chat_or.6ffa829a':
    'Ieraksts tiek nosūtīts sarunas modelim, kas spēj atšifrēt runu.',
  'settings.ai.GeneralSettings.model.5e2c614c': 'Modelis',
  'settings.ai.GeneralSettings.what_turns_speech_into_text.7083143f': 'Kas pārvērš runu tekstā.',
  'settings.ai.GeneralSettings.model_id.7789530b': 'Modeļa ID',
  'settings.ai.GeneralSettings.any_model_that_accepts_audio.ee899177':
    'Jebkurš modelis, kas pieņem audio; nosaukums, kādu lieto pakalpojuma sniedzējs.',
  'settings.ai.GeneralSettings.vendor_model.ba723767': 'vendor/model',
  'settings.ai.GeneralSettings.endpoint.3df9726c': 'Galapunkts',
  'settings.ai.GeneralSettings.left_empty_openrouter_s_chat.cfc34cb7':
    'Ja lauks ir tukšs, izmanto OpenRouter Chat Completions.',
  'settings.ai.GeneralSettings.language.a4fe6526': 'Valoda',
  'settings.ai.GeneralSettings.told_to_the_model_as.35170cef':
    'Norāde modelim. Ja tukšs, tas valodu nosaka pēc audio.',
  'settings.ai.GeneralSettings.russian.5bcc40ad': 'krievu',
  'settings.ai.GeneralSettings.client_name.b6626cd7': 'Klienta nosaukums',
  'settings.ai.GeneralSettings.default.21b111cb': 'Noklusējums',
  'settings.ai.GeneralSettings.openrouter_api_key.89616b71': 'OpenRouter API atslēga',
  'settings.ai.GeneralSettings.stored_in_the_keychain_shared.26300c21':
    'Glabājas atslēgu saišķī; tā pati atslēga tiek izmantota attēlu ģenerēšanai.',
  'settings.ai.GeneralSettings.image_generation.8f4716e6': 'Attēlu ģenerēšana',
  'settings.ai.GeneralSettings.short_identifier_used_in_model.1846b226':
    'Īss identifikators, ko izmanto modeļa atslēgās (piemēram, openai, openrouter).',
  'settings.ai.GeneralSettings.e_g_openai.e3ce2f3c': 'piem. {literal0}',
  'settings.ai.GeneralSettings.api_type.72e7cc4c': 'API tips',
  'settings.ai.GeneralSettings.openai_uses_v_images_generations.12e3117d':
    'OpenAI izmanto /v1/images/generations, bet OpenRouter izmanto Chat Completions.',
  'settings.ai.GeneralSettings.leave_empty_for_default.ac9c8df3': 'Noklusējumam atstājiet tukšu: ',
  'settings.ai.GeneralSettings.add_model.b2609f7d': 'Pievienot modeli',
  'settings.ai.GeneralSettings.add_another_image_provider.fac89d72':
    'Pievienot vēl vienu attēlu pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.no_image_providers_yet.03ad87ca':
    'Vēl nav attēlu pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.a_service_that_makes_pictures.a39241cb':
    'Pakalpojums, kas veido attēlus pēc apraksta, lai aģents varētu zīmēt.',
  'settings.ai.GeneralSettings.add_image_provider.858726bf':
    'Pievienot attēlu pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.add_another_image_generation_provider.8a3f2ea9':
    'Pievienot vēl vienu attēlu ģenerēšanas pakalpojuma sniedzēju',
  'settings.ai.GeneralSettings.default_image_model.164d9980': 'Noklusējuma attēla modelis',
  'settings.ai.GeneralSettings.used_when_agent_doesn_t.a37bbc88':
    'Izmanto, ja aģents nenorāda modeli.',
  'settings.ai.GeneralSettings.prompts.5f2e66e6': 'Uzvednes',
  'settings.ai.GeneralSettings.what_the_plugin_says_to.b62716b4':
    'Norādījumi, ko spraudnis nosūta modeļiem saviem uzdevumiem. Sākumā tiek izmantoti iebūvētie teksti. Mainiet tekstu, lai pielāgotu attiecīgā uzdevuma rezultātu.',
  'settings.ai.GeneralSettings.tool_descriptions.eb258712': 'Rīku apraksti',
  'settings.ai.GeneralSettings.what_each_tool_tells_the.577cc136':
    'Ko katrs rīks par sevi stāsta modelim; kopīgs visiem aģentiem. Kurus rīkus aģents drīkst lietot, iestata katram aģentam atsevišķi.',
  'settings.ai.GeneralSettings.value_changed_from_the_plugin.6bb25106':
    'Mainīti sākotnējie apraksti: {value0}',
  'settings.ai.GeneralSettings.change_what_the_tools_tell.4a192e39':
    'Mainīt, ko rīki stāsta modelim',
  'settings.ai.GeneralSettings.changed_from_the_plugin_s.5eaba5ab':
    'Mainīts sākotnējais spraudņa teksts',
  'settings.ai.GeneralSettings.change_the_value_prompt.e3b3d921': 'Mainīt uzvedni “{value0}”',
  'settings.ai.GeneralSettings.use_the_default.76f7faf5': 'Atjaunot noklusējumu',
  'settings.ai.GeneralSettings.go_back_to_the_plugin.03eb09fb':
    'Atjaunot sākotnējo spraudņa tekstu',
  'settings.ai.GeneralSettings.cancel.19766ed6': 'Atcelt',
  'settings.ai.GeneralSettings.close_this_and_change_nothing.80f7e492': 'Aizvērt bez izmaiņām',
  'settings.ai.GeneralSettings.save.1509f561': 'Saglabāt',
  'settings.ai.GeneralSettings.use_these_words_from_now.0d2b4a3d': 'Turpmāk izmantot šo tekstu',
  'settings.ai.GeneralSettings.done.11a6767d': 'Gatavs',
  'settings.ai.GeneralSettings.close_this_window.3f02fc8e': 'Aizvērt šo logu',
  'settings.ai.GeneralSettings.migrated_value_chat_s.9cf610c9': 'Pārvietotas sarunas: {value0}',
  'settings.ai.GeneralSettings.migration_failed_value.109b5f7f': 'Pārvietošana neizdevās: {value0}',
  'settings.ai.GeneralSettings.default_agent.94da52ec': 'Noklusējuma aģents',
  'settings.ai.GeneralSettings.enter_seconds_this_value_has.ec39a7c9':
    'Ievadiet 1–3600 sekundes. Šī vērtība nav saglabāta.',
  'settings.ai.GeneralSettings.something_else.b4768d66': 'Kaut kas cits…',
  'settings.ai.GeneralSettings.remove_secret.1422ca6e': 'Noņemt noslēpumu',

  'settings.ai.GeneralSettings.saved_value_to_the_keychain.9ec0f101':
    '{value0} saglabāts atslēgu saišķī',
  'settings.ai.GeneralSettings.agent_memory.f3cd4df6': 'Aģenta atmiņa',
  'settings.ai.GeneralSettings.how_what_an_agent_was.45d8f0ab':
    'Kā aģenta atmiņa tiek pievienota tā sistēmas uzvednei; {value0} vietā tiek ievietoti ieraksti.',
  'settings.ai.GeneralSettings.chat_titles.950a9874': 'Sarunu nosaukumi',
  'settings.ai.GeneralSettings.names_a_chat_from_its.b2ea780a':
    'Nosauc sarunu pēc tās pirmajiem ziņojumiem; tie tiek ievietoti {value0} vietā.',
  'settings.ai.GeneralSettings.chat_titles_system.2f3fd2f9': 'Sarunu nosaukumi, sistēmas uzvedne',
  'settings.ai.GeneralSettings.what_the_model_that_names.4a08978e':
    'Kas pateikts modelim, kurš dod nosaukumus sarunām, par tā lomu.',
  'settings.ai.GeneralSettings.chat_recap.adaaf80a': 'Sarunas atstāsts',
  'settings.ai.GeneralSettings.the_sentence_on_a_chat.af42907c':
    'Teikums sarunas kartītē zem piezīmes, ko tā mainījusi; ziņojumi tiek ievietoti {value0} vietā.',
  'settings.ai.GeneralSettings.chat_summary.b82dab10': 'Sarunas kopsavilkums',
  'settings.ai.GeneralSettings.the_short_line_under_a.c81696a8':
    'Īsā rinda zem sarunas nosaukuma vēsturē; ziņojumi tiek ievietoti {value0} vietā.',
  'settings.ai.GeneralSettings.compacting.df77799c': 'Saspiešana',
  'settings.ai.GeneralSettings.how_a_long_conversation_is.fb14c886':
    'Kā apkopot garu sarunu, lai to varētu turpināt; saruna tiek ievietota {value0} vietā.',
  'settings.ai.InterceptorList.interceptors.803987ac': 'Pārtvērēji',
  'settings.ai.InterceptorList.off.ca7981b4': 'Izslēgts',
  'settings.ai.InterceptorList.close_its_settings.de0fd0fb': 'Aizvērt tā iestatījumus',
  'settings.ai.InterceptorList.edit_what_it_reads_and.86412c66': 'Rediģēt, ko un kā tas lasa',
  'settings.ai.InterceptorList.on_runs_in_its_turn.baf521d9': 'Ieslēgts: darbojas savā kārtā',
  'settings.ai.InterceptorList.off_skipped_keeps_its_place.28162216':
    'Izslēgts: tiek izlaists, bet saglabā savu vietu',
  'settings.ai.InterceptorList.move_or_remove.ca447e47': 'Pārvietot vai noņemt',
  'settings.ai.InterceptorList.who_reads_an_agent_says.0ff03e5e':
    'Kas lasa: aģents izsaka savu viedokli, skripts pieņem lēmumu.',
  'settings.ai.InterceptorList.add_interceptor.36b0eb2d': 'Pievienot pārtvērēju',
  'settings.ai.InterceptorList.add_one_at_the_end.98a5c813':
    'Pievienot beigās; tas darbosies pēdējais',
  'settings.ai.InterceptorList.an_agent_or_a_script.92a06c1a':
    'Aģents vai skripts, kas lasa pirmais',
  'settings.ai.InterceptorList.everything.75304cf7': 'Viss',
  'settings.ai.InterceptorList.they_run_in_this_order.7b624feb':
    'Tie darbojas šādā secībā, un katrs saņem iepriekšējā rezultātu. Aģents lasa pēdējā tekstu.',
  'settings.ai.InterceptorList.script_value_missing.31a4f5d0': 'Skripts: {value0} · nav atrasts',
  'settings.ai.InterceptorList.missing_agent.4eeff6c3': 'Aģents nav atrasts',
  'settings.ai.InterceptorList.nobody.3fad99b5': 'Neviens',
  'settings.ai.InterceptorList.move_up.c66feb5e': 'Pārvietot uz augšu',
  'settings.ai.InterceptorList.move_down.40bb50da': 'Pārvietot uz leju',
  'settings.ai.InterceptorList.remove.c3812fc4': 'Noņemt',
  'settings.ai.InterceptorSettings.interceptor.e7123168': 'Pārtvērējs',
  'settings.ai.InterceptorSettings.checks.de07d072': 'Pārbauda',
  'settings.ai.InterceptorSettings.only_messages_matching.a6b95968': 'Tikai ziņojumus, kas atbilst',
  'settings.ai.InterceptorSettings.a_regular_expression_bare_or.23b7cedb':
    'Regulāra izteiksme, vienkārša vai formā /pattern/flags, ko piemēro pārbaudāmajam. Pārējais iziet bez pārbaudes. Ja tukšs, pārbauda visu.',

  'settings.ai.InterceptorSettings.reply_only.df23f4c5': 'Tikai atbild',
  'settings.ai.InterceptorSettings.send_your_messages_unchanged_straight.58a7f839':
    'Jūsu ziņojumi bez izmaiņām uzreiz tiek nosūtīti galvenajam aģentam. Pārtvērējs var atbildēt blakus katram ziņojumam, to neaizturot, nepārrakstot un nelemjot par rīku apstiprināšanu.',
  'settings.ai.InterceptorSettings.interceptor_context.4b7f6f53': 'Pārtvērēja konteksts',
  'settings.ai.InterceptorSettings.how_much_of_the_conversation.5cbc2856':
    'Cik lielu daļu sarunas redz pārtvērējs.',
  'settings.ai.InterceptorSettings.everything.75304cf7': 'Viss',
  'settings.ai.InterceptorSettings.your_messages_before_the_agent.4c538aec':
    'Jūsu ziņojumi, pirms aģents tos izlasa.',
  'settings.ai.InterceptorSettings.the_agent_s_answers_once.69a4059d':
    'Aģenta atbildes, kad tās ir pabeigtas. Pārtvērēja jaunais teksts aizstāj atbildi; oriģināls paliek pieejams ar vienu pieskārienu.',
  'settings.ai.InterceptorSettings.your_messages_before_the_agent.1b910706':
    'Jūsu ziņojumi, pirms tos izlasa aģents, un tā atbildes, kad tās ir pabeigtas. Pārtvērēja jaunais teksts aizstāj atbildi.',
  'settings.ai.McpServerModal.add_mcp_server.0e3e58f9': 'Pievienot MCP serveri',
  'settings.ai.McpServerModal.edit_mcp_server.35d90caa': 'Rediģēt MCP serveri',
  'settings.ai.McpServerModal.name.dcd1d522': 'Nosaukums',
  'settings.ai.McpServerModal.e_g_context.e900fc3c': 'piem. {literal0}',
  'settings.ai.McpServerModal.another_server_already_has_this.8e96ea34':
    'Šāds nosaukums jau ir citam serverim. No tā veido rīku nosaukumus, tāpēc tam jāatšķiras.',
  'settings.ai.McpServerModal.the_server_s_mcp_endpoint.d96fdd59':
    'Servera MCP galapunkts, kas pieejams ar HTTP.',
  'settings.ai.McpServerModal.on.13001175': 'Ieslēgts',
  'settings.ai.McpServerModal.off_keeps_it_here_and.3cab2a37':
    'Ja izslēgts, serveris paliek sarakstā, bet neviens aģents nesaņem tā rīkus.',
  'settings.ai.McpServerModal.token.d2089be6': 'Marķieris',
  'settings.ai.McpServerModal.sent_as_authorization_bearer_stored.954f00f3':
    'Tiek nosūtīts kā Authorization: Bearer. Glabājas atslēgu saišķī, nekad iestatījumu failā.',
  'settings.ai.McpServerModal.optional.59be7133': 'Neobligāti',
  'settings.ai.McpServerModal.forget_the_stored_token_when.4af3d436':
    'Saglabājot izdzēst saglabāto marķieri',
  'settings.ai.McpServerModal.headers.194e9fe6': 'Galvenes',
  'settings.ai.McpServerModal.tools.ea93d6a2': 'Rīki',
  'settings.ai.McpServerModal.what_agents_are_told_is.7591a661':
    'Aģenti redz šo sarakstu tādu, kāds tas tika iegūts. Tas mainās tikai tad, kad to šeit iegūstat no jauna un saglabājat.',
  'settings.ai.McpServerModal.fetch_tools.4788d40d': 'Iegūt rīkus',
  'settings.ai.McpServerModal.connect_to_the_server_and.db04f00f':
    'Izveidot savienojumu ar serveri un nolasīt tā piedāvātos rīkus',
  'settings.ai.McpServerModal.needs_the_server_url_first.9616ba6f':
    'Vispirms vajadzīgs servera URL',
  'settings.ai.McpServerModal.save.1509f561': 'Saglabāt',
  'settings.ai.McpServerModal.keep_this_server_and_close.f4798cef':
    'Saglabāt šo serveri un aizvērt',
  'settings.ai.McpServerModal.needs_a_name_of_its.7be3e1cc': 'Vajadzīgs unikāls nosaukums un URL',
  'settings.ai.McpServerModal.delete.e2d0a549': 'Dzēst',
  'settings.ai.McpServerModal.remove_this_server_agents_lose.6709241c':
    'Noņemt šo serveri; aģenti zaudēs tā rīkus',
  'settings.ai.McpServerModal.delete_mcp_server.1a969bef': 'Dzēst MCP serveri',
  'settings.ai.McpServerModal.delete_value_every_agent_loses.cf787f8d':
    'Vai dzēst {value0}? Visi aģenti zaudēs piekļuvi šī servera rīkiem.',

  'settings.ai.McpServerModal.also_the_start_of_its.6f23c597':
    'Ar to sākas arī tā rīku nosaukumi: mcp_{value0}_<tool>.',
  'settings.ai.McpServerModal.fetching.8d0738c8': 'Iegūst…',
  'settings.ai.McpServerModal.not_fetched_yet.d17fdec2': 'Vēl nav iegūts',
  'settings.ai.McpSettings.servers_that_give_agents_more.67631550':
    'Serveri, kas dod aģentiem papildu rīkus, pieejami ar HTTP — arī tālrunī. Šajā ierīcē nekas netiek palaists. Servera rīki aģentam ir pieejami tikai tad, kad tie ieslēgti šī aģenta cilnē “Piekļuve”, un tie jautā pirms katra izsaukuma, ja vien nav iestatīts citādi.',
  'settings.ai.McpSettings.delete_this_server.e42cb344': 'Dzēst šo serveri',
  'settings.ai.McpSettings.no_mcp_servers_yet.cf5e91ef': 'Vēl nav MCP serveru.',
  'settings.ai.McpSettings.add_server.1099b2a9': 'Pievienot serveri',
  'settings.ai.McpSettings.connect_an_mcp_server_by.60c5ad42':
    'Pievienot MCP serveri pēc tā adreses',
  'settings.ai.McpSettings.delete_mcp_server.1a969bef': 'Dzēst MCP serveri',
  'settings.ai.McpSettings.delete_value_every_agent_loses.cf787f8d':
    'Vai dzēst {value0}? Visi aģenti zaudēs piekļuvi šī servera rīkiem.',
  'settings.ai.McpSettings.off.ca7981b4': 'Izslēgts',
  'settings.ai.McpSettings.on.13001175': 'Ieslēgts',
  'settings.ai.McpSettings.on_tools_not_fetched_yet.28d5069f': 'Ieslēgts, rīki vēl nav iegūti',
  'settings.ai.ProviderSettings.unnamed_provider.1b003656': 'Pakalpojuma sniedzējs bez nosaukuma',
  'settings.ai.ProviderSettings.change_this_provider_and_its.6b743289':
    'Mainīt šo pakalpojuma sniedzēju un tā modeļus',
  'settings.ai.ProviderSettings.new_provider.38a96a6a': 'Jauns pakalpojuma sniedzējs',
  'settings.ai.ProviderSettings.name.dcd1d522': 'Nosaukums',
  'settings.ai.ProviderSettings.client_name.b6626cd7': 'Klienta nosaukums',
  'settings.ai.ProviderSettings.default.21b111cb': 'Noklusējums',
  'settings.ai.ProviderSettings.api_key.16f0ee47': 'API atslēga',
  'settings.ai.ProviderSettings.kept_in_the_keychain_of.27a8c578':
    'Glabājas šīs ierīces atslēgu saišķī.',
  'settings.ai.ProviderSettings.models.d17d2d78': 'Modeļi',
  'settings.ai.ProviderSettings.delete.e2d0a549': 'Dzēst',
  'settings.ai.ProviderSettings.remove_this_provider_and_its.e1aeea6b':
    'Noņemt šo pakalpojuma sniedzēju un tā modeļus',
  'settings.ai.ProviderSettings.done.11a6767d': 'Gatavs',
  'settings.ai.ProviderSettings.close_this_window_changes_are.91342d87':
    'Aizvērt šo logu; izmaiņas tiek saglabātas uzreiz',
  'settings.ai.ToolDescriptions.value_of_value.ca6c5e5f': '{value0} no {value1}',
  'settings.ai.ToolDescriptions.changed_from_the_plugin_s.5eaba5ab':
    'Mainīts sākotnējais spraudņa teksts',
  'settings.ai.ToolDescriptions.change_what_value_tells_the.fafe989d':
    'Mainīt, ko {value0} stāsta modelim',
  'settings.ai.ToolDescriptions.what_this_tool_tells_the.28c8e7d7':
    'Ko šis rīks stāsta modelim par sevi.',
  'settings.ai.ToolDescriptions.what_value_tells_the_model.1e2b22a7': 'Ko {value0} stāsta modelim',
  'settings.ai.ToolDescriptions.use_the_default.76f7faf5': 'Atjaunot noklusējumu',
  'settings.ai.ToolDescriptions.go_back_to_the_plugin.03eb09fb':
    'Atjaunot sākotnējo spraudņa tekstu',
  'settings.ai.ToolDescriptions.cancel.19766ed6': 'Atcelt',
  'settings.ai.ToolDescriptions.close_this_and_change_nothing.80f7e492': 'Aizvērt bez izmaiņām',
  'settings.ai.ToolDescriptions.save.1509f561': 'Saglabāt',
  'settings.ai.ToolDescriptions.use_these_words_from_now.0d2b4a3d': 'Turpmāk izmantot šo tekstu',
  'settings.ai.interceptorList.reply_only.37786db8': 'tikai atbild',
  'settings.ai.options.ask_before_every_change.f5fb08f2': 'Jautāt pirms katras izmaiņas',
  'settings.ai.options.edit_files_without_asking.08674c9f': 'Rediģēt failus bez jautāšanas',
  'settings.ai.options.everything_without_asking.d14adf38': 'Visu bez jautāšanas',
  'settings.ai.options.value_utility.6fb6bae8': '{value0} · palīgaģents',
  'settings.ai.options.script_value_value.97c5d924': 'Skripts: {value0}{value1}',
  'settings.scripts.AutomationsEditor.automations.ad1fb9ec': 'Automatizācijas',

  'settings.scripts.AutomationsEditor.no_automations_yet.4c27eb15': 'Vēl nav automatizāciju.',
  'settings.scripts.AutomationsEditor.off.ca7981b4': 'Izslēgts',
  'settings.scripts.AutomationsEditor.delete_this_automation.76539f9f': 'Dzēst šo automatizāciju',
  'settings.scripts.AutomationsEditor.run_this_automation.25a70adc': 'Palaist šo automatizāciju',
  'settings.scripts.AutomationsEditor.off_keeps_it_set_up.c8be185f':
    'Ja izslēgta, tā paliek šeit iestatīta, bet netiek palaista.',
  'settings.scripts.AutomationsEditor.name.dcd1d522': 'Nosaukums',
  'settings.scripts.AutomationsEditor.what_it_is_called_here.9bc212fc':
    'Nosaukums šeit un skriptu izpilžu sarakstā.',
  'settings.scripts.AutomationsEditor.e_g_log_completed_tasks.4209ebe8': 'piem. {literal0}',
  'settings.scripts.AutomationsEditor.when.cf9c7aa2': 'Kad',
  'settings.scripts.AutomationsEditor.what_has_to_happen_for.b243f2cf':
    'Kam jānotiek, lai skripts tiktu palaists.',
  'settings.scripts.AutomationsEditor.note_types.52d728fb': 'Piezīmju tipi',
  'settings.scripts.AutomationsEditor.comma_separated_only_notes_whose.e9a69ad4':
    'Atdala ar komatu. Tikai piezīmes, kuru īpašība type ir viena no šīm. Ja tukšs — jebkura piezīme.',
  'settings.scripts.AutomationsEditor.e_g_movie_book.f621e5b4': 'piem. {literal0}',
  'settings.scripts.AutomationsEditor.folders.c4d6bb20': 'Mapes',
  'settings.scripts.AutomationsEditor.comma_separated_only_notes_anywhere.bc2a8774':
    'Atdala ar komatu. Tikai piezīmes šajās mapēs un to apakšmapēs. Ja tukšs — jebkur.',
  'settings.scripts.AutomationsEditor.e_g_tasks_work.3001dc3d': 'piem. {literal0}',
  'settings.scripts.AutomationsEditor.property.40040cb1': 'Īpašība',
  'settings.scripts.AutomationsEditor.only_notes_with_this_frontmatter.dd3e2c04':
    'Tikai piezīmes ar šo īpašību. Neobligāti.',
  'settings.scripts.AutomationsEditor.e_g_area.95b1c988': 'piem. {literal0}',
  'settings.scripts.AutomationsEditor.equals.f939ae3d': 'Vērtība',
  'settings.scripts.AutomationsEditor.holding_this_value_or_one.1f11ec5f':
    '…ar šādu vērtību vai vienu no tās vērtībām. Ja tukšs — jebkura vērtība.',
  'settings.scripts.AutomationsEditor.e_g_home.a9f31279': 'piem. {literal0}',
  'settings.scripts.AutomationsEditor.script.102acc10': 'Skripts',
  'settings.scripts.AutomationsEditor.script_the_automation_runs.3c0b9704':
    'Skripts, ko palaiž automatizācija.',
  'settings.scripts.AutomationsEditor.choose_script.e582e7b2': 'Izvēlieties skriptu...',
  'settings.scripts.AutomationsEditor.search_the_scripts_for_the.ea85d26d':
    'Meklēt starp skriptiem to, ko palaiž šī automatizācija',
  'settings.scripts.AutomationsEditor.this_script_takes_no_parameters.c613d6f9':
    'Šim skriptam nav parametru.',
  'settings.scripts.AutomationsEditor.at_most_every_seconds.5cdb8590':
    'Ne biežāk kā ik pēc (sekundēs)',
  'settings.scripts.AutomationsEditor.for_one_note_changes_in.6ad4faaf':
    'Vienai piezīmei. Izmaiņas šajā laikā beigās tiek apkopotas vienā palaišanas reizē. 0 — palaist pēc katras izmaiņas.',
  'settings.scripts.AutomationsEditor.also_for_changes_from_other.40be4225':
    'Arī izmaiņām no citām ierīcēm',
  'settings.scripts.AutomationsEditor.off_a_change_that_arrives.ab733ca2':
    'Ja izslēgts, izmaiņas, kas saņemtas sinhronizējot, šeit neko nepalaiž: automatizācija jau tika palaista ierīcē, kurā tās veiktas.',
  'settings.scripts.AutomationsEditor.add_automation.537c3ee4': 'Pievienot automatizāciju',
  'settings.scripts.AutomationsEditor.add_another_automation.78aa262d':
    'Pievienot citu automatizāciju',
  'settings.scripts.AutomationsEditor.delete_automation.f71084e7': 'Dzēst automatizāciju',
  'settings.scripts.AutomationsEditor.delete_value_its_script_stops.dc5e80a0':
    'Vai dzēst {value0}? Skripts vairs netiks palaists automātiski. Šo darbību nevar atsaukt.',
  'settings.scripts.AutomationsEditor.no_script_chosen_yet.1662385a': 'Vēl nav izvēlēts skripts',
  'settings.scripts.AutomationsEditor.no_description.06a69482': 'Nav apraksta.',
  'settings.scripts.AutomationsEditor.value_defaults_to_value.e824e925':
    '{value0} · noklusējums: {value1}',
  'settings.scripts.HeaderButtonsEditor.header_buttons.1d80ae78': 'Galvenes pogas',

  'settings.scripts.HeaderButtonsEditor.unnamed_button.06e343d4': 'Poga bez nosaukuma',

  'settings.scripts.HeaderButtonsEditor.move_earlier_already_the_first.eafd3275':
    'Pārvietot uz priekšu — jau pirmā',
  'settings.scripts.HeaderButtonsEditor.move_earlier_in_the_header.8dc04f10':
    'Pārvietot galvenē uz priekšu',
  'settings.scripts.HeaderButtonsEditor.move_later_already_the_last.a265fd45':
    'Pārvietot tālāk — jau pēdējā',
  'settings.scripts.HeaderButtonsEditor.move_later_in_the_header.ab6bf94d':
    'Pārvietot galvenē tālāk',
  'settings.scripts.HeaderButtonsEditor.change_this_button.8467d30e': 'Mainīt šo pogu',
  'settings.scripts.HeaderButtonsEditor.add_another_button.1a22c516': 'Pievienot citu pogu',
  'settings.scripts.HeaderButtonsEditor.no_header_buttons_yet.429fc6f3':
    'Vēl nav nevienas galvenes pogas',
  'settings.scripts.HeaderButtonsEditor.a_command_or_a_script.e4b5be3f':
    'Komanda vai skripts jūsu izvēlētajās piezīmēs.',
  'settings.scripts.HeaderButtonsEditor.add_button.c0f290f3': 'Pievienot pogu',
  'settings.scripts.HeaderButtonsEditor.add_a_header_button_and.959ddec8':
    'Pievienot galvenes pogu un iestatīt to',
  'settings.scripts.HeaderButtonsEditor.new_button.c499cbe3': 'Jauna poga',
  'settings.scripts.HeaderButtonsEditor.what_it_runs.ba619d80': 'Ko tā palaiž',
  'settings.scripts.HeaderButtonsEditor.runs.848f54e8': 'Palaiž',
  'settings.scripts.HeaderButtonsEditor.a_command_from_anywhere_in.2b8a7412':
    'Jebkura Obsidian komanda vai kāds no jūsu skriptiem.',
  'settings.scripts.HeaderButtonsEditor.name.dcd1d522': 'Nosaukums',
  'settings.scripts.HeaderButtonsEditor.shown_as_the_button_s.a52b2eef':
    'Redzams pogas paskaidrē un izvēlnē, ja poga galvenē neietilpst.',
  'settings.scripts.HeaderButtonsEditor.shown_on_the_button_or.18bb181b':
    'Redzams uz pogas vai tās paskaidrē, ja rāda tikai ikonu.',
  'settings.scripts.HeaderButtonsEditor.e_g_fetch_details.9c250ebd': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.icon.a35abcd6': 'Ikona',
  'settings.scripts.HeaderButtonsEditor.shown_on_the_button_in.bf9242b8':
    'Redzama uz pogas galvenē.',
  'settings.scripts.HeaderButtonsEditor.choose_the_icon_from_the.9fd0ec06':
    'Izvēlēties ikonu no visa komplekta pēc attēla vai nosaukuma',
  'settings.scripts.HeaderButtonsEditor.command.71316697': 'Komanda',
  'settings.scripts.HeaderButtonsEditor.command_the_button_runs.e980230f':
    'Komanda, ko palaiž poga.',
  'settings.scripts.HeaderButtonsEditor.choose_command.ea49d680': 'Izvēlieties komandu...',
  'settings.scripts.HeaderButtonsEditor.search_every_command_obsidian_has.4ef0ca77':
    'Meklēt starp visām Obsidian komandām to, ko palaiž šī poga',
  'settings.scripts.HeaderButtonsEditor.icon_only.7a047008': 'Tikai ikona',
  'settings.scripts.HeaderButtonsEditor.leave_the_name_off_the.b9311fa5':
    'Nerādīt nosaukumu galvenē, ja tajā maz vietas.',
  'settings.scripts.HeaderButtonsEditor.script.102acc10': 'Skripts',
  'settings.scripts.HeaderButtonsEditor.script_the_button_runs.bd6df80c':
    'Skripts, ko palaiž poga.',
  'settings.scripts.HeaderButtonsEditor.choose_script.e582e7b2': 'Izvēlieties skriptu...',
  'settings.scripts.HeaderButtonsEditor.search_the_scripts_for_the.dcae2ff4':
    'Meklēt starp skriptiem to, ko palaiž šī poga',
  'settings.scripts.HeaderButtonsEditor.this_script_takes_no_parameters.c613d6f9':
    'Šim skriptam nav parametru.',
  'settings.scripts.HeaderButtonsEditor.where_it_shows.3397c2f1': 'Kur tā redzama',
  'settings.scripts.HeaderButtonsEditor.on_every_note.d761c688': 'Katrā piezīmē',
  'settings.scripts.HeaderButtonsEditor.whatever_its_type_tags_or.ed398572':
    'Neatkarīgi no tipa, tagiem vai mapes.',
  'settings.scripts.HeaderButtonsEditor.note_types.52d728fb': 'Piezīmju tipi',
  'settings.scripts.HeaderButtonsEditor.e_g_movie_book.f621e5b4': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.folders.c4d6bb20': 'Mapes',
  'settings.scripts.HeaderButtonsEditor.e_g_films_library_books.2cdb7bb5': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.tags.1331275b': 'Tagi',
  'settings.scripts.HeaderButtonsEditor.comma_separated_with_or_without.3c0cedc4':
    'Atdala ar komatu, ar # vai bez tā. Poga redzama arī piezīmēs ar kādu no šiem tagiem vai tā apakštagu.',
  'settings.scripts.HeaderButtonsEditor.e_g_work_project_site.e87aea15': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.also_on_other_files.9f988318': 'Arī citos failos',
  'settings.scripts.HeaderButtonsEditor.pdfs_canvases_books_and_other.b562d03c':
    'PDF faili, audekli, grāmatas un citi cilnē atvērti faili, ja tie atbilst mapēm un tagiem. Tiem nav ne tipa, ne īpašību.',
  'settings.scripts.HeaderButtonsEditor.only_when_its_properties.488c8e87':
    'Tikai ar šādām īpašībām',
  'settings.scripts.HeaderButtonsEditor.the_note_must_also_have.6119d754':
    'Piezīmei jāatbilst arī šīm īpašībām.',
  'settings.scripts.HeaderButtonsEditor.show_it_only_on_notes.d5cbb9eb':
    'Rādīt tikai piezīmēs ar atbilstošām īpašībām, piemēram, noteiktu statusu vai aizpildītu datumu.',
  'settings.scripts.HeaderButtonsEditor.add_condition.60a0d835': 'Pievienot nosacījumu',
  'settings.scripts.HeaderButtonsEditor.ask_for_one_more_property.20378dfa':
    'Pievienot vēl vienu piezīmes īpašības nosacījumu',
  'settings.scripts.HeaderButtonsEditor.conditions_needed.9e17c43b': 'Nosacījumu izpilde',
  'settings.scripts.HeaderButtonsEditor.whether_the_note_has_to.997bc0f1':
    'Vai piezīmei jāatbilst visiem tālāk norādītajiem nosacījumiem vai kaut vienam no tiem.',
  'settings.scripts.HeaderButtonsEditor.property.40040cb1': 'Īpašība',
  'settings.scripts.HeaderButtonsEditor.e_g_status.be5a95ab': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.e_g_todo.f74eec56': 'piem. {literal0}',
  'settings.scripts.HeaderButtonsEditor.remove_this_condition.3b23e189': 'Noņemt šo nosacījumu',
  'settings.scripts.HeaderButtonsEditor.delete.e2d0a549': 'Dzēst',
  'settings.scripts.HeaderButtonsEditor.delete_this_button.3a238ae9': 'Dzēst šo pogu',
  'settings.scripts.HeaderButtonsEditor.done.11a6767d': 'Gatavs',
  'settings.scripts.HeaderButtonsEditor.close_this_window_changes_are.91342d87':
    'Aizvērt šo logu; izmaiņas tiek saglabātas uzreiz',
  'settings.scripts.HeaderButtonsEditor.delete_header_button.bf829880': 'Dzēst galvenes pogu',
  'settings.scripts.HeaderButtonsEditor.delete_value_it_disappears_from.c2d5da26':
    'Vai dzēst {value0}? Poga pazudīs no visu piezīmju galvenēm, kurās tā bija redzama. Šo darbību nevar atsaukt.',
  'settings.scripts.HeaderButtonsEditor.a_command.18e6a3ee': 'Komanda',
  'settings.scripts.HeaderButtonsEditor.a_script.1ccd820b': 'Skripts',
  'settings.scripts.HeaderButtonsEditor.no_command_chosen_yet.114ca4e7': 'Vēl nav izvēlēta komanda',
  'settings.scripts.HeaderButtonsEditor.no_script_chosen_yet.1662385a': 'Vēl nav izvēlēts skripts',
  'settings.scripts.HeaderButtonsEditor.comma_separated_notes_whose_type.15826848':
    'Atdala ar komatu. Poga redzama piezīmēs, kuru īpašība type ir viena no šīm.',
  'settings.scripts.HeaderButtonsEditor.no_note_in_this_vault.c4ccaca3':
    'Šajā krātuvē nav nevienas piezīmes ar tipu {value0}.',
  'settings.scripts.HeaderButtonsEditor.no_note_in_this_vault.0477bd78':
    'Šajā krātuvē nav nevienas piezīmes ar tipiem {value0}.',
  'settings.scripts.HeaderButtonsEditor.value_types_in_use_value.165f7815':
    '{value0} Izmantotie tipi: {value1}.',
  'settings.scripts.HeaderButtonsEditor.comma_separated_notes_anywhere_under.e213df44':
    'Atdala ar komatu. Poga redzama arī piezīmēs jebkurā šo mapju dziļumā. A * apzīmē ',
  'settings.scripts.HeaderButtonsEditor.any_one_folder_for_any.d06e9c0a':
    'vienu jebkuru mapi, ** — jebkādu dziļumu: {literal0}.',
  'settings.scripts.HeaderButtonsEditor.no_folder_value_in_this.046d41b9':
    'Šajā krātuvē nav mapes {value0}.',
  'settings.scripts.HeaderButtonsEditor.no_folders_value_in_this.c62c6ef1':
    'Šajā krātuvē nav mapju {value0}.',
  'settings.scripts.HeaderButtonsEditor.is.fa51fd49': 'ir',
  'settings.scripts.HeaderButtonsEditor.is_not.e1bf1560': 'nav vienāda ar',
  'settings.scripts.HeaderButtonsEditor.is_filled_in.855a94e1': 'ir aizpildīta',
  'settings.scripts.HeaderButtonsEditor.is_empty.86aaa00d': 'ir tukša',
  'settings.scripts.HeaderButtonsEditor.all_of_them.29c88933': 'Visi',
  'settings.scripts.HeaderButtonsEditor.any_one.4013adf2': 'Kaut viens',
  'settings.scripts.HeaderButtonsEditor.no_description.06a69482': 'Nav apraksta.',
  'settings.scripts.HeaderButtonsEditor.value_defaults_to_value.e824e925':
    '{value0} · noklusējums: {value1}',
  'settings.scripts.HeaderButtonsEditor.name_a_frontmatter_property_until.b0812819':
    'Norādiet piezīmes īpašību. Līdz tam šis nosacījums netiks ņemts vērā.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_filled.031bfe7b':
    'Piezīmes, kurās ir aizpildīta īpašība {value0}.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_empty.18f1876a':
    'Piezīmes, kurās īpašība {value0} ir tukša vai tās nav.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_anything.292370b0':
    'Piezīmes, kurās īpašības {value0} vērtība nav “{value1}” vai šīs īpašības nav.',
  'settings.scripts.HeaderButtonsEditor.notes_whose_value_is_value.20728e9f':
    'Piezīmes, kurās īpašības {value0} vērtība ir “{value1}” vai tā ir vērtību sarakstā.',
  'settings.scripts.HeaderButtonsEditor.type_the_value_value_must.eb364908':
    'Ierakstiet vērtību, kādai jābūt īpašībai {value0}.',
  'settings.scripts.ScriptLibrary.library.dc20b3d5': 'Bibliotēka',

  'settings.scripts.ScriptLibrary.scripts_are_switched_off_turn.13205644':
    'Skripti ir izslēgti. Ieslēdziet tos cilnē “Vispārīgi”, lai redzētu, kas ir mapē.',
  'settings.scripts.ScriptLibrary.filter.638e249f': 'Filtrs',
  'settings.scripts.ScriptLibrary.by_name_or_description.95a3575e': 'Pēc nosaukuma vai apraksta.',
  'settings.scripts.ScriptLibrary.e_g_archive.a525e8b2': 'piem. {literal0}',
  'settings.scripts.ScriptLibrary.no_script_matches_that.547f44e0':
    'Neviens skripts tam neatbilst.',
  'settings.scripts.ScriptLibrary.no_scripts_in_the_folder.361e62fa': 'Mapē vēl nav skriptu.',
  'settings.scripts.ScriptLibrary.refused.66b87354': 'Noraidīts',
  'settings.scripts.ScriptLibrary.waiting_to_be_confirmed.8d2c8168': 'Gaida apstiprinājumu',
  'settings.scripts.ScriptLibrary.off.ca7981b4': 'Izslēgts',
  'settings.scripts.ScriptLibrary.toolbar.451aa51a': 'Rīkjosla',
  'settings.scripts.ScriptLibrary.startup.65d48235': 'Automātiskā palaišana',
  'settings.scripts.ScriptLibrary.it_changed_without_being_written.9f37bd87':
    'Skripts ir mainīts ārpus šīs ierīces: apskatiet un apstipriniet to',
  'settings.scripts.ScriptLibrary.review_execution_trust_on_this.1dc6af3c':
    'Pārskatīt skripta uzticamību šajā ierīcē, to nepalaižot',
  'settings.scripts.ScriptLibrary.run_this_script_now.ef501cea': 'Palaist šo skriptu tūlīt',
  'settings.scripts.ScriptLibrary.add_a_header_button_that.00d00d3b':
    'Pievienot galvenes pogu, kas palaiž šo skriptu',
  'settings.scripts.ScriptLibrary.no_description_yet_add_a.df1a932d':
    'Apraksta vēl nav — pievienojiet faila sākumā rindu {literal0}.',
  'settings.scripts.ScriptLibrary.no_parameters.3a7003b7': 'Nav parametru',
  'settings.scripts.ScriptLibrary.on_the_toolbar_by_its.523a3a4d':
    'Ir rīkjoslā, jo skripta galvenē ir rinda {literal0}',
  'settings.scripts.ScriptLibrary.take_it_off_the_toolbar.aeab7aed': 'Noņemt no rīkjoslas',
  'settings.scripts.ScriptLibrary.put_it_on_the_toolbar.00b0cd91':
    'Pievienot rīkjoslai: kreisajā joslā, bet tālrunī — virs tastatūras',
  'settings.scripts.ScriptLibrary.runs_at_startup_by_its.a6064a2b':
    'Tiek palaists automātiski, jo skripta galvenē ir rinda {literal0}',
  'settings.scripts.ScriptLibrary.stop_running_it_when_obsidian.82244aa9':
    'Vairs nepalaist, startējot Obsidian',
  'settings.scripts.ScriptLibrary.run_it_each_time_obsidian.2c1778ac':
    'Palaist katrā Obsidian startēšanas reizē',
  'settings.scripts.ScriptsGeneral.enable_scripts.4fe25ff6': 'Ieslēgt skriptus',
  'settings.scripts.ScriptsGeneral.allow_javascript_scripts_stored_in.1e5b4bf9':
    'Atļaut reģistrēt krātuves mapē glabātus JavaScript skriptus kā komandas un MI rīkus.',
  'settings.scripts.ScriptsGeneral.synced_script_policy.a4d283f1': 'Sinhronizēto skriptu politika',
  'settings.scripts.ScriptsGeneral.personal_sync_until_confirmed_on.6340833f':
    'Personiskā sinhronizācija: bloķēti, līdz tos apstiprina šajā ierīcē. Kopīgie un aģentu savienojumi: noraidīti. Palaidiet skriptu pats, lai pārskatītu precīzu tā saturu. Ja izcelsme nav zināma, vajadzīga atkopšana; apstiprinājumi nekad netiek sinhronizēti.',
  'settings.scripts.ScriptsGeneral.scripts_folder.fd88dd8d': 'Skriptu mape',
  'settings.scripts.ScriptsGeneral.vault_folder_containing_js_script.d5c97d89':
    'Krātuves mape ar .js skriptu failiem.',
  'settings.scripts.ScriptsGeneral.e_g_system_scripts.f729b48b': 'piem. {literal0}',
  'settings.scripts.ScriptsGeneral.reviewScripts': 'Pārskatīt skriptus pirms palaišanas',
  'settings.scripts.ScriptsGeneral.reviewScriptsDesc':
    'Aģenta rakstīts skripts un veidne, kas palaiž komandas vai spraudņu metodes, gaida, līdz apskatīsiet un apstiprināsiet precīzu tekstu. Ja izslēgts, katrs skripts un veidne darbojas tāds, kāds tas ir, neatkarīgi no tā, kas to rakstījis vai mainījis un no kurienes tas nācis. Iestatījums ir kopīgs visām jūsu ierīcēm.',
  'settings.scripts.ScriptsGeneral.confirm_scripts_from_other_devices.ba3bb6ea':
    'Apstiprināt skriptus no citām ierīcēm',
  'settings.scripts.ScriptsGeneral.script_waits_to_be_confirmed.97d74aac':
    '1 skripts gaida apstiprinājumu šajā ierīcē.',
  'settings.scripts.ScriptsGeneral.value_scripts_wait_to_be.7d9d81b9':
    'Skripti, kas gaida apstiprinājumu šajā ierīcē: {value0}.',
  'settings.scripts.ScriptsGeneral.review.aff0766a': 'Pārskatīt',

  'settings.scripts.ScriptsGeneral.ai_agent_default_tool_modes.18eb6e27':
    'MI aģents → Rīku noklusējuma režīmi',

  'settings.scripts.ScriptsGeneral.a_script_that_appears_or.cef15a6e':
    'Skripts, kas parādās vai mainās ārpus šīs ierīces — ar Obsidian Sync, iCloud, Syncthing vai git —, gaida, līdz to šeit apskatīsiet un apstiprināsiet. Līdz tam to nepalaiž ne pogas, ne automatizācijas, ne automātiskā palaišana, ne aģenti. Skripti, ko rakstāt šajā ierīcē — redaktorā vai ar Abele —, tiek uzskatīti par apstiprinātiem. Ieslēdzot tiek pieņemti visi mapē esošie skripti to pašreizējā veidā. Apstiprinājumi glabājas tikai šajā ierīcē; izslēdzot tie tiek dzēsti, un tikai šajā ierīcē.',
  'settings.scripts.SelectionScriptsSettings.scripts_on_selected_words.1698fbec':
    'Skripti atlasītajiem vārdiem',
  'settings.scripts.SelectionScriptsSettings.scripts_pinned_to_the_book.f58bed5f':
    'Grāmatas atlases izvēlnei piespraustie skripti šādā secībā. Līdz trim skriptiem katram ir sava poga; ja to ir vairāk, tie ir vienā izvēlnē. Pārējie skripti paliek sadaļā “Cits skripts…”.',
  'settings.scripts.SelectionScriptsSettings.scripts_chosen_for_the_chat.db9d7d44':
    'Sarunas atlases izvēlnei izvēlētie skripti, neatkarīgi no grāmatām. Palaišana no sarunas vēl nav pieejama.',
  'settings.scripts.SelectionScriptsSettings.there_are_no_scripts_yet.3ac66fc7':
    'Vēl nav skriptu: vispirms pievienojiet to skriptu mapei.',
  'settings.scripts.SelectionScriptsSettings.nothing_on_the_menu_yet.e30d6c11':
    'Izvēlne vēl ir tukša.',
  'settings.scripts.SelectionScriptsSettings.script_value.804f5354': 'Skripts: {value0}',
  'settings.scripts.SelectionScriptsSettings.script_value_not_found.48b085e0':
    'Skripts: {value0} — nav atrasts',
  'settings.scripts.SelectionScriptsSettings.name_on_the_bar.6c09f682': 'Nosaukums joslā',
  'settings.scripts.SelectionScriptsSettings.choose_the_icon_it_has.ebff10d4':
    'Izvēlēties ikonu, ko rādīt joslā',
  'settings.scripts.SelectionScriptsSettings.already_the_first.eab62d41': 'Jau pirmais',
  'settings.scripts.SelectionScriptsSettings.move_it_up_the_menu.20938d10':
    'Pārvietot izvēlnē uz augšu',
  'settings.scripts.SelectionScriptsSettings.already_the_last.a6ec4b12': 'Jau pēdējais',
  'settings.scripts.SelectionScriptsSettings.move_it_down_the_menu.dc508335':
    'Pārvietot izvēlnē uz leju',
  'settings.scripts.SelectionScriptsSettings.take_it_off_the_menu.c979b889': 'Noņemt no izvēlnes',
  'settings.scripts.SelectionScriptsSettings.on_the_menu_by_its.9695bd79':
    'Ir izvēlnē pēc savas galvenes ({value0}), aiz iepriekš minētajiem. Pievienojiet to sarakstam, lai pārdēvētu vai mainītu vietu.',
  'settings.scripts.SelectionScriptsSettings.add_to_the_list.6b62dd0b': 'Pievienot sarakstam',
  'settings.scripts.SelectionScriptsSettings.put_value_in_the_list.ab3d4711':
    'Pievienot {value0} iepriekšējam sarakstam, lai pārdēvētu vai pārvietotu',
  'settings.scripts.SelectionScriptsSettings.add_a_script.c4526bc4': 'Pievienot skriptu',
  'settings.scripts.SelectionScriptsSettings.search_your_scripts_for_one.702cfb4f':
    'Meklēt starp saviem skriptiem, ko pievienot izvēlnei',
  'settings.scripts.SelectionScriptsSettings.take_off_the_menu.c4b604ec': 'Noņemt no izvēlnes',
  'settings.scripts.SelectionScriptsSettings.take_value_off_the_menu.66090b83':
    'Vai noņemt {value0} no atlasīto vārdu izvēlnes ({value1})? Pats skripts paliek.{value2}',
  'settings.scripts.StartupScriptsEditor.startup.65d48235': 'Automātiskā palaišana',
  'settings.scripts.StartupScriptsEditor.scripts_run_each_time_obsidian.149c2450':
    'Skripti tiek palaisti katrā Obsidian startēšanas reizē, viens pēc otra šādā secībā, tiklīdz krātuve ir atvērta. Skripts ar parametriem saņem to noklusējumus; ja vajadzīgai vērtībai noklusējuma nav, skripts tiek izlaists. Skriptu šeit pievieno ar ieslēgšanas pogu tā kartītē bibliotēkā.',
  'settings.scripts.StartupScriptsEditor.don_t_run_startup_scripts.a287f1aa':
    'Nepalaist automātiskos skriptus',
  'settings.scripts.StartupScriptsEditor.skips_all_of_them_until.bf97689c':
    'Izlaiž tos visus, līdz atkal pārslēgsiet. Ja kāds no šiem skriptiem sastindzina Obsidian, nākamajā startēšanas reizē tas tiek izlaists arī automātiski.',
  'settings.scripts.StartupScriptsEditor.there_are_no_scripts_yet.3ac66fc7':
    'Vēl nav skriptu: vispirms pievienojiet to skriptu mapei.',
  'settings.scripts.StartupScriptsEditor.no_startup_scripts_yet.30a2445c':
    'Vēl nav automātiski palaižamu skriptu.',
  'settings.scripts.StartupScriptsEditor.not_found_in_the_scripts.e5cfdc39':
    'Skriptu mapē nav atrasts',
  'settings.scripts.StartupScriptsEditor.already_the_first.eab62d41': 'Jau pirmais',
  'settings.scripts.StartupScriptsEditor.run_it_earlier.01c77f4e': 'Palaist agrāk',
  'settings.scripts.StartupScriptsEditor.already_the_last.a6ec4b12': 'Jau pēdējais',
  'settings.scripts.StartupScriptsEditor.run_it_later.f2761f7f': 'Palaist vēlāk',
  'settings.scripts.StartupScriptsEditor.stop_running_it_at_startup.7b061cf3':
    'Vairs nepalaist automātiski',
  'settings.scripts.StartupScriptsEditor.runs_at_startup_by_its.2407579f':
    'Tiek palaists automātiski pēc savas galvenes (@startup), aiz iepriekš minētajiem, {value0}. Pievienojiet to sarakstam, lai noteiktu vietu.',
  'settings.scripts.StartupScriptsEditor.add_to_the_list.6b62dd0b': 'Pievienot sarakstam',
  'settings.scripts.StartupScriptsEditor.put_value_in_the_list.f0c37c74':
    'Pievienot {value0} iepriekšējam sarakstam, lai to pārvietotu vai izvēlētos ierīces',
  'settings.scripts.StartupScriptsEditor.add_a_script.c4526bc4': 'Pievienot skriptu',
  'settings.scripts.StartupScriptsEditor.search_your_scripts_for_one.d53e42be':
    'Meklēt starp saviem skriptiem, ko palaist automātiski',
  'settings.scripts.StartupScriptsEditor.every_device.9b626893': 'Visas ierīces',
  'settings.scripts.StartupScriptsEditor.computers.680cb3c6': 'Datori',
  'settings.scripts.StartupScriptsEditor.phones_and_tablets.578553d2': 'Tālruņi un planšetdatori',
  'settings.scripts.StartupScriptsEditor.every_device.17779e2b': 'katrā ierīcē',
  'settings.scripts.StartupScriptsEditor.phones_and_tablets.a522653d': 'tālruņos un planšetdatoros',
  'settings.sync.ExternalFileRules.keep_only_on_the_server.21caa8b7': 'Glabāt tikai serverī',
  'settings.sync.ExternalFileRules.device_local_rule_it_runs.cc40b724':
    'Noteikums attiecas tikai uz šo ierīci. Tas darbojas tikai tad, kad to priekšskatāt un apstiprināt; piespraustie, mainītie un atvērtie faili paliek šeit.',
  'settings.sync.ExternalFileRules.offload_folder.6566fece': 'Mape, no kuras atbrīvot vietu',
  'settings.sync.ExternalFileRules.empty_means_all_folders.c907d956': 'Ja tukšs — visas mapes.',
  'settings.sync.ExternalFileRules.all_folders.226fd0e5': 'Visas mapes',
  'settings.sync.ExternalFileRules.file_types.696bc9a7': 'Failu tipi',
  'settings.sync.ExternalFileRules.comma_separated_extensions_empty_means.6af4a62a':
    'Ar komatu atdalīti paplašinājumi. Ja tukšs — visi pielikumu tipi.',
  'settings.sync.ExternalFileRules.pdf_epub_jpg.aef4166d': 'pdf, epub, jpg',
  'settings.sync.ExternalFileRules.minimum_size_mib.f9c796bb': 'Minimālais izmērs (MiB)',
  'settings.sync.ExternalFileRules.not_opened_for_days.42eb5259': 'Nav atvērts (dienas)',
  'settings.sync.ExternalFileRules.ignores_age_files_without_a.a2dd1ff0':
    '0 — neņemt vērā. Ja norādīts dienu skaits, faili bez zināma atvēršanas laika tiek izlaisti.',
  'settings.sync.ExternalFileRules.review_matching_files.f7400143': 'Pārskatīt atbilstošos failus',
  'settings.sync.ExternalFileRules.see_every_file_and_the.b398409d':
    'Pirms izmaiņām apskatiet visus failus un aptuveno atbrīvojamo vietu.',
  'settings.sync.ExternalFileRules.preview.324b134f': 'Priekšskatījums',
  'settings.sync.ExternalFileRules.list_matching_files_and_review.df3d52b2':
    'Parādīt atbilstošos failus un vietu, pirms tos atstāt tikai serverī',
  'settings.sync.SelectiveSync.what_this_device_syncs.979d00ce': 'Ko šī ierīce sinhronizē',
  'settings.sync.SelectiveSync.notes_and_canvases_always_travel.395d3522':
    'Piezīmes un audekli tiek sinhronizēti vienmēr. Pārējo izvēlas šī ierīce — tālrunī var izlaist video un tik un tā turēt visas piezīmes.',
  'settings.sync.SelectiveSync.largest_file.5cd59717': 'Lielākais fails',
  'settings.sync.SelectiveSync.files_bigger_than_this_are.ce27e6e7':
    'Lielāki faili tiek izlaisti; norāda megabaitos. Ja tukšs, tiek ņemti visi.',
  'settings.sync.SelectiveSync.no_limit.f7fcff0d': 'Bez ierobežojuma',
  'settings.sync.SelectiveSync.obsidian_settings.b1370814': 'Obsidian iestatījumi',
  'settings.sync.SelectiveSync.folders_this_device_skips.f47a9f56': 'Mapes, ko šī ierīce izlaiž',
  'settings.sync.SelectiveSync.nothing_under_a_folder_listed.6abc4f89':
    'Šī ierīce no šeit norādītajām mapēm neko neaugšupielādē un tajās neko nelejupielādē. Citās ierīcēs tās paliek.',
  'settings.sync.SelectiveSync.skipped_by_this_device.a7679073': 'Šī ierīce izlaiž.',
  'settings.sync.SelectiveSync.sync_this_folder_on_this.b41e686c':
    'Atkal sinhronizēt šo mapi šajā ierīcē',
  'settings.sync.SelectiveSync.this_device_syncs_every_folder.5c1a44be':
    'Šī ierīce sinhronizē visas mapes.',
  'settings.sync.SelectiveSync.skip_a_folder.1f3e8658': 'Izlaist mapi',
  'settings.sync.SelectiveSync.pick_a_folder_this_device.dab71c43':
    'Izvēlieties mapi, ko šai ierīcei neaiztikt.',
  'settings.sync.SelectiveSync.e_g_archive_video.b35fc660': 'piem. {literal0}',
  'settings.sync.SelectiveSync.skip.28d03596': 'Izlaist',
  'settings.sync.SelectiveSync.stop_syncing_this_folder_on.a245d063':
    'Pārtraukt šīs mapes sinhronizēšanu šajā ierīcē',
  'settings.sync.SelectiveSync.name_a_folder_to_skip.987a0698': 'Vispirms norādiet izlaižamo mapi',
  'settings.sync.SelectiveSync.images.be7e2f20': 'Attēli',
  'settings.sync.SelectiveSync.screenshots_photos_drawings_and_diagrams.34494a0e':
    'Ekrānuzņēmumi, fotogrāfijas, zīmējumi un diagrammas.',
  'settings.sync.SelectiveSync.audio.bc1b8890': 'Audio',
  'settings.sync.SelectiveSync.recordings_and_voice_notes.2bf25181': 'Ieraksti un balss piezīmes.',
  'settings.sync.SelectiveSync.video.d534be82': 'Video',
  'settings.sync.SelectiveSync.the_heaviest_thing_a_vault.c54886fb':
    'Parasti krātuves lielākie faili.',
  'settings.sync.SelectiveSync.pdfs.211eae3f': 'PDF faili',
  'settings.sync.SelectiveSync.papers_manuals_and_scans.55635c99':
    'Dokumenti, rokasgrāmatas un skenējumi.',
  'settings.sync.SelectiveSync.everything_else.cd6c5f59': 'Viss pārējais',
  'settings.sync.SelectiveSync.attachments_of_no_listed_type.d6b34625':
    'Citu tipu pielikumi un skriptu mape.',
  'settings.sync.SelectiveSync.app_settings.d43fb8a9': 'Lietotnes iestatījumi',
  'settings.sync.SelectiveSync.editor_and_file_behaviour_from.0132e8bd':
    'Redaktora un failu darbība no app.json.',
  'settings.sync.SelectiveSync.appearance.3907fa7f': 'Izskats',
  'settings.sync.SelectiveSync.the_theme_its_snippets_and.584f5304':
    'Motīvs, tā fragmenti un fontu izvēle.',
  'settings.sync.SelectiveSync.hotkeys.c15f1530': 'Karstie taustiņi',
  'settings.sync.SelectiveSync.the_shortcuts_you_have_bound.3f1903d8':
    'Jūsu iestatītie īsinājumtaustiņi.',
  'settings.sync.SelectiveSync.core_plugins.f2e957b0': 'Pamatspraudņi',
  'settings.sync.SelectiveSync.which_of_obsidian_s_own.99bc1676':
    'Kuri Obsidian pašu spraudņi ir ieslēgti.',
  'settings.sync.SelectiveSync.community_plugins.ab574402': 'Kopienas spraudņi',
  'settings.sync.SelectiveSync.the_plugins_themselves_so_a.9c0fb58f':
    'Paši spraudņi, lai jauna ierīce instalētu to pašu, kas darbojas šajā.',
  'settings.sync.SelectiveSync.plugin_settings.95d7fb37': 'Spraudņu iestatījumi',
  'settings.sync.SelectiveSync.what_each_community_plugin_holds.3087ad5b':
    'Tas, ko katrs kopienas spraudnis glabā savā data.json.',
  'settings.sync.SelectiveSync.this_device_keeps_its_settings.6f44f3ee':
    'Šī ierīce glabā iestatījumus pārdēvētā konfigurācijas mapē {value0}, un sinhronizācija tādu vēl neatbalsta: Obsidian iestatījumi paliek šajā ierīcē, bet serverī esošie netiek aiztikti.',
  'settings.sync.SelectiveSync.how_much_of_the_configuration.426f0882':
    'Cik daudz no konfigurācijas mapes tiek sinhronizēts. Darbvieta, grafs un spraudņu kešatmiņa katrā ierīcē paliek savi.',
  'settings.sync.SelectiveSync.nothing_was_changed_value.d24494c2':
    'Nekas netika mainīts: {value0}',
  'settings.transfer.TransferPreviewModal.what_will_be_sent.86f3f00c': 'Kas tiks nosūtīts',
  'settings.transfer.TransferPreviewModal.carries_a_key.0d090cb4': 'Ietver atslēgu',
  'settings.transfer.TransferPreviewModal.keys.f0d66a79': 'Atslēgas',
  'settings.transfer.TransferPreviewModal.shown_masked_here_they_travel.6de2d018':
    'Atslēgas šeit ir paslēptas, bet tiek nosūtītas pilnībā. Tāpēc pārsūtījums ir aizsargāts ar kodu.',
  'settings.transfer.TransferScanModal.read_a_transfer.da2dcc0f': 'Nolasīt pārsūtījumu',
  'settings.transfer.TransferScanModal.use_the_camera.429bb22e': 'Izmantot kameru',
  'settings.transfer.TransferScanModal.point_the_camera_at_the.81f345ce':
    'Pavērst kameru pret kodiem otrā ierīcē',
  'settings.transfer.TransferScanModal.take_a_photo.996e6a73': 'Uzņemt fotoattēlu',
  'settings.transfer.TransferScanModal.photograph_the_code_or_pick.31bb8c87':
    'Nofotografēt kodu vai izvēlēties tā attēlu',
  'settings.transfer.TransferScanModal.open_a_file.3b31f677': 'Atvērt failu',
  'settings.transfer.TransferScanModal.read_a_transfer_saved_as.0d55f3e7':
    'Nolasīt pārsūtījumu, kas otrā ierīcē saglabāts kā fails',
  'settings.transfer.TransferScanModal.paste_the_text.d98782e3': 'Ielīmēt tekstu',
  'settings.transfer.TransferScanModal.paste_the_transfer_as_text.5455e7aa':
    'Ielīmēt pārsūtījumu kā tekstu, nevis nolasīt kodu',
  'settings.transfer.TransferScanModal.abl.c834a09f': 'ABL1:…',
  'settings.transfer.TransferScanModal.codes_read.99b98121': 'nolasīti kodi',

  'settings.transfer.TransferScanModal.nothing_read_yet_the_other.eab29908':
    'Vēl nekas nav nolasīts. Otra ierīce rāda kodus; šī tos nolasa jebkurā secībā.',
  'settings.transfer.TransferScanModal.this_transfer_carries_a_key.fd9c3a91':
    'Šajā pārsūtījumā ir atslēga, tāpēc tas ir bloķēts. Ievadiet otrā ierīcē redzamo kodu.',
  'settings.transfer.TransferScanModal.characters.2ad81da8': '8 rakstzīmes',

  'settings.transfer.TransferScanModal.what_to_do_with_what.99215800':
    'Ko darīt ar to, kas jau ir šeit',
  'settings.transfer.TransferScanModal.keep_value.c1cdcb02': 'Saglabāt {value0}',
  'settings.transfer.TransferScanModal.not_on_this_device_yet.591f425a': 'Vēl nav šajā ierīcē',
  'settings.transfer.TransferScanModal.replaces_the_one_already_on.a7c76324':
    'Aizstāj šajā ierīcē jau esošo',
  'settings.transfer.TransferScanModal.already_here_the_same.1f75ca0c': 'Jau ir šeit, tāds pats',
  'settings.transfer.TransferScanModal.unlock.4ac709aa': 'Atbloķēt',
  'settings.transfer.TransferScanModal.open_the_transfer_with_this.2ad88253':
    'Atvērt pārsūtījumu ar šo kodu',
  'settings.transfer.TransferScanModal.reviewStaysOn':
    'Šajā pārsūtīšanā skriptu pārskatīšana ir izslēgta. Šeit tā paliek ieslēgta: to var izslēgt pats iestatījumos, sadaļā “Skripti”.',
  'settings.transfer.TransferScanModal.apply.31e392d1': 'Lietot',
  'settings.transfer.TransferScanModal.that_transfer_did_not_arrive.1b9bb186':
    'Pārsūtījums nav saņemts pilnībā. Nolasiet kodus vēlreiz.',
  'settings.transfer.TransferScanModal.that_code_does_not_open.de6ab3a4':
    'Šis kods neatver šo pārsūtījumu.',
  'settings.transfer.TransferScanModal.anything_here_that_the_transfer.589d08a0':
    'Viss, kas pārsūtījumā nav minēts, šeit paliek nemainīts.',
  'settings.transfer.TransferScanModal.nothing_here_would_be_removed.319450b4':
    'Šeit nekas netiks noņemts: pārsūtījums ietver visu.',
  'settings.transfer.TransferScanModal.value_value_scripts_skills_and.11b87876':
    '{value0}: {value1}. Skripti, prasmes un uzvednes nekad netiek dzēstas.',

  'settings.transfer.TransferScanModal.value_to_store_for_the.22f67128':
    'Atlasītajiem vienumiem tiks saglabāts: {value0}.',
  'settings.transfer.TransferScanModal.no_keys_to_store_for.40b27ff7':
    'Atlasītajiem vienumiem nav saglabājamu atslēgu.',
  'settings.transfer.TransferScanModal.just_now.7ddb44d8': 'tikko',
  'settings.transfer.TransferScanModal.today_at_value.c0d04ee3': 'šodien plkst. {value0}',
  'settings.transfer.TransferScanModal.already_applied.ca602d60': 'Jau lietots',
  'settings.transfer.TransferScanModal.applying.3329a9bb': 'Lieto…',
  'settings.transfer.TransferScanModal.write_these_into_this_vault.1d9ecead':
    'Ierakstīt šos šīs krātuves iestatījumos',
  'settings.transfer.TransferScanModal.tick_something_to_apply_first.c9effb7d':
    'Vispirms atzīmējiet, ko lietot',
  'settings.transfer.TransferScanModal.these_settings_could_not_be.77e9b53e':
    'Šos iestatījumus nevarēja lietot.',
  'settings.transfer.TransferScanModal.no_camera_here_take_a.1f89f870':
    'Šeit nav kameras. Nofotografējiet kodu vai ielīmējiet pārsūtījumu kā tekstu.',
  'settings.transfer.TransferScanModal.no_transfer_in_that_file.f0c76a1f':
    'Šajā failā nav pārsūtījuma.',
  'settings.transfer.TransferScanModal.no_code_in_that_picture.34801264': 'Attēlā nav koda.',
  'settings.transfer.TransferSendModal.send_to_another_device.71ef2876': 'Sūtīt uz citu ierīci',
  'settings.transfer.TransferSendModal.name_for_the_other_device.33a35391':
    'Otras ierīces nosaukums',
  'settings.transfer.TransferSendModal.the_server_makes_a_device.e8785846':
    'Serveris tai izveido atsevišķu ierīci, un krātuves ierīču sarakstā tā redzama ar šo nosaukumu.',
  'settings.transfer.TransferSendModal.other_device.76d065a6': 'Otra ierīce',
  'settings.transfer.TransferSendModal.asking_the_server_for_a.efc54b48':
    'Lūdz serverim izveidot ierīci otrai pusei…',
  'settings.transfer.TransferSendModal.type_this_on_the_other.ebbcbff7':
    'Ierakstiet šo otrā ierīcē',
  'settings.transfer.TransferSendModal.transfer_code_value_of_value.62240606':
    'Pārsūtīšanas kods {value0} no {value1}',
  'settings.transfer.TransferSendModal.previous_code.9073b55e': 'Iepriekšējais kods',
  'settings.transfer.TransferSendModal.next_code.2924d04c': 'Nākamais kods',
  'settings.transfer.TransferSendModal.stop_moving_through_the_codes.333446f8':
    'Apturēt kodu maiņu',
  'settings.transfer.TransferSendModal.move_through_the_codes_on.e5a80219':
    'Mainīt kodus automātiski',
  'settings.transfer.TransferSendModal.make_the_codes.05fce439': 'Izveidot kodus',
  'settings.transfer.TransferSendModal.have_the_server_make_the.26277032':
    'Likt serverim izveidot otru ierīci un parādīt kodus',
  'settings.transfer.TransferSendModal.give_the_other_device_a.62f36130':
    'Vispirms piešķiriet otrai ierīcei nosaukumu',
  'settings.transfer.TransferSendModal.save_a_file.637ed29a': 'Saglabāt failu',
  'settings.transfer.TransferSendModal.save_the_transfer_as_a.5b9056e0':
    'Saglabāt pārsūtījumu failā ārpus sinhronizācijas, lai to nosūtītu, kā vien vēlaties',
  'settings.transfer.TransferSendModal.show_the_codes.1eb16a33': 'Rādīt kodus',

  'settings.transfer.TransferSendModal.copy_the_text.a9c0e598': 'Kopēt tekstu',
  'settings.transfer.TransferSendModal.copy_the_whole_transfer_to.c3ca218d':
    'Kopēt visu pārsūtījumu, lai to ielīmētu otrā ierīcē',
  'settings.transfer.TransferSendModal.the_code_above_unlocks_it.868154f8':
    ' Iepriekš redzamais kods to atbloķē otrā ierīcē.',
  'settings.transfer.TransferSendModal.read_the_code_or_copy.1530b601':
    'Nolasiet kodu vai kopējiet tekstu.{value0}',
  'settings.transfer.TransferSendModal.value_codes_shown_one_after.2e23aff2': {
    zero: '{count} kodu, kas tiek rādīti pēc kārtas. Var arī kopēt tekstu un neizmantot kameru.{value1}',
    one: '{count} kods, kas tiek rādīti pēc kārtas. Var arī kopēt tekstu un neizmantot kameru.{value1}',
    other:
      '{count} kodi, kas tiek rādīti pēc kārtas. Var arī kopēt tekstu un neizmantot kameru.{value1}',
  },
  'settings.transfer.TransferSendModal.this_one_takes_value_codes.0c640e1f': {
    zero: 'Šai pārsūtīšanai vajadzīgo kodu skaits: {count}; to ir pārāk daudz, lai katru fotografētu. Kopējiet tekstu ziņojumā vai saglabājiet to failā un nosūtiet failu.{value1}',
    one: 'Šai pārsūtīšanai vajadzīgo kodu skaits: {count}; to ir pārāk daudz, lai katru fotografētu. Kopējiet tekstu ziņojumā vai saglabājiet to failā un nosūtiet failu.{value1}',
    other:
      'Šai pārsūtīšanai vajadzīgo kodu skaits: {count}; to ir pārāk daudz, lai katru fotografētu. Kopējiet tekstu ziņojumā vai saglabājiet to failā un nosūtiet failu.{value1}',
  },
  'settings.transfer.TransferSendModal.could_not_copy_the_text.0545a659':
    'Neizdevās nokopēt tekstu. Atlasiet to zemāk un nokopējiet vai saglabājiet kā failu.',
  'settings.transfer.TransferSendModal.transfer_copied_paste_it_on.e525bf9c':
    'Pārsūtījums nokopēts. Ielīmējiet to otrā ierīcē.',
  'settings.transfer.TransferSendModal.open_it_under_read_a.eb80ca07':
    'Atveriet to otrā ierīcē sadaļā “Nolasīt pārsūtījumu”',
  'settings.transfer.TransferSendModal.saved_to_value_value.fdb8f6e2':
    'Saglabāts: {value0}. {value1}.',
  'settings.transfer.TransferSendModal.saved_as_value_in_a.6994b91d':
    'Saglabāts kā {value0} šīs krātuves slēptā mapē, ko Abele Sync nesinhronizē. ',
  'settings.transfer.TransferSendModal.value_and_delete_it_once.ed61f2ef':
    '{value0} un pēc nolasīšanas izdzēsiet to.',
  'settings.transfer.TransferSendModal.could_not_save_it_value.14315a58':
    'Neizdevās saglabāt: {value0}',
  'settings.rich.bc6ba5473fff4aa8':
    'Skripts, kura pirmajās rindās ir {slot0}, ir noteikums: tas atgriež {slot1} — problēmu sarakstu — un var atgriezt {slot2} — piezīmes jauno tekstu. Tas ir redzams iepriekš kopā ar pārējiem. Piemērs ir dokumentācijas lapā Scripts.',
  'settings.rich.ae545f75ff9437be': 'Šajā krātuvē nav prasmju. Prasmes ir piezīmes ar {slot0}.',
  'settings.rich.3cf5061d7d4aaae2':
    'Atslēgas un marķieri API pieprasījumiem. MI aģents fetch izsaukumos izmanto {slot0}, un tas tiek aizstāts ar īsto vērtību. Droši glabājas atslēgu saišķī.',
  'settings.rich.59db234df027f515':
    'Skripti, kas palaižas paši, kad ar piezīmi kas notiek: pabeigts uzdevums, mainīta noteikta tipa piezīme. Skripts notikušo nolasa kā {slot0}. Parametros var izmantot {slot1} un jebkuru piezīmes īpašību. Tie darbojas ierīcē, kurā izmaiņa veikta; paša skripta ieraksti to pašu automatizāciju vēlreiz nepalaiž.',
  'settings.rich.5c124ccc61dc59ea':
    'Pogas virs piezīmes teksta, kas jūsu izvēlētajās piezīmēs šādā secībā palaiž komandu vai skriptu. Skriptam var nodot piezīmes vērtības: {slot0} vai jebkuru īpašību, {slot1}.',
  'settings.rich.225479f70a17e374':
    'Visi skriptu mapes skripti. Skripts sevi apraksta komentāru blokā faila sākumā: {slot0}, {slot1}, {slot2} un rinda {slot3} katrai vērtībai. Piespraude ievieto skriptu rīkjoslā: datorā tā ir ikona kreisajā joslā, tālrunī — vieta rīkjoslā virs tastatūras; to pašu dara {slot4} skripta galvenē. Ieslēgšanas poga palaiž skriptu katrā Obsidian startēšanas reizē; to pašu dara {slot5} galvenē, un secību nosaka cilnē “Automātiskā palaišana”.',
  'settings.rich.82dd523dc663e313':
    'Atrasti skripti: {slot0}. Rīku režīmus iestatiet šeit: {slot1} vai atsevišķai sarunai tās atļauju logā.',
  'settings.terms.keySaved': 'Atslēga saglabāta',
  'settings.terms.noKeyYet': 'Vēl nav atslēgas',
  'settings.terms.thisKey': 'šo atslēgu',
  'settings.terms.none': 'nav',
  'settings.terms.theSecret': 'noslēpums',
  'settings.terms.unnamedAutomation': 'šo nenosaukto automatizāciju',
  'settings.terms.unnamedButton': 'šo nenosaukto pogu',
  'settings.terms.password': 'parole',
  'settings.terms.link': 'saite',
  'settings.terms.book': 'grāmata',
  'settings.terms.chat': 'saruna',
  'settings.terms.missingSuffix': ' · nav atrasts',
  'settings.terms.resetsSuffix': ' · atjaunosies ',
  'settings.metadata.c99cb7557b2bd7cb': 'Lasīt datus',
  'settings.metadata.ba35eb1f0c41c920': 'Analizēt datus',
  'settings.metadata.93b5e95f0841a6c1': 'Grāmatas izcēlumi',
  'settings.metadata.9b9ab66d2dc6d4e6': 'Izcelt grāmatā',
  'settings.metadata.836cba1ac2f246a0': 'Mainīt izcēlumu',
  'settings.metadata.6bbd1e58f841181f': 'Noņemt izcēlumu',
  'settings.metadata.1d5729de03eb270a': 'Grāmatzīme grāmatā',
  'settings.metadata.d9e8263863cd7c1a': 'Grāmatu cilnes',
  'settings.metadata.c8e5758cffa93be0': 'Grāmatas saturs',
  'settings.metadata.3e6c3299627e72e5': 'Lasīt grāmatu',
  'settings.metadata.efb806b8e248de86': 'Lasīt grāmatu',
  'settings.metadata.973b70df8c6835ab': 'Parādīt grāmatā',
  'settings.metadata.e1b19c0fcc092bb5': 'Grāmatu saraksts',
  'settings.metadata.3824a9f4dafe92c6': 'Audekls',
  'settings.metadata.ca58ee75a82eb866': 'Diagrammu dokumentācija',
  'settings.metadata.1f104d4e483afe57': 'Kopēt failu',
  'settings.metadata.f1eb5a8241e4bf26': 'Izveidot failu',
  'settings.metadata.016fc69b8f33e22e': 'Skriptu API dokumentācija',
  'settings.metadata.e3de1e15d36b9e54': 'Izveidot skriptu',
  'settings.metadata.cf8c8078d8db9550': 'Pašreizējā atrašanās vieta',
  'settings.metadata.1e814554ca1b586f': 'Lasīt prezentāciju',
  'settings.metadata.cf31f39501ec79cc': 'Prezentācijas',
  'settings.metadata.07bcab5dd6c2b3ac': 'Izveidot prezentāciju',
  'settings.metadata.a34f02e3fb7f55ab': 'Rediģēt slaidu',
  'settings.metadata.ee9a26182331bd59': 'Pārbaudīt, vai saturs ietilpst slaidos',
  'settings.metadata.4c3cd91f9873a96b': 'Atvērt prezentāciju',
  'settings.metadata.3ecb6f7da6cd8b57': 'Deleģēt aģentam',
  'settings.metadata.e1e5fe2043bd3003': 'Dzēst failu',
  'settings.metadata.072bcdf480cf935b': 'Rediģēt Word dokumentu',
  'settings.metadata.3a2860ece5a4ee0b': 'Word',
  'settings.metadata.d62c5e04e2041963': 'Word cilnes',
  'settings.metadata.fdbd5cb0402f63f0': 'Lasīt Word dokumentu',
  'settings.metadata.abcfc9b08f141d57': 'Meklēt Word dokumentā',
  'settings.metadata.8fc231e28ab03931': 'Lejupielādēt attēlu',
  'settings.metadata.d5501e84dd2baf5a': 'Lejupielādēt failu',
  'settings.metadata.c3df84ddf2927d7f': 'Aplūkot zīmējumu',
  'settings.metadata.c769c50ec11b66ce': 'Rediģēt failu',
  'settings.metadata.5597753f9c2ffeb8': 'Rediģēt attēlu',
  'settings.metadata.b9aca9af90312aa4': 'Rediģēt atlasi',
  'settings.metadata.529285444d7e58bf': 'Izpildīt JavaScript',
  'settings.metadata.e663529b7a08617b': 'Pārvērst Excalidraw zīmējumus',
  'settings.metadata.014b08ed6d8976df': 'Ielādēt URL',
  'settings.metadata.d20890b1e4db1fa1': 'Atrast failus',
  'settings.metadata.a6bd489d95504499': 'Aizmirst',
  'settings.metadata.0f44b5601ade4f85': 'Ģenerēt attēlu',
  'settings.metadata.1606207c55304e06': 'Noteikt koordinātas',
  'settings.metadata.bf4c6dda970987a0': 'Atrast vietas',
  'settings.metadata.06cc7177f48987cc': 'Izveidot maršrutu',
  'settings.metadata.abce462b78197fc5': 'Pārbaudīt skatu',
  'settings.metadata.1f728b52096a2eb0': 'Pārbaudīt piezīmes',
  'settings.metadata.f0c84f13ed58b1d6': 'Labot kļūdas piezīmēs',
  'settings.metadata.ede087fd8f5ce83a': 'Darbvietas saturs',
  'settings.metadata.535843b2c2fee0eb': 'Parādīt mapes saturu',
  'settings.metadata.002cc66337cf3764': 'Pārvietot/pārdēvēt failu',
  'settings.metadata.7ac362063b9f2046': 'Mezgli',
  'settings.metadata.1e8d18f62f2d2a2f': 'Atvērt failu',
  'settings.metadata.c0d019c19251efca': 'Meklēt dokumentācijā',
  'settings.metadata.9a72221a27476f3e': 'Jautājumi',
  'settings.metadata.fb9b615c6b482637': 'Lasīt failu',
  'settings.metadata.6562fb21e7fbb468': 'Lasīt attēlu',
  'settings.metadata.7b4a3b51f8248d49': 'Lasīt žurnālus',
  'settings.metadata.75ce2bbc2da8977a': 'Lasīt atpakaļsaites',
  'settings.metadata.a50358c35c21caf0': 'Lasīt darījumus',
  'settings.metadata.6f987478bf258d46': 'Lasīt uzdevumus',
  'settings.metadata.8096a7bd9a09e11f': 'Atcerēties',
  'settings.metadata.95e154398a4bc009': 'Aizstāt',
  'settings.metadata.ddf641f9a5ee4177': 'Ierosināt atbildes labojumu',
  'settings.metadata.029320ad166c1807': 'Ekrānuzņēmums',
  'settings.metadata.40945d7914b5838d': 'Atbilžu veidlapa',
  'settings.metadata.17434a9251409137': 'Lasīt iestatījumus',
  'settings.metadata.7fe866d491ae7890': 'Mainīt iestatījumus',
  'settings.metadata.6df1bb18a59ab97d': 'Prasme',
  'settings.metadata.118469284c824130': 'Veidņu dokumentācija',
  'settings.metadata.f7b314c3f5d5dcea': 'Parādīt veidņu sarakstu',
  'settings.metadata.23febe05ea52c943': 'Lietot veidni',
  'settings.metadata.d04fc7d7e19702f8': 'Meklēšana tīmeklī',
  'settings.metadata.d78cd87c20261047': 'Rakstīt failu',
  'settings.metadata.ff4e3889f363a511': 'Rakstīt darbgrāmatas šūnas',
  'settings.metadata.48d53635551c8fd4': 'Excel',
  'settings.metadata.9a8eb492fd32afbe': 'Darbgrāmatas lapas',
  'settings.metadata.51feedc6468c9521': 'Lasīt darbgrāmatas diapazonu',
  'settings.metadata.6b11523da566fd08': 'Meklēt darbgrāmatā',
  'settings.metadata.8463eb4799ceda94': 'Izveidot ZIP',
  'settings.metadata.ee52497854a67e54': 'Lasīt GitHub failu',
  'settings.metadata.7ba6f2c8e75022bd': 'GitHub komiti',
  'settings.metadata.c97212ae47ab4694': 'Meklēt kodā noteiktā versijā',
  'settings.metadata.eff04b0872a1b825': 'Lasīt GitHub vienumu',
  'settings.metadata.9632f6701a8ca357': 'Izmaiņu pieprasījuma faili',
  'settings.metadata.ff48a92c96b73fa8': 'Meklēt GitHub',
  'settings.metadata.f5db8240ba9c07c2': 'GitHub cilnes',
  'settings.metadata.0a876c393a858219': 'Rādīt cilnē GitHub',
  'settings.metadata.47659c3dccc86dc6': 'Lasīt failu',
  'settings.metadata.abc7e9892806b047': 'Faili',
  'settings.metadata.9608dd142d9b10d7': 'Rediģēt failu',
  'settings.metadata.997357233881bfb9': 'Rakstīt failu',
  'settings.metadata.6990d3217b7749c8': 'Izveidot failu',
  'settings.metadata.28e18dc9db382d81': 'Dzēst failu',
  'settings.metadata.f83e6d79cd9c3e10': 'Pārvietot failu',
  'settings.metadata.b60f1c7ad15c2b04': 'Kopēt failu',
  'settings.metadata.930a81591b83ad25': 'Parādīt mapes saturu',
  'settings.metadata.15d12bc10296dc2d': 'Atrast failus',
  'settings.metadata.87bb59ba2f92f2a5': 'Darbvieta',
  'settings.metadata.d515d2ee195fa943': 'Lasīt attēlu',
  'settings.metadata.4190c0c7ec727064': 'Atvērt failu',
  'settings.metadata.693ba7f5f3d9f77d': 'Lietotnes skats',
  'settings.metadata.dc37f2f4529c4136': 'Pārbaudīt skatu',
  'settings.metadata.7711faa74a10416c': 'Meklēšana tīmeklī',
  'settings.metadata.2975104784a401e3': 'Web',
  'settings.metadata.3ac575dcce244f93': 'Lejupielādēt attēlu',
  'settings.metadata.9de4149fb9716cfc': 'Lejupielādēt failu',
  'settings.metadata.f911e414cf6bdfc5': 'GitHub',
  'settings.metadata.f7f0f6218e3ab3ce': 'Lasīt problēmu vai PR',
  'settings.metadata.046ceaf4f065a500': 'PR faili',
  'settings.metadata.d09648c6058a4c84': 'Komiti',
  'settings.metadata.49c266baaaa70981': 'Meklēšana',
  'settings.metadata.b2cfbf5af10d5b5d': 'Rādīt cilnē',
  'settings.metadata.9da7f76bc81d2f4e': 'Grāmatas',
  'settings.metadata.119e66d117ae8f0c': 'Kartes',
  'settings.metadata.1c9c87eec07e453b': 'Ģenerēt attēlu',
  'settings.metadata.be7e2f20129365c2': 'Attēli',
  'settings.metadata.d9d12b04b3831c32': 'Rediģēt attēlu',
  'settings.metadata.6bea010c8fb418a4': 'Izpildīt JS',
  'settings.metadata.8fdd2ee8475e29bc': 'Pamati',
  'settings.metadata.760ed96061ace03e': 'Deleģēt',
  'settings.metadata.a6d910ba93b7f894': 'Deleģēšana',
  'settings.metadata.c3963aedaac6c83c': 'Atmiņa',
  'settings.metadata.2e19427030d9d43c': 'Diagrammu dokumentācija',
  'settings.metadata.7af023c43013b9a5': 'Dokumentācija',
  'settings.metadata.5afdd3f5b60d4d59': 'Veidņu dokumentācija',
  'settings.metadata.9d45317393ff2163': 'Lasīt žurnālus',
  'settings.metadata.19b88504fa831ce1': 'Piezīmju dati',
  'settings.metadata.8c87f5ea162d2e65': 'Lasīt atpakaļsaites',
  'settings.metadata.692a437039f64732': 'Lasīt darījumus',
  'settings.metadata.b696d75511dc16f2': 'Finanses',
  'settings.metadata.d340a6c01b6f5fee': 'Lasīt uzdevumus',
  'settings.metadata.b3a60e61a5233d05': 'Uzdevumi',
  'settings.metadata.a249b2df7cba7a38': 'Parādīt veidņu sarakstu',
  'settings.metadata.56b564b75c7fdb48': 'Veidnes',
  'settings.metadata.a0859ef85c0a0934': 'Lietot veidni',
  'settings.metadata.6dc2a1098225593e': 'Skriptu API dokumentācija',
  'settings.metadata.74a883a037bc227f': 'Iestatījumi',
  'settings.metadata.ea59135c1811dd4d': 'Izveidot skriptu',
  'settings.metadata.8d0e6b4ab60543cf': 'Skripti',
  'settings.metadata.7000d0dc57ecf4be': 'Lasīt rezultātu',
  'settings.metadata.d9e66d2ce531344c': 'Mezglu faili',
  'settings.metadata.e93372533f323b2f': 'Mezgls',
  'settings.metadata.6ded9685b4a797e6': 'Lasīt failus un meklēt',
  'settings.metadata.562123f8976fe819': 'Rediģēt failus',
  'settings.metadata.aec2f93d67b7c4c5': 'Darba koki',
  'settings.metadata.e90a0f8d49e203ea': 'Uzticēt darbu mezgla aģentam',
  'settings.metadata.b907a91b588b818c': 'Atkļūdotāja izpildes',
  'settings.metadata.befc6e918047c85b': 'Jūsu ziņojumi',
  'settings.metadata.f39b199601422405': 'Aģenta atbildes',
  'settings.metadata.b6c1d862f9f75ec3': 'Abi',
  'settings.metadata.0ca9f9fe82be9456': 'Tikai melnraksts',
  'settings.metadata.65c3ce1551b7fdc4': 'Pēdējie 4 ziņojumi',
  'settings.metadata.87e460223959d06f': 'Pēdējie 10 ziņojumi',
  'settings.metadata.27ba0224f1937dcd': 'Visa saruna',
  'settings.metadata.abc9eb2fc4a07abf':
    'Šī savienojuma User-Agent galvene. Atstājiet tukšu, lai izmantotu noklusējumu. Mobilajā straumēšanā tā var netikt ņemta vērā.',
  'settings.metadata.fcc01b1454819dec': 'Pēc motīva',
  'settings.metadata.17ed08435ee39aec': 'Liberty',
  'settings.metadata.e4378e9c551f7f9c': 'Bright',
  'settings.metadata.437b56da751ee02a': 'Positron, neuzkrītošs',
  'settings.metadata.60acc53f13a5d1bf': 'Tumšs',
  'settings.metadata.2620b9ac0d72c634': 'Fiord, tumši zils',
  'settings.metadata.3d5b0ed33cbfc204': 'Savs stils pēc URL',
  'settings.metadata.a57b3a3a34957437': 'Ir īpašības',
  'settings.metadata.fdd539aca215e393': 'Piezīme sākas ar īpašību bloku (--- pirmajā rindā).',
  'settings.metadata.a9aeaf057d72407f': 'Īpašības var nolasīt',
  'settings.metadata.048c4415ef41ad0a': 'Obligātās īpašības',
  'settings.metadata.ae43692b2a310b8e': 'Īpašības',
  'settings.metadata.079647a8b86e4378':
    'Atdala ar komatu. “name: default” — lai labojums ierakstītu vērtību.',
  'settings.metadata.3c0c64e0fd626bca': 'Ir piezīmes tips',
  'settings.metadata.a628c83f6a069d90':
    'Piezīme īpašībā type norāda, kas tā ir — task, person, meeting. Ja ir tipu saraksts, vērtībai jābūt vienai no tām.',
  'settings.metadata.40040cb181f7f0ee': 'Īpašība',
  'settings.metadata.853362b96c0c33a4': 'Kur ir norādīts tips.',
  'settings.metadata.2b04790e11e9360e': 'Atļautie tipi',
  'settings.metadata.fc2ba0dd4e23cdd0': 'Atdala ar komatu. Ja tukšs, der jebkura vērtība.',
  'settings.metadata.21b111cbfe6e8fca': 'Noklusējums',
  'settings.metadata.0482acc3c6913a87':
    'To labojums ieraksta piezīmē bez tipa. Ja tukšs, nekas netiek labots.',
  'settings.metadata.147e6bba43829675': 'Bez tagiem',
  'settings.metadata.c03ca2fe828c431e':
    'Krātuvei, kurā tagus neizmanto: labojums izņem īpašību tags; #tag tekstā tiek parādīts, lai to labotu ar roku.',
  'settings.metadata.d4743e63e45dde22': 'Tagi tekstā',
  'settings.metadata.587ccd181c91d2a8': 'Atrast arī tekstā rakstītos #tags.',
  'settings.metadata.fdca3c91c0898bd4': 'Nevēlamas īpašības',
  'settings.metadata.a4ef39b33278f6ef':
    'Piezīmē nav nevienas no norādītajām īpašībām. Labojums tās izņem.',
  'settings.metadata.0a26d2a3c07531d9': 'Atdala ar komatu.',
  'settings.metadata.29a015b0a78abcc6': 'Tukša rinda aiz īpašībām',
  'settings.metadata.56bae77505677e3c': 'Starp īpašībām un tekstu ir tieši viena tukša rinda.',
  'settings.metadata.6ca1bd19ad8e5df4': 'Nav pirmā līmeņa virsraksta',
  'settings.metadata.a5b697a0a2aa9674':
    'Virsraksts ir faila nosaukums, tāpēc tekstā nav virsraksta ar #. Labojums izņem to, kas atkārto nosaukumu, bet pārējos pārveido par ## virsrakstiem.',
  'settings.metadata.93df69cc2eaf6ff1': 'Datumi pierakstīti kā datumi',
  'settings.metadata.7ef1f2a6ca083e8a':
    'Norādītajās īpašībās datums ir formātā YYYY-MM-DD. Labojums pārraksta 2026-9-5, 05.09.2026 un [[2026-09-05]].',
  'settings.metadata.9024c197d84940e4': 'Saites',
  'settings.metadata.1d80ae7836ce9902': 'Galvenes pogas',
  'settings.metadata.ad1fb9ec0cb3c7a4': 'Automatizācijas',
  'settings.metadata.c20c37564e3f3409': 'Dienasgrāmatas',
  'settings.metadata.e95944e1c3c81e4c': 'GitHub savienojumi',
  'settings.CalendarsSettings.value_h_ago.d5aa4bb8': 'pirms {value0} h',
  'settings.CalendarsSettings.value_d_ago.0f70078c': 'pirms {value0} d',
  'settings.CalendarsSettings.value_from_value_kept.419ae64a': '{value0}, saglabāti {value1}',
  'settings.CalendarsSettings.value_read_value.6e58c8af': '{value0}, nolasīti {value1}',
  'settings.GithubSettings.account_not_checked.d2a6562d': 'Konts nav pārbaudīts',
  'settings.GithubSettings.token_expires_within_seven_days.1b81c28c':
    'Marķiera derīgums beidzas septiņu dienu laikā',
  'settings.LinterSettings.in_value.b63d3a91': 'mapēs {value0}',
  'settings.LinterSettings.where_value_value.e534e0d0': 'ar īpašību {value0}{value1}',
  'settings.LinterSettings.script_value.c5efe1d1': ' Skripts: {value0}.',
  'settings.LinterSettings.only_value.e2625151': ' Attiecas: {value0}.',

  'settings.SecretsListModal.value_set.f4c8f3b4': 'Iestatītas: {value0}',
  'settings.SecretsListModal.value_synced.1785a4d0': '{value0} · sinhronizēts',
  'settings.TransferSettings.value_of_value.ca6c5e5f': '{value0} no {value1}',
  'settings.TransferSettings.value_selected.975acbfe': 'Atlasīts: {value0}',

  'settings.ai.interceptorList.matching_value.b4ca1a61': 'atbilst: {value0}',

  'settings.transfer.TransferPreviewModal.value_value_value_characters.3394d986':
    '{value0}…{value1} ({value2} rakstzīmes)',
  'settings.transfer.TransferScanModal.value_at_value.92c9c89a': '{value0} plkst. {value1}',
  'settings.count.item': {
    zero: '{count} vienumu',
    one: '{count} vienums',
    other: '{count} vienumi',
  },
  'settings.count.key': {
    zero: '{count} atslēgu',
    one: '{count} atslēga',
    other: '{count} atslēgas',
  },
  'settings.count.file': { zero: '{count} failu', one: '{count} fails', other: '{count} faili' },
  'settings.count.code': { zero: '{count} kodu', one: '{count} kods', other: '{count} kodi' },
  'settings.count.prompt': {
    zero: '{count} uzvedņu',
    one: '{count} uzvedne',
    other: '{count} uzvednes',
  },
  'settings.count.scopeEntry': {
    zero: '{count} tvēruma ierakstu',
    one: '{count} tvēruma ieraksts',
    other: '{count} tvēruma ieraksti',
  },
  'settings.count.event': {
    zero: '{count} notikumu',
    one: '{count} notikums',
    other: '{count} notikumi',
  },
  'settings.count.model': {
    zero: '{count} modeļu',
    one: '{count} modelis',
    other: '{count} modeļi',
  },
  'settings.count.button': { zero: '{count} pogu', one: '{count} poga', other: '{count} pogas' },
  'settings.count.tool': { zero: '{count} rīku', one: '{count} rīks', other: '{count} rīki' },

  'settings.parts.fa11c9afc868fc1e': ' · atjaunosies {value0}',

  'settings.parts.520a5d3ab1d92888': ' = {value0}',
  'settings.parts.9edb143e79ddd491': '(bez nosaukuma)',

  'settings.parts.951aaf14e2b23dff':
    ' Skripta galvenes rinda {value0} to joprojām tur šajā izvēlnē; lai paslēptu, izdzēsiet šo rindu no skripta.',
  'settings.parts.195dc73d2db93bf8': 'Tiks noņemts',
  'settings.parts.778541341fcda9aa': 'Tiks noņemti',

  'settings.metadata.86ed522daec49399': 'MI vispārīgie iestatījumi',
  'settings.metadata.8748f23993a86245': 'Balss ievade',
  'settings.metadata.2c4aed90f68a9826': 'MI pakalpojuma sniedzēji',
  'settings.metadata.d110fe793fa72de1': 'Attēlu pakalpojuma sniedzēji',
  'settings.metadata.279b44d2ab4b40c0': 'Aģenti',
  'settings.metadata.22a7559f09bf8f82': 'MCP serveri',
  'settings.metadata.e5f4cb8707719fbd': 'Saglabātās atslēgas',
  'settings.metadata.5f2e66e6539797d0': 'Uzvednes',
  'settings.metadata.f46ee86a068c4c22': 'Skriptu iestatījumi',
  'settings.metadata.66d0f523a379b2de': 'Prasmes',
  'settings.metadata.f6a1fdbcca54b2f8': 'Uzvedņu piezīmes',
  'settings.metadata.71fea45d263e0906': 'Uzdevums pabeigts',
  'settings.metadata.968a994a15bd991a': 'Uzdevums atvērts no jauna',
  'settings.metadata.a3e3e968c40e5951': 'Uzdevums izveidots',
  'settings.metadata.ba3078bec8c60a69': 'Uzdevums mainīts',
  'settings.metadata.98acf0d427bd63b5': 'Uzdevuma datums mainīts',
  'settings.metadata.d41c129fb8fdf353': 'Piezīme izveidota',
  'settings.metadata.e6a78804e128667f': 'Piezīme mainīta',
  'settings.metadata.4a33279d562ffb24': 'Piezīme pārdēvēta',
  'settings.metadata.81f7d1888d5a03be': 'Piezīme izdzēsta',
  'commands.external-file-evict': 'Glabāt tikai serverī',
  'commands.external-file-pin': 'Glabāt šajā ierīcē',
  'commands.external-file-hydrate': 'Lejupielādēt šajā ierīcē',
  'settings.ordinal.first': 'pirmais',
  'settings.ordinal.second': 'otrais',
  'settings.ordinal.third': 'trešais',
  'settings.ordinal.number': '{count}.',
  'settings.terms.script': 'skripts',
  'settings.CalendarsSettings.new_link.f9e84245': 'Jauna saite...',
  'settings.CalendarsSettings.save_the_link.7b19a248': 'Saglabāt saiti',
  'settings.CalendarsSettings.the_link.f0fb533a': 'Saite',
  'settings.CalendarsSettings.new_password.1abebe85': 'Jauna parole...',
  'settings.CalendarsSettings.save_the_password.acd9c185': 'Saglabāt paroli',
  'settings.CalendarsSettings.the_password.3f4e5252': 'Parole',
  'settings.FinanceSettings.new_token.564f08bc': 'Jauns marķieris...',
  'settings.FinanceSettings.save_the_token.8326f085': 'Saglabāt marķieri',
  'settings.FinanceSettings.the_token.d22bffce': 'Marķieris',
  'settings.GithubConnectionEditor.new_token.564f08bc': 'Jauns marķieris...',
  'settings.GithubConnectionEditor.use_this_token_when_saving.7cc96882':
    'Izmantot šo marķieri, saglabājot savienojumu',
  'settings.GithubConnectionEditor.the_token.d22bffce': 'Marķieris',
  'settings.GithubSettings.new_token.564f08bc': 'Jauns marķieris...',
  'settings.GithubSettings.save_the_notifications_token.d4a25b6f': 'Saglabāt paziņojumu marķieri',
  'settings.GithubSettings.the_notifications_token.266dfc35': 'Paziņojumu marķieris',
  'settings.ai.InterceptorList.runs_value.fe51da79': 'Palaiž {value0}',
  'settings.ai.McpServerModal.new_token.564f08bc': 'Jauns marķieris...',
  'settings.ai.McpServerModal.save_the_token.8326f085': 'Saglabāt marķieri',
  'settings.ai.McpServerModal.the_token.d22bffce': 'Marķieris',
  'settings.transfer.TransferPreviewModal.what_goes.39dde11f': 'kas tiks nosūtīts',
  'settings.GithubSettings.delete_this_connection_and_forget.1a526c31':
    'Dzēst šo savienojumu un tā marķieri šajā ierīcē',
  'settings.GithubSettings.forget.a6bd489d': 'Noņemt',
  'settings.GithubSettings.remove_the_notifications_token_from.d1453607':
    'Noņemt paziņojumu marķieri no atslēgu saišķa',
  'settings.ImageModelEditModal.delete_value.8782b778': 'Dzēst {value0}',
  'settings.ModelEditModal.delete_value.8782b778': 'Dzēst {value0}',
  'settings.QuickButtonSettings.take_out.a7fc33e3': 'Izņemt',
  'settings.QuickButtonSettings.take_value_out_of_the.8b01b719': 'Izņemt {value0} no izvēlnes',
  'settings.SecretsListModal.put_every_key_on_the.8118968c':
    'Kopēt visas atslēgas starpliktuvē kā vienkāršu tekstu',
  'settings.ai.AgentsSettings.delete_value.8782b778': 'Dzēst {value0}',
  'settings.ai.McpServerModal.delete_value.8782b778': 'Dzēst {value0}',
  'settings.ai.McpSettings.delete_value.8782b778': 'Dzēst {value0}',
  'settings.scripts.AutomationsEditor.delete_value.8782b778': 'Dzēst {value0}',
  'settings.scripts.HeaderButtonsEditor.delete_value.8782b778': 'Dzēst {value0}',
  'settings.scripts.SelectionScriptsSettings.take_off.c2ed15e8': 'Noņemt',
  'settings.scripts.SelectionScriptsSettings.take_value_off_the_menu.83b6400c':
    'Noņemt {value0} no izvēlnes',
  'settings.startup.computers': 'datoros',
  'settings.transfer.itemsToApply': {
    zero: 'Lietot {count} vienumu',
    one: 'Lietot {count} vienumu',
    other: 'Lietot {count} vienumus',
  },
  'settings.calendar.found': {
    zero: 'Atrasts {count} kalendāru.',
    one: 'Atrasts {count} kalendārs.',
    other: 'Atrasti {count} kalendāri.',
  },
  'settings.mcp.fetched': '{tools}, iegūti {when}',
  'settings.sentence.2de766f4c2331579':
    'Saglabātās vērtības tiek ievietotas pieprasījumā; šeit tās nekad netiek rādītas. Ja atļausiet, šī ierīce iegaumēs šo adresi atslēgām {value0} un vairs nejautās. Citas ierīces joprojām jautās.',
  'settings.sentence.c93c0ada01c57a48': 'Pieejamie modeļi: {value0}',
  'settings.sentence.cdb07f66a428a0ed': 'Nav saglabāts: {value0}',
  'settings.sentence.4f7ec121b15ac5e4': 'Nekur netiek rādīts · {value0}',
  'settings.sentence.7caf85c3282be170': 'vēl jāatrod: {value0}',
  'settings.sentence.2d2a1f1b3800ab01': 'Izveidots {value0}. Atzīmējiet, ko paturēt.',
  'settings.secrets.removeNamed':
    'Vai noņemt {name}? Visi fetch izsaukumi, kas izmanto šo nosaukumu, pārstās darboties, un saglabātā vērtība tiks dzēsta no atslēgu saišķa.',
  'settings.providers.removeTitle': 'Noņemt pakalpojuma sniedzēju',
  'settings.providers.unnamed': 'šo pakalpojuma sniedzēju',
  'settings.providers.removeChat':
    'Vai noņemt {name}? Modeļu skaits: {models}. Aģenti, kas tos izmanto, paliks bez modeļa, līdz tiks izvēlēts cits.',
  'settings.providers.removeImage':
    'Vai noņemt {name}? Modeļu skaits: {models}. Šo darbību nevar atsaukt.',
  'settings.mcp.headersDescription':
    'Pa vienam katrā rindā formātā Name: value. Galvenes ar piekļuves datiem automātiski tiek saglabātas atslēgu saišķī. Var izmantot arī {example} atslēgai no sadaļas MI → Vispārīgi → Saglabātās atslēgas.',
  'settings.mcp.headerKeyMissing': 'Šajā ierīcē nav šīs MCP galvenes atslēgas vērtības.',
  'settings.sync.presentation.e159b06187d369a0': 'Pauzēts',
  'settings.sync.presentation.857a66dd7a6dfe32': ' · {completed} no {total}',
  'settings.sync.presentation.265ec42c10960f4e': ' · Jāpievērš uzmanība',
  'settings.sync.presentation.a3e3205316b64477': 'Serveris nav pieejams, mēģina vēlreiz',
  'settings.sync.presentation.c70acece009d71d9': 'Faili: {completed} no {total}',
  'settings.sync.presentation.5c8b9e1ce0a2bc31': 'Sinhronizē',
  'settings.sync.presentation.0d60f3335d21fa2b': {
    zero: '{count} konflikta kopiju',
    one: '{count} konflikta kopija',
    other: '{count} konflikta kopijas',
  },
  'settings.sync.presentation.96f22a9119067884': {
    zero: 'Nav nosūtīts {count} failu',
    one: 'Nav nosūtīts {count} fails',
    other: 'Nav nosūtīti {count} faili',
  },
  'settings.sync.presentation.9e1b70e3f4abbe8e': 'Sinhronizēts {when}',
  'settings.sync.presentation.c10529851ad89bd3': 'Vēl nav sinhronizēts',
  'settings.sync.presentation.2512ef45cc838dc2':
    'Nepieciešama sinhronizācijas atkopšana. Faili un savienojums ir saglabāti.',
  'settings.sync.presentation.fbcbda4833c5c0b7':
    'Servera atbilde pārtrūka, pirms tā bija pabeigta. Mēģiniet sinhronizēt vēlreiz.',
  'settings.sync.presentation.fd2175ceceb4c39f':
    'Šis marķieris ir bojāts vai nepilnīgs. Vēlreiz ielīmējiet visu marķieri.',
  'settings.sync.presentation.93754bdbbee0e2c4':
    'Serveris nav sasniedzams. Pārbaudiet savienojumu un mēģiniet vēlreiz.',
  'settings.sync.presentation.f58e7749a37e75de': 'Piekļuve ir slēgta. Lūdziet jaunu marķieri.',
  'settings.sync.presentation.c3dbee340e1c8ed3':
    'Grupa vēl tiek gatavota. Failu apmaiņa nav sākusies.',
  'settings.sync.presentation.753e9b392eca8228':
    'Serverī nav vietas. Nenosūtītie faili paliek šajā ierīcē.',
  'settings.sync.presentation.7584f523308d5d6d':
    'Šis fails ir pārāk liels serverim. Tas paliek šajā ierīcē.',
  'settings.sync.presentation.9036c8e0dc30cc74':
    'Serverī nav vietas. Fails paliek šeit, un to varēs nosūtīt, kad vieta atbrīvosies.',
  'settings.sync.presentation.bbb4cbf36ea63cbd': 'Šis savienojums neļauj veikt šo darbību.',
  'settings.sync.presentation.110ec9023ae84ee7':
    'Servera atbildei nevar uzticēties; sinhronizācija apturēta. Lokālie faili ir saglabāti.',
  'settings.sync.presentation.9259b3f2e2f72c08': 'Šī mape vai grupa vairs nav pieejama.',
  'settings.sync.presentation.0303e18246708180': 'Nav savienots',
  'settings.sync.presentation.fe7c4c6f414c4083': 'Grupa ārpus šī savienojuma',
  'settings.sync.presentation.97c769d2eaf4ca1c': 'Mape ārpus šī savienojuma',
  'settings.sync.presentation.f56643958aeae61b': 'Grupa: {name}',
  'settings.sync.presentation.7dd20272337b469c': 'Atvērt versiju vēsturi · {name}',
  'settings.sync.presentation.cb44fe2561afccff': 'Visa krātuve',
  'settings.sync.presentation.5c802e6401aca4d2': 'Mape: {path}',
  'settings.sync.presentation.5fa7aac5375c5815': 'Gatavs',
  'settings.sync.presentation.b0f398a57ea3ca38': 'Serveris nav pieejams',
  'settings.sync.presentation.c1ebc7817870e5be': 'Jāpievērš uzmanība',
  'settings.sync.presentation.9b7e4ca97f057cbc': 'Vajadzīgs marķieris',
  'settings.sync.presentation.d403c686f6a10480': 'Savienojas',
  'settings.sync.presentation.58b1510f8abae1f2': 'Piekļuve nav pieejama',
  'settings.sync.presentation.5514efec066cba3e': 'Atjaunina piekļuvi',
  'settings.sync.presentation.ae9cea791e9bc09c': 'Izdzēsts serverī',
  'settings.sync.presentation.013c681e65af3ea9':
    'Serveris ir atjaunots no rezerves kopijas — pārbauda failus',
  'settings.sync.presentation.43edbd9fcb4f94a4': 'Pārbauda atjaunotos failus',
  'settings.sync.presentation.ceb8c1fa2307911c':
    'Koplietotā mape serverī pārdēvēta: {from} → {to}; sinhronizācija apturēta',
  'settings.sync.presentation.d0be29aeb27cd431':
    'Mape pārvietota uz {path}; sinhronizācija apturēta',
  'settings.sync.presentation.b1241ef8763e3062': 'Mapes vairs nav; sinhronizācija apturēta',
  'settings.sync.presentation.41920972f6474234':
    'Servera mape vai grupa nav pieejama; lokālie faili saglabāti',
  'settings.sync.presentation.54f2a3375e5dd52d': 'Piekļuve slēgta; lokālie faili saglabāti',
  'settings.sync.presentation.fc135b7008d458b4': '{stage}… {completed}/{total}{attention}',
  'settings.sync.presentation.a90a62a0bc219ded': 'Pārbauda krātuvi… {completed}/{total}',
  'settings.sync.presentation.ec5aa287907706b6': 'Salīdzina failus {completed}/{total}',
  'settings.sync.presentation.63ec9d9ac51fa025': 'Servera atbilde pārtraukta',
  'settings.sync.presentation.27a38f81837d5e05': {
    zero: '{count} mapju',
    one: '{count} mape',
    other: '{count} mapes',
  },
  'settings.sync.presentation.63352fdc2cd6bbbf': {
    zero: '{count} failu',
    one: '{count} fails',
    other: '{count} faili',
  },
  'settings.sync.presentation.7c907ab73773e102': {
    zero: '{completed} no vismaz {count} mapēm',
    one: '{completed} no vismaz {count} mapes',
    other: '{completed} no vismaz {count} mapēm',
  },
  'settings.sync.presentation.7438a7b7fe1ef4bb': {
    zero: '{completed} no vismaz {count} failiem',
    one: '{completed} no vismaz {count} faila',
    other: '{completed} no vismaz {count} failiem',
  },
  'settings.sync.presentation.20a1cd5ccd38098a': {
    zero: '{completed} no {count} mapēm',
    one: '{completed} no {count} mapes',
    other: '{completed} no {count} mapēm',
  },
  'settings.sync.presentation.9a139983ae1196bc': {
    zero: '{completed} no {count} failiem',
    one: '{completed} no {count} faila',
    other: '{completed} no {count} failiem',
  },
  'settings.sync.presentation.608ec17db8dff1ba': ' · pārsūtīts {bytes} {unit}',
  'settings.sync.presentation.4336b4a9e578c6ce': ' · {bytes} no {total} {unit}',
  'settings.sync.presentation.4a9aad432626cdc4': ' · atlikusi mazāk nekā 1 min',
  'settings.sync.presentation.c42b56810e72964d': ' · atlikušas apmēram {minutes} min',
  'settings.sync.presentation.11a6767d5674c7e4': 'Gatavs',
  'settings.sync.presentation.88fe20810f158d65': 'Saglabāts; lokālā tīrīšana vēl nav pabeigta',
  'settings.sync.presentation.2011abd185905fbc':
    'Fails tiek paturēts šajā ierīcē. Vispirms atļaujiet noņemšanu',
  'settings.sync.presentation.cf6ecbdf93a4cbd4':
    'Atvērts redaktorā vai pašlaik tiek lietots. Aizveriet to un mēģiniet vēlreiz',
  'settings.sync.presentation.ba084f0f0f3f2d81':
    'Nenosūtītās izmaiņas paliek šajā ierīcē. Vispirms sinhronizējiet',
  'settings.sync.presentation.1450568cbc3989de': 'Versija ir mainījusies. Priekšskatiet vēlreiz',
  'settings.sync.presentation.bfad3113a6082ae4':
    'Fails vairs neatbilst šim noteikumam. Priekšskatiet vēlreiz',
  'settings.sync.presentation.c257dbbbf04763fe': 'Nav pieejams bezsaistē',
  'settings.sync.presentation.8d4a166ba65e8cac': 'Šis fails nav pieejams serverī',
  'settings.sync.presentation.6d48d4d60ba51073':
    'Šī versija vēl nav serverī. Vispirms sinhronizējiet; fails paliek šeit',
  'settings.sync.presentation.3b110b3b8a0affae':
    'Sinhronizācija šo failu noraidīja. Vispirms novērsiet tā sinhronizācijas problēmu; fails paliek šeit',
  'settings.sync.presentation.3123f064bd232e76':
    'Šis serveris neatbalsta failu glabāšanu tikai serverī',
  'settings.sync.presentation.4b9c0b68c8009214':
    'Šīs ierīces krātuvē failus nevar droši atstāt tikai serverī',
  'settings.sync.presentation.67e22f73b49e31ce': 'Nepietiek vietas, lai droši lejupielādētu',
  'settings.sync.presentation.8925063fc75cd16d':
    'Mērķa vietā jau ir cits fails. Abi faili ir saglabāti',
  'settings.sync.presentation.e2f0da1e1e6f9fdb': 'Šo failu nevar atstāt tikai serverī',
  'settings.sync.presentation.a88ffdf4720bfc95': 'Jau glabājas tikai serverī',
  'settings.sync.presentation.2cfe6717c6efa346': 'Izpildāmie faili paliek šajā ierīcē',
  'settings.sync.presentation.f3912c33c1e7e094':
    'Pirms failu atstāšanas tikai serverī jāpārskata šī savienojuma piekļuve',
  'settings.sync.presentation.4d77018e2e63b109':
    'Nepieciešama sinhronizācijas atkopšana. Fails paliek šeit',
  'settings.sync.presentation.54272d517782b52a': 'Pārbauda krātuvi',
  'settings.sync.presentation.6a534e2d9b68ac18': 'Salīdzina failus',
  'settings.sync.presentation.committing': 'Saglabā izmaiņas',
  'settings.sync.presentation.0b398fdee3be023a': 'Sagatavo mapes',
  'settings.sync.presentation.f8cc26b4a73ec961': 'Saņem failus',
  'settings.sync.presentation.37b345555d7ea6c1': 'Lejupielādē',
  'settings.sync.presentation.8b898ca34ce71371': 'Augšupielādē',
  'settings.sync.presentation.d9351cf978606788': 'Nolasa marķieri',
  'settings.sync.presentation.a11acbbb551a6ddc': 'Pārbauda serveri',
  'settings.sync.presentation.dc4552a7de803f44': 'Atver mapi',
  'settings.sync.presentation.dfe7d0dd9f350fd8': 'Sagatavo savienojumu',
  'settings.sync.presentation.be0e89cc19c4cf38': 'Izdzēsts serverī. Visi faili paliek šajā ierīcē.',
  'settings.sync.codeSource': 'Kods no ierīces {host} · {when}',
  'settings.sync.privateQuestion': 'Privāts fails · kopīgot ar {scope}?',
  'settings.components.AiScopeEditor.full_vault_access.e59147d6': 'Pilna piekļuve krātuvei',
  'settings.components.AiScopeEditor.the_agent_may_read_and.7215c412':
    'Aģents var lasīt un mainīt visus krātuves failus.',
  'settings.components.AiScopeEditor.the_agent_sees_only_what.dd8d63d0':
    'Aģents redz tikai tālāk norādīto.',
  'settings.components.AiScopeEditor.counting_group_members.6cf29d46': 'Skaita grupas dalībniekus',
  'settings.components.AiScopeEditor.what_the_agent_can_reach.9e1cc9cb': 'Kam aģents var piekļūt',
  'settings.components.AiScopeEditor.remove_value_from_scope.5306ceeb':
    'Noņemt {value0} no tvēruma',
  'settings.components.AiScopeEditor.loading_group_members.64b5fef7': 'Ielādē grupas dalībniekus',
  'settings.components.AiScopeEditor.show_more.f5c9bd13': 'Rādīt vairāk',
  'settings.components.AiScopeEditor.nothing_yet_the_agent_sees.83352aaa':
    'Vēl nekas: aģents neredz failus.',
  'settings.components.AiScopeEditor.add_to_what_the_agent.ba420695':
    'Pievienot tam, kam aģents var piekļūt',
  'settings.components.AiScopeEditor.add_a_note_folder_group.0a52ba05':
    'Pievienot piezīmi, mapi, grupu vai masku…',
  'settings.components.AiScopeEditor.could_not_count_group_members.58d42889':
    'Neizdevās saskaitīt grupas dalībniekus. Lai mēģinātu vēlreiz, no jauna atveriet “Piekļuve”.',
  'settings.components.AiScopeEditor.could_not_load_group_members.9a565298':
    'Neizdevās ielādēt grupas dalībniekus. Lai mēģinātu vēlreiz, aizveriet un atkal atveriet grupu.',
  'settings.components.ToolModesEditor.show_core_tools.bea400e8': 'Rādīt pamata rīkus',
  'settings.components.ToolModesEditor.show_always_on_tools_that.841d8a03':
    'Rādīt vienmēr ieslēgtos rīkus, ko nevar izslēgt.',
  'settings.components.ToolModesEditor.all_tools.81c151f9': 'Visi rīki',
  'settings.components.ToolModesEditor.sets_every_tool_below_at.54f57dce':
    'Uzreiz iestata visus tālāk redzamos rīkus. Pēc tam katru joprojām var mainīt atsevišķi.',
  'settings.components.ToolModesEditor.set_every_tool_to_value.5861bfee':
    'Iestatīt visiem rīkiem: {value0}',
  'settings.components.ToolModesEditor.always_open.67b6ffc1': 'Vienmēr atvērta',
  'settings.components.ToolModesEditor.when_value_is_open.37a2f90a': 'Kad ir atvērts: {value0}',
  'settings.components.ToolModesEditor.change_what_value_is_said.5508c12f':
    'Mainīt aprakstu, kam paredzēta sadaļa {value0}',
  'settings.components.ToolModesEditor.reset_to_default.bc5b45ae': 'Atjaunot noklusējumu',
  'settings.components.ToolModesEditor.use_the_section_s_own.e02f836f':
    'Atkal izmantot sākotnējo sadaļas aprakstu',
  'settings.components.ToolModesEditor.done.11a6767d': 'Gatavs',
  'settings.components.ToolModesEditor.value_tools.a2c9c9bb': 'Rīki: {value0}',
  'settings.components.ToolModesEditor.hide_its_tools.52db5aef': 'Paslēpt šīs sadaļas rīkus',
  'settings.components.ToolModesEditor.show_its_tools_each_with.3c99bb30':
    'Rādīt šīs sadaļas rīkus, katru ar savu izvēli',
  'settings.components.ToolModesEditor.all_in_this_section.3d4eba9d': 'Visi šīs sadaļas rīki',
  'settings.components.ToolModesEditor.set_every_tool_in_value.82231b6a':
    'Iestatīt visiem sadaļas {value0} rīkiem: {value1}',
  'settings.components.ToolModesEditor.use_this_server.8eb48b42': 'Izmantot šo serveri',
  'settings.components.ToolModesEditor.gives_every_tool_of_this.daa3c48e':
    'Dod visus šī servera rīkus; katrs pirms darbības jautā.',
  'settings.components.ToolModesEditor.always_on.f017032a': 'vienmēr ieslēgts',
  'settings.components.ToolModesEditor.use_the_tool_s_own.520c244d':
    'Atkal izmantot sākotnējo rīka aprakstu',
  'settings.components.ToolModesEditor.on_request.be820103': 'Pēc pieprasījuma',
  'settings.components.ToolModesEditor.off.ca7981b4': 'Izslēgts',
  'settings.components.ToolModesEditor.ask.b8c209cd': 'Jautāt',
  'settings.components.ToolModesEditor.auto.02862497': 'Auto',

  'settings.metadata.354509b1c9ccade8':
    'Faili, meklēšana un git vēsture mapēs, kurām šai sarunai dota piekļuve mezglā. Kam tā var piekļūt, katrai sarunai iestata sadaļā “Piekļuve mezglam”.',
  'settings.metadata.18a90996c684b6b3':
    'Atvērt, uzskaitīt un meklēt failus; git statuss, izmaiņas un vēsture.',
  'settings.metadata.e0b89715205e4ef5': 'Izveidot, mainīt, pārvietot, kopēt un dzēst failus.',
  'settings.metadata.d442700773269772': 'Uzskaitīt mapes darba kokus un pārslēgties starp tiem.',
  'settings.metadata.29a212809fa10bf3':
    'Dot uzdevumu koda aģentam mezglā, sekot tam, nosūtīt papildinājumus un atcelt to.',
  'settings.metadata.c7ad7ac4793fb440':
    'Lasīt atkļūdotāja ierakstītās izpildes, atzīmēt to soļus, pievienot ieraksta punktus un aprakstīt izpildes; lasīt, saglabāt, importēt un sūtīt projekta saglabātos pieprasījumus.',
  'settings.metadata.1fd38d5cbd2a997b': 'maska',
  'settings.metadata.f2892578274d2e49': 'atvērtā piezīme',
  'settings.metadata.034a0062488256f1': 'mapi',
  'settings.scope.groupNotes': {
    zero: 'grupa · {count} piezīmju',
    one: 'grupa · {count} piezīme',
    other: 'grupa · {count} piezīmes',
  },
  'settings.calendar.urlPlaceholder': 'https://… vai webcal://…',
  'settings.transfer.singleQr': 'Rādīt pārsūtījumu kā QR kodu',
  'settings.transfer.multipleQr': {
    zero: 'Rādīt pārsūtījumu kā QR kodus: {count}',
    one: 'Rādīt pārsūtījumu kā QR kodus: {count}',
    other: 'Rādīt pārsūtījumu kā QR kodus: {count}',
  },
  'settings.metadata.tracePointList': 'Ieraksta punkti',
  'settings.metadata.bf774e203130976f': 'Pievienot ieraksta punktu',
  'settings.metadata.ed11479db97b1ec2': 'Atcelt uzdevumu mezglā',
  'settings.metadata.ce884b28082de708': 'Deleģēt uzdevumu mezglam',
  'settings.metadata.47cbd67f4decc509': 'Meklēt izpildē',
  'settings.metadata.20c3a692f1425939': 'Sekot vērtībai',
  'settings.metadata.a63e38b5ef9d8acc': 'Turpināt uzdevumu mezglā',
  'settings.metadata.3dcb2cb134c18f1a': 'Importēt pieprasījumus',
  'settings.metadata.a657f2eaf9177c2b': 'Mezgla darba koki',
  'settings.metadata.3f577c263389d695': 'Atzīmēt izpildē',
  'settings.metadata.f40ad2a69f110e1a': 'Failu kopēšana mezglā',
  'settings.metadata.4c55f1221ca27657': 'Mezgla uzdevumu galamērķi',
  'settings.metadata.19d5a1e505698a8d': 'Failu rediģēšana mezglā',
  'settings.metadata.58bab54373681382': 'Mezgla mapes',
  'settings.metadata.0887cebecaa90ad8': 'Git rindu autorība mezglā',
  'settings.metadata.7d99864f0651cf16': 'Git zari mezglā',
  'settings.metadata.c6d22695c2b49792': 'Git izmaiņas mezglā',
  'settings.metadata.2e62cdbaa5ee98f0': 'Git vēsture mezglā',
  'settings.metadata.74cd294db7d3e719': 'Git statuss mezglā',
  'settings.metadata.0c7411b73901f6c2': 'Mezgla failu saraksts',
  'settings.metadata.e5b0c93478880755': 'Failu pārvietošana mezglā',
  'settings.metadata.c5dfe7e400c6f227': 'Mezglu saraksts',
  'settings.metadata.fe2b5c47256ac07e': 'Failu lasīšana mezglā',
  'settings.metadata.b0dc611264fca372': 'Teksta aizstāšana mezglā',
  'settings.metadata.d3d7043d61bb21c8': 'Rindu autorība mezgla repozitorijā',
  'settings.metadata.34feb0cfc058ccff': 'Izmaiņas mezgla repozitorijā',
  'settings.metadata.dd2e41d38b7838e9': 'Izveidot komitu mezgla repozitorijā',
  'settings.metadata.074e769d80fde34e': 'Mezgla repozitorija komiti',
  'settings.metadata.c4806722ba66e903': 'Salīdzināt versijas mezgla repozitorijā',
  'settings.metadata.ab004772e1b71ba8': 'Mezgla repozitorija fails',
  'settings.metadata.6544b43fdfe3320e': 'Meklēt mezgla repozitorijā',
  'settings.metadata.a9c6586ae9f11964': 'Atvērt mezgla repozitoriju',
  'settings.metadata.81ac4cdc952990d9': 'Ierosināt izmaiņas mezgla repozitorijā',
  'settings.metadata.44812fcb9883ac9d': 'Mezgla repozitorija failu koks',
  'settings.metadata.b74af9f786625504': 'Mezgla repozitorija cilnes',
  'settings.metadata.cc00c9b3261b6896': 'Failu dzēšana mezglā',
  'settings.metadata.f864b17e206c9949': 'Failu meklēšana mezglā',
  'settings.metadata.01bce5e752a4e282': 'Pārslēgt mezgla darba koku',
  'settings.metadata.82a9c46ffa478994': 'Izveidot komitu',
  'settings.metadata.ca8a5f3bee55b125': 'Dzēst darba koku…',
  'settings.metadata.6c91d7b86793064a': 'Failu rakstīšana mezglā',
  'settings.metadata.aa2463736b28728a': 'Piezīme par izpildi',
  'settings.metadata.f659e2e6ad7c78ad': 'Lasīt saglabātu pieprasījumu',
  'settings.metadata.bac5871a628ca72b': 'Mezgla uzdevuma statuss',
  'settings.metadata.7616d1f9f0eb2abe': 'Ierakstītās izpildes',
  'settings.metadata.62b2137489d32412': 'Nosūtīšanas rezultāts',
  'settings.metadata.87c059b1fd800819': 'Izpildes laika skala',
  'settings.metadata.93f46c6131a98750': 'Saglabāt pieprasījumu',
  'settings.metadata.49813efc30da7138': 'Saglabātie pieprasījumi',
  'settings.metadata.0d50b621a3f98f5d': 'Nosūtīt saglabātu pieprasījumu',
  'settings.metadata.a4b757018683f41d': 'Vērtības izmaiņas',
  'settings.metadata.ae1b1551ec65814d': 'Vērtības struktūra',
  'settings.metadata.7a6f44b8094e0625': 'Vērtības fragments',
  'settings.metadata.da9b697a15683606': 'Izveidot audeklu',
  'settings.metadata.841ee7bd4aeb25a6': 'Iestatīt audekla apskates secību',
  'settings.metadata.aab4922458b14785': 'Rediģēt audeklu',
  'settings.metadata.97fd18d398003c79': 'Eksportēt visu audeklu',
  'settings.metadata.1fe56b7b323305fc': 'Izkārtot audekla elementus',
  'settings.metadata.6f53a1ddd68b0c2b': 'Apskatīt audeklu',
  'settings.metadata.2b046175f5077346': 'Lasīt audeklu',
  'settings.tools.openSection': 'Atvērt sadaļu “{section}”',
  'settings.ModelEditModal.default.21b111cb': 'Noklusējums',
  'settings.ModelEditModal.low.f793de20': 'Zema',
  'settings.ModelEditModal.medium.8e588cd1': 'Vidēja',
  'settings.ModelEditModal.high.c4ebc6d4': 'Augsta',
  'settings.ai.AgentEditorModal.none.dc937b59': 'Nav',
  'settings.ai.AgentEditorModal.follow_the_setting.ead899ca': 'Kā iestatījumos',
  'settings.ai.AgentEditorModal.by_section.2c8a0eb5': 'Pa sadaļām',
  'settings.ai.AgentEditorModal.all_at_once.f9068371': 'Visus reizē',
  'settings.ai.GeneralSettings.same_as_the_chat.3e206eff': 'Kā sarunā',
  'settings.ai.GeneralSettings.off.ca7981b4': 'Izslēgts',
  'settings.ai.GeneralSettings.once.d88f6d83': 'Vienreiz',
  'settings.ai.GeneralSettings.twice.cc1b4c8d': 'Divreiz',
  'settings.ai.GeneralSettings.three_times.13b6376c': 'Trīs reizes',
  'settings.ai.GeneralSettings.five_times.ee32f27e': 'Piecas reizes',
  'settings.ai.GeneralSettings.not_configured.dd1841d2': 'Nav konfigurēts',
  'settings.transfer.TransferScanModal.keep_it_and_add_these.b6bd0311':
    'Paturēt esošo un pievienot jauno',
  'settings.transfer.TransferScanModal.replace_it_with_these.c489d0d8': 'Aizstāt esošo ar šo',
  'settings.components.ToolModesEditor.mixed.f340b6d6': 'Dažādi',
  'settings.metadata.6fd575b1876b0d59':
    'Īpašību bloks sākas pirmajā rindā, ir noslēgts, satur derīgu YAML un neatkārto īpašību nosaukumus. Bloks, kas nonācis zemāk piezīmē, tiek pārvietots uz sākumu; īpašības atkārtojums ar tādu pašu vērtību tiek noņemts.',
  'settings.metadata.36317c6ed2cd7dbe':
    'Norādītās īpašības ir pievienotas un aizpildītas. Aiz kola var norādīt noklusējuma vērtību: "created: {{ctime}}" ievieto faila izveides datumu, {{today}} — šodienas datumu. Labotas tiek tikai šīs īpašības.',
  'settings.components.reader.ReaderSettingsForm.this_book_s_pages_are.f094ff7e':
    'Šīs grāmatas lappuses ir izkārtotas pašā grāmatā, kā komiksā: te nav ko iestatīt. Tālummainiet ar Mod un plusu vai mīnusu, ar diviem pirkstiem vai cilnes izvēlnē.',
  'settings.components.reader.ReaderSettingsForm.layout.a5119091': 'Izkārtojums',
  'settings.components.reader.ReaderSettingsForm.turn_pages_one_at_a.8c26479f':
    'Šķirt lappuses pa vienai vai ritināt katru nodaļu. E-tintes režīmā šajā ierīcē vienmēr šķir lappuses.',
  'settings.components.reader.ReaderSettingsForm.turn_pages_one_at_a.c0f95f4f':
    'Šķirt lappuses pa vienai vai ritināt katru nodaļu.',
  'settings.components.reader.ReaderSettingsForm.font.64d0b3ad': 'Fonts',
  'settings.components.reader.ReaderSettingsForm.fonts_folder.cb89bd22': 'Fontu mape',
  'settings.components.reader.ReaderSettingsForm.a_folder_in_the_vault.92bd812c':
    'Krātuves mape ar fontu failiem: .ttf, .otf, .woff vai .woff2. Katra tajā esošā fontu saime ir pieejama fontu izvēlē iepriekš un kopā ar krātuvi nonāk citās jūsu ierīcēs. Obsidian Sync tos pārnes, ja ir ieslēgta opcija Sync all other types. Ja tukšs, krātuves fontu nav.',
  'settings.components.reader.ReaderSettingsForm.text_size.d68761cc': 'Teksta lielums',
  'settings.components.reader.ReaderSettingsForm.line_spacing.0db45da1': 'Rindstarpa',
  'settings.components.reader.ReaderSettingsForm.margins.eea8d245': 'Malas',
  'settings.components.reader.ReaderSettingsForm.the_space_around_the_text.0315d33b':
    'Atstarpe ap tekstu un starp kolonnām.',
  'settings.components.reader.ReaderSettingsForm.column_width.86f4e582': 'Kolonnas platums',
  'settings.components.reader.ReaderSettingsForm.the_widest_a_column_of.f684dbab':
    'Lielākais teksta kolonnas platums.',
  'settings.components.reader.ReaderSettingsForm.two_columns.ff4a0135': 'Divas kolonnas',
  'settings.components.reader.ReaderSettingsForm.two_pages_side_by_side.4fa3abc2':
    'Divas lappuses blakus, ja cilne ir pietiekami plata.',
  'settings.components.reader.ReaderSettingsForm.theme_colours.c75350b1': 'Motīva krāsas',
  'settings.components.reader.ReaderSettingsForm.draw_the_book_in_your.2f7ab7ee':
    'Attēlot grāmatu ar jūsu motīva teksta un fona krāsām, arī tumšajā režīmā. Ja izslēgts: grāmatas pašas krāsas uz gaišas lappuses.',
  'settings.components.reader.ReaderSettingsForm.book_s_own_styles.67266f8d':
    'Grāmatas pašas stili',
  'settings.components.reader.ReaderSettingsForm.the_book_s_own_layout.a674d8a8':
    'Grāmatas pašas noformējums: tabulas, atkāpes, līdzinājums, iniciāļi. Priekšroka joprojām ir jūsu teksta lielumam, atstarpēm, fontam un krāsām. Nekas ārpus grāmatas nekad netiek ielādēts.',
  'settings.components.reader.ReaderSettingsForm.open_pdf_files_in_the.d806dd32':
    'Atvērt PDF failus Abele lasītājā',
  'settings.components.reader.ReaderSettingsForm.pdfs_open_here_instead_of.3f90cb9b':
    'PDF faili tiek atvērti šeit, nevis Obsidian skatītājā: ar šķiramām lappusēm, saturu blakus un saglabātu lasīšanas vietu. Ja izslēgts, tie tiek atvērti Obsidian skatītājā, un PDF izvēlnes komanda Open in Abele reader joprojām atver failu šeit.',
  'settings.components.reader.ReaderSettingsForm.one_continuous_scroll_page_under.0ef1ee8f':
    'Nepārtraukta ritināšana, lappuse zem lappuses, vai šķiršana pa vienai.',
  'settings.components.reader.ReaderSettingsForm.page_size.bd69e66e': 'Lappuses izmērs',
  'settings.components.reader.ReaderSettingsForm.automatic_is_the_page_s.b16d03bb':
    '“Automātiski” nozīmē lappuses platumu, ja ritina, un visu lappusi, ja šķir. Var arī ietilpināt visu lappusi, pielāgot platumam vai izvēlēties nemainīgu tālummaiņu.',
  'settings.components.reader.ReaderSettingsForm.two_pages_side_by_side.594104bc':
    'Divas lappuses blakus',
  'settings.components.reader.ReaderSettingsForm.when_the_tab_is_wide.f46590d6':
    'Kad cilne ir pietiekami plata — kā atvērta drukāta grāmata.',
  'settings.components.reader.ReaderSettingsForm.dark_pages_in_a_dark.93ab09cd':
    'Tumšas lappuses tumšā motīvā',
  'settings.components.reader.ReaderSettingsForm.the_page_s_light_and.d827fce3':
    'Kamēr Obsidian motīvs ir tumšs, lappuses gaišās un tumšās krāsas tiek apmainītas, lai balta lappuse nežilbinātu. Attēli izskatās kā negatīvi.',
  'settings.components.reader.ReaderSettingsForm.pen_thickness.6cfc015f': 'Pildspalvas biezums',
  'settings.components.reader.ReaderSettingsForm.how_thick_the_pen_and.ed066925':
    'Cik bieza līnija ir pildspalvai un marķierim PDF failā. To maina arī poga blakus krāsām zem lappuses.',
  'settings.components.reader.ReaderSettingsForm.pen_thickness_on_drawings.cf146856':
    'Pildspalvas biezums zīmējumos',
  'settings.components.reader.ReaderSettingsForm.how_thick_the_pen_and.cb33f16a':
    'Cik bieza līnija ir pildspalvai un marķierim zīmējumā vai uz attēla. To maina arī poga blakus krāsām rīkjoslā.',
  'settings.components.reader.ReaderSettingsForm.e_ink_on_this_device.c30db2fc':
    'E-tinte šajā ierīcē',
  'settings.components.reader.ReaderSettingsForm.for_a_reader_with_an.85f96337':
    'Lasītājam ar e-tintes ekrānu, piemēram, Boox. Attiecas tikai uz šo ierīci: tālrunī un datorā nekas nemainās.',
  'settings.components.reader.ReaderSettingsForm.e_ink_mode.42a01801': 'E-tintes režīms',
  'settings.components.reader.ReaderSettingsForm.pages_turned_never_scrolled_or.98803e3d':
    'Lappuses tiek šķirtas, nevis ritinātas vai bīdītas, arī PDF failos. Melns teksts uz balta fona, nekā pelēka, biezākas līnijas, nekas nekustas un neizgaist. Izcēlumi ir līnijas, kuru forma norāda krāsu. Pieskāriens kreisajai vai labajai trešdaļai pāršķir lappusi. To dara arī lappušu pogas un taustiņi.',
  'settings.components.reader.ReaderSettingsForm.full_refresh.9322071a': 'Pilnīga atsvaidzināšana',
  'settings.components.reader.ReaderSettingsForm.the_page_flashes_black_and.d072717f':
    'Ik pēc norādītā lappušu skaita ekrāns nomirgo melns un tad balts; tas notīra blāvās iepriekšējo lappušu pēdas, kas paliek e-tintes ekrānā.',
  'settings.components.reader.ReaderSettingsForm.show_the_keys_the_reader.ea82694e':
    'Rādīt taustiņus, ko uztver lasītājs',
  'settings.components.reader.ReaderSettingsForm.over_the_page_the_name.ff90557a':
    'Virs lappuses redzams pēdējā nospiestā taustiņa vai pogas nosaukums un kods un tas, vai lappuse tika pāršķirta; konsolē tiek reģistrēts katrs. Noder, lai uzzinātu, ko sūta ierīces lappušu pogas, ja tās nešķir lappuses.',
  'settings.components.reader.ReaderSettingsForm.reading_aloud.044c9986': 'Lasīšana balsī',
  'settings.components.reader.ReaderSettingsForm.voice.87bf2bc0': 'Balss',
  'settings.components.reader.ReaderSettingsForm.the_voices_this_device_has.fbb10a8e':
    'Šīs ierīces balsis; iPhone tālrunī — tās, kas ir Settings → Accessibility → Spoken Content. Ja citā ierīcē izvēlētas balss šeit nav, lasa ar noklusējuma balsi.',
  'settings.components.reader.ReaderSettingsForm.speed.c372fee9': 'Ātrums',
  'settings.components.reader.ReaderSettingsForm.where_books_were_left.28aed7a8':
    'Lasīšanas vietas',
  'settings.components.reader.ReaderSettingsForm.reading_places_file.e1c4bfc7':
    'Lasīšanas vietu fails',
  'settings.components.reader.ReaderSettingsForm.a_json_file_in_the.601687c5':
    '.json fails krātuvē, kas glabā vietu, kur katra grāmata atstāta, lai visas ierīces to atvērtu tur. Obsidian failu sarakstā tas nav redzams. Obsidian Sync to pārnes, ja ir ieslēgta opcija Sync all other types, tāpat kā sarunas. Mainot ceļu, vietas tiek pārceltas uz jauno failu. Ja tukšs: {value0}.',
  'settings.components.reader.ReaderSettingsForm.every_value_pages.95a857a4':
    'Ik pēc {value0} lappusēm',
  'settings.components.reader.ReaderSettingsForm.never.6300ef80': 'Nekad',
  'settings.components.reader.ReaderSettingsForm.pages.9046da16': 'Lappuses',
  'settings.components.reader.ReaderSettingsForm.scrolling.9b976293': 'Ritināšana',
  'settings.components.reader.ReaderSettingsForm.theme_s_text_font.60cc69f0': 'Motīva teksta fonts',
  'settings.components.reader.ReaderSettingsForm.serif.1b5e747e': 'Serifs',
  'settings.components.reader.ReaderSettingsForm.sans_serif.07e77255': 'Sans-serif',
  'settings.components.reader.ReaderSettingsForm.the_book_s_own.e5eed055': 'Grāmatas pašas fonts',
  'settings.components.reader.ReaderSettingsForm.value_not_in_the_fonts.a0bd3d6c':
    '{value0} (nav fontu mapē)',
  'settings.components.reader.ReaderSettingsForm.the_font_of_the_text.d4417807':
    'Teksta fonts. Motīva fontu izmanto jūsu piezīmes; aiz grāmatas pašas fonta seko fonti no jūsu fontu mapes.',
  'settings.components.reader.ReaderSettingsForm.the_font_of_the_text.b3dc0358':
    'Teksta fonts. Motīva fontu izmanto jūsu piezīmes. Lai lasītu ar savu fontu, ievietojiet fontu failus fontu mapē.',
  'settings.components.reader.ReaderSettingsForm.narrow.ba227109': 'Šauras',
  'settings.components.reader.ReaderSettingsForm.normal.a7248eeb': 'Parastas',
  'settings.components.reader.ReaderSettingsForm.wide.147170e7': 'Platas',
  'settings.components.reader.ReaderSettingsForm.continuous_scroll.39e14ae6':
    'Nepārtraukta ritināšana',
  'settings.components.reader.ReaderSettingsForm.automatic.d461a493': 'Automātiski',
  'settings.components.reader.ReaderSettingsForm.whole_page.d9799e4c': 'Visa lappuse',
  'settings.components.reader.ReaderSettingsForm.page_width.217fbef1': 'Lappuses platumā',
  'settings.components.reader.ReaderSettingsForm.the_device_s_voice_for.7aa4eae4':
    'Ierīces balss grāmatas valodai',
  'settings.components.reader.ReaderSettingsForm.a_voice_from_another_device.f2965a24':
    'Balss no citas ierīces',
  'settings.components.reader.BookNotesSettings.highlights_of_this_book.1202b037':
    'Šīs grāmatas izcēlumi',
  'settings.components.reader.BookNotesSettings.highlights.6e517828': 'Izcēlumi',
  'settings.components.reader.BookNotesSettings.where_they_go.e7d3bea7': 'Kur tos glabāt',
  'settings.components.reader.BookNotesSettings.for_this_book_alone_as.cc47dd64':
    'Tikai šai grāmatai. “Kā iestatījumos” izmanto Iestatījumi → Grāmatas.',
  'settings.components.reader.BookNotesSettings.a_note_of_each_book.198e675e':
    'Katrai grāmatai sava piezīme blakus tai vai viena piezīme visām grāmatām. Atsevišķai grāmatai to var izvēlēties ar pogu Aa.',
  'settings.components.reader.BookNotesSettings.note.d8da2c49': 'Piezīme',
  'settings.components.reader.BookNotesSettings.note_for_all_books.105d496e':
    'Piezīme visām grāmatām',
  'settings.components.reader.BookNotesSettings.the_note_this_book_s.47b93fc6':
    'Piezīme, kurā glabājas šīs grāmatas izcēlumi. Ja tukšs: {value0}.',
  'settings.components.reader.BookNotesSettings.made_with_the_first_highlight.21e4557d':
    'Tiek izveidota ar pirmo izcēlumu; grāmatas tajā atšķir pēc saitēm. Ja tukšs: {value0}.',
  'settings.components.reader.BookNotesSettings.template.0575f29d': 'Veidne',
  'settings.components.reader.BookNotesSettings.a_note_to_make_this.fe9815bd':
    'Piezīme, pēc kuras izveidot šīs grāmatas izcēlumu piezīmi. Ja tukšs: kā iestatījumos.',
  'settings.components.reader.BookNotesSettings.a_note_a_new_highlights.a56f13fc':
    'Piezīme, pēc kuras tiek izveidota jauna izcēlumu piezīme. Starp {literal0} un {literal1} ir tas, ko pievieno katrs izcēlums, un {literal2} ir pats izcēlums; ar {literal3} un {literal4} citātu un komentāru var ievietot atsevišķi; pieejami arī {literal5}, {literal6}, {literal7}, {literal8}, {literal9}. Ja tukšs: bez veidnes.',
  'settings.components.reader.BookNotesSettings.none.dc937b59': 'Nav',
  'settings.components.reader.BookNotesSettings.a_note_of_the_book.6c1f2ec2':
    'Atsevišķa piezīme grāmatai',
  'settings.components.reader.BookNotesSettings.one_note_for_every_book.698e6f78':
    'Viena piezīme visām grāmatām',
  'settings.components.reader.BookNotesSettings.as_in_settings_value.7686ad0c':
    'Kā iestatījumos ({value0})',
  'settings.components.reader.BookNotesSettings.a_note_you_name.09402a6f': 'Jūsu norādīta piezīme',
  'settings.reader.stroke.fine': 'Plāna',
  'settings.reader.stroke.medium': 'Vidēja',
  'settings.reader.stroke.bold': 'Bieza',
  'settings.GithubAccessReport.an_access_token.14f95c33': 'piekļuves marķieris',
  'settings.GithubConnectionEditor.add_git_connection.9e359dd8': 'Pievienot Git savienojumu',
  'settings.GithubConnectionEditor.edit_git_connection.1e73be5f': 'Rediģēt Git savienojumu',
  'settings.GithubConnectionEditor.service.d677190e': 'Pakalpojums',
  'settings.GithubConnectionEditor.choose_the_service_before_entering.1fbb0dd8':
    'Vispirms izvēlieties pakalpojumu, tad ievadiet servera adresi un marķieri.',
  'settings.GithubConnectionEditor.full_forgejo_address_including_any.4aacc3e1':
    'Pilna Forgejo adrese, arī ports un izvietošanas ceļš, ja tādi ir.',
  'settings.GithubConnectionEditor.access_token.9a911b08': 'Piekļuves marķieris',
  'settings.GithubConnectionEditor.sample_org_sample_org_project.51d1a47b':
    'sample-org\nsample-org/project',
  'settings.GithubConnectionEditor.owner_repo_or_a_forgejo.5bdaf9f1':
    'owner/repo vai Forgejo saite',
  'settings.GithubConnectionEditor.access_details.abe1adac': 'Piekļuves informācija',
  'settings.GithubConnectionEditor.forgejo.f4e62146': 'Forgejo',
  'settings.GithubConnectionEditor.signed_in_as_value.682769b2': 'Pierakstījies kā {value0}',
  'settings.GithubConnectionEditor.the_host_did_not_accept.71ef1e9a':
    'Serveris nepieņēma šo marķieri (401).',
  'settings.GithubConnectionEditor.the_account_could_not_be.71de8f27':
    'Neizdevās pārbaudīt kontu. {value0}',
  'settings.GithubConnectionEditor.public_access_without_a_token.35b758c0':
    'Publiska piekļuve bez marķiera',
  'settings.GithubConnectionEditor.choose_a_repository_to_check.0ea16edc':
    'Izvēlieties repozitoriju, lai pārbaudītu lasīšanas piekļuvi.',
  'settings.GithubConnectionEditor.the_connection_token_changed_check.225dffc8':
    'Savienojuma marķieris ir mainīts. Pārbaudiet piekļuvi vēlreiz.',
  'settings.GithubConnectionEditor.the_stored_token_belongs_to.6fe37376':
    'Saglabātais marķieris attiecas uz iepriekšējo serveri. Ievadiet jaunu marķieri šai adresei.',
  'settings.GithubConnectionEditor.give_owner_repo_or_a.08ecfbf3':
    'Norādiet owner/repo vai repozitorija saiti šī savienojuma serverī.',
  'settings.GithubConnectionEditor.asking_forgejo.f46aa9ff': 'Jautā Forgejo…',
  'settings.GithubSettings.git_hosting.a3002011': 'Git hostings',
  'settings.GithubSettings.default.2ae2ecc2': 'Noklusējums · ',
  'settings.GithubSettings.edit_connection.047f9f95': 'Rediģēt savienojumu',
  'settings.GithubSettings.connection_actions.9e1bbb65': 'Savienojuma darbības',
  'settings.GithubSettings.public_access_without_a_token.35b758c0':
    'Publiska piekļuve bez marķiera',
  'settings.GithubSettings.forgejo.f4e62146': 'Forgejo',
  'settings.GithubSettings.token_unavailable_on_this_device.0bd03b33':
    'Marķieris šajā ierīcē nav pieejams',
  'settings.GithubSettings.the_token_has_expired.0b52627f': 'Marķiera derīgums ir beidzies',
  'settings.GithubSettings.the_server_did_not_accept.1d7560a4':
    'Pēdējā piekļuves pārbaudē serveris nepieņēma marķieri',
  'settings.GithubSettings.the_last_access_check_failed.72f4e393':
    'Pēdējā piekļuves pārbaude neizdevās',
  'settings.GithubSettings.some_repository_access_checks_failed.1b573ceb':
    'Dažas repozitoriju piekļuves pārbaudes neizdevās',
  'settings.GithubSettings.access_checked.d2518d23': 'Piekļuve pārbaudīta',
  'settings.GithubSettings.not_checked_yet.881d23f6': 'Vēl nav pārbaudīts',
  'settings.GithubSettings.check_access.abb9a172': 'Pārbaudīt piekļuvi',
  'settings.GithubSettings.make_default_for_value.ded3e105':
    'Izmantot pēc noklusējuma serverim {value0}',
  'settings.git.serverAddressError': 'Tikai adrese: bez lietotājvārda, vaicājuma vai daļas pēc #',
  'settings.git.noteLabel': 'piezīme',
  'settings.transfer.oneKeyToStore': 'Atlasītajiem vienumiem tiks saglabāta viena atslēga.',
  'settings.git.nativeAddress':
    'Pilna {service} adrese, arī ports un izvietošanas ceļš, ja tādi ir.',
  'settings.git.useCodeberg': 'Izmantot Codeberg',
  'settings.git.useCodebergTooltip': 'Izmantot Codeberg kā Forgejo serveri',
  'settings.git.nativeRepoLink': 'owner/repo vai {service} saite',
  'settings.git.gitea': 'Gitea',
  'settings.git.githubId': 'github',
  'settings.git.askingNative': 'Jautā {service}…',
  'settings.git.accessCheckCancelled': 'Šī piekļuves pārbaude tika atcelta.',
  'settings.git.repositoryConnections': 'Git savienojumi',
  'settings.metadata.ca4a628311f7879a': 'Git repozitoriji',
  'settings.metadata.b9227122bad532e6': 'Repozitoriju cilnes',
  'debuggerAccess.title': 'Aģenta piekļuve atkļūdotājam',
  'debuggerAccess.request': 'Atļaut aģentam izmantot atkļūdotāju: {folder}',
  'debuggerAccess.chatFolder': 'šīs sarunas mape',
  'debuggerAccess.scope':
    'Tikai šai izpildei un programmai. Izteiksmju izpildei joprojām vajadzīgs atsevišķs apstiprinājums.',
  'debuggerAccess.allowed': 'Piekļuve atkļūdotājam atļauta. Aģents var atkārtot izsaukumu.',
  'debuggerAccess.denied': 'Piekļuve atkļūdotājam liegta.',
  'debuggerAccess.expiredRequest':
    'Pieprasījuma termiņš ir beidzies. Lūdziet aģentam mēģināt vēlreiz.',
  'debuggerAccess.allow': 'Atļaut',
  'debuggerAccess.deny': 'Noraidīt',
  'debuggerAccess.issued':
    'Jūsu šajā ierīcē piešķirtās atļaujas. Piekļuve beidzas līdz ar izpildes beigām.',
  'debuggerAccess.issuerOnly':
    'Citu īpašnieku atļaujas ir paslēptas. Atļauju var atsaukt vai dzēst tikai tās piešķīrējs.',
  'debuggerAccess.refresh': 'Atsvaidzināt',
  'debuggerAccess.updateNode':
    'Atjauniniet šo mezglu, lai pārvaldītu aģenta piekļuvi atkļūdotājam.',
  'debuggerAccess.empty': 'Jūs neesat piešķīris piekļuves atļaujas atkļūdotājam.',
  'debuggerAccess.revoke': 'Atsaukt piekļuvi atkļūdotājam',
  'debuggerAccess.deleteTip':
    'Dzēst šo atļauju. Var dzēst tikai paša piešķirtās atļaujas. Darbību vēsture tiek saglabāta.',
  'debuggerAccess.grantsUnavailable': 'Atkļūdotāja atļaujas nav pieejamas',
  'debuggerAccess.changeFailed': 'Neizdevās mainīt atkļūdotāja atļauju',
  'debuggerAccess.state.revoked': 'Atsaukta',
  'debuggerAccess.state.expired': 'Beigusies',
  'debuggerAccess.state.active': 'Aktīva',
  'debuggerAccess.grantDescription':
    '{state} · {actions} · {mode} · {conversation} · derīga līdz {expires}',
  'debuggerAccess.refreshRequests': 'Atsvaidzināt atkļūdotāja pieprasījumus',
  'debuggerAccess.unavailable': 'Piekļuve atkļūdotājam nav pieejama',
  'debuggerAccess.stale':
    'Šis atkļūdotāja pieprasījums vairs negaida lēmumu. Gaidošie pieprasījumi ir atsvaidzināti.',
  'debuggerAccess.action.read': 'lasīšana',
  'debuggerAccess.action.step': 'solis',
  'debuggerAccess.action.continue': 'turpināšana',
  'debuggerAccess.action.pause': 'pauze',
  'debuggerAccess.action.breakpoints': 'pārtraukumpunkti',
  'debuggerAccess.action.launch': 'palaišana',
  'debuggerAccess.action.attach': 'pievienošana',
  'debuggerAccess.action.detach': 'atvienošana',
  'debuggerAccess.action.terminate': 'izbeigšana',
  'debuggerAccess.action.expressions': 'izteiksmes',
  'debuggerAccess.action.evaluate': 'izteiksmes izpilde / mainīgā maiņa',
  'debuggerAccess.mode.ask': 'jautāt',
  'debuggerAccess.mode.allowAll': 'atļaut visu',
  'settings.git.reloadService': 'Pārlādēt no Git pakalpojuma',
  'settings.git.openBrowser': 'Atvērt pārlūkā',
  'settings.metadata.gitHosting': 'Git hostings',
  'maps.viewName': 'Abele karte',
  'maps.coordinates': 'Koordinātu īpašība',
  'maps.markerIcon': 'Punkta ikona',
  'maps.markerColor': 'Punkta krāsa',
  'maps.center': 'Centra koordinātas',
  'maps.defaultZoom': 'Sākuma tālummaiņa',
  'maps.minZoom': 'Minimālā tālummaiņa',
  'maps.maxZoom': 'Maksimālā tālummaiņa',
  'maps.mapHeight': 'Iegultās kartes augstums',
  'maps.groupNearby': 'Grupēt tuvējās vietas',
  'maps.mapTiles': 'Kartes slāņi',
  'maps.mapTilesDark': 'Slāņi tumšajā režīmā',
  'maps.copied': 'Koordinātas nokopētas',
  'maps.copyFailed': 'Neizdevās kopēt koordinātas',
  'maps.delete': 'Dzēst piezīmi',
  'maps.createFailed': 'Neizdevās izveidot piezīmi',
  'maps.saveFailed': 'Neizdevās saglabāt fonus',
  'maps.locationDenied': 'Atrašanās vietas atļauja liegta',
  'maps.locationTimeout': 'Atrašanās vietas pieprasījumam beidzās laiks',
  'maps.locationUnavailable': 'Atrašanās vieta nav pieejama',
  'maps.locating': 'Nosaka atrašanās vietu…',
  'commands.copy-current-map-location': 'Kopēt pašreizējās koordinātas',
  'maps.zoomIn': 'Tuvināt',
  'maps.zoomOut': 'Tālināt',
  'maps.north': 'Ziemeļi augšā',
  'maps.locationOff': 'Obsidian atrašanās vieta izslēgta',
  'maps.following': 'Seko jums. Nospiediet, lai apturētu',
  'maps.showLocation': 'Rādīt manu atrašanās vietu',
  'maps.exitFull': 'Iziet no pilnekrāna',
  'maps.full': 'Pilnekrāns',
  'maps.fitPlaces': 'Rādīt visas vietas',
  'maps.defaultBackground': 'Noklusējums',
  'maps.background': 'Fons',
  'maps.tab': 'Atvērt jaunā cilnē',
  'maps.split': 'Atvērt pa labi',
  'maps.window': 'Atvērt jaunā logā',
  'maps.card': 'Vietas kartīte',
  'maps.copy': 'Kopēt koordinātas',
  'maps.newHere': 'Jauna piezīme šeit',
  'maps.setCenter': 'Iestatīt kā skata centru',
  'maps.manage': 'Pārvaldīt fonus…',
  'maps.noCoordinates': 'Nav koordinātu',
  'maps.unreadable': 'Koordinātas nav nolasāmas',
  'maps.formulaError': 'Formulas kļūda',
  'maps.noProperty': 'Kur ir koordinātas?',
  'maps.pickProperty': 'Izvēlieties īpašību vai formulu ar vietas koordinātām.',
  'maps.configure': 'Iestatīt skatu',
  'maps.noRecords': 'Šajā bāzē vēl nav piezīmju',
  'maps.hold': 'Turiet pirkstu uz kartes, lai pievienotu vietu.',
  'maps.rightClick': 'Noklikšķiniet uz kartes ar labo pogu, lai tur pievienotu vietu.',
  'maps.filtered': 'Nav vietu atbilstoši filtriem',
  'maps.filtersEmpty': 'Filtri izslēdz visas vietas.',
  'maps.filters': 'Filtri',
  'maps.nothing': 'Nekas nav atrasts',
  'maps.addCoordinates':
    'Pievienojiet piezīmei koordinātas vai izvēlieties citu īpašību skata iestatījumos.',
  'maps.showNotes': 'Rādīt piezīmes',
  'maps.loadFailed': 'Karti nevarēja ielādēt',
  'maps.offline': 'Nav savienojuma ar kartes serveri. Vietas joprojām pieejamas.',
  'maps.retry': 'Mēģināt vēlreiz',
  'maps.noWebgl': 'Šī ierīce nevar attēlot kartes',
  'maps.graphics': 'Grafikas paātrinājums izslēgts vai nav pieejams.',
  'maps.stopped': 'Karte vairs netiek attēlota',
  'maps.lostContext': 'Grafikas konteksts zaudēts, piemēram, pēc miega režīma.',
  'maps.drawAgain': 'Pārzīmēt',
  'maps.backgrounds': 'Foni',
  'maps.up': 'Pārvietot uz augšu',
  'maps.down': 'Pārvietot uz leju',
  'maps.edit': 'Rediģēt',
  'maps.remove': 'Dzēst',
  'maps.add': 'Pievienot',
  'maps.addBackground': 'Pievienot fonu',
  'maps.newBackground': 'Jauns fons',
  'maps.editBackground': 'Rediģēt fonu',
  'maps.name': 'Nosaukums',
  'maps.light': 'Gaišs',
  'maps.dark': 'Tumšs',
  'maps.cancel': 'Atcelt',
  'maps.save': 'Saglabāt',
  'maps.giveName': 'Norādiet nosaukumu',
  'maps.needAddress': 'Vajadzīga vismaz viena adrese',
  'maps.createNote': 'Izveidot piezīmi',
  'maps.formulaWhy':
    'Formulā nevar ierakstīt. Pirms piezīmes izveides izvēlieties koordinātu īpašību.',
  'maps.skipped': 'Piezīmes ārpus kartes: {count}',
  'maps.noneCoordinates': 'Piezīmes bez koordinātām: {count}',
  'maps.copyValue': 'Kopēt {value}',
  'maps.saveZoom': 'Atvērt šo skatu ar tālummaiņu {value}',
  'maps.placesHere': 'Vietas šeit: {count}',
  'maps.searchEmpty': 'Nav vietu vaicājumam “{query}”.',
  'maps.backgroundHint': 'Nosaukti foni bāzu kartēm.',
  'maps.noBackgrounds': 'Nav savu fonu',
  'maps.addressHint': 'Stila adrese vai vairāki slāņos attēlojami flīžu šabloni.',
  'maps.darkHint': 'Neobligāti. Citādi tumšajā režīmā izmanto gaišo fonu.',
  'maps.fromMaps': 'Obsidian Maps foni',
  'maps.copyBackgrounds': 'Kopēt fonus',
  'maps.importHint': 'Kopēt, nemainot Obsidian Maps iestatījumus.',
  'maps.tileLayers': 'Flīžu slāņi: {count}',
  'maps.style': 'Stils',
  'maps.lightOnly': 'Tikai gaišais; izmanto abos motīvos',
  'maps.bothThemes': 'Gaišs un tumšs',
  'maps.deleteFailed': 'Neizdevās dzēst piezīmi',
  'maps.fullUnavailable': 'Pilnekrāns šajā ierīcē nav pieejams',
  'maps.showList': 'Rādīt sarakstā',
  'maps.listBeside': 'Saraksts blakus kartei',
  'maps.placeGone': 'Šī piezīme vairs nav pieejama',
  'maps.attribution': 'Rādīt kartes autorus',
  'maps.feedback': 'Atsauksmes par karti',
  'maps.touchHelp': 'Pārvietojiet karti ar diviem pirkstiem',
  'maps.scrollHelp': 'Izmantojiet {key} un ritināšanu kartes tālummaiņai',
  'maps.currentLocation': 'Pašreizējā atrašanās vieta',
  'maps.backList': 'Atpakaļ uz sarakstu',
  'maps.cardGone': 'Piezīme vairs nav pieejama',
  'maps.cardGoneText': 'Tā tika dzēsta vai pārvietota pēc kartes ielādes.',
  'maps.cardError': 'Neizdevās nolasīt piezīmi',
  'maps.cardErrorText': 'Vieta joprojām ir kartē. Atveriet piezīmi, lai to pārbaudītu.',
  'maps.imageMissing': 'Neizdevās ielādēt {path}',
  'maps.openPicture': 'Atvērt attēlu: {caption}',
  'maps.open': 'Atvērt',
  'maps.openNote': 'Atvērt piezīmi',
  'maps.showMap': 'Rādīt kartē',
  'maps.more': 'Vairāk',
  'maps.straightLine': '{distance} taisnā līnijā',
  'maps.mapFace': 'Rādīt karti',
  'maps.hideList': 'Paslēpt sarakstu',
  'maps.sortLabel': 'Kārtot: {order}',
  'maps.resort': 'Karte pārvietota. Kārtot vēlreiz no jaunā centra',
  'maps.placeCount': 'Vietas: {count}',
  'maps.listSearchEmpty': 'Meklējumam nav atbilstošu vietu',
  'maps.listEmpty': 'Nav vietu ar koordinātām',
  'maps.sortBase': 'Bāzes secība',
  'maps.sortMe': 'Tuvāk man',
  'maps.sortCentre': 'Tuvāk kartes centram',
  'maps.metres': '{value} m',
  'maps.kilometres': '{value} km',
  'maps.distanceCentre': 'Taisnā līnijā no kartes centra',
  'maps.distanceMe': 'Taisnā līnijā no jūsu atrašanās vietas',
  'debug.open': 'Atkļūdošana',
  'debug.run': 'Palaist programmu',
  'debug.attach': 'Pievienoties darbojošai programmai',
  'debug.checking': 'Pārbauda atkļūdotāja atbalstu…',
  'debug.offline': 'Atjaunot savienojumu ar mezglu',
  'debug.off': 'Atkļūdotājs šajā mezglā ir izslēgts',
  'debug.update': 'Atjauniniet mezglu, lai atkļūdotu mapē bez sarunas',
  'debug.install': 'Mezglā nav instalēts JavaScript atkļūdotājs',
  'debug.noFolder': 'Vispirms izvēlieties mezgla mapi',
  'debug.pathKind': 'Ceļš šajā mapē',
  'debug.programPlaceholder': 'JavaScript fails atkļūdošanai: src/main.js',
  'debug.programEmpty': 'Ievadīt JavaScript faila ceļu šajā mapē',
  'debug.thisFolder': 'Šajā mapē',
  'debug.insideFolder': 'Darbojas šajā mapē',
  'debug.outsideFolder': 'Darbojas ārpus šīs mapes: savienojums jāapstiprina',
  'debug.executionTitle': 'Atļaut koda izpildi šajā mapē?',
  'debug.executionMessage':
    'Atļaut koda izpildi mapē {path}? Reģistrētais projekts kļūs uzticams, un šajā mapē vai darba kokā varēs darboties atkļūdotāja programmas un aģenti.',
  'debug.empty': 'Atveriet atkļūdotāju mezgla mapes vai sarunas izvēlnē.',
  'debug.outsideTitle': 'Pievienoties programmai ārpus šīs mapes?',
  'debug.outsideMessage':
    '{command} darbojas mapē {path}, nevis atlasītajā mapē. Atkļūdotājs var to apturēt un nolasīt vērtības. Pēc atvienošanas programma turpinās darboties.',
  'debug.sourceUpdate': 'Atjauniniet mezglu, lai šajā failā iestatītu pārtraukumpunktus',
  'debug.sourceMap':
    'Mezgls vēl nav sasaistījis šo failu ar palaisto programmu. Pārtraukumpunkti paliek gaidīšanas režīmā. Lai mēģinātu vēlreiz, pārstartējiet programmu vai pievienojiet atkļūdotāju no jauna. Ja tas nepalīdz, pārbaudiet programmas pirmkoda kartes.',
  'debug.sourceChanged':
    'Fails mainījās pēc programmas palaišanas. Atjaunojiet iepriekšējo saturu vai izveidojiet un palaidiet programmu no jauna.',
  'debug.sourceOutside': 'Fails atrodas ārpus atkļūdošanas mapes',
  'debug.filePending':
    'Noklikšķiniet uz rindas numura, lai iestatītu gaidošu pārtraukumpunktu. Lai to lietotu, sāciet šīs mapes atkļūdošanas sesiju vai pievienojiet atkļūdotāju jau palaistai programmai.',
  'debug.sourceUnavailable':
    'Failu neizdevās pievienot atkļūdotājam. Pārbaudiet savienojumu ar mezglu, pēc tam atveriet failu vēlreiz, lai mēģinātu no jauna.',
  'debug.entryPlaceholder':
    'Meklēt sākuma failus vai pakotnes skriptus; vai ievadīt avota vai kompilēta JavaScript ceļu',
  'debug.entryEmpty': 'Nav atbilstību. Varat ievadīt avota vai kompilēta JavaScript ceļu.',
  'debug.sourceConflict': 'Fails konfliktē ar jau pievienotu pirmkoda failu',
  'debug.sourceLimit': 'Sasniegts sesijas pirmkoda failu skaita ierobežojums',
  'debug.sourceUnreadable': 'Fails nav pieejams vai nav nolasāms',
  'debug.launchConfiguration': 'Izpildvide',
  'debug.launchRuntimeArgs': 'Izpildvides argumenti',
  'debug.launchRuntimeArgsHint': 'Nodoti Node pirms ievades faila, piemēram, --import=tsx.',
  'debug.launchCwd': 'Darba mape',
  'debug.launchCwdHint':
    'Attiecībā pret izvēlēto mapi. Atstājiet tukšu, lai izmantotu ievades failam tuvāko pakotnes mapi.',
  'debug.launchEnv': 'Vides mainīgie',
  'debug.launchEnvHint':
    'Pa vienam KEY=value katrā rindā. Vērtības tiek izmantotas burtiski un saglabātas šajā ierīcē.',
  'debug.launchEnvInvalid': 'Norādiet vides mainīgos formātā KEY=value, pa vienam katrā rindā.',
  'debug.launchExitCode': 'Izejas kods: {code}',
  'debug.launchTitle': 'Palaist programmu',
  'debug.launchProgram': 'Programma',
  'debug.launchProgramHint':
    'Ceļš attiecībā pret šo mapi. TypeScript avotu var palaist ar izpildlaika argumentiem, piemēram, --import=tsx; darbojas arī kompilēts JavaScript.',
  'debug.launchArgs': 'Argumenti',
  'debug.launchArgsHint':
    'Atdaliet argumentus ar atstarpēm; vērtības ar atstarpēm lieciet pēdiņās. Čaulas izteiksmes netiek izpildītas.',
  'debug.launchArgsInvalid': 'Aizveriet pēdiņas un pabeidziet ekranēšanu argumentos.',
  'debug.launchFailed': 'Programmu neizdevās palaist: {detail}',
  'debug.launchExitedEarly': 'Programma beidza darbu, pirms atkļūdotājs varēja pievienoties.',
  'debug.launchFailedPlain':
    'Programmu neizdevās palaist. Atveriet sadaļu “Sīkāka informācija”, lai uzzinātu vairāk.',
  'debug.sourceDeclaration':
    'Deklarāciju failā nav izpildāma koda. Atveriet realizāciju, lai pievienotu pārtraukumpunktu.',
  'debug.sourceTest':
    'Palaistā programma neielādē šo testa failu. Palaidiet testus ar atkļūdošanu, lai šeit apstātos.',
  'debug.sourceGenerated':
    'Šis izveidotais fails šeit nav pieejams. Atkļūdošanai atveriet sākotnējo avota failu.',
  'debug.breakpointDisabled': 'Pārtraukumpunkts izslēgts',
  'debug.removeBreakpoints': 'Noņemt visus pārtraukumpunktus',
  'debug.breakpointOptions': 'Pārtraukumpunkta darbības',
  'debug.caughtExceptions': 'Pārtvertie izņēmumi',
  'debug.uncaughtExceptions': 'Nepārtvertie izņēmumi',
  'debug.editCondition': 'Rediģēt nosacījumu',
  'debug.editLogMessage': 'Žurnāla ziņojums',
  'debug.editHitCount': 'Trāpījumu skaits',
  'debug.hitCountUnavailable': 'Šis mezgls neatbalsta trāpījumu skaitītāju',
  'debug.disableBreakpoint': 'Izslēgt pārtraukumpunktu',
  'debug.enableBreakpoint': 'Ieslēgt pārtraukumpunktu',
  'debug.approvalPending': 'Gaida apstiprinājumu atkļūdotājā',
  'debug.recordPointRefused':
    'Neizdevās pārliecināties, vai ieraksta punkts ir saglabāts: {reason}',
  'debug.breakpointUnbound':
    'Programma vēl nav ielādējusi šīs rindas kodu. Pārbaudiet tās pirmkoda karti vai gaidiet, līdz kods tiks ielādēts.',
  'debug.watchLastValue': 'Pēdējā vērtība: {value}',
  'debug.logPoint': 'Žurnāla punkts: {message}',
  'node.delegation.ownerStopped': 'Jūs to apturējāt. Sāciet vēlreiz no tā sarunas.',
  'node.delegation.paused': 'Apturēts; var turpināt',
  'node.delegation.ownerAnswer':
    'Gaida jūsu atļauju. Atbildiet šajā kartītē vai atveriet pakārtoto sarunu. Pārvaldnieks nevar atbildēt jūsu vietā.',
  'node.delegation.pausedPrompt':
    'Gaidot jūsu atbildi, sasniegts laika ierobežojums. Atbildiet uz saglabāto pieprasījumu un turpiniet izstrādātāja darbu.',
  'node.delegation.pausedLimit':
    'Sasniegts laika ierobežojums. Nosūtiet ziņojumu, lai turpinātu tajā pašā sarunā un darba kokā.',
  'node.manager.session': 'Sesija',
  'node.manager.sourceWorktree': 'Avota darba koks',
  'node.manager.command': 'Komanda',
  'node.manager.invalidCommand':
    'Norādiet argv vai command un vienu mērķi: project_id vai worktree_id. Pārbaudiet timeout_ms un output_bytes diapazonus.',
  'node.manager.invalidIntegration':
    'Integrācijai vajadzīgi avota un mērķa darba koki, abu zaru nosaukumi un to aktuālie pilnie komitu heši.',
  'node.manager.invalidCancel': 'Norādiet atceļamās komandas session_id un run_id.',
  'node.manager.branches': 'Zari',
  'node.manager.folder': 'Mape',
  'node.manager.sourceHead': 'Avota komits',
  'node.manager.targetHead': 'Mērķa komits',
  'node.manager.evidence': 'Precīza atļaujas informācija',
  'node.manager.exitCode': 'Izejas kods: {code}',
  'node.manager.output': 'Izvade',
  'node.manager.truncated': 'Agrākā izvade ir nogriezta.',
  'settings.metadata.nodeManagerRun': 'Palaist komandu',
  'settings.metadata.nodeManagerStatus': 'Pārbaudīt komandu',
  'settings.metadata.manageBackgroundTasks': 'Fona uzdevumi',
  'settings.metadata.nodeManagerCancel': 'Atcelt komandu',
  'settings.metadata.nodeManagerIntegrate': 'Integrēt zaru',
  'node.manager.pending': 'Gaida apstiprinājumu',
  'node.manager.exited': 'Pabeigts',
  'node.manager.timedOut': 'Sasniegts laika ierobežojums',
  'node.manager.denied': 'Noraidīts',
  'node.error.backpressure':
    'Savienojums atpalika no mezgla izvades. Izveidojiet savienojumu vēlreiz, lai saņemtu atlikušos notikumus.',
  'node.manager.folderMissing': 'Šo mapi nevar izmantot komandām mezglā.',
  'node.manager.bypassDisabled':
    'Mezgls pieprasa apstiprinājumu, jo tā režīms bez jautāšanas ir izslēgts.',
  'node.manager.integrateBypassUpdate':
    'Šis mezgls nevar integrēt bez jautāšanas. Vajadzīgs mezgla atjauninājums ar integrāciju īpašnieka režīmā; nekas netika nosūtīts.',
  'node.manager.resultExit': '{state} · kods {code}',
  'node.manager.integrationLegacyApproval':
    'Šī mezgla versija vēl jautā pirms integrēšanas. Atjauniniet mezglu, lai integrētu bez jautāšanas.',
  'node.manager.integrationContextUpdate':
    'Atjauniniet mezglu līdz versijai 0.4.49 vai jaunākai, lai integrētu no šīs sarunas bez pārvaldnieka sesijas.',
  'settings.metadata.checkDiagram': 'Pārbaudīt diagrammu',
  'sync.status.notSynced': {
    one: '{count} fails nav sinhronizēts',
    other: '{count} faili nav sinhronizēti',
    zero: '{count} failu nav sinhronizēti',
  },
  'sync.status.notSyncedLine': {
    one: '{count} fails nav sinhronizēts: pārbaudiet savienojumu',
    other: '{count} faili nav sinhronizēti: pārbaudiet savienojumu',
    zero: '{count} failu nav sinhronizēti: pārbaudiet savienojumu',
  },
  'sync.notSynced.title': 'Nav sinhronizēts · {count}',
  'sync.notSynced.titleBare': 'Nav sinhronizēts',
  'sync.notSynced.unreadable': 'Neizdevās nolasīt nesinhronizēto failu sarakstu.',
  'sync.notSynced.out': 'Ir šajā ierīcē, nav nosūtīti',
  'sync.notSynced.in': 'Ir citās jūsu ierīcēs, šeit nav ievietoti',
  'sync.notSynced.reveal': 'Rādīt failu pārvaldniekā',
  'sync.notSynced.retry': 'Mēģināt vēlreiz',
  'sync.notSynced.retryAll': 'Mēģināt vēlreiz visiem failiem',
  'sync.notSynced.more': 'Vēl {count}',
  'sync.notSynced.on': 'ierīcēs: {devices}',
  'sync.notSynced.since': 'kopš {when}',
  'sync.notSynced.retryFailed':
    'Atkārtoto mēģinājumu neizdevās pabeigt. Faili joprojām ir aizturēti.',
  'sync.notSynced.heldTitle': 'Aizturēti drošības dēļ',
  'sync.notSynced.heldDesc':
    'Sinhronizācija nevarēja droši noteikt, kas ar šiem failiem notika. Atjaunojiet iepriekšējo stāvokli un mēģiniet vēlreiz.',
  'sync.notSynced.serverTitle': 'Serveris noraidīja failus',
  'sync.notSynced.serverDesc':
    'Serveris nepieņēma šos failus. Novērsiet cēloni un mēģiniet vēlreiz.',
  'sync.notSynced.largeTitle': 'Pārāk lieli serverim',
  'sync.notSynced.largeDesc':
    'Šie faili pārsniedz servera noteikto viena faila lieluma ierobežojumu. Tie paliek šajā ierīcē.',
  'sync.notSynced.nameTitle': 'Šajā ierīcē neatļauti nosaukumi',
  'sync.notSynced.nameDesc':
    'Šie faili ir citās jūsu ierīcēs, bet šeit tos nevar ievietot. Pārdēvējiet tos tur, un tie tiks saņemti.',
  'settings.sync.presentation.notSynced': {
    one: '{count} fails nav sinhronizēts',
    other: '{count} faili nav sinhronizēti',
    zero: '{count} failu nav sinhronizēti',
  },
  'settings.sync.presentation.notSyncedUnreadable':
    'Neizdevās pārbaudīt, kuri faili nav sinhronizēti',
  'sync.notSynced.waitingHeading': 'Gaida · {count}',
  'sync.notSynced.waitingTitle': 'Gaida serveri',
  'sync.notSynced.waitingDesc':
    'Faili paliek šajā ierīcē un tiks nosūtīti, tiklīdz serveris varēs tos pieņemt.',
  'settings.sync.presentation.waiting': {
    one: '{count} fails gaida',
    other: '{count} faili gaida',
    zero: '{count} failu gaida',
  },
  'sync.status.filesWaiting': {
    one: '{count} fails gaida',
    other: '{count} faili gaida',
    zero: '{count} failu gaida',
  },
  'sync.status.waitingCount': {
    one: 'Gaida: {count}',
    other: 'Gaida: {count}',
    zero: 'Gaida: {count}',
  },
  'settings.sync.presentation.waitingCount': {
    one: 'Gaida: {count}',
    other: 'Gaida: {count}',
    zero: 'Gaida: {count}',
  },
  'sync.notSynced.serverOffline': 'serveris nav pieejams',
  'sync.notSynced.serverBusy': 'serveris aizņemts',
} satisfies TranslationCatalog
