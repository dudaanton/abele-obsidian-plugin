<template>
  <ObsidianModal :title="t('screens.saveMedia.title')" @close="emit('close')">
    <div class="abele-save-media">
      <!-- What to look through: words in Obsidian's own setting rows. -->
      <Setting :name="t('screens.saveMedia.lookIn')" :desc="t('screens.saveMedia.lookInDesc')">
        <Input
          :model-value="places"
          :placeholder="t('screens.saveMedia.everyNote')"
          @update:model-value="setPlaces($event ?? '')"
        />
      </Setting>
      <Setting
        :name="t('screens.saveMedia.properties')"
        :desc="t('screens.saveMedia.propertiesDesc')"
      >
        <Input
          :model-value="mediaProps.join(', ')"
          placeholder="cover, image"
          @update:model-value="setProps($event ?? '')"
        />
      </Setting>

      <FoundList
        v-if="scanning || scanned"
        icon="image-down"
        :state="scanning ? 'working' : items.length === 0 ? 'none' : 'list'"
        :working-title="t('screens.saveMedia.working')"
        :working-text="t('screens.saveMedia.read', { done: scannedFiles, total: totalFiles })"
        :progress="{ done: scannedFiles, total: totalFiles }"
        :none-title="t('screens.saveMedia.noneTitle')"
        :none-text="t('screens.saveMedia.noneText')"
        :summary="summary"
        selectable
        :chosen="chosenPending.length"
        :total="pendingItems.length"
        @select-all="chooseAll(true)"
        @clear="chooseAll(false)"
      >
        <template v-for="(group, filePath) in groupedItems" :key="filePath">
          <GroupHeading :label="noteName(filePath)" class="abele-save-media__note">
            {{ group.length }}
          </GroupHeading>
          <EntryRow
            v-for="item in group"
            :key="item.url + item.filePath"
            role="listitem"
            class="abele-save-media__item"
            :class="{ 'abele-save-media__item_done': item.status === 'done' }"
          >
            <template #leading>
              <input
                type="checkbox"
                class="abele-save-media__check"
                :checked="
                  (item.status === 'pending' || item.status === 'error') && chosen.has(keyOf(item))
                "
                :disabled="item.status !== 'pending' && item.status !== 'error'"
                :aria-label="t('screens.saveMedia.choose', { url: item.url })"
                @change="toggle(item)"
              />
              <FileThumb :kind="kindOf(item)" :src="item.type === 'image' ? item.url : undefined" />
            </template>
            <span class="abele-save-media__item-url" :title="item.url">{{ fileOf(item.url) }}</span>
            <template #meta>
              <span>{{ hostOf(item.url) }}</span>
              <span v-if="item.type === 'property'">{{ t('screens.saveMedia.inProperties') }}</span>
            </template>
            <template v-if="item.status !== 'pending'" #codes>
              <ResultMark
                :state="
                  item.status === 'downloading'
                    ? 'working'
                    : item.status === 'done'
                      ? 'done'
                      : 'error'
                "
                :text="
                  item.status === 'downloading'
                    ? t('screens.saveMedia.downloading')
                    : item.status === 'done'
                      ? item.savedPath
                        ? t('screens.importFiles.savedAs', { path: item.savedPath })
                        : t('screens.saveMedia.savedSomewhere')
                      : item.error
                "
              />
            </template>
            <template v-if="item.status === 'error'" #detail>
              <div class="abele-save-media__error" role="alert">{{ item.error }}</div>
            </template>
          </EntryRow>
        </template>
      </FoundList>
    </div>
    <template #footer>
      <Button
        :text="scanned ? t('screens.saveMedia.lookAgain') : t('screens.saveMedia.look')"
        :tooltip="t('screens.saveMedia.lookTip')"
        :accent="!scanned"
        :disabled="scanning || downloadingAll"
        @click="scan"
      />
      <Button
        v-if="scanned && pendingItems.length"
        :text="
          downloadingAll
            ? t('screens.saveMedia.progress', { progress: downloadProgress })
            : t('screens.saveMedia.download', { count: chosenPending.length })
        "
        :tooltip="t('screens.saveMedia.downloadTip')"
        accent
        :loading="downloadingAll"
        :disabled="downloadingAll || chosenPending.length === 0"
        @click="downloadAll"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { errorWords } from '@/i18n/saidWords'
