export const MODEL_HOST = 'raw.githubusercontent.com'
const MODEL_ROOT = `https://${MODEL_HOST}/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/`

export interface SpeechFile {
  name: string
  size: number
  hash: string
}

export const SPEECH_PACKS: readonly (SpeechFile & { languages: readonly string[] })[] = [
  {
    name: 'am.tzf.gz',
    size: 36730123,
    hash: '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827',
    languages: ['am'],
  },
  {
    name: 'ar.tzf.gz',
    size: 31288207,
    hash: '5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4',
    languages: [
      'ar',
      'ar-EG',
      'ar-Levantine',
      'ar-Gulf',
      'ar-IQ',
      'ar-MA',
      'ar-DZ',
      'ar-TN',
      'ar-LY',
      'ar-SD',
      'ar-YE',
      'ar-MR',
    ],
  },
  {
    name: 'be.tzf.gz',
    size: 36771925,
    hash: '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744',
    languages: ['be'],
  },
  {
    name: 'bg-sr-hr-bs-sl-mk.tzf.gz',
    size: 36792926,
    hash: '633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9',
    languages: ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk'],
  },
  {
    name: 'bn.tzf.gz',
    size: 35834382,
    hash: 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791',
    languages: ['bn'],
  },
  {
    name: 'el.tzf.gz',
    size: 35845004,
    hash: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361',
    languages: ['el'],
  },
  {
    name: 'en-es-it-pt.tzf.gz',
    size: 32201841,
    hash: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20',
    languages: ['es', 'it', 'pt'],
  },
  {
    name: 'en-fa.tzf.gz',
    size: 30111631,
    hash: '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411',
    languages: ['en', 'fa'],
  },
  {
    name: 'en-km.tzf.gz',
    size: 30127841,
    hash: '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590',
    languages: ['km'],
  },
  {
    name: 'en-ru-uk.tzf.gz',
    size: 33400935,
    hash: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53',
    languages: ['en', 'ru', 'uk'],
  },
  {
    name: 'fa.tzf.gz',
    size: 35815700,
    hash: 'aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514',
    languages: ['fa'],
  },
  {
    name: 'fr-de.tzf.gz',
    size: 32274593,
    hash: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226',
    languages: ['fr', 'de'],
  },
  {
    name: 'gu-bn-pa-si-or-as.tzf.gz',
    size: 38290793,
    hash: '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d',
    languages: ['gu', 'bn', 'pa', 'si', 'or', 'as'],
  },
  {
    name: 'he.tzf.gz',
    size: 37799563,
    hash: 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365',
    languages: ['he'],
  },
  {
    name: 'hi-mr-ur.tzf.gz',
    size: 31845599,
    hash: '5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840',
    languages: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'],
  },
  {
    name: 'hu-fi-et.tzf.gz',
    size: 37774766,
    hash: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353',
    languages: ['hu', 'fi', 'et'],
  },
  {
    name: 'id-ms.tzf.gz',
    size: 31307751,
    hash: '6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756',
    languages: ['id', 'ms'],
  },
  {
    name: 'ja.tzf.gz',
    size: 38764152,
    hash: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7',
    languages: ['ja', 'ja-Hira', 'ja-Kana'],
  },
  {
    name: 'ka-hy.tzf.gz',
    size: 36813389,
    hash: '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b',
    languages: ['ka', 'hy'],
  },
  {
    name: 'kk-ky.tzf.gz',
    size: 37766871,
    hash: '8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06',
    languages: ['kk', 'ky'],
  },
  {
    name: 'ko.tzf.gz',
    size: 37771646,
    hash: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0',
    languages: ['ko'],
  },
  {
    name: 'ku.tzf.gz',
    size: 36787172,
    hash: '9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a',
    languages: ['ku-Kurmanji', 'ku-Sorani'],
  },
  {
    name: 'lt-lv.tzf.gz',
    size: 36807639,
    hash: '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991',
    languages: ['lt', 'lv'],
  },
  {
    name: 'mn.tzf.gz',
    size: 36715471,
    hash: '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295',
    languages: ['mn'],
  },
  {
    name: 'my.tzf.gz',
    size: 35838550,
    hash: 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce',
    languages: ['my'],
  },
  {
    name: 'nl-sv-no-da-is-af.tzf.gz',
    size: 38278216,
    hash: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234',
    languages: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'],
  },
  {
    name: 'pl-cs-sk.tzf.gz',
    size: 31813790,
    hash: '571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849',
    languages: ['pl', 'cs', 'sk'],
  },
  {
    name: 'ro-sq.tzf.gz',
    size: 36809390,
    hash: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91',
    languages: ['ro', 'sq'],
  },
  {
    name: 'ta-te-kn-ml.tzf.gz',
    size: 38749394,
    hash: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853',
    languages: ['ta', 'te', 'kn', 'ml'],
  },
  {
    name: 'tg.tzf.gz',
    size: 36742404,
    hash: '33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785',
    languages: ['tg'],
  },
  {
    name: 'th-lo.tzf.gz',
    size: 36804890,
    hash: 'eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c',
    languages: ['th', 'lo'],
  },
  {
    name: 'tk.tzf.gz',
    size: 36778359,
    hash: '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967',
    languages: ['tk'],
  },
  {
    name: 'tr-az.tzf.gz',
    size: 31313514,
    hash: '84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67',
    languages: ['tr', 'az'],
  },
  {
    name: 'tt-ba.tzf.gz',
    size: 37754690,
    hash: 'ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c',
    languages: ['tt', 'ba'],
  },
  {
    name: 'uz.tzf.gz',
    size: 34192850,
    hash: '525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6',
    languages: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'],
  },
  {
    name: 'vi.tzf.gz',
    size: 36794081,
    hash: '3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb',
    languages: ['vi'],
  },
  {
    name: 'yue.tzf.gz',
    size: 39728127,
    hash: '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e',
    languages: ['yue'],
  },
  {
    name: 'zh.tzf.gz',
    size: 37248441,
    hash: '5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea',
    languages: ['zh-Hans', 'zh-Hant'],
  },
]

