#!/usr/bin/env node
/**
 * 生成「拼音 + 声调 → 代表汉字」反查表（src/lib/xlangTable.ts）。
 *
 * 数据来源与授权：
 *  - 汉字读音（含多音字、首选读音顺序）：pinyin-pro（MIT），读取其 dict1 + dict2..5；
 *  - 字频序号：Jun Da《Modern Chinese Character Frequency List》，经 hanziDB.csv（MIT）转存，
 *    已精简为 scripts/data/hanzi-frequency.tsv（汉字<TAB>序号）。
 *
 * 选字策略（见 docs/IMPLEMENTATION.md）：
 *  1. 优先「首选读音」：pinyin-pro 的读音列表里第一个即最常用读音；
 *  2. 同为可用读音时，取词频更高（序号更小）的字，保证输出尽量常见、可读；
 *  3. 词表（dict2–5）里出现的上下文读音（如 子 zi、个 ge 这类只在词中轻读的）也算有效读音；
 *  4. 词频表里没有的字，用 GB2312 常用字分级兜底。
 *
 * 用法：npm run gen:xlang
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const OUT = path.join(ROOT, 'src/lib/xlangTable.ts')
const FREQ = path.join(HERE, 'data/hanzi-frequency.tsv')

const require = createRequire(import.meta.url)
/** 定位 pinyin-pro 的内部词典（package exports 未开放子路径，按安装位置解析） */
function pinyinDataDir() {
  const main = require.resolve('pinyin-pro') // .../pinyin-pro/dist/index.js
  return path.join(path.dirname(main), 'esm/data')
}
const DATA = pinyinDataDir()
const load = async (name) => (await import(pathToFileURL(path.join(DATA, name)).href)).default
const DICT1 = await load('dict1.mjs')
const DICT2 = await load('dict2.mjs')
const DICT3 = await load('dict3.mjs')
const DICT4 = await load('dict4.mjs')
const DICT5 = await load('dict5.mjs')

const TONE_MARKS = { '\u0304': 1, '\u0301': 2, '\u030C': 3, '\u0300': 4 }
const HAN = /\p{Script=Han}/u

/** 带调拼音 → { base, tone }，base 保留 ü */
function splitTone(marked) {
  let tone = 0
  let base = ''
  for (const ch of marked.normalize('NFD')) {
    if (TONE_MARKS[ch] !== undefined) tone = TONE_MARKS[ch]
    else base += ch
  }
  return { base: base.normalize('NFC'), tone }
}

/* ---------- 词频 ---------- */
const freq = new Map()
for (const line of fs.readFileSync(FREQ, 'utf8').split('\n')) {
  if (!line || line.startsWith('#')) continue
  const [ch, rank] = line.split('\t')
  const n = Number(rank)
  if (ch && Number.isFinite(n) && !freq.has(ch)) freq.set(ch, n)
}

/* ---------- GB2312 兜底分级（1 级最常用） ---------- */
const gb = new Map()
const decoder = new TextDecoder('gb2312')
for (let hi = 0xb0; hi <= 0xf7; hi++) {
  for (let lo = 0xa1; lo <= 0xfe; lo++) {
    const ch = decoder.decode(Buffer.from([hi, lo]))
    if (ch && ch !== '\uFFFD' && HAN.test(ch)) gb.set(ch, hi <= 0xd7 ? 1 : 2)
  }
}

/* ---------- 候选读音 ---------- */
/** key = `${base}${tone}` → Map<汉字, { primary, context }> */
const candidates = new Map()
const addCandidate = (ch, marked, { primary, context }) => {
  const { base, tone } = splitTone(marked)
  const key = base + tone
  let bucket = candidates.get(key)
  if (!bucket) candidates.set(key, (bucket = new Map()))
  const prev = bucket.get(ch)
  if (!prev) bucket.set(ch, { primary, context })
  else bucket.set(ch, { primary: prev.primary || primary, context: prev.context || context })
}