import { ref, computed, reactive } from 'vue'
import { hashMediaBytes } from '@/media/contentHash'
import { TFile, TFolder } from 'obsidian'
import { request as requestUrl } from '@/helpers/http'
import ObsidianModal from './obsidian/Modal.vue'
import Button from './obsidian/Button.vue'
import EntryRow from './obsidian/EntryRow.vue'
import FileThumb from './obsidian/FileThumb.vue'
import FoundList from './obsidian/FoundList.vue'
import GroupHeading from './obsidian/GroupHeading.vue'
import Input from './obsidian/Input.vue'
import ResultMark from './obsidian/ResultMark.vue'
import Setting from './obsidian/Setting.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { createImportedBinary } from '@/media/importImageFile'
import { linkCaption } from '@/helpers/galleryUtils'
import { tableRowAt } from '@/helpers/tableRows'
import { ensureAttachmentFolder } from '@/media/attachmentFolder'
import type { ScopeEntry } from '@/ai/ScopeResolver'

const emit = defineEmits<{ (e: 'close'): void }>()

const { app } = GlobalStore.getInstance()

// ── Scope ──

const scopeEntries = ref<ScopeEntry[]>([])
const fullVaultAccess = ref(true)
const mediaProps = ref(['cover', 'thumbnail', 'image', 'banner', 'poster'])

const splitList = (text: string) =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

/** The places typed into "Look in": a pattern where it has a star, else a folder or a note. */
const places = computed(() =>
  fullVaultAccess.value ? '' : scopeEntries.value.map((e) => e.path).join(', ')
)
const setPlaces = (text: string) => {
  const parts = splitList(text)
  fullVaultAccess.value = parts.length === 0
  scopeEntries.value = parts.map((path) => ({
    type: path.includes('*')
      ? ('pattern' as const)
      : app.vault.getAbstractFileByPath(path) instanceof TFile
        ? ('file' as const)
        : ('folder' as const),
    path,
  }))
}
const setProps = (text: string) => {
  mediaProps.value = [...new Set(splitList(text).map((p) => p.toLowerCase()))]
}

// ── State ──

interface MediaItem {
  url: string
  type: string
  matchFull: string
  filePath: string
  status: 'pending' | 'downloading' | 'done' | 'error'
  error?: string
  savedPath?: string
}

const items = ref<MediaItem[]>([])
const scanning = ref(false)
const scanned = ref(false)
const scannedFiles = ref(0)
const totalFiles = ref(0)
const downloadingAll = ref(false)

const doneCount = computed(() => items.value.filter((i) => i.status === 'done').length)
const fileCount = computed(() => new Set(items.value.map((i) => i.filePath)).size)
const downloadProgress = computed(() => `${doneCount.value}/${items.value.length}`)

// Every picture found is chosen at first; one taken out of the choice stays a link to the web.
const keyOf = (item: MediaItem) => `${item.filePath}\n${item.url}`
const chosen = reactive(new Set<string>())
const pendingItems = computed(() =>
  items.value.filter((i) => i.status === 'pending' || i.status === 'error')
)
const chosenPending = computed(() => pendingItems.value.filter((i) => chosen.has(keyOf(i))))
const toggle = (item: MediaItem) => {
  const key = keyOf(item)
  if (chosen.has(key)) chosen.delete(key)
  else chosen.add(key)
}
const chooseAll = (on: boolean) => {
  chosen.clear()
  if (on) for (const i of pendingItems.value) chosen.add(keyOf(i))
}
const summary = computed(() => {
  const n = items.value.length
  const parts = [
    t('screens.common.inNotes', {
      items: t('screens.saveMedia.pictures', { count: n }),
      count: fileCount.value,
    }),
  ]
  if (doneCount.value) parts.push(t('screens.saveMedia.saved', { count: doneCount.value }))
  return parts.join(' · ')
})
const noteName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '')
const fileOf = (url: string) => {
  try {
    const name = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    return name || url
  } catch {
    return url
  }
}
const hostOf = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}
const kindOf = (item: MediaItem): 'image' | 'video' | 'audio' | 'other' =>
  item.type === 'image' || item.type === 'video' || item.type === 'audio'
    ? item.type
    : item.type === 'property'
      ? 'image'
      : 'other'

