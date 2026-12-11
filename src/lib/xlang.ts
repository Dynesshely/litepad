/**
 * 「转为 X 语言」：把中文的拼音声母统一换成指定字母，并还原成可读文本。
 *
 * 例子（X = D）：我吃饭了 → do di dan de → 朵低但的
 *
 * 规则：
 *  - 取每个汉字的带调拼音（pinyin-pro 会按上下文消歧多音字，如「了」读 le0）；
 *  - 声母换成目标字母，韵母保持不变（wo → do、chi → di、fan → dan）；
 *  - 声调必须保留：为目标音节挑代表汉字时按同一调号查找；
 *  - 目标音节若在普通话里不存在（如 do），先按拼写规则找发音最接近的合法音节
 *    （o → uo：do → duo），再找不到就退回拼音文本，绝不硬凑。
 *
 * 发音近似规则（按优先级）：
 *  1. 原样：do
 *  2. 单韵母 o 需要补 u：do → duo
 *  3. ü 系列按声母改写：dü → du、düe → duo、düan → duan、dün → dun
 *  4. 丢掉介音 i/u：diang → dang、duang → dang、due → de（兜底）
 *  5. in → ing：din → ding（din 不是合法音节）
 */
import { XLANG_TABLE } from './xlangTable'

export type XLangMode = 'pinyin' | 'text' | 'both'

export interface XLangOptions {
  /** A–Z，大小写均可 */
  letter: string
  mode: XLangMode
}

/** 声母，按长度降序匹配（zh/ch/sh 必须先于 z/c/s） */
const INITIALS = [
  'zh',
  'ch',
  'sh',
  'b',
  'p',
  'm',
  'f',
  'd',
  't',
  'n',
  'l',
  'g',
  'k',
  'h',
  'j',
  'q',
  'x',
  'r',
  'z',
  'c',
  's',
  'y',
  'w',
]

/** 这些声母拼单韵母 o 时要补 u（do → duo），b/p/m/f 本身合法（bo/po/mo/fo） */
const NEED_U_WITH_O = new Set(['d', 't', 'n', 'l', 'g', 'k', 'h', 'zh', 'ch', 'sh', 'r', 'z', 'c', 's'])

const HAN_RE = /\p{Script=Han}/u
const WORD_RE = /[\p{L}\p{N}]/u
const TONE_RE = /^([a-zü]+)([0-5])$/

export function isHan(ch: string): boolean {
  return HAN_RE.test(ch)
}

export function hasHan(text: string): boolean {
  return HAN_RE.test(text)
}

/** 拆分拼音：wo3 → { initial: 'w', final: 'o', tone: 3 } */
function parseSyllable(syllable: string): { initial: string; final: string; tone: number } | null {
  const m = TONE_RE.exec(syllable)
  if (!m) return null
  const base = m[1]
  const tone = Number(m[2])
  for (const initial of INITIALS) {
    if (base.startsWith(initial)) return { initial, final: base.slice(initial.length), tone }
  }
  return { initial: '', final: base, tone }
}

/** 为「新声母 + 韵母」给出候选拼写（越靠前越接近原音） */
function candidateBases(final: string, letter: string): string[] {
  const out: string[] = []
  const push = (base: string) => {
    if (base && !out.includes(base)) out.push(base)
  }

  // 1. 原样
  push(letter + final)

  // 2. o → uo：do 不存在，duo 存在
  if (final === 'o' && NEED_U_WITH_O.has(letter)) push(letter + 'uo')

  // 3. ü 系列：dü/düe/düan/dün → du/duo/duan/dun
  if (final.startsWith('ü')) {
    const rest = final.slice(1)
    if (rest === 'e') push(letter + 'uo')
    else push(letter + 'u' + rest)
  }
  // j/q/x/y 后面的 ue 实际是 üe（xue → due 不存在 → duo）
  if (final === 'ue') push(letter + 'uo')

  // 4. 丢介音：diang → dang、duang → dang、due → de
  if (/^[iu]/.test(final) && final.length > 1) {
    push(letter + final.slice(1))
  }

  // 5. din / den 不是合法音节 → ding / deng
  if (final === 'in') push(letter + 'ing')
  if (final === 'en') push(letter + 'eng')

  // 6. der 不是合法音节 → de / dei（如 儿 → de2「得」）
  if (final === 'er') {
    push(letter + 'e')
    push(letter + 'ei')
  }

  return out
}