// 1) 字级读音：第一个读音视为首选
for (let code = 0x3400; code <= 0x9fff; code++) {
  const ch = String.fromCodePoint(code)
  const py = DICT1.get(ch)
  if (!py || !HAN.test(ch)) continue
  py.split(/\s+/).forEach((syl, idx) => addCandidate(ch, syl, { primary: idx === 0, context: false }))
}
if (DICT1.StringDICT) {
  for (const [ch, py] of DICT1.StringDICT) {
    if (!HAN.test(ch)) continue
    py.split(/\s+/).forEach((syl, idx) => addCandidate(ch, syl, { primary: idx === 0, context: false }))
  }
}

// 2) 词级轻声：补充字级词典没有的轻声读音（子 zi、个 ge、头 tou…）
//
// 只收「无调号」的轻声，且要求至少 2 个词佐证：词表里存在个例把非轻声写成无调号
// （例如「红澄澄」的 澄 记作 deng，实际读 dēng），单次出现不足以采信。
const contextCounts = new Map() // `${char}\u0000${syl}` → 出现过的不同词（Set）
const TONE_MARK_RE = /[\u0300\u0301\u0304\u030C]/
for (const dict of [DICT2, DICT3, DICT4, DICT5]) {
  for (const [word, py] of Object.entries(dict)) {
    const chars = [...word]
    if (!chars.every((c) => HAN.test(c))) continue
    const syllables = String(py).trim().split(/\s+/)
    if (syllables.length !== chars.length) continue // 儿化/多音节字等对不齐就跳过
    chars.forEach((ch, i) => {
      const syl = syllables[i]
      if (TONE_MARK_RE.test(syl.normalize('NFD'))) return // 有调号的读音字级词典已有
      const k = ch + '\u0000' + syl
      let words = contextCounts.get(k)
      if (!words) contextCounts.set(k, (words = new Set()))
      words.add(word) // 同一个词里重复出现的字（如「红澄澄」）只算一次佐证
    })
  }
}
for (const [k, words] of contextCounts) {
  if (words.size < 2) continue
  const [ch, syl] = k.split('\u0000')
  addCandidate(ch, syl, { primary: false, context: true })
}

/* ---------- 打分选字 ---------- */
const NON_PRIMARY_PENALTY = 5000
// 词表上下文读音只用来「补上字级词典缺失的轻声」（子 zi、个 ge），
// 不能靠高频字压过它自己的首选读音（否则「的士」的 dī 会把 di1 抢走）。
const CONTEXT_PENALTY = 500
const table = new Map()
for (const [key, bucket] of candidates) {
  let best = null
  for (const [ch, meta] of bucket) {
    const rank = freq.get(ch)
    const missing = rank === undefined ? 20000 + (gb.get(ch) === 1 ? 0 : gb.get(ch) === 2 ? 3000 : 6000) : 0
    const score =
      (rank ?? 0) +
      missing +
      (meta.primary ? 0 : NON_PRIMARY_PENALTY) +
      (meta.context && !meta.primary ? CONTEXT_PENALTY : 0)
    if (!best || score < best.score) best = { ch, score, rank: rank ?? null }
  }
  if (best) table.set(key, best)
}

/* ---------- 输出 ---------- */
const keys = [...table.keys()].sort()
const lines = [
  '/**',
  ' * 自动生成，请勿手改：npm run gen:xlang',
  ' *',
  ' * 「拼音 + 声调 → 代表汉字」反查表，供「转为 X 语言」使用。',
  ' * 数据来源：pinyin-pro（MIT）的汉语词典 + Jun Da 字频表（经 hanziDB.csv，MIT）。',
  ' * 键格式：无声调拼音 + 声调数字（0 = 轻声），例如 `de0` / `dan4` / `nü3`。',
  ' */',
  'export const XLANG_TABLE: Readonly<Record<string, string>> = {',
  ...keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(table.get(k).ch)},`),
  '}',
  '',
]
fs.writeFileSync(OUT, lines.join('\n'))
console.log(`已写出 ${OUT}（${keys.length} 条）`)