const groupedItems = computed(() => {
  const map: Record<string, MediaItem[]> = {}
  for (const item of items.value) {
    if (!map[item.filePath]) map[item.filePath] = []
    map[item.filePath].push(item)
  }
  return map
})

// ── Scanning ──

const STATIC_PATTERNS: Array<{ regex: RegExp; type: string }> = [
  { regex: /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g, type: 'image' },
  { regex: /<img[^>]+src=["'](https?:\/\/[^"'\s]+)["'][^>]*>/gi, type: 'image' },
  { regex: /<(?:video|source)[^>]+src=["'](https?:\/\/[^"'\s]+)["'][^>]*>/gi, type: 'video' },
  { regex: /<audio[^>]+src=["'](https?:\/\/[^"'\s]+)["'][^>]*>/gi, type: 'audio' },
]

const getMediaPatterns = (): Array<{ regex: RegExp; type: string }> => {
  const patterns = [...STATIC_PATTERNS]
  for (const prop of mediaProps.value) {
    const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    patterns.push({
      regex: new RegExp(`^${escaped}:\\s*["']?(https?:\\/\\/[^\\s"']+)["']?`, 'gm'),
      type: 'property',
    })
  }
  return patterns
}

/** What the last scan looked for. The fields stay editable after it, the list it found does not. */
let scannedPatterns = getMediaPatterns()

const patternToRegex = (pat: string): RegExp => {
  const escaped = pat
    .replace(/[.+^${}()|[\]\\?]/g, '\\$&')
    .replace(/\*\*/g, '{{GLOBSTAR}}')
    .replace(/\*/g, '[^/]*')
    .replace(/{{GLOBSTAR}}/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

const resolveFolder = (folderPath: string, result: Set<string>) => {
  const folder = app.vault.getAbstractFileByPath(folderPath)
  if (!(folder instanceof TFolder)) return
  for (const child of folder.children) {
    if (child instanceof TFile && child.extension === 'md') {
      result.add(child.path)
    } else if (child instanceof TFolder) {
      resolveFolder(child.path, result)
    }
  }
}

const getFilesToScan = (): TFile[] => {
  if (fullVaultAccess.value) {
    return app.vault.getMarkdownFiles()
  }

  const paths = new Set<string>()
  for (const entry of scopeEntries.value) {
    switch (entry.type) {
      case 'file': {
        const f = app.vault.getAbstractFileByPath(entry.path)
        if (f instanceof TFile) paths.add(f.path)
        break
      }
      case 'folder':
        resolveFolder(entry.path, paths)
        break
      case 'pattern': {
        const re = patternToRegex(entry.path)
        for (const f of app.vault.getMarkdownFiles()) {
          if (re.test(f.path)) paths.add(f.path)
        }
        break
      }
    }
  }

  return [...paths]
    .map((p) => app.vault.getAbstractFileByPath(p))
    .filter((f): f is TFile => f instanceof TFile)
}

const scanFile = async (file: TFile, seen: Set<string>): Promise<MediaItem[]> => {
  const content = await app.vault.read(file)
  const found: MediaItem[] = []

  for (const { regex, type } of scannedPatterns) {
    regex.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = regex.exec(content)) !== null) {
      const url = match[1]
      const key = `${file.path}::${url}`
      if (seen.has(key)) continue
      seen.add(key)
      found.push({
        url,
        type,
        matchFull: match[0],
        filePath: file.path,
        status: 'pending',
      })
    }
  }

  return found
}

/** The notes themselves, by the path they were found under: a rename since is followed. */
const scannedNotes = new Map<string, TFile>()

const scan = async () => {
  scanning.value = true
  scanned.value = false
  items.value = []
  scannedFiles.value = 0
  scannedPatterns = getMediaPatterns()
  scannedNotes.clear()

  try {
    const files = getFilesToScan()
    totalFiles.value = files.length
    const seen = new Set<string>()

    for (const file of files) {
      const found = await scanFile(file, seen)
      if (found.length) {
        scannedNotes.set(file.path, file)
        items.value = [...items.value, ...found]
      }
      scannedFiles.value++
    }
  } finally {
    scanning.value = false
    scanned.value = true
    chooseAll(true)
  }
}

