import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUpRight, Crosshair, Layers, ShieldAlert, Zap } from 'lucide-react'
import { getL1Params, getL4State, getPing } from '../lib/api.js'
import { EASE, Empty, Led, Mono, PanelBar, SectionHead, Tag } from '../components/ui.jsx'

const RED_LINES = [
  '写操作（真建链 / 真存策略）必须勾选确认；「零写入预演」免勾、不扣任何账',
  '失败只呈报原文（exit + 末段输出），禁自动重试、禁换路救（铁规 1）',
  '素材段 / 生成预览 / 提交 = 人工段，本台永远不碰',
  '执行机 panel 须以 L1_PROBE_ALLOW=1 启动；Mac 只当代码真源、禁执行跑手',
]

function StatRow ({ k, value, tone = 'idle', hint = '' }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-hair/70 px-4 py-3 last:border-b-0">
      <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink3">{k}</span>
      <span className="flex items-center gap-2 font-mono text-[12px] tabular-nums text-ink2" title={hint}>
        <Led tone={tone} live={tone === 'ok'} />
        {value}
      </span>
    </div>
  )
}

function EntryCard ({ index, path, kicker, title, en, desc, facts, icon: Icon }) {
  return (
    <motion.a
      href={`#${path}`}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease: EASE, delay: 0.12 + index * 0.08 }}
      whileHover={{ y: -5 }}
      className="panel group relative block overflow-hidden p-7"
    >
      <span
        className="pointer-events-none absolute -right-3 -top-5 select-none font-display text-[110px] font-extrabold leading-none text-transparent transition-opacity duration-300 group-hover:opacity-100"
        style={{ WebkitTextStroke: '1px rgba(216,189,155,.18)', opacity: 0.6 }}
      >
        {String(index + 1).padStart(2, '0')}
      </span>
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-px opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: 'linear-gradient(90deg, transparent, rgba(240,162,78,.75), transparent)' }}
      />
      <div className="relative flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-hair bg-white/[0.04] text-amber">
          <Icon size={16} strokeWidth={1.8} />
        </span>
        <Mono>{kicker}</Mono>
        <ArrowUpRight
          size={16}
          className="ml-auto text-ink3 transition-all duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-amber"
        />
      </div>
      <h3 className="relative mt-5 font-display text-[24px] font-bold tracking-[0.02em] text-ink">{title}</h3>
      <div className="relative mt-1 font-mono text-[10px] tracking-[0.26em] text-ink3">{en}</div>
      <p className="relative mt-4 max-w-[560px] text-[12.5px] leading-[2] text-ink2">{desc}</p>
      <div className="relative mt-5 flex flex-wrap gap-2">
        {facts.map(f => (
          <span
            key={f}
            className="rounded-full border border-hair bg-white/[0.03] px-2.5 py-[3px] font-mono text-[10px] tracking-[0.08em] text-ink3 transition-colors group-hover:text-ink2"
          >
            {f}
          </span>
        ))}
      </div>
      <div className="relative mt-6 flex items-center gap-2 border-t border-hair pt-4 font-mono text-[11px] tracking-[0.14em] text-amber">
        ENTER
        <span className="inline-block transition-transform duration-300 group-hover:translate-x-1.5">→</span>
      </div>
    </motion.a>
  )
}