/** 目标音节是否出现在反查表里（任意声调） */
function isKnownSyllable(base: string): boolean {
  for (let tone = 0; tone <= 5; tone++) if (XLANG_TABLE[base + tone]) return true
  return false
}

interface Resolved {
  /** 拼音版输出：字面替换结果（如 do） */
  raw: string
  /** 文字版输出：能念的汉字，找不到则为 null */
  char: string | null
  /** 实际查表用的音节（可能是 do → duo 这类近似音） */
  syllable: string
}

/**
 * 把「原拼音 + 目标字母」解析成可输出的一组值。
 * @param syllable 带调拼音，如 wo3
 */
export function resolveSyllable(syllable: string, letter: string): Resolved | null {
  const parsed = parseSyllable(syllable)
  if (!parsed) return null
  const { final, tone } = parsed
  const lower = letter.toLowerCase()
  const raw = lower + final
  const candidates = candidateBases(final, lower)

  // 同调优先
  for (const base of candidates) {
    const ch = XLANG_TABLE[base + tone]
    if (ch) return { raw, char: ch, syllable: base }
  }
  // 该调没有字，但音节本身合法：保留拼音（不跨调硬凑，避免声调错）
  for (const base of candidates) {
    if (isKnownSyllable(base)) return { raw, char: null, syllable: base }
  }
  return { raw, char: null, syllable: raw }
}

/** 单个汉字转成一段输出（按模式） */
function convertChar(syllable: string, letter: string, mode: XLangMode): string {
  const r = resolveSyllable(syllable, letter)
  if (!r) return ''
  if (mode === 'pinyin') return r.raw
  if (mode === 'text') return r.char ?? r.syllable
  // both：拼音 + 汉字；找不到汉字时只给字面拼音（不要给近似音节，避免误导）
  return r.char ? r.raw + r.char : r.raw
}

/**
 * 转换整段文本。非中文内容（标点、空白、字母、数字、emoji）原样保留。
 *
 * 分隔约定：拼音版与混合版在「相邻两个词」之间加空格，标点与空白则紧贴前文，
 * 因此 `我吃饭了，你吃了吗` → `do di dan de，di di de da`。
 */
export function convertWithPinyin(
  text: string,
  syllables: string[],
  options: XLangOptions,
): string {
  const { letter, mode } = options
  const chars = [...text]
  let out = ''
  /** 上一个输出片段的类型：汉字 / 非汉字词 / 标点空白（null） */
  let prev: 'han' | 'word' | null = null

  const appendHan = (piece: string) => {
    if (!piece) return
    const isSingleHan = piece.length === 1 && isHan(piece)
    // 拼音/混合版：词与词之间加空格；文字版：只有「不是单个汉字」的兜底拼写才需要空格，
    // 否则会出现 `地dedang` 这种汉字与罗马化粘连、读不出来的输出。
    const needSpace =
      out.length > 0 &&
      (mode === 'text' ? !isSingleHan || prev === 'word' : prev !== null)
    if (needSpace) out += ' '
    out += piece
    prev = isSingleHan ? 'han' : 'word'
  }

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    if (isHan(ch)) {
      appendHan(convertChar(syllables[i] ?? '', letter, mode))
      continue
    }
    if (WORD_RE.test(ch)) {
      // 连续的非中文「字母/数字」整体保留，避免逐字加空格
      let j = i
      while (j < chars.length && !isHan(chars[j]) && WORD_RE.test(chars[j])) j++
      const run = chars.slice(i, j).join('')
      if (mode === 'text') {
        // 文字版：这是原文里的内容，保持原样贴合，不额外加空格
        out += run
        prev = null
      } else {
        if (out && prev !== null) out += ' '
        out += run
        prev = 'word'
      }
      i = j - 1
      continue
    }
    // 标点 / 空白 / emoji：原样保留，并中断「词」的连续性（标点后不再补空格）
    out += ch
    prev = null
  }
  return out
}

/** 主入口：按上下文消歧拼音后转换 */
export async function convertToXLang(text: string, options: XLangOptions): Promise<string> {
  // 动态加载：pinyin-pro 体积较大且只在用到该命令时需要
  const { pinyin } = await import('pinyin-pro')
  // 注意不要加 nonZh: 'consecutive' —— 它会把连续的非中文合并成一个元素，
  // 破坏与字符的一一对应；默认配置下是逐字符对齐的（标点/字母也会有独立元素）。
  const syllables = pinyin(text, { toneType: 'num', type: 'array' }) as string[]
  return convertWithPinyin(text, syllables, options)
}
