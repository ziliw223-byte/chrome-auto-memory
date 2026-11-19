import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronRight, Copy } from 'lucide-react'

export const EASE = [0.16, 1, 0.3, 1]

/* ── 微刻字标签（仪表丝印） ── */
export function Mono ({ children, className = '' }) {
  return (
    <span className={`font-mono text-[10px] uppercase tracking-[0.24em] text-ink3 ${className}`}>
      {children}
    </span>
  )
}

/* ── LED 指示灯 ── */
const LED_COLORS = {
  idle: '#6d6355',
  amber: '#f0a24e',
  ok: '#a8c163',
  fail: '#f0705a',
  warn: '#e5a83f',
  copper: '#d98e63',
}
export function Led ({ tone = 'idle', live = false }) {
  const c = LED_COLORS[tone] || LED_COLORS.idle
  return (
    <span
      className={`inline-block h-[6px] w-[6px] shrink-0 rounded-full ${live ? 'led-live' : ''}`}
      style={{ background: c, boxShadow: `0 0 8px ${c}` }}
    />
  )
}

/* ── 页面头：丝印 kicker + 大标题 + 幽灵序号 ── */
export function SectionHead ({ index, en, title, desc, right }) {
  return (
    <header className="mb-6">
      <div className="flex items-start justify-between gap-8">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3">
            <Led tone="amber" />
            <Mono>{en}</Mono>
            <span className="h-px w-[92px]" style={{ background: 'linear-gradient(90deg, rgba(216,189,155,.4), transparent)' }} />
          </div>
          <h1 className="mt-3.5 font-display text-[32px] font-bold leading-[1.15] tracking-[-0.01em] text-ink">
            {title}
          </h1>
          {desc && (
            <p className="mt-3 max-w-[900px] text-[12.5px] leading-[1.95] tracking-[0.01em] text-ink2">{desc}</p>
          )}
        </div>
        <div className="hidden shrink-0 flex-col items-end gap-4 xl:flex">
          {right}
          <span
            className="pointer-events-none select-none font-display text-[86px] font-extrabold leading-[0.8] text-transparent"
            style={{ WebkitTextStroke: '1px rgba(216,189,155,0.22)' }}
          >
            {index}
          </span>
        </div>
      </div>
      <div className="rule mt-5" />
    </header>
  )
}