export default function Home () {
  const [ping, setPing] = useState(undefined) // undefined=未取 / null=离线 / {ok,port}
  const [accs, setAccs] = useState(undefined)
  const [platN, setPlatN] = useState(undefined)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    getPing()
      .then(({ j }) => setPing(j && j.ok ? j : null))
      .catch(() => setPing(null))
    getL4State('A')
      .then(({ j }) => setAccs(Array.isArray(j?.accs) && j.accs.length ? j.accs : null))
      .catch(() => setAccs(null))
    getL1Params()
      .then(({ j }) => setPlatN(j?.ok && j.params?.platforms ? Object.keys(j.params.platforms).length : null))
      .catch(() => setPlatN(null))
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const p = n => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`

  return (
    <div>
      <SectionHead
        index="00"
        en="WORKBENCH OVERVIEW"
        title="一阶段出参 → L4 出策略"
        desc="跑书工作台的两段式控制台：左段在六平台真建推广链接、直出四键参数（命名码 / 推广链接 / 启动页面 / 启动参数）；右段把启动两参与命名码装配成策略存进创量，逐本消费「商品 × 抖音号」组合。深色仪表界面，PC 端单屏作业，全部写操作双闸受控。"
        right={
          <div className="rounded-[11px] border border-hair bg-white/[0.03] px-4 py-2.5 text-right">
            <div className="font-mono text-[9.5px] uppercase tracking-[0.24em] text-ink3">Local Time</div>
            <div className="mt-1 font-mono text-[13px] tabular-nums tracking-[0.1em] text-ink2">{stamp}</div>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <EntryCard
          index={0}
          path="/l1"
          kicker="STAGE 01 · L1 OUTPUT"
          title="一阶段 · 参数出片"
          en="SIX PLATFORMS · ACCOUNT A/B · CHAIN STD/NB"
          desc="草稿填书名 → 备书入表 → 每行自选平台与链 → 逐本直发。九州 / 点众 / 七猫 / 知乎 / 番茄 / 边锋六平台，同名链 12h 内自动复用（零写入），成功行四键入仓、每格可复制、可单行送 L4。"
          facts={['六平台真建链', '账号 A · B', '常规 / NB 双链', '12h 同名复用']}
          icon={Zap}
        />
        <EntryCard
          index={1}
          path="/l4"
          kicker="STAGE 04 · STRATEGY"
          title="L4 · 出策略"
          en="COMBO [ PRODUCT × DOUYIN ] · CONCURRENCY 2"
          desc="书名 + 启动两参 + 命名码 → 命中模板精确存策略。每本自动消费一个「商品 × 抖音号」组合，分配即扣、成败都作废；零写入预演可先验模板与参数，组合余量实时读数。"
          facts={['组合分配即扣', '并发 × 2', '预演零写入', '12h 同名防重']}
          icon={Crosshair}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.3 }}
          className="panel ticks overflow-hidden"
        >
          <PanelBar kicker="SYSTEM" title="状态" />
          <StatRow
            k="Panel Endpoint"
            tone={ping ? 'ok' : 'fail'}
            value={ping === undefined ? 'probing…' : ping ? `127.0.0.1:${ping.port}` : 'offline'}
            hint="GET /api/ping"
          />
          <StatRow
            k="L4 Service Set"
            tone={accs ? 'amber' : 'fail'}
            value={accs === undefined ? 'loading…' : accs ? accs.join(' / ') : 'unavailable'}
            hint="本机 panel 服务的账号集（D=A / 机器1=B）"
          />
          <StatRow
            k="L1 Param Matrix"
            tone={platN ? 'ok' : 'idle'}
            value={platN === undefined ? 'loading…' : platN ? `${platN} platforms` : 'unavailable'}
            hint="GET /api/l1params → l1-params.json 真源"
          />
          <StatRow k="Build" tone="copper" value="react19 · vite8 · tailwind4" />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: EASE, delay: 0.38 }}
          className="panel ticks overflow-hidden"
        >
          <PanelBar kicker="DISCIPLINE" title="红线">
            <span className="ml-auto">
              <Tag tone="fail">IRON RULE</Tag>
            </span>
          </PanelBar>
          <ul className="divide-y divide-hair/70">
            {RED_LINES.map((r, i) => (
              <li key={i} className="flex items-start gap-3 px-4 py-3.5 text-[12.5px] leading-[1.9] text-ink2">
                <span className="mt-[3px] flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-fail/40 bg-fail/10 font-mono text-[10px] text-fail">
                  {i + 1}
                </span>
                {r}
              </li>
            ))}
          </ul>
        </motion.div>
      </div>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.5 }}
        className="mt-6"
      >
        <div className="panel flex flex-wrap items-center gap-x-8 gap-y-3 px-6 py-4">
          <span className="flex items-center gap-2.5">
            <Layers size={14} className="text-ink3" />
            <Mono>PIPELINE</Mono>
            <span className="font-mono text-[11.5px] text-ink2">
              L1 出参 <span className="text-amber">→</span> 送 L4 <span className="text-amber">→</span> 组合分配 <span className="text-amber">→</span> 创量存策略
            </span>
          </span>
          <span className="flex items-center gap-2.5">
            <ShieldAlert size={14} className="text-warn" />
            <span className="text-[11.5px] text-ink3">素材 / 预览 / 提交 = 人工段</span>
          </span>
          <span className="ml-auto flex items-center gap-2 font-mono text-[10.5px] tracking-[0.14em] text-ink3">
            <Led tone="amber" />
            BOOKRUN CONSOLE · RUNNER/PANEL/WEB
          </span>
        </div>
      </motion.div>

      {!ping && ping !== undefined && (
        <div className="mt-6">
          <Empty icon={Layers} title="panel offline" hint="本机 panel 服务未响应 /api/ping——页面仍可浏览，出参与出策略需 panel 在线。" />
        </div>
      )}
    </div>
  )
}
