import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Crosshair, RefreshCw, Trash2, X, Zap } from 'lucide-react'
import {
  Btn,
  Copyable,
  CountPill,
  Empty,
  Guide,
  Led,
  MsgLine,
  Mono,
  PanelBar,
  PillGroup,
  Progress,
  SectionHead,
  Switch,
  Tag,
} from '../components/ui.jsx'
import { CHAIN_L1, CHAIN_L4, PLAT_KEYS, PLAT_NAMES, fmtSec } from '../lib/constants.js'
import { getL4State, postL4 } from '../lib/api.js'
import { pullInboxRaw } from '../lib/inbox.js'

const parseLine = s => String(s ?? '').trim().replace(/^《|》$/g, '')
const CONC = 2 // 与 panel 的 L4_MAX 同值（2026-11-06 作者令：并发 2）
const ABORT_ERRORS = ['ensure-port-failed', 'script-missing', 'run-disabled', 'confirm-required', 'combo-exit4']
const STORE_COLS = ['书名', '平台 · 链', '模板', '组合（商品 × 抖音号）', '策略名', '策略id', '结果', '操作']

export default function L4 () {
  const [plat, setPlat] = useState('jz')
  const [acc, setAcc] = useState('A')
  const [chain, setChain] = useState('std')
  const [confirmOn, setConfirmOn] = useState(false)
  const [dry, setDry] = useState(false)
  const [draft, setDraft] = useState('')
  const [qrows, setQrows] = useState([])
  const [store, setStore] = useState([])
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState('')
  const [msgTone, setMsgTone] = useState('idle')
  const [accs, setAccs] = useState(['A'])
  const [combo, setCombo] = useState(null)
  const [comboErr, setComboErr] = useState('')
  const [prog, setProg] = useState({ done: 0, total: 0 })
  const [det, setDet] = useState(() => new Set())
  const ridRef = useRef(0)
  const rowIdRef = useRef(0)

  const say = (t, tone = 'idle') => {
    setMsg(t)
    setMsgTone(tone)
  }

  /* ── 组合余量只读条（按账号；回执 accs 校准本机可选账号集） ── */
  async function loadState (a) {
    try {
      const { status, j } = await getL4State(a)
      const served = Array.isArray(j?.accs) && j.accs.length ? j.accs : null
      if (served) setAccs(served)
      if (status === 400) {
        setCombo(null)
        setComboErr('余量读取失败：' + (j?.error || j?.note || 'account-not-served'))
        return served
      }
      if (!j || !j.ok) {
        setCombo(null)
        setComboErr('余量读取失败：' + (j?.error || j?.note || '连接失败'))
        return served
      }
      setComboErr('')
      setCombo(j)
      return served
    } catch (e) {
      setCombo(null)
      setComboErr('余量读取失败：' + String(e))
      return null
    }
  }

  /* ── 启动：先拿服务账号集（B 机缺省 ['A']，不先取会把 B 行全丢）→ 收件箱 ── */
  async function boot () {
    let served = await loadState(acc)
    if (served && !served.includes(acc)) {
      const first = served[0]
      setAcc(first)
      served = await loadState(first)
    }
    const inbox = pullInboxRaw()
    if (inbox) {
      const keyOf = r => [r.book, r.plat, r.chain, r.nc].join('|')
      const seen = new Set()
      const add = []
      let skippedAcc = 0
      for (const r of inbox) {
        const book = String(r?.book || '').trim()
        if (!book) continue
        const rAcc = r.acc === 'B' ? 'B' : 'A'
        if (!(served || ['A']).includes(rAcc)) {
          skippedAcc++
          continue
        }
        const row = {
          book,
          page: String(r.page || ''),
          params: String(r.params || ''),
          nc: String(r.nc || ''),
          plat: r.plat || 'jz',
          chain: r.chain || 'std',
        }
        const k = keyOf(row)
        if (seen.has(k)) continue
        seen.add(k)
        add.push({ id: ++rowIdRef.current, ...row })
      }
      if (add.length) setQrows(q => [...q, ...add])
      if (add.length || skippedAcc) {
        say(
          `已从一阶段出参接收 ${add.length} 行入待发表格（账号 ${(served || ['A']).join('/')}）` +
            (skippedAcc ? ` · 忽略跨机行 ${skippedAcc} 行` : '') +
            ' · 核对无误后点「生成策略」',
          'ok',
        )
      }
    }
  }
  useEffect(() => {
    boot()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const hasBooks = qrows.some(r => String(r.book || '').trim())
  const goDisabled = running || !hasBooks || (dry ? false : !confirmOn)

  /* ── 草稿 → 备书 ── */
  const draftItems = draft
    .split('\n')
    .map((ln, i) => ({ i, b: parseLine(ln) }))
    .filter(x => x.b)

  function stage () {
    const push = []
    const keep = []
    let bad = 0
    for (const ln of draft.split('\n')) {
      const b = parseLine(ln)
      if (!b) continue
      if (b.length > 100) {
        keep.push(ln)
        bad++
        continue
      }
      push.push(b)
    }
    if (!push.length) {
      say(bad ? `草稿无有效书名 · ${bad} 行超 100 字留在草稿` : '草稿为空', 'fail')
      return
    }
    setQrows(q => [...q, ...push.map(b => ({ id: ++rowIdRef.current, book: b, page: '', params: '', nc: '', plat, chain }))])
    setDraft(keep.join('\n'))
    say(`已备书 ${push.length} 本入待发表格` + (bad ? ` · ${bad} 行超100字留在草稿` : ''), 'ok')
  }

  function dropDraftLine (i) {
    const raw = draft.split('\n')
    raw.splice(i, 1)
    setDraft(raw.join('\n'))
  }

  const upd = (id, f, v) => setQrows(q => q.map(r => (r.id === id ? { ...r, [f]: v } : r)))
  const delRow = id => setQrows(q => q.filter(r => r.id !== id))
  const removeStore = rid => {
    setStore(s => s.filter(r => r.rid !== rid))
    setDet(d => {
      const n = new Set(d)
      n.delete(rid)
      return n
    })
  }
  const toggleDet = rid =>
    setDet(d => {
      const n = new Set(d)
      n.has(rid) ? n.delete(rid) : n.add(rid)
      return n
    })

  /* ── 生成策略：分片并行 POST /api/l4（并发 CONC=2；判止只停继续派发，在途行照收入表） ── */
  async function run () {
    const rows = qrows.map(r => ({ ...r }))
    const attempted = rows.filter(r => String(r.book || '').trim()).length
    if (!attempted) {
      say('待发表格无有效书名', 'fail')
      return
    }
    const runBooks = new Set(rows.filter(r => String(r.book || '').trim()).map(r => String(r.book).trim()))
    setStore(s => s.filter(rec => !runBooks.has(rec.book))) // 重跑防重复：同名旧行先清
    setRunning(true)
    setProg({ done: 0, total: attempted })
    setDet(new Set())
    const isDry = dry
    const confirmReal = confirmOn
    let okN = 0,
      failN = 0,
      execN = 0,
      processed = 0,
      abort = null

    const runOne = async r => {
      const book = String(r.book || '').trim()
      if (!book) return
      processed++
      setProg({ done: processed, total: attempted })
      const P = r.plat || plat
      const C = r.chain || chain
      execN++
      say(
        `执行 ${execN}/${attempted} · ${PLAT_NAMES[P]} · ${CHAIN_L4[C]} · 《${book}》${isDry ? '（预演）' : ''}（并行 ${CONC} 本 · 单本最长 10 分钟）`,
      )
      let status = 0
      let j = null
      try {
        const resp = await postL4({
          row: {
            book,
            page: String(r.page || '').trim(),
            params: String(r.params || '').trim(),
            platform: P,
            chain: C,
            nc: String(r.nc || '').trim(),
          },
          acc,
          confirmReal,
          dry: isDry,
        })
        status = resp.status
        j = resp.j
      } catch (err) {
        failN++
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, platform: P, chain: C, status: 'fail', note: '请求失败：' + String(err) },
        ])
        abort = 'panel 连接失败，整批止'
        return
      }
      if (status === 400) {
        failN++
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, platform: P, chain: C, status: 'fail', exitCode: status, note: `参数被拒 ${j?.error || ''}：${j?.note || ''}` },
        ])
        return
      }
      if (!j || (j.ok === false && !j.combo)) {
        failN++
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            platform: P,
            chain: C,
            status: 'fail',
            exitCode: status !== 200 ? status : undefined,
            errTag: j?.error || '',
            note: j?.note || (j?.error ? `被拒：${j.error}` : ''),
          },
        ])
        if (j && ABORT_ERRORS.includes(j.error)) abort = j.note || j.error
        return
      }
      if (j.ok) {
        okN++
        r._ok = true
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            platform: P,
            chain: C,
            status: 'ok',
            dry: !!j.dry,
            template: j.template,
            combo: j.combo,
            strategyName: j.strategyName,
            strategyId: j.strategyId,
            exitCode: j.exitCode,
            ms: j.ms,
            note: j.note,
            logTail: j.logTail,
          },
        ])
        if (j.exitCode === 7) say(`《${book}》已存但回查未过（exit 7）——禁重试，平台手查确认`, 'fail')
      } else {
        failN++
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            platform: P,
            chain: C,
            status: 'fail',
            template: j.template,
            combo: j.combo,
            exitCode: j.exitCode,
            timeout: j.timeout,
            ms: j.ms,
            note: j.note || j.error,
            stderrTail: j.stderrTail,
          },
        ])
        if (j.error === 'run-disabled' || j.error === 'confirm-required') abort = j.note
      }
      if (j?.ledger) loadState(acc) // 组合账动过 → 刷余量条
    }

    let cursor = 0 // 判止后不再派新行（在途行跑完照记）
    await Promise.all(
      Array.from({ length: Math.min(CONC, rows.length) }, async () => {
        for (;;) {
          const i = cursor++
          if (i >= rows.length || abort) return
          await runOne(rows[i])
        }
      }),
    )

    setQrows(rows.filter(r => !String(r.book || '').trim() || r._ok !== true))
    setRunning(false)
    let tail = `完成 · 成功 ${okN}/${attempted}` + (failN ? ` · 失败 ${failN}` : '')
    const tone = failN || abort ? 'fail' : 'ok'
    if (abort) tail = `${abort}（${tail}）`
    else if (failN) tail += ' · 失败行原文已呈报，禁自动重试'
    say(tail, tone)
    loadState(acc)
  }

  /* ── 仓库行渲染 ── */
  function renderRec (rec) {
    const meta = `${PLAT_NAMES[rec.platform] || rec.platform} · ${CHAIN_L4[rec.chain] || rec.chain}`
    const del = (
      <button className="icon-btn danger" title="清空本行" onClick={() => removeStore(rec.rid)}>
        <X size={11} />
      </button>
    )
    const tplCell = <span title={rec.template || ''} className="break-all font-mono text-[11.5px] text-ink/90">{rec.template || '—'}</span>
    const c = rec.combo || null
    const comboCell = c ? (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <Copyable
          value={`${c.p},${c.d} | ${c.productId} | ${c.douyin}`}
          display={`格(${c.p},${c.d}) · ${c.productName} × ${c.douyin}`}
        />
        {rec.dry && <Tag tone="warn">预演未扣</Tag>}
      </span>
    ) : (
      <span className="text-ink3">未分配</span>
    )

    if (rec.status === 'fail') {
      const open = det.has(rec.rid)
      return [
        <motion.tr key={`f${rec.rid}`} className="st-fail" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <td className="whitespace-nowrap">《{rec.book}》</td>
          <td className="whitespace-nowrap text-ink2">{meta}</td>
          <td>{tplCell}</td>
          <td>{comboCell}</td>
          <td className="break-all font-mono text-[11.5px] text-ink2">{rec.strategyName || '—'}</td>
          <td className="font-mono text-[11.5px] text-ink2">{rec.strategyId || '—'}</td>
          <td>
            <span className="font-semibold text-fail">失败{rec.exitCode != null ? ` exit ${rec.exitCode}` : ''}</span>{' '}
            {rec.errTag ? <Tag tone="fail">{rec.errTag}</Tag> : null}{' '}
            {rec.timeout && <Tag tone="fail">超时被杀</Tag>}{' '}
            {rec.ms ? <Tag>{fmtSec(rec.ms)}</Tag> : null}{' '}
            {rec.stderrTail && (
              <button className="icon-btn ml-1.5" onClick={() => toggleDet(rec.rid)}>
                {open ? '收起' : '详情'}
              </button>
            )}
            {rec.note ? <div className="mt-1 max-w-[240px] text-[11px] leading-[1.7] text-ink3">{rec.note}</div> : null}
          </td>
          <td>{del}</td>
        </motion.tr>,
        open && (
          <tr key={`fd${rec.rid}`} className="st-det">
            <td colSpan={8}>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink3">stderr tail · 失败本 · 禁自动重试</div>
              <pre className="det-pre">{rec.stderrTail}</pre>
            </td>
          </tr>
        ),
      ].filter(Boolean)
    }

    const logOpen = det.has(rec.rid)
    return [
      <motion.tr key={`o${rec.rid}`} className="st-ok" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.24 }}>
        <td className="whitespace-nowrap">《{rec.book}》</td>
        <td>
          <span className="whitespace-nowrap text-ink2">{meta}</span>
          {rec.ms ? <div className="font-mono text-[10px] text-ink3">{fmtSec(rec.ms)}</div> : null}
        </td>
        <td>{tplCell}</td>
        <td>{comboCell}</td>
        <td>{rec.strategyName ? <Copyable value={rec.strategyName} /> : <span className="text-ink3">—</span>}</td>
        <td>
          {rec.strategyId ? (
            <Copyable value={rec.strategyId} />
          ) : (
            <span className="font-mono text-[11px] text-ink3">{rec.dry ? '—' : '回查中/未见'}</span>
          )}
        </td>
        <td>
          <span className="font-semibold text-ok">{rec.exitCode === 7 ? '已存·回查未过' : rec.dry ? '预演通过' : '成功'}</span>{' '}
          {rec.exitCode ? <Tag>exit {rec.exitCode}</Tag> : null}{' '}
          {rec.logTail && (
            <button className="icon-btn ml-1.5" onClick={() => toggleDet(rec.rid)}>
              {logOpen ? '收起' : '详情'}
            </button>
          )}
          {rec.note ? <div className="mt-1 text-[11px] text-ink3">{rec.note}</div> : null}
        </td>
        <td>{del}</td>
      </motion.tr>,
      logOpen && rec.logTail && (
        <tr key={`od${rec.rid}`} className="st-det">
          <td colSpan={8}>
            <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink3">runner log tail · 模板 / 商品 / 抖音号 / 启动两参落位</div>
            <pre className="det-pre">{rec.logTail}</pre>
          </td>
        </tr>
      ),
    ].filter(Boolean)
  }

  const pct = combo?.容量 ? Math.min(100, Math.round((combo.已分配 / combo.容量) * 100)) : 0

  return (
    <div>
      <SectionHead
        index="04"
        en="STAGE 04 · STRATEGY OUTPUT"
        title="L4 · 出策略"
        desc="草稿填书名 → 备书入表 → 每行贴 启动页面 / 启动参数 / 命名码（都取自一阶段出参，或由一阶段「送L4」自动带入）→ 选平台与链 → 生成策略（分片并行真存，单批并发 2）。每本自动消费一个「商品 × 抖音号」组合：用过的、存失败的都不再用；命中模板 常规<平台>（智擎；B 侧 常规-<平台>）或 NB<平台>（旧版），模板内已含小程序。账号按机服务（电脑D=A、机器1=B，跨机被拒），六平台。"
        right={
          <div className="flex items-center gap-2 rounded-full border border-hair bg-white/[0.03] px-3.5 py-1.5">
            <Led tone={running ? 'amber' : 'ok'} live={running} />
            <span className="font-mono text-[11px] tracking-[0.06em] text-ink2">
              L4 · 账号{acc} · {PLAT_NAMES[plat]} · {CHAIN_L4[chain]}
            </span>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[700px_minmax(0,1fr)]">
        {/* 左 · 工作台 */}
        <section className="panel ticks min-h-[520px] self-start p-5">
          <div className="flex items-center gap-3">
            <Mono>WORKBENCH</Mono>
            <span className="h-px flex-1" style={{ background: 'linear-gradient(90deg, rgba(216,189,155,.3), transparent)' }} />
            <span className="font-mono text-[10px] tracking-[0.14em] text-ink3">WRITE GATE · DUAL</span>
          </div>

          <textarea
            className="well mt-4 min-h-[88px] w-full resize-y px-4 py-3 font-mono text-[12.5px] leading-[1.95]"
            placeholder={'草稿：《书名》一行一本（书名可带可不带书名号）\n填完点下方「备书」推入待发表格\n启动页面 / 启动参数 / 命名码 请到「一阶段出参」页取，或直接「送L4」带入'}
            value={draft}
            disabled={running}
            onChange={e => setDraft(e.target.value)}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Btn variant="primary" icon={Zap} onClick={stage} disabled={running}>
              备书
            </Btn>
            <span className="text-[11.5px] tracking-[0.02em] text-ink3">一行一本 · 推入下方表格 · 已推行自动清出草稿</span>
          </div>
          <div className="mt-3 flex min-h-[4px] flex-wrap gap-1.5">
            {draftItems.map(x => (
              <span
                key={x.i}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-dashed border-hair2 bg-white/[0.03] py-[3px] pl-2.5 pr-1 text-[11.5px] text-ink2"
              >
                《{x.b}》
                <button className="icon-btn !h-[17px] !min-w-[17px] !border-0 !bg-transparent" title="从草稿删除本行" onClick={() => dropDraftLine(x.i)}>
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>

          <div className="mt-5 space-y-3 border-t border-hair pt-4">
            <PillGroup
              label="账号"
              name="l4-acc"
              value={acc}
              onChange={v => {
                setAcc(v)
                loadState(v)
              }}
              options={[
                { v: 'A', label: 'A · 汪自立', disabled: !accs.includes('A'), tip: accs.includes('A') ? '' : `本机 panel 不服务账号 A（L4_ACCS=${accs.join(',')}）` },
                { v: 'B', label: 'B · 向子龙', disabled: !accs.includes('B'), tip: accs.includes('B') ? '' : `本机 panel 不服务账号 B（L4_ACCS=${accs.join(',')}）` },
              ]}
            />
            <PillGroup
              label="平台默认"
              name="l4-plat"
              value={plat}
              onChange={setPlat}
              options={PLAT_KEYS.map(k => ({ v: k, label: PLAT_NAMES[k] }))}
            />
            <PillGroup
              label="链默认"
              name="l4-chain"
              value={chain}
              onChange={setChain}
              options={[
                { v: 'std', label: '常规 · 智擎' },
                { v: 'nb', label: 'NB · 旧版' },
              ]}
            />
            <div className="flex items-center gap-4 pl-0 sm:pl-[74px]">
              <Switch
                checked={dry}
                label="零写入预演"
                disabled={running}
                hint="不扣组合、不存策略（常规 CL_NO_SAVE / 旧版 CL_DRY），只装配载荷打日志"
                onChange={v => {
                  setDry(v)
                  if (v) setConfirmOn(false)
                  say(
                    v
                      ? '预演档：不扣组合、不存策略（常规 CL_NO_SAVE / 旧版 CL_DRY），无需勾确认'
                      : '',
                    v ? 'idle' : 'idle',
                  )
                }}
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-4">
            <Switch checked={confirmOn} onChange={setConfirmOn} label="我确认真存策略（写操作）" disabled={running || dry} />
            <Btn variant="primary" icon={Crosshair} onClick={run} disabled={goDisabled}>
              {running ? '执行中…' : '生成策略'}
            </Btn>
          </div>

          <div className="mt-5 flex items-center gap-3 border-t border-hair pt-4">
            <Mono>QUEUE</Mono>
            <span className="text-[12.5px] tracking-[0.24em] text-ink2">待发表格</span>
            <CountPill n={qrows.filter(r => String(r.book || '').trim()).length} />
            <span className="ml-auto text-[11px] text-ink3">每格可改 · 每行可删</span>
          </div>
          <div className="mt-2.5 overflow-x-auto rounded-[11px] border border-hair" style={{ background: 'rgba(255,255,255,.014)' }}>
            <table className="tbl min-w-[820px]">
              <thead>
                <tr>
                  <th className="w-[34px] text-center">#</th>
                  <th>书名</th>
                  <th>启动页面</th>
                  <th>启动参数</th>
                  <th>平台</th>
                  <th>命名码</th>
                  <th>链</th>
                  <th className="w-[46px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {qrows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-9 text-center font-mono text-[11px] tracking-[0.18em] text-ink3">
                      尚无待发书 · 上方草稿填书名后点「备书」
                    </td>
                  </tr>
                ) : (
                  <AnimatePresence initial={false}>
                    {qrows.map((r, i) => (
                      <motion.tr key={r.id} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.2 }}>
                        <td className="text-center font-mono text-[11px] tabular-nums text-ink3">{i + 1}</td>
                        <td>
                          <input className="q-in" style={{ minWidth: 110 }} value={r.book} disabled={running} placeholder="书名" onChange={e => upd(r.id, 'book', e.target.value)} />
                        </td>
                        <td>
                          <input className="q-in" style={{ minWidth: 110 }} value={r.page} disabled={running} placeholder="pages/…" onChange={e => upd(r.id, 'page', e.target.value)} />
                        </td>
                        <td>
                          <input className="q-in wide" value={r.params} disabled={running} placeholder="? 后整段" onChange={e => upd(r.id, 'params', e.target.value)} />
                        </td>
                        <td>
                          <select className="sel" value={r.plat} disabled={running} onChange={e => upd(r.id, 'plat', e.target.value)}>
                            <option value="">{`跟随默认·${PLAT_NAMES[plat]}`}</option>
                            {PLAT_KEYS.map(k => (
                              <option key={k} value={k}>
                                {PLAT_NAMES[k]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input className="q-in wide" value={r.nc} disabled={running} placeholder="【T…-FG…】整段" onChange={e => upd(r.id, 'nc', e.target.value)} />
                        </td>
                        <td>
                          <select className="sel" value={r.chain} disabled={running} onChange={e => upd(r.id, 'chain', e.target.value)}>
                            <option value="">{`跟随默认·${CHAIN_L1[chain]}`}</option>
                            <option value="std">常规·智擎</option>
                            <option value="nb">NB·旧版</option>
                          </select>
                        </td>
                        <td className="text-center">
                          <button className="icon-btn danger" title="清空整行" disabled={running} onClick={() => delRow(r.id)}>
                            <X size={11} />
                          </button>
                        </td>
                      </motion.tr>
                    ))}
                  </AnimatePresence>
                )}
              </tbody>
            </table>
          </div>

          <MsgLine text={msg} tone={msgTone} />

          <Guide label="使用说明">
            <p>
              <b className="text-ink">▸ 输入来源</b>：书名 / 启动页面 / 启动参数 / 命名码 全部来自一阶段出参页——<b className="text-amber">推荐一键</b>：一阶段成功行「送L4」或仓栏「整仓送L4」→ 本页自动进待发表格（读完即清，只收本机服务的账号）；也可手工四键原样粘贴；命名码须与所选平台、书名逐段对齐（P 段=平台、B 段=书名截断），对不上直接 400 拒收防贴错；链按所选走——常规链贴到带 <code className="text-amber">NB【</code> 前缀的码会被拒，NB 链两种形态都收。
            </p>
            <p>
              <b className="text-ink">▸ 消耗</b>：分配即扣——成功与失败都作废，同书重跑也拿新格；仅保存前的确定性失败（模板未命中 / 面板不符 / 抖音风险 / 同名防重 / 参数错，exit 2·3·4·9）把该格退回池子。组合用尽=停问，不循环不复用。
            </p>
            <p>
              <b className="text-ink">▸ 预演</b>：勾「零写入预演」= 不扣组合、不存策略，只把载荷装配完打日志（常规 CL_NO_SAVE / 旧版 CL_DRY）；不写任何东西，所以不用勾确认框。
            </p>
            <p>
              <b className="text-ink">▸ 失败策略</b>：一本失败即停该本、<b className="text-fail">绝不重试绝不换路</b>（铁规 1），末段 stderr 在右侧「详情」展开；其余行照跑。同书 12h 内同名防重（常规 exit 9 / 旧版名称重复）＝同书 12h 只能成功一次。
            </p>
            <p className="text-warn">
              ▸ ⚠️ 真存策略是写操作——须勾「我确认真存策略」；执行机 panel 需以 L1_PROBE_ALLOW=1 启动（Mac 禁执行跑手，本机会拒绝）。素材段 / 生成预览 / 提交 = 人工段，本页不碰。
            </p>
          </Guide>
        </section>

        {/* 右 · 仓库 + 组合余量 */}
        <section className="panel ticks flex min-h-[520px] flex-col overflow-hidden">
          <PanelBar kicker="OUTPUT STORE" title="仓库" running={running}>
            <CountPill n={store.length} title="策略行数" />
            {running && <Progress done={prog.done} total={prog.total} />}
            <span className="ml-auto flex items-center gap-2">
              <Btn size="mini" icon={RefreshCw} disabled={running} onClick={() => loadState(acc)}>
                刷新余量
              </Btn>
              <Btn size="mini" icon={Trash2} disabled={running || store.length === 0} onClick={() => { setStore([]); setDet(new Set()) }}>
                清空
              </Btn>
            </span>
          </PanelBar>

          {/* 组合账只读条 */}
          <div className="border-b border-hair px-4 py-3" style={{ background: 'rgba(255,255,255,.012)' }}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Mono>COMBO LEDGER</Mono>
              {comboErr ? (
                <span className="font-mono text-[11px] text-fail">{comboErr}</span>
              ) : combo ? (
                <span className="font-mono text-[11px] leading-[1.9] tabular-nums text-ink2">
                  账号 <b className="text-amber">{combo.acc}</b> · 可用商品 <b className="text-ink">{combo.可用商品}</b>
                  （剔已用 {combo.剔除已用}） · 号轴 <b className="text-ink">{combo.抖音号数}</b> · 容量 {combo.容量} · 已分配{' '}
                  <b className="text-ink">{combo.已分配}</b>（成 {combo.成功} / 败 {combo.失败作废} / 历史{' '}
                  {(combo.历史pending || 0) + (combo.历史used || 0)}） · 余量 <b className="text-ok">{combo.剩余}</b> · next (
                  {combo.next?.p},{combo.next?.d}）
                </span>
              ) : (
                <span className="font-mono text-[11px] text-ink3">余量读取中…</span>
              )}
              {combo && (
                <span className="ml-auto flex items-center gap-3">
                  <span className="h-[4px] w-[130px] overflow-hidden rounded-full bg-white/[0.07]">
                    <motion.span
                      className="block h-full rounded-full"
                      style={{ background: 'linear-gradient(90deg, #f0a24e, #d98e63)' }}
                      animate={{ width: `${pct}%` }}
                      transition={{ duration: 0.5 }}
                    />
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums text-ink3">used {pct}%</span>
                </span>
              )}
            </div>
          </div>

          {store.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <Empty
                icon={Crosshair}
                title="store empty"
                hint="尚无策略 · 草稿填书名 → 备书 → 贴启动两参与命名码（或从一阶段送入）→ 勾确认 / 预演 → 生成策略。"
              />
            </div>
          ) : (
            <div className="max-h-[calc(100vh-320px)] min-h-0 flex-1 overflow-auto">
              <table className="tbl min-w-[900px]">
                <colgroup>
                  <col style={{ width: 148 }} />
                  <col style={{ width: 90 }} />
                  <col style={{ width: 80 }} />
                  <col style={{ width: 192 }} />
                  <col style={{ width: 134 }} />
                  <col style={{ width: 78 }} />
                  <col style={{ width: 158 }} />
                  <col style={{ width: 54 }} />
                </colgroup>
                <thead>
                  <tr>
                    {STORE_COLS.map(c => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence initial={false}>{store.flatMap(renderRec)}</AnimatePresence>
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
