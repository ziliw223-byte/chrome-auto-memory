import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Nav from './components/Nav.jsx'
import Home from './pages/Home.jsx'
import L1 from './pages/L1.jsx'
import L4 from './pages/L4.jsx'
import { EASE, Mono } from './components/ui.jsx'

const parseRoute = () => {
  const h = (location.hash || '').replace(/^#/, '')
  return h.startsWith('/') ? h : '/'
}

export default function App () {
  const [route, setRoute] = useState(parseRoute)

  useEffect(() => {
    const onHash = () => {
      setRoute(parseRoute())
      window.scrollTo({ top: 0, behavior: 'auto' })
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const Page = route === '/l1' ? L1 : route === '/l4' ? L4 : Home

  return (
    <div className="relative min-h-screen">
      <div className="atmo" />
      <div className="gridlines" />
      <Nav route={route} />

      <main className="relative z-10 mx-auto max-w-[1700px] px-8 pb-16 pt-10">
        <AnimatePresence mode="wait">
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.32, ease: EASE }}
          >
            <Page />
          </motion.div>
        </AnimatePresence>

        <footer className="mt-12 flex flex-wrap items-center gap-x-7 gap-y-2 border-t border-hair pt-6">
          <Mono>跑书工作台 · BOOKRUN CONSOLE</Mono>
          <span className="text-[11px] tracking-[0.04em] text-ink3">
            写操作双闸 · 失败禁自动重试 · 素材 / 预览 / 提交 = 人工段
          </span>
          <span className="ml-auto font-mono text-[10px] tracking-[0.18em] text-ink3">
            RUNNER/PANEL/WEB · REACT19 · VITE8 · TAILWIND4
          </span>
        </footer>
      </main>

      <div className="grain" />
    </div>
  )
}
