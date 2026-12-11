<script setup lang="ts">
/**
 * 命令弹框：input 模式用于收集参数（如「多行转单行」的连接符），
 * info 模式用于展示只读命令结果（如文本统计），
 * xlang 模式用于「转为 X 语言」（输入 A–Z 字母 + 选择输出格式）。Enter 确定、Esc 取消。
 */
import { nextTick, onMounted, ref, watch } from 'vue'
import { cancelPrompt, closeDialog, setXLangMode, st, submitPrompt, submitXLang } from '../store'
import { t } from '../lib/i18n'

const X_LANG_MODES = [
  { id: 'pinyin' as const, labelKey: 'xlang.mode.pinyin' },
  { id: 'text' as const, labelKey: 'xlang.mode.text' },
  { id: 'both' as const, labelKey: 'xlang.mode.both' },
]
/** ←/→ 的切换顺序 */
const X_LANG_ORDER = X_LANG_MODES.map((m) => m.id)

const inputEl = ref<HTMLInputElement | null>(null)

/**
 * 聚焦输入框。
 *
 * 注意 PromptDialog 是常驻组件（内部用 v-if 控制显隐），`onMounted` 只在应用启动时
 * 执行一次，弹框打开时不会再触发 —— 必须监听 open/mode 的变化。
 */
async function focusInput(): Promise<void> {
  await nextTick()
  if (!st.dialog.open) return
  if (st.dialog.mode === 'input' || st.dialog.mode === 'xlang') {
    inputEl.value?.focus()
    inputEl.value?.select()
  }
}

onMounted(() => void focusInput())
watch(
  () => [st.dialog.open, st.dialog.mode] as const,
  () => void focusInput(),
)

/**
 * 「转为 X 语言」弹框的键盘行为：
 *  - ← / → 切换输出格式（首尾环绕）；
 *  - 直接按 A–Z 覆盖当前字母（maxlength=1 时浏览器会拦掉追加，必须显式替换）；
 *  - Esc 关闭（焦点在输入框或格式按钮上都生效）。
 */
function onXlangKeydown(e: KeyboardEvent): void {
  if (st.dialog.mode !== 'xlang') return
  if (e.key === 'Escape') {
    e.preventDefault()
    cancelPrompt()
    return
  }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    const idx = X_LANG_ORDER.indexOf(st.dialog.xlangMode)
    const delta = e.key === 'ArrowRight' ? 1 : -1
    st.dialog.xlangMode = X_LANG_ORDER[(idx + delta + X_LANG_ORDER.length) % X_LANG_ORDER.length]
    st.dialog.xlangError = ''
    return
  }
  // 只有焦点在字母输入框时，字母键才做「覆盖」处理
  if (
    e.target === inputEl.value &&
    /^[a-zA-Z]$/.test(e.key) &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey
  ) {
    e.preventDefault()
    st.dialog.letter = e.key.toUpperCase()
    st.dialog.xlangError = ''
    inputEl.value?.select()
  }
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    if (st.dialog.mode === 'input') submitPrompt()
    else if (st.dialog.mode === 'xlang') submitXLang()
    else closeDialog()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelPrompt()
  }
}
</script>

<template>
  <Transition name="fade">
    <div
      v-if="st.dialog.open"
      data-testid="dialog"
      class="fixed inset-0 z-[75] grid place-items-center bg-black/40 p-4 backdrop-blur-[1px]"
      @click.self="cancelPrompt()"
    >
      <Transition name="pop" appear>
        <div
          class="w-[26rem] max-w-full overflow-hidden rounded-xl border border-black/10 bg-[var(--surface)] shadow-2xl dark:border-white/10"
          @keydown="onXlangKeydown"
        >
          <div
            class="border-b border-zinc-200 px-4 py-2.5 text-sm font-semibold text-zinc-800 dark:border-zinc-700 dark:text-zinc-100"
          >
            {{ st.dialog.title }}
          </div>

          <div class="px-4 py-3">
            <template v-if="st.dialog.mode === 'input'">
              <label class="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                {{ st.dialog.label }}
              </label>
              <input
                ref="inputEl"
                v-model="st.dialog.value"
                data-testid="dialog-input"
                :placeholder="st.dialog.placeholder"
                class="w-full rounded-md border border-zinc-300 bg-[var(--surface-2)] px-2 py-1.5 font-mono text-sm text-zinc-800 outline-none focus:border-indigo-400 dark:border-zinc-700 dark:text-zinc-100"
                @keydown="onKeydown"
              />
            </template>

            <template v-else-if="st.dialog.mode === 'xlang'">
              <label class="mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                {{ t('xlang.letterLabel') }}
              </label>
              <input
                ref="inputEl"
                v-model="st.dialog.letter"
                data-testid="xlang-letter"
                maxlength="1"
                :placeholder="t('xlang.letterPlaceholder')"
                class="w-24 rounded-md border border-zinc-300 bg-[var(--surface-2)] px-2 py-1.5 text-center font-mono text-lg uppercase text-zinc-800 outline-none focus:border-indigo-400 dark:border-zinc-700 dark:text-zinc-100"
                @keydown="onKeydown"
              />

              <div class="mt-3 mb-1 block text-[11px] text-zinc-500 dark:text-zinc-400">
                {{ t('xlang.formatLabel') }}
              </div>
              <div class="flex gap-1.5" data-testid="xlang-modes">
                <button
                  v-for="m in X_LANG_MODES"
                  :key="m.id"
                  :data-testid="'xlang-mode-' + m.id"
                  class="btn"
                  :class="st.dialog.xlangMode === m.id ? 'border-indigo-400 text-indigo-600 dark:text-indigo-300' : ''"
                  :aria-pressed="st.dialog.xlangMode === m.id"
                  @click="setXLangMode(m.id)"
                >
                  {{ t(m.labelKey) }}
                </button>
              </div>

              <p class="mt-2 text-[11px] leading-4 text-zinc-400 dark:text-zinc-500">
                {{ t('xlang.hint') }}
              </p>
              <p
                v-if="st.dialog.xlangError"
                data-testid="xlang-error"
                class="mt-1 text-[11px] font-medium text-red-600 dark:text-red-400"
              >
                {{ st.dialog.xlangError }}
              </p>
            </template>

            <dl v-else class="space-y-1 text-xs">
              <div
                v-for="row in st.dialog.rows"
                :key="row.label"
                class="flex items-baseline justify-between gap-4 border-b border-dashed border-zinc-200 pb-1 last:border-0 last:pb-0 dark:border-zinc-700"
              >
                <dt class="text-zinc-500 dark:text-zinc-400">{{ row.label }}</dt>
                <dd class="font-mono text-zinc-800 dark:text-zinc-100">{{ row.value }}</dd>
              </div>
            </dl>
          </div>

          <div class="flex justify-end gap-2 border-t border-zinc-200 px-4 py-2.5 dark:border-zinc-700">
            <template v-if="st.dialog.mode === 'input' || st.dialog.mode === 'xlang'">
              <button data-testid="dialog-cancel" class="btn" @click="cancelPrompt()">
                {{ t('dialog.cancel') }}
              </button>
              <button
                data-testid="dialog-ok"
                class="btn border-indigo-400 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300"
                @click="st.dialog.mode === 'xlang' ? submitXLang() : submitPrompt()"
              >
                {{ t('dialog.ok') }}
              </button>
            </template>
            <button v-else data-testid="dialog-close" class="btn" @click="closeDialog()">
              {{ t('dialog.close') }}
            </button>
          </div>
        </div>
      </Transition>
    </div>
  </Transition>
</template>