// ── Downloading ──

/** Build content hash index of existing attachment files */
const attachmentHashIndex = new Map<string, string[]>() // hash → candidate vault paths
const indexAttachment = (hash: string, path: string) => {
  const paths = attachmentHashIndex.get(hash) ?? []
  if (!paths.includes(path)) paths.push(path)
  attachmentHashIndex.set(hash, paths)
}

const equalAttachment = async (hash: string, data: ArrayBuffer): Promise<string | null> => {
  const wanted = new Uint8Array(data)
  for (const path of attachmentHashIndex.get(hash) ?? []) {
    const file = app.vault.getAbstractFileByPath(path)
    if (!(file instanceof TFile)) continue
    try {
      const candidate = new Uint8Array(await app.vault.readBinary(file))
      if (
        candidate.length === wanted.length &&
        candidate.every((byte, index) => byte === wanted[index])
      )
        return path
    } catch {
      // A missing or unreadable candidate cannot prove equality.
    }
  }
  return null
}
const hashIndexSizes = new Set<number>()

const buildHashIndex = async (size: number) => {
  if (hashIndexSizes.has(size)) return
  const folder = await ensureAttachmentFolder(app)
  const allFiles = app.vault.getFiles()
  for (const f of allFiles) {
    if (folder && !f.path.startsWith(folder + '/')) continue
    if (f.extension === 'md' || f.stat.size !== size) continue
    try {
      const buf = await app.vault.readBinary(f)
      const h = await hashMediaBytes(buf)
      indexAttachment(h, f.path)
    } catch {
      // skip unreadable files
    }
  }
  hashIndexSizes.add(size)
}

/** Generate a short hash from a string */
const hashStr = (s: string): string => {
  let h = 0
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0
  }
  return Math.abs(h).toString(36)
}

const urlToFilename = (url: string): string => {
  const hash = hashStr(url)
  try {
    const pathname = new URL(url).pathname
    const raw = pathname.split('/').pop() || ''
    const withoutExt = raw
      .split('?')[0]
      .split('#')[0]
      .replace(/\.[^.]+$/, '')
    const clean = withoutExt.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
    return clean ? `${clean}-${hash}` : hash
  } catch {
    return hash
  }
}

const ensureExtension = (name: string, contentType: string): string => {
  if (/\.\w{2,5}$/.test(name)) return name
  const extMap: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'image/heic': '.heic',
    'image/heif': '.heif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'audio/mpeg': '.mp3',
    'audio/ogg': '.ogg',
  }
  const ext = extMap[contentType] || ''
  return ext ? `${name}${ext}` : name
}

const getAvailablePath = (basePath: string): string => {
  let targetPath = basePath
  let counter = 1
  while (app.vault.getAbstractFileByPath(targetPath)) {
    const dot = basePath.lastIndexOf('.')
    const name = dot > 0 ? basePath.slice(0, dot) : basePath
    const ext = dot > 0 ? basePath.slice(dot) : ''
    targetPath = `${name} ${counter}${ext}`
    counter++
  }
  return targetPath
}

// URL → local path cache (persists within this modal session)
const downloadedUrls = new Map<string, string>()

