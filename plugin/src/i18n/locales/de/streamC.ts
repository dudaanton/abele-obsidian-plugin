export const streamC = {
  'sync.sections.storageUnavailable':
    'Abele konnte den Einstellungsspeicher dieses Geräts nicht öffnen. Es werden Standardwerte verwendet. Das Laden und Speichern von Einstellungen ist angehalten, um die Einstellungen zu schützen, die nur auf diesem Gerät liegen. Laden Sie Abele neu oder schließen und öffnen Sie den Vault, um es noch einmal zu versuchen.',
  'sync.sections.retryStorage': 'Erneut versuchen und Abele neu laden',
  'sync.deviceScope.keyName': 'Zugriffsschlüssel dieses Geräts',
  'sync.deviceScope.copyKey': 'Zugriffsschlüssel des Geräts kopieren',
  'sync.deviceScope.key': 'Zugriffsschlüssel dieses Geräts: {id}',
  'sync.deviceScope.preparing': 'Gerätezugriff wird vorbereitet…',
  'sync.deviceScope.choose': 'Wählen Sie mindestens einen Ordner, eine Gruppe oder eine Datei.',
  'sync.deviceScope.retains':
    'Abgewählte Dateien bleiben auf diesem Gerät und auf dem Server. Nichts wird gelöscht.',
  'sync.deviceScope.addedOne': 'Wird synchronisiert: {name}.',
  'sync.deviceScope.addedMany': '{count} weitere werden synchronisiert.',
  'sync.deviceScope.every': 'Alle Dateien dieses Vaults werden synchronisiert.',
  'sync.deviceScope.accessOnly': 'Dieser Zugriff umfasst nur diese Auswahl.',
  'sync.deviceScope.onlyDevice': 'Auf diesem Gerät wird nur diese Auswahl synchronisiert.',
  'sync.deviceScope.onlyScanned':
    'Nur diese Auswahl wird geprüft und synchronisiert. Sie lässt sich später in der Verbindung ändern.',
  'sync.deviceScope.default': 'Alles wie bisher',
  'sync.deviceScope.addBack': 'Verfügbare Inhalte wieder hinzufügen…',
  'sync.deviceScope.limit': 'Bis zu {count} Ordner, Gruppen oder Dateien',
  'sync.deviceScope.server': 'Auf dem Server',
  'sync.deviceScope.empty': 'Leer',
  'sync.deviceScope.files': 'Dateien: {count}',
  'sync.deviceScope.missingLocal': 'Nicht auf diesem Gerät',
  'sync.deviceScope.missingServer': 'Noch nicht auf dem Server',
  'sync.deviceScope.sending': '{completed} von {total} werden gesendet',
  'sync.deviceScope.beforeKey':
    'Noch nicht auf dem Server: {count} Dateien. Zuerst werden sie gesendet, dann wird das Token erstellt.',
  'sync.deviceScope.afterSend': 'Das Token wird erstellt, sobald die Dateien auf dem Server sind.',
  'sync.scopePicker.findKind': 'Suchbegriff',
  'sync.scopePicker.noNotes': 'noch keine Notizen',
  'sync.scopePicker.noteCount': '{count} Notizen',
  'sync.scopePicker.folder.title': 'Ordner',
  'sync.scopePicker.folder.add': 'Ordner hinzufügen…',
  'sync.scopePicker.folder.find': 'Ordner suchen',
  'sync.scopePicker.folder.empty': 'Keine passenden Ordner.',
  'sync.scopePicker.group.title': 'Gruppen',
  'sync.scopePicker.group.add': 'Gruppe hinzufügen…',
  'sync.scopePicker.group.find': 'Gruppe suchen',
  'sync.scopePicker.group.empty': 'Keine passenden Gruppen.',
  'sync.scopePicker.file.title': 'Dateien',
  'sync.scopePicker.file.add': 'Datei hinzufügen…',
  'sync.scopePicker.file.find': 'Datei suchen',
  'sync.scopePicker.file.empty': 'Keine passenden Dateien.',
  'sync.scopePicker.folder.tip': 'Ordner und der gesamte Vault',
  'sync.scopePicker.group.tip': 'Gruppen: jede Notiz und die zugehörigen Notizen',
  'sync.scopePicker.file.tip': 'Dateien: einzelne Notizen und Anhänge',
  'sync.nativeMutationStuckNotice':
    'Das Speichern in diesem Vault ist blockiert, weil ein Dateivorgang nicht abgeschlossen wurde. Beenden Sie Obsidian vollständig und starten Sie es neu. Das Neuladen des Plugins behebt das Problem nicht.',
  'sync.nativeMutationRestart':
    'Ein Dateivorgang ist nicht abgeschlossen. Beenden Sie Obsidian vollständig und starten Sie es neu, bevor Sie es erneut versuchen.',
  'debug.requestsImporting': 'Anfragen werden importiert…',
  'debug.httpIncoming': 'Eingehend',
  'debug.httpOutgoing': 'Ausgehend',
  'debug.httpOpenRecorded': 'Aufgezeichnete Anfrage öffnen',

  'debug.requestsBrowserOnly':
    'Anfragen werden von einem verbundenen Browser aufgezeichnet. Dieser Knoten erfasst keine HTTP-Anfragen, die das Programm empfängt oder sendet.',
  'debug.referencesTextFallback': 'Verweise auf {name} suchen (Textsuche als Ersatz)',
  'sync.phone.offline': 'Synchronisierung: Server nicht verfügbar',
  'sync.phone.error': 'Synchronisierung erfordert Aufmerksamkeit',
  'sync.phone.held': 'Synchronisierung: Löschungen zurückgehalten',
  'sync.phone.conflicts': {
    one: 'Synchronisierung: {count} Konfliktkopie',
    other: 'Synchronisierung: {count} Konfliktkopien',
  },
  'sync.phone.review': 'Synchronisierung: {count} warten auf Sie',
  'sync.window.progress': '{completed} von {total}',
  'sync.window.notSent': 'Nicht gesendet',
  'sync.window.conflicts': 'Konfliktkopien',
  'sync.window.conflictsDesc':
    'Beide Versionen bleiben erhalten. Öffnen Sie die Kopie, übernehmen Sie, was Sie brauchen, und löschen Sie sie danach.',
  'sync.window.openCopy': 'Konfliktkopie öffnen',
  'sync.window.waiting': 'Wartet auf Sie',
  'sync.window.trusted': 'Vertrauenswürdig',
  'sync.window.trustedDesc':
    'Installiert eingehenden Code automatisch und teilt verknüpfte private Dateien auf diesem Gerät ohne Rückfrage.',
  'sync.window.recent': 'Zuletzt',
  'sync.window.recentDesc':
    'Hier werden die letzten Aktivitäten dieser Sitzung angezeigt. Öffnen Sie die Synchronisierungseinstellungen über die Befehlspalette für die Diagnose.',
  'sync.window.disconnect': 'Trennen…',
  'sync.window.disconnectTip':
    'Diese Verbindung nicht mehr synchronisieren; die Dateien bleiben auf diesem Gerät',
  'sync.window.close': 'Schließen',
  'sync.window.closeTip': 'Dieses Fenster schließen',
  'sync.window.share': 'Teilen…',
  'sync.window.shareTip':
    'Einen Ordner oder eine Gruppe mit jemandem teilen oder ein weiteres eigenes Gerät verbinden',
  'sync.window.error':
    'Die Aktion konnte nicht abgeschlossen werden. Ausstehende Änderungen bleiben erhalten.',
  'sync.activity.startupPhase': 'Start {phase}: +{elapsedMs} ms',
  'sync.status.disconnected': 'Nicht verbunden',
  'sync.status.joining': 'Verbindung wird hergestellt',
  'sync.status.idle': 'Vollständig synchronisiert',
  'sync.status.syncing': 'Synchronisierung läuft',
  'sync.status.paused': 'Pausiert',
  'sync.status.offline': 'Offline',
  'sync.status.error': 'Synchronisierungsfehler',
  'sync.status.held': 'Löschungen zurückgehalten',
  'sync.status.review': 'Zu prüfen',
  'sync.status.waiting': 'Wartet',
  'sync.status.waitingForObsidian': 'Wartet auf Obsidian',
  'sync.status.unexpectedStartupResponse':
    'Die Serveradresse liefert keine Antwort des Synchronisierungsdienstes.',
  'sync.status.conflicts': { one: '{count} Konflikt', other: '{count} Konflikte' },
  'sync.status.heldLine': {
    one: '{count} auf diesem Gerät gelöschte Datei wird von den anderen Geräten zurückgehalten, weil so viele auf einmal verschwunden sind. Entscheiden Sie im Tab Synchronisierung, ob sie überall gelöscht oder wiederhergestellt wird.',
    other:
      '{count} auf diesem Gerät gelöschte Dateien werden von den anderen Geräten zurückgehalten, weil so viele auf einmal verschwunden sind. Entscheiden Sie im Tab Synchronisierung, ob sie überall gelöscht oder wiederhergestellt werden.',
  },
  'sync.status.stagedLine':
    'Wartende Einstellungen ({count}) — im Tab Synchronisierung anwenden und neu laden.',
  'sync.status.changesAre': { one: '{count} Änderung wartet', other: '{count} Änderungen warten' },
  'sync.status.title': 'Abele Sync: {status}',
  'sync.status.found': {
    one: '{count} Änderung zum Senden gefunden',
    other: '{count} Änderungen zum Senden gefunden',
  },
  'sync.status.unsent': {
    one: '{count} Änderung wartet auf das Senden',
    other: '{count} Änderungen warten auf das Senden',
  },
  'sync.status.copies': {
    one: '{count} Konfliktkopie wurde neben dem Original gespeichert. Öffnen Sie sie im Tab Synchronisierung.',
    other:
      '{count} Konfliktkopien wurden neben dem Original gespeichert. Öffnen Sie sie im Tab Synchronisierung.',
  },
  'sync.status.decision': '{count} warten im Tab Synchronisierung auf Ihre Entscheidung.',
  'sync.status.connecting': 'Verbindung zum Synchronisierungsserver wird hergestellt.',
  'sync.status.last': 'Letzte Synchronisierung: {when}',
  'sync.when.never': 'nie',
  'sync.held.title': 'Löschungen zurückgehalten',
  'sync.held.later': 'Später entscheiden',
  'sync.held.laterTip':
    'Schließen; die Dateien bleiben zurückgehalten und die Frage bleibt im Tab Synchronisierung',
  'sync.arrived.title': 'Einstellungen auf einem anderen Gerät geändert',
  'sync.arrived.later': 'Später',
  'sync.arrived.laterTip': 'Schließen; die Einstellungen warten weiter im Tab Synchronisierung',
  'sync.qr.title': 'QR-Code lesen',
  'sync.qr.description':
    'Fotografieren Sie den Code mit dem Telefon oder wählen Sie ein Bild davon.',
  'sync.qr.read': 'QR lesen…',
  'sync.qr.readTip': 'Kamera verwenden oder QR-Bild auswählen',
  'sync.qr.missing':
    'Kein Verbindungstoken gefunden. Halten Sie die Kamera näher, damit der Code fast das ganze Bild ausfüllt, oder fügen Sie das Token ein.',
  'sync.qr.error':
    'Das Bild konnte nicht gelesen werden. Versuchen Sie ein anderes Bild oder fügen Sie das Token ein.',
} as const