/* ── 药丸单选组（滑动指示器） ── */
export function PillGroup ({ label, name, value, onChange, options }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[62px] shrink-0 font-mono text-[10px] uppercase tracking-[0.2em] text-ink3">{label}</span>
      <div className="flex flex-wrap items-center gap-1 rounded-[11px] border border-hair bg-well/85 p-1">
        {options.map(o => {
          const active = o.v === value
          return (
            <button
              key={o.v}
              type="button"
              disabled={o.disabled}
              title={o.tip || ''}
              onClick={() => onChange(o.v)}
              className={`relative h-[27px] rounded-[8px] px-3 text-[12px] tracking-[0.03em] transition-colors ${
                active ? 'text-void' : 'text-ink2 hover:text-ink'
              } disabled:cursor-not-allowed disabled:opacity-35`}
            >
              {active && (
                <motion.span
                  layoutId={`pill-${name}`}
                  className="absolute inset-0 rounded-[8px]"
                  style={{
                    background: 'linear-gradient(180deg, #ffcd8c, #f0a24e 55%, #dd8f40)',
                    boxShadow: '0 5px 16px -8px rgba(240,162,78,.9), inset 0 1px 0 rgba(255,255,255,.55)',
                  }}
                  transition={{ type: 'spring', stiffness: 520, damping: 42 }}
                />
              )}
              <span className="relative z-10 whitespace-nowrap font-medium">{o.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

/* ── 实体拨动开关（写操作确认 / 预演） ── */
export function Switch ({ checked, onChange, label, disabled = false, hint = '' }) {
  return (
    <label
      title={hint}
      className={`group inline-flex cursor-pointer select-none items-center gap-2.5 ${disabled ? 'opacity-40' : ''}`}
    >
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[22px] w-[40px] shrink-0 rounded-full border transition-colors ${
          checked ? 'border-amber/70' : 'border-hair2'
        }`}
        style={{
          background: checked ? 'rgba(240,162,78,.22)' : '#0d0907',
          boxShadow: checked
            ? '0 0 16px -5px rgba(240,162,78,.85), inset 0 1px 3px rgba(0,0,0,.45)'
            : 'inset 0 1px 3px rgba(0,0,0,.65)',
        }}
      >
        <motion.span
          layout
          transition={{ type: 'spring', stiffness: 640, damping: 40 }}
          className={`absolute top-[3px] h-[14px] w-[14px] rounded-full ${checked ? 'left-[22px]' : 'left-[4px]'}`}
          style={{
            background: checked
              ? 'radial-gradient(circle at 32% 28%, #fff2e0, #f0a24e 70%)'
              : 'radial-gradient(circle at 32% 28%, #7d7466, #453e34 75%)',
            boxShadow: '0 1px 3px rgba(0,0,0,.7)',
          }}
        />
      </button>
      <span className={`text-[12px] tracking-[0.02em] ${checked ? 'text-ink' : 'text-ink2'} group-hover:text-ink`}>
        {label}
      </span>
    </label>
  )
}

/* ── 按钮 ── */
export function Btn ({ variant = 'ghost', size = 'md', icon: Icon, children, className = '', ...rest }) {
  return (
    <motion.button
      type="button"
      whileTap={rest.disabled ? undefined : { scale: 0.975 }}
      className={`btn ${variant === 'primary' ? 'btn-primary' : ''} ${variant === 'danger' ? 'btn-danger' : ''} ${
        size === 'mini' ? 'btn-mini' : ''
      } ${className}`}
      {...rest}
    >
      {Icon && <Icon size={size === 'mini' ? 11 : 13} strokeWidth={2.1} />}
      {children}
    </motion.button>
  )
}

/* ── 折叠使用说明 ── */
export function Guide ({ children, label = '使用说明' }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-4">
      <Btn size="mini" onClick={() => setOpen(!open)} className={open ? 'text-amber' : ''}>
        <motion.span
          animate={{ rotate: open ? 90 : 0 }}
          transition={{ duration: 0.2 }}
          className="inline-flex"
        >
          <ChevronRight size={11} />
        </motion.span>
        {label}
      </Btn>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="guide"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.32, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="mt-3 rounded-[11px] border border-hair bg-white/[0.02] px-5 py-4 text-[12px] leading-[2.05] tracking-[0.01em] text-ink2">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/* ── 消息行（控制台回执，逐条换入） ── */
export function MsgLine ({ text, tone = 'idle' }) {
  if (!text) return <div className="min-h-[26px] py-1.5" />
  const toneCls = tone === 'fail' ? 'text-fail' : tone === 'ok' ? 'text-ok' : 'text-ink2'
  const ledTone = tone === 'fail' ? 'fail' : tone === 'ok' ? 'ok' : 'amber'
  return (
    <div className="min-h-[26px] py-1.5">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={text}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          className={`flex items-start gap-2.5 font-mono text-[11.5px] leading-[1.85] tracking-[0.01em] ${toneCls}`}
        >
          <span className="mt-[8px]">
            <Led tone={ledTone} live={tone === 'amber'} />
          </span>
          <span className="min-w-0 break-words">{text}</span>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

/* ── 计数徽标（换数滚动） ── */
export function CountPill ({ n, title = '' }) {
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1.5 rounded-full border border-hair bg-white/[0.03] px-2.5 py-[3px] font-mono text-[11px] tabular-nums text-ink2"
    >
      <span className="text-ink3">×</span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={String(n)}
          initial={{ opacity: 0, y: -5 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 5 }}
          transition={{ duration: 0.14 }}
          className="inline-block min-w-[1ch] text-right"
        >
          {n}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/* ── 执行进度条 ── */
export function Progress ({ done, total }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return (
    <div className="flex items-center gap-3">
      <div className="h-[3px] w-[150px] overflow-hidden rounded-full bg-white/[0.07]">
        <motion.div
          className="h-full rounded-full"
          style={{ background: 'linear-gradient(90deg, #f0a24e, #d98e63)' }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.4, ease: EASE }}
        />
      </div>
      <span className="font-mono text-[10.5px] tabular-nums text-ink3">
        {done}/{total}
      </span>
    </div>
  )
}

/* ── 可复制单元格（short=表格内只显前 5 位，复制/悬停仍全量；display=自定义展示文案） ── */
export function Copyable ({ value, short = false, display = null, tone = 'ink' }) {
  const [hit, setHit] = useState(false)
  useEffect(() => {
    if (!hit) return
    const t = setTimeout(() => setHit(false), 1200)
    return () => clearTimeout(t)
  }, [hit])
  if (value == null || value === '') return <span className="text-ink3">—</span>
  const s = String(value)
  const disp = display != null ? String(display) : short && s.length > 5 ? s.slice(0, 5) + '…' : s
  const copy = async e => {
    e.stopPropagation()
    let ok = false
    try {
      await navigator.clipboard.writeText(s)
      ok = true
    } catch {
      const ta = document.createElement('textarea')
      ta.value = s
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        ok = document.execCommand('copy')
      } catch {
        /* 忽略 */
      }
      document.body.removeChild(ta)
    }
    if (ok) setHit(true)
  }
  return (
    <span className="inline-flex max-w-full items-center gap-1.5">
      <span
        title={s}
        className={`min-w-0 font-mono text-[11.5px] leading-[1.55] ${
          short ? 'whitespace-nowrap text-amber' : `break-all ${tone === 'dim' ? 'text-ink3' : 'text-ink/90'}`
        }`}
      >
        {disp}
      </span>
      <button
        type="button"
        title="复制全量"
        onClick={copy}
        className={`icon-btn shrink-0 ${hit ? '!text-ok' : ''}`}
        style={hit ? { borderColor: 'rgba(98,214,162,.5)' } : undefined}
      >
        {hit ? <Check size={11} /> : <Copy size={11} />}
      </button>
    </span>
  )
}

/* ── 状态标签 ── */
export function Tag ({ tone = 'idle', children }) {
  const map = {
    ok: 'border-ok/45 text-ok',
    fail: 'border-fail/45 text-fail',
    warn: 'border-warn/45 text-warn',
    amber: 'border-amber/45 text-amber',
    copper: 'border-copper/45 text-copper',
    idle: 'border-hair2 text-ink3',
  }
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-[1px] font-mono text-[10px] tracking-[0.06em] ${
        map[tone] || map.idle
      }`}
    >
      {children}
    </span>
  )
}

/* ── 空态 ── */
export function Empty ({ icon: Icon, title, hint }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3.5 px-6 py-16 text-center">
      {Icon && (
        <div
          className="flex h-12 w-12 items-center justify-center rounded-[13px] border border-dashed border-hair2 text-ink3"
          style={{ boxShadow: 'inset 0 1px 0 rgba(255,255,255,.04)' }}
        >
          <Icon size={18} strokeWidth={1.5} />
        </div>
      )}
      <div className="font-mono text-[10.5px] uppercase tracking-[0.3em] text-ink3">{title}</div>
      {hint && <div className="max-w-[440px] text-[12px] leading-[1.95] text-ink3">{hint}</div>}
    </div>
  )
}

/* ── 面板头部条 ── */
export function PanelBar ({ kicker, title, children, running = false }) {
  return (
    <div className="relative overflow-hidden border-b border-hair px-4 py-3" style={{ background: 'rgba(255,255,255,.018)' }}>
      {running && (
        <motion.div
          className="absolute inset-x-0 top-0 h-px"
          style={{ background: 'linear-gradient(90deg, transparent, #f0a24e, #d98e63, transparent)' }}
          animate={{ x: ['-100%', '100%'] }}
          transition={{ repeat: Infinity, duration: 1.7, ease: 'linear' }}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Mono>{kicker}</Mono>
        <span className="text-[13px] font-medium tracking-[0.3em] text-ink2">{title}</span>
        {children}
      </div>
    </div>
  )
}
