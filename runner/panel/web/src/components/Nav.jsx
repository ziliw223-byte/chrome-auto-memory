import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Crosshair, LayoutGrid, Zap } from 'lucide-react'
import { getPing } from '../lib/api.js'
import { EASE, Led, Mono } from './ui.jsx'

const ITEMS = [
  { path: '/', label: '总览', en: 'HOME', icon: LayoutGrid },
  { path: '/l1', label: '一阶段出参', en: 'STAGE 01', icon: Zap },
  { path: '/l4', label: 'L4 出策略', en: 'STAGE 04', icon: Crosshair },
]

/* 仪表准星标志（自绘 SVG） */
function Reticle () {
  return (
    <svg width="23" height="23" viewBox="0 0 24 24" fill="none" className="transition-transform duration-500 group-hover:rotate-90">
      <circle cx="12" cy="12" r="9.2" stroke="rgba(240,162,78,.85)" strokeWidth="1.2" />
      <circle cx="12" cy="12" r="3.6" stroke="rgba(240,162,78,.45)" strokeWidth="1" />
      <path d="M12 1.6v4.2M12 18.2v4.2M1.6 12h4.2M18.2 12h4.2" stroke="rgba(240,162,78,.7)" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.3" fill="#f0a24e" />
    </svg>
  )
}

function Clock () {
  const [t, setT] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setT(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  const p = n => String(n).padStart(2, '0')
  return (
    <span className="font-mono text-[11px] tabular-nums tracking-[0.14em] text-ink3">
      {p(t.getHours())}:{p(t.getMinutes())}:{p(t.getSeconds())}
    </span>
  )
}

export default function Nav ({ route }) {
  const [port, setPort] = useState(null)
  useEffect(() => {
    let alive = true
    const ping = () =>
      getPing()
        .then(({ j }) => alive && setPort(j && j.ok ? j.port : null))
        .catch(() => alive && setPort(null))
    ping()
    const id = setInterval(ping, 30000)
    return () => {
      alive = false
      clearInterval(id)
    }
  }, [])

  return (
    <header
      className="sticky top-0 z-40 border-b border-hair"
      style={{ background: 'rgba(5,7,10,.8)', backdropFilter: 'blur(20px) saturate(150%)', WebkitBackdropFilter: 'blur(20px) saturate(150%)' }}
    >
      <div
        className="absolute inset-x-0 top-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 4%, rgba(240,162,78,.5) 32%, rgba(217,142,99,.38) 62%, transparent 96%)' }}
      />
      <div className="mx-auto flex h-16 max-w-[1700px] items-center gap-5 px-8">
        <a href="#/" className="group flex items-center gap-3">
          <Reticle />
          <span className="font-display text-[15px] font-semibold tracking-[0.3em] text-ink">跑书工作台</span>
          <span className="hidden font-mono text-[9.5px] tracking-[0.32em] text-ink3 lg:inline">BOOKRUN CONSOLE</span>
        </a>

        <nav className="ml-4 flex items-center gap-1">
          {ITEMS.map(it => {
            const active = route === it.path
            return (
              <a key={it.path} href={`#${it.path}`} className="relative rounded-[10px] px-3.5 py-2">
                {active && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 rounded-[10px] border border-hair"
                    style={{ background: 'rgba(255,255,255,.05)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.07)' }}
                    transition={{ type: 'spring', stiffness: 480, damping: 40 }}
                  />
                )}
                <span className={`relative z-10 flex items-center gap-2 ${active ? 'text-ink' : 'text-ink3 hover:text-ink2'}`}>
                  <it.icon size={13} strokeWidth={active ? 2.2 : 1.8} />
                  <span className="text-[12.5px] tracking-[0.05em]">{it.label}</span>
                  <span className="hidden font-mono text-[9px] tracking-[0.2em] text-ink3 xl:inline">{it.en}</span>
                </span>
              </a>
            )
          })}
        </nav>

        <div className="ml-auto flex items-center gap-5">
          <span className="hidden items-center gap-2 rounded-full border border-hair bg-white/[0.03] px-3 py-1.5 md:inline-flex">
            <Led tone={port ? 'ok' : 'fail'} live={!!port} />
            <span className="font-mono text-[10.5px] tracking-[0.1em] text-ink2">
              {port ? `panel :${port}` : 'panel offline'}
            </span>
          </span>
          <Clock />
          <Mono className="hidden xl:inline">V2.0 · REBUILT</Mono>
        </div>
      </div>
    </header>
  )
}