const packsByLanguage = new Map(
  SPEECH_PACKS.flatMap((pack) => pack.languages.map((code) => [code, pack] as const))
)
export const LOCAL_LANGUAGES = [...packsByLanguage.keys()].sort()

const languageAliases: Readonly<Record<string, string>> = {
  zh: 'zh-Hans',
  uz: 'uz-Latn',
  nb: 'no-Bokmål',
  no: 'no-Bokmål',
  nn: 'no-Nynorsk',
  kmr: 'ku-Kurmanji',
  ckb: 'ku-Sorani',
  ku: 'ku-Kurmanji',
}

const normalizeLanguage = (value: string) =>
  value.trim().toLowerCase().replaceAll('_', '-').replaceAll(/[’ʻʼ]/g, "'")

export function localLanguageLabel(code: string): string {
  if (code === 'ku-Kurmanji') return 'Kurmancî'
  if (code === 'ku-Sorani') return 'سۆرانی'
  return displayLanguage(code.replaceAll('_', '-'), code.replaceAll('_', '-')) ?? code
}

function displayLanguage(code: string, locale: string) {
  try {
    return new Intl.DisplayNames(locale, { type: 'language', fallback: 'none' }).of(code)
  } catch {
    return undefined
  }
}

const names = new Map<string, string>()
function languageByName(normalized: string) {
  if (!names.size) {
    for (const code of LOCAL_LANGUAGES) {
      const tag = code.replaceAll('_', '-')
      const base = tag.split('-')[0]
      const plain = languageAliases[base] ?? base
      for (const label of [displayLanguage(base, 'en'), displayLanguage(base, base)]) {
        if (label) names.set(normalizeLanguage(label), plain)
      }
      for (const label of [displayLanguage(tag, 'en'), localLanguageLabel(code)]) {
        if (!label || label === code) continue
        const key = normalizeLanguage(label)
        if (!names.has(key)) names.set(key, code)
      }
    }
    for (const [code, selected] of Object.entries(languageAliases)) {
      for (const locale of ['en', code]) {
        const label = displayLanguage(code, locale)
        if (label) names.set(normalizeLanguage(label), selected)
      }
    }
    names.set("o'zbek", 'uz-Latn')
    names.set('kurdî', 'ku-Kurmanji')
    names.set('srpski', 'sr_latn')
  }
  return names.get(normalized)
}

export function localSpeechLanguage(selected?: string, locale?: string): string {
  for (const candidate of [selected, locale]) {
    const normalized = normalizeLanguage(candidate ?? '')
    if (!normalized) continue
    const explicit = LOCAL_LANGUAGES.find((code) => normalizeLanguage(code) === normalized)
    if (explicit) return explicit
    const scripted = LOCAL_LANGUAGES.find(
      (code) =>
        normalizeLanguage(code).includes('-') &&
        normalized.startsWith(normalizeLanguage(code) + '-')
    )
    if (scripted) return scripted
    if (/^zh-(tw|hk|mo)(-|$)/.test(normalized)) return 'zh-Hant'
    const named = languageByName(normalized)
    if (named) return named
    const base = normalized.split('-')[0]
    if (packsByLanguage.has(base)) return base
    if (languageAliases[base]) return languageAliases[base]
  }
  return 'en'
}

const SHARED_FILES: readonly SpeechFile[] = [
  {
    name: 'silero_vad.onnx.gz',
    size: 1936861,
    hash: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13',
  },
  {
    name: 'tinypar.tpar.gz',
    size: 714848,
    hash: 'e8b35212b43fd673de7fd86ced813fe44a2b126132a52b1c394d227e04917f4c',
  },
]

export function speechFiles(language: string): readonly SpeechFile[] {
  const pack = packsByLanguage.get(language)
  if (!pack) throw new Error('Unsupported local speech language')
  return [pack, ...SHARED_FILES]
}

// Preserve the cache key for the original English, Russian and Ukrainian pack.
export const SPEECH_FILES = speechFiles('en')
export const speechModelId = (language: string) =>
  speechFiles(language)
    .map((file) => file.hash)
    .join(':')

export class DamagedSpeechDownload extends Error {}

export async function downloadSpeechFile(
  file: SpeechFile,
  signal: AbortSignal,
  onBytes: (bytes: number) => void,
  request: typeof fetch
): Promise<ArrayBuffer> {
  if (!/^[0-9a-f]{64}$/.test(file.hash)) throw new Error('Missing model checksum')
  signal.throwIfAborted()
  const response = await request(MODEL_ROOT + file.name, {
    signal,
    redirect: 'error',
    credentials: 'omit',
  })
  if (!response.ok || !response.body)
    throw new Error(`Model download failed (HTTP ${response.status})`)
  const bytes = new Uint8Array(file.size)
  const reader = response.body.getReader()
  let offset = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      if (value.length > bytes.length - offset)
        throw new DamagedSpeechDownload('Unexpected model size')
      bytes.set(value, offset)
      offset += value.length
      onBytes(value.length)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  await verifySpeechFile(file, bytes.buffer, offset)
  signal.throwIfAborted()
  return bytes.buffer
}

export async function verifySpeechFile(
  file: SpeechFile,
  bytes: ArrayBuffer,
  size = bytes.byteLength
) {
  if (size !== file.size || bytes.byteLength !== file.size)
    throw new DamagedSpeechDownload('Unexpected model size')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (hash !== file.hash) throw new DamagedSpeechDownload('Model SHA-256 mismatch')
}