const downloadItem = async (item: MediaItem) => {
  if (item.status === 'done' || item.status === 'downloading') return

  const idx = items.value.indexOf(item)
  if (idx === -1) return

  items.value[idx] = { ...item, status: 'downloading' }

  try {
    // 1. URL already downloaded this session?
    let localPath = downloadedUrls.get(item.url)

    if (!localPath) {
      // 2. Download the file
      const response = await requestUrl({ url: item.url, method: 'GET', throw: false })
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`HTTP ${response.status}`)
      }

      // Content equality requires equal length; do not read unrelated attachment bodies.
      await buildHashIndex(response.arrayBuffer.byteLength)
      const contentHash = await hashMediaBytes(response.arrayBuffer)

      // 3. Content already exists in attachments?
      const existingByHash = await equalAttachment(contentHash, response.arrayBuffer)
      if (existingByHash) {
        localPath = existingByHash
      } else {
        // 4. Save new file
        const contentType = response.headers['content-type'] || ''
        const folder = await ensureAttachmentFolder(app)
        const filename = urlToFilename(item.url)
        const finalName = ensureExtension(filename, contentType.split(';')[0].trim())
        const basePath = folder ? `${folder}/${finalName}` : finalName
        localPath = getAvailablePath(basePath)

        const saved = await createImportedBinary(
          app,
          localPath,
          new Blob([response.arrayBuffer], { type: contentType })
        )
        localPath = saved.path
        indexAttachment(contentHash, localPath)
      }

      downloadedUrls.set(item.url, localPath)
    }

    // Replace URL in the chosen files that reference it; one taken out of the choice keeps it
    const filesToUpdate = new Set([item.filePath])
    for (const i of items.value) {
      if (i.url === item.url && i.status !== 'done' && chosen.has(keyOf(i)))
        filesToUpdate.add(i.filePath)
    }
    for (const fp of filesToUpdate) {
      await replaceAllInNote(fp, item.url, localPath)
    }

    // Mark the items with the same URL in those files as done
    items.value = items.value.map((i) =>
      i.url === item.url && i.status !== 'done' && filesToUpdate.has(i.filePath)
        ? { ...i, status: 'done' as const, savedPath: localPath }
        : i
    )
  } catch (err: unknown) {
    items.value[idx] = {
      ...item,
      status: 'error',
      error: errorWords(err),
    }
  }
}

/** The saved picture's embed. In a table every bar is escaped, or it would split the cell. */
const savedEmbed = (text: string, offset: number, words: string, localPath: string): string => {
  const caption = linkCaption(words)
  if (!caption) return `![[${localPath}]]`
  const place = tableRowAt(text.split('\n'), text.slice(0, offset).split('\n').length - 1)
  if (place === 'unsure') return `![[${localPath}]]`
  if (place === 'none') return `![[${localPath}|${caption}]]`
  return `![[${localPath}\\|${caption.replace(/\\?\|/g, '\\|')}]]`
}

/** The same places the scan finds, and only those: the rest of the note keeps its addresses. */
const pointAtSaved = (content: string, url: string, localPath: string): string => {
  const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const source = new RegExp(`(src=["'])${escapedUrl}(?=["'])`, 'gi')
  return scannedPatterns.reduce(
    (text, { regex, type }) =>
      text.replace(regex, (whole: string, found: string, offset: number) => {
        if (found !== url) return whole
        if (whole.startsWith('![')) {
          return savedEmbed(text, offset, whole.slice(2, whole.indexOf('](')), localPath)
        }
        if (type === 'property') return whole.replace(url, () => localPath)
        return whole.replace(source, (_, lead: string) => lead + localPath)
      }),
    content
  )
}

const replaceAllInNote = async (filePath: string, url: string, localPath: string) => {
  const file = app.vault.getAbstractFileByPath(scannedNotes.get(filePath)?.path ?? filePath)
  if (!(file instanceof TFile)) return
  await app.vault.process(file, (content) => pointAtSaved(content, url, localPath))
}

const downloadAll = async () => {
  downloadingAll.value = true
  try {
    for (const item of [...chosenPending.value]) await downloadItem(item)
  } finally {
    downloadingAll.value = false
  }
}
</script>

<style lang="scss">
.abele-save-media {
  min-width: min(30em, 100%);
}

// A note's name over the pictures found in it, a step apart from the note before.
.abele-save-media .abele-save-media__note {
  margin-top: var(--size-4-3);
  margin-bottom: var(--size-2-2);

  // The first note under the list's summary line: apart from it, close to its own pictures.
  &:first-child {
    margin-top: var(--size-4-2);
  }
}

.abele-save-media .abele-save-media__check {
  margin: 0;

  &:disabled {
    visibility: hidden;
  }
}

.abele-save-media__item-url {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.abele-save-media__item_done .abele-entry-row__title,
.abele-save-media__item_done .abele-file-thumb {
  opacity: 0.5;
}

.abele-save-media__error {
  color: var(--text-error);
  font-size: var(--font-ui-smaller);
}
</style>
