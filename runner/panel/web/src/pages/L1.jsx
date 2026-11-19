import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Send, Trash2, X, Zap } from 'lucide-react'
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
import { CHAIN_L1, KEY_ORDER, PLAT_KEYS, PLAT_NAMES, fmtSec, isSystemicL1 } from '../lib/constants.js'
import { getL1Params, getL4State, postJz1 } from '../lib/api.js'
import { pushInbox } from '../lib/inbox.js'

const parseLine = s => String(s ?? '').trim().replace(/^《|》$/g, '')
const STORE_COLS = ['书名', '平台 · 链', '小程序', '命名码', '推广链接', '启动页面', '启动参数', '操作']

export default function L1 () {
  const [plat, setPlat] = useState('jz')
  const [acc, setAcc] = useState('A')
  const [chain, setChain] = useState('std')
  const [confirmOn, setConfirmOn] = useState(false)
  const [draft, setDraft] = useState('')
  const [qrows, setQrows] = useState([])
  const [store, setStore] = useState([])
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState('')
  const [msgTone, setMsgTone] = useState('idle')
  const [l1p, setL1p] = useState(null)
  const [accs, setAccs] = useState(['A'])
  const [prog, setProg] = useState({ done: 0, total: 0 })
  const [det, setDet] = useState(() => new Set())
  const ridRef = useRef(0)
  const rowIdRef = useRef(0)

  const say = (t, tone = 'idle') => {
    setMsg(t)
    setMsgTone(tone)
  }

  /* 启动：L1 三参数真源（小程序名称列）+ 本机 L4 服务账号集（送L4 门槛） */
  useEffect(() => {
    getL1Params()
      .then(({ j }) => {
        if (j?.ok && j.params) setL1p(j.params)
      })
      .catch(() => {})
    getL4State('A')
      .then(({ j }) => {
        if (Array.isArray(j?.accs) && j.accs.length) setAccs(j.accs)
      })
      .catch(() => {})
  }, [])

  const hasBooks = qrows.some(r => String(r.book || '').trim())
  const goDisabled = running || !confirmOn || !hasBooks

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
    setQrows(q => [...q, ...push.map(b => ({ id: ++rowIdRef.current, book: b, plat, chain }))])
    setDraft(keep.join('\n'))
    say(`已备书 ${push.length} 本入待发表格` + (bad ? ` · ${bad} 行超100字留在草稿` : ''), 'ok')
  }

  function dropDraftLine (i) {
    const raw = draft.split('\n')
    raw.splice(i, 1)
    setDraft(raw.join('\n'))
  }

  /* ── 待发表格操作 ── */
  const upd = (id, f, v) => setQrows(q => q.map(r => (r.id === id ? { ...r, [f]: v } : r)))
  const clrCell = (id, f) => setQrows(q => q.map(r => (r.id === id ? { ...r, [f]: '' } : r)))
  const delRow = id => setQrows(q => q.filter(r => r.id !== id))

  /* ── 仓库操作 ── */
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

  function miniappName (P, A, C) {
    try {
      const a = l1p?.platforms?.[PLAT_NAMES[P]]?.[A]
      if (!a) return ''
      if (C === 'nb' && a.nb_miniapp) return String(a.nb_miniapp)
      return a.miniapp ? String(a.miniapp) : ''
    } catch {
      return ''
    }
  }

  /* ── 送 L4（localStorage['l4-inbox'] 与旧页同键互通） ── */
  function sendToL4 (rows) {
    const use = rows.filter(r => r && String(r.book || '').trim() && r.nc && r.page && accs.includes(r.acc || 'A'))
    if (!use.length) {
      say(`没有可送 L4 的出参行（须有命名码 + 启动页面，且账号 ∈ 本机 L4 服务集 ${accs.join('/')}）`, 'fail')
      return
    }
    try {
      pushInbox(use)
    } catch (e) {
      say('本地存储写入失败：' + String(e), 'fail')
      return
    }
    location.hash = '#/l4'
  }
  const l4RowOf = (rec, one) => ({
    book: rec.book,
    page: String(one?.['启动页面'] || ''),
    params: String(one?.['启动参数'] || ''),
    nc: String(one?.['命名码'] || ''),
    plat: rec.plat,
    chain: rec.chain,
    acc: rec.acc || 'A',
  })
  const sendable = store
    .filter(r => r.status === 'ok')
    .map(r => l4RowOf(r, Array.isArray(r.contract) ? r.contract[0] : r.contract))
    .filter(r => r.nc && r.page && accs.includes(r.acc))

  /* ── 生成参数：按待发表格逐本串行 POST（混平台混链一本一请求；铁规 1 失败不重试） ── */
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
    const A = acc
    let okN = 0,
      failN = 0,
      skipN = 0,
      execN = 0,
      processed = 0,
      skipPlat = null,
      abort = null

    for (const r of rows) {
      const book = String(r.book || '').trim()
      if (!book) continue
      processed++
      setProg({ done: processed, total: attempted })
      const P = r.plat || plat
      const C = r.chain || chain
      if (skipPlat && P === skipPlat) {
        skipN++
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            plat: P,
            chain: C,
            acc: A,
            status: 'skip',
            note: '同平台前本属系统性失败已跳过（修好后可留在表内手动重发）',
          },
        ])
        continue
      }
      execN++
      say(`执行 ${execN}/${attempted} · ${PLAT_NAMES[P]} · 账号${A} · ${CHAIN_L1[C]}链 · 《${book}》（单本最长 10 分钟）`)
      let status = 0
      let j = null
      try {
        const resp = await postJz1({ books: [book], platform: P, acc: A, chain: C, confirmReal: confirmOn })
        status = resp.status
        j = resp.j
      } catch (err) {
        failN++
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, plat: P, chain: C, acc: A, status: 'fail', note: '请求失败：' + String(err) },
        ])
        abort = 'panel 连接失败，整批止'
        break
      }
      const rowErr = status === 400 && j && ['bad-book', 'no-books', 'too-many'].includes(j.error)
      if (!j?.ok && !j?.results && !rowErr) {
        failN++
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            plat: P,
            chain: C,
            acc: A,
            status: 'fail',
            exitCode: status !== 200 ? status : undefined,
            errTag: j?.error || '',
            note: j?.note || (j?.error ? `被拒：${j.error}` : ''),
          },
        ])
        if (['ensure-port-failed', 'script-missing'].includes(j?.error)) {
          skipPlat = P
          continue
        }
        abort = '闸门拒绝，未继续执行'
        break
      }
      if (rowErr) {
        failN++
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, plat: P, chain: C, acc: A, status: 'fail', exitCode: status, note: `参数被拒：${j.error}` },
        ])
        continue
      }
      const res = j.results?.[0]
      if (!res) {
        failN++
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, plat: P, chain: C, acc: A, status: 'fail', exitCode: status, note: '无结果段' },
        ])
        continue
      }
      if (res.ok) {
        okN++
        r._ok = true
        setStore(s => [
          ...s,
          { rid: ++ridRef.current, book, plat: P, chain: C, acc: A, status: 'ok', contract: res.contract, ms: res.ms, note: res.note },
        ])
      } else {
        failN++
        setStore(s => [
          ...s,
          {
            rid: ++ridRef.current,
            book,
            plat: P,
            chain: C,
            acc: A,
            status: 'fail',
            exitCode: res.exitCode,
            timeout: res.timeout,
            ms: res.ms,
            note: res.note,
            stderrTail: res.stderrTail,
          },
        ])
        if (isSystemicL1(P, res)) skipPlat = P // 系统性 → 同平台剩余行标已跳过
      }
    }

    setQrows(rows.filter(r => !String(r.book || '').trim() || r._ok !== true)) // 成功行出表，失败/跳过留表待裁决
    setRunning(false)
    let tail = `完成 · 成功 ${okN}/${attempted}` + (failN ? ` · 失败 ${failN}` : '') + (skipN ? ` · 跳过 ${skipN}` : '')
    let tone = failN || abort ? 'fail' : 'ok'
    if (abort) tail = `${abort}（${tail}）`
    else if (failN) tail += ' · 失败行原文已呈报，禁自动重试'
    say(tail, tone)
  }

  /* ── 仓库行渲染（成功行=契约逐段；失败/跳过=状态行+详情） ── */
  function renderRec (rec) {
    const meta = `${PLAT_NAMES[rec.plat] || rec.plat} · ${CHAIN_L1[rec.chain] || rec.chain}`
    const del = (
      <button className="icon-btn danger" title="清空本行" onClick={() => removeStore(rec.rid)}>
        <X size={11} />
      </button>
    )
    const miniapp = (() => {
      const s = miniappName(rec.plat, rec.acc || 'A', rec.chain)
      return s ? <Copyable value={s} /> : <span className="text-ink3">—</span>
    })()

    if (rec.status === 'skip') {
      return [
        <motion.tr key={`s${rec.rid}`} className="st-skip" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <td className="whitespace-nowrap">《{rec.book}》</td>
          <td className="whitespace-nowrap text-ink2">{meta}</td>
          <td className="whitespace-nowrap">{miniapp}</td>
          <td colSpan={4}>
            <span className="font-semibold text-warn">已跳过</span> <span className="text-ink3">{rec.note}</span>
          </td>
          <td>{del}</td>
        </motion.tr>,
      ]
    }

    if (rec.status === 'fail') {
      const open = det.has(rec.rid)
      return [
        <motion.tr key={`f${rec.rid}`} className="st-fail" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <td className="whitespace-nowrap">《{rec.book}》</td>
          <td className="whitespace-nowrap text-ink2">{meta}</td>
          <td className="whitespace-nowrap">{miniapp}</td>
          <td colSpan={4}>
            <span className="font-semibold text-fail">失败{rec.exitCode != null ? ` exit ${rec.exitCode}` : ''}</span>{' '}
            {rec.errTag ? <Tag tone="fail">{rec.errTag}</Tag> : null}{' '}
            {rec.timeout && <Tag tone="fail">超时被杀</Tag>}{' '}
            {rec.ms ? <Tag>{fmtSec(rec.ms)}</Tag> : null}{' '}
            {rec.note ? <span className="text-ink3">· {rec.note}</span> : null}{' '}
            {rec.stderrTail && (
              <button className="icon-btn ml-1.5" onClick={() => toggleDet(rec.rid)}>
                {open ? '收起' : '详情'}
              </button>
            )}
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

    // 成功：契约逐段（点众双槽=数组两段）
    const c = rec.contract
    const segs = Array.isArray(c) ? c : [c]
    return segs.map((one, si) => {
      const r = l4RowOf(rec, one)
      const gateOk = accs.includes(r.acc)
      const sendBtn =
        !gateOk ? (
          <span className="ml-1.5 font-mono text-[10.5px] text-ink3" title={`本机 L4 不服务账号 ${r.acc}（L4_ACCS=${accs.join(',')}）——A 在电脑D、B 在机器1`}>
            L4·{r.acc}
          </span>
        ) : !r.nc || !r.page ? (
          <span className="ml-1.5 text-ink3" title="缺命名码/启动页面，无法送 L4">
            —
          </span>
        ) : (
          <button className="btn btn-mini ml-1.5" title="把本行四键打包送到 L4 出策略页" onClick={() => sendToL4([r])}>
            送L4
          </button>
        )
      return (
        <motion.tr key={`o${rec.rid}-${si}`} className="st-ok" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.24 }}>
          <td>
            <span className="whitespace-nowrap">《{rec.book}》</span>
            {segs.length > 1 && <div className="font-mono text-[10px] text-ink3">链 {si + 1}/{segs.length}</div>}
          </td>
          <td>
            <span className="whitespace-nowrap text-ink2">{meta}</span>
            {rec.ms ? <div className="font-mono text-[10px] text-ink3">{fmtSec(rec.ms)}</div> : null}
          </td>
          <td className="whitespace-nowrap">{miniapp}</td>
          {KEY_ORDER.map(k => (
            <td key={k}>
              <Copyable value={one ? one[k] : null} short={k !== '命名码'} />
            </td>
          ))}
          <td className="whitespace-nowrap">
            {si === 0 ? del : null}
            {sendBtn}
          </td>
        </motion.tr>
      )
    })
  }

  return (
    <div>
      <SectionHead
        index="01"
        en="STAGE 01 · L1 PARAMETER OUTPUT"
        title="一阶段 · 参数出片"
        desc="草稿填书名 → 备书入表 → 每行选 平台 / 链 → 生成参数（混平台混链串行直发）→ 右侧仓库出参，启动页面 / 启动参数 拆开给。支持 九州 / 点众 / 七猫 / 知乎 / 番茄 / 边锋 六平台（掌阅、宜阅不在此模式）；同名链 12h 内自动复用（零写入）。仅一阶段，不碰二 / 四阶段；账号 A/B 全局单选。"
        right={
          <div className="flex items-center gap-2 rounded-full border border-hair bg-white/[0.03] px-3.5 py-1.5">
            <Led tone={running ? 'amber' : 'ok'} live={running} />
            <span className="font-mono text-[11px] tracking-[0.06em] text-ink2">
              默认{PLAT_NAMES[plat]} · 账号{acc} · {chain === 'nb' ? 'NB链' : '常规链'}
            </span>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[600px_minmax(0,1fr)]">
        {/* 左 · 工作台 */}
        <section className="panel ticks min-h-[520px] self-start p-5">
          <div className="flex items-center gap-3">
            <Mono>WORKBENCH</Mono>
            <span className="h-px flex-1" style={{ background: 'linear-gradient(90deg, rgba(216,189,155,.3), transparent)' }} />
            <span className="font-mono text-[10px] tracking-[0.14em] text-ink3">WRITE GATE · DUAL</span>
          </div>

          <textarea
            className="well mt-4 min-h-[96px] w-full resize-y px-4 py-3 font-mono text-[12.5px] leading-[1.95]"
            placeholder={'草稿：《书名》一行一本，书名可带可不带书名号\n填完点下方「备书」推入待发表格\n例如：男友拿我的钱哄女同事开心，我当场拒付三万账单'}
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
              label="平台默认"
              name="l1-plat"
              value={plat}
              onChange={v => {
                setPlat(v)
                say(accTipFor(v, acc, chain))
              }}
              options={PLAT_KEYS.map(k => ({ v: k, label: PLAT_NAMES[k] }))}
            />
            <PillGroup
              label="账号"
              name="l1-acc"
              value={acc}
              onChange={v => {
                setAcc(v)
                say(accTipFor(plat, v, chain))
              }}
              options={[
                { v: 'A', label: 'A · 抖小-汪自立' },
                { v: 'B', label: 'B · 抖小-向子龙' },
              ]}
            />
            <PillGroup
              label="链默认"
              name="l1-chain"
              value={chain}
              onChange={v => {
                setChain(v)
                say(accTipFor(plat, acc, v))
              }}
              options={[
                { v: 'std', label: '常规' },
                { v: 'nb', label: 'NB · 抖超超小' },
              ]}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-4">
            <Switch checked={confirmOn} onChange={setConfirmOn} label="我确认真建链（写操作）" disabled={running} />
            <Btn variant="primary" icon={Zap} onClick={run} disabled={goDisabled}>
              {running ? '执行中…' : '生成参数'}
            </Btn>
          </div>

          <div className="mt-5 flex items-center gap-3 border-t border-hair pt-4">
            <Mono>QUEUE</Mono>
            <span className="text-[12.5px] tracking-[0.24em] text-ink2">待发表格</span>
            <CountPill n={qrows.filter(r => String(r.book || '').trim()).length} />
            <span className="ml-auto text-[11px] text-ink3">每格可清 · 每行可删</span>
          </div>
          <div className="mt-2.5 overflow-x-auto rounded-[11px] border border-hair" style={{ background: 'rgba(255,255,255,.014)' }}>
            <table className="tbl min-w-[540px]">
              <thead>
                <tr>
                  <th className="w-[34px] text-center">#</th>
                  <th>书名</th>
                  <th>平台</th>
                  <th>链</th>
                  <th className="w-[74px]">操作</th>
                </tr>
              </thead>
              <tbody>
                {qrows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-9 text-center font-mono text-[11px] tracking-[0.18em] text-ink3">
                      尚无待发书 · 上方草稿填书名后点「备书」
                    </td>
                  </tr>
                ) : (
                  <AnimatePresence initial={false}>
                    {qrows.map((r, i) => (
                      <motion.tr
                        key={r.id}
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, x: -8 }}
                        transition={{ duration: 0.2 }}
                      >
                        <td className="text-center font-mono text-[11px] tabular-nums text-ink3">{i + 1}</td>
                        <td>
                          <div className="flex items-center gap-1.5">
                            <input className="q-in" value={r.book} disabled={running} placeholder="书名" onChange={e => upd(r.id, 'book', e.target.value)} />
                            <button className="icon-btn shrink-0" title="清空本单元格" disabled={running} onClick={() => clrCell(r.id, 'book')}>
                              清
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1.5">
                            <select className="sel" value={r.plat} disabled={running} onChange={e => upd(r.id, 'plat', e.target.value)}>
                              <option value="">{`跟随默认·${PLAT_NAMES[plat]}`}</option>
                              {PLAT_KEYS.map(k => (
                                <option key={k} value={k}>
                                  {PLAT_NAMES[k]}
                                </option>
                              ))}
                            </select>
                            <button className="icon-btn shrink-0" title="清空本单元格（回退默认）" disabled={running} onClick={() => clrCell(r.id, 'plat')}>
                              清
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1.5">
                            <select className="sel" value={r.chain} disabled={running} onChange={e => upd(r.id, 'chain', e.target.value)}>
                              <option value="">{`跟随默认·${CHAIN_L1[chain]}`}</option>
                              <option value="std">常规</option>
                              <option value="nb">NB</option>
                            </select>
                            <button className="icon-btn shrink-0" title="清空本单元格（回退默认）" disabled={running} onClick={() => clrCell(r.id, 'chain')}>
                              清
                            </button>
                          </div>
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
              <b className="text-ink">▸ 流程</b>：草稿一行一本 → 备书推进待发表格（已推行自动清出草稿）→ 每行自选 平台 / 链（账号与确认框为全局）→ 生成参数逐本串行执行（一本一请求，混平台混链一起发）→ 右侧仓库出参。
            </p>
            <p>
              <b className="text-ink">▸ 清空</b>：每行 ✕ 整行清空；每格「清」清单元格（书名清空=留空行再填；平台 / 链清空=跟随左侧当前默认）。
            </p>
            <p>
              <b className="text-ink">▸ 失败策略</b>：失败行标红、末段原文呈报、<b className="text-fail">绝不重试</b>，其余行继续跑完；若属系统性失败（连接 / 登录 / 模板异常、端口拉不起、超时被杀）→ 同平台剩余行自动标「已跳过」，其它平台照跑；单本「无此书」等个体失败不影响同平台后续。
            </p>
            <p>
              <b className="text-ink">▸ 仓库=表格</b>：四键（命名码 / 推广链接 / 启动页面 / 启动参数）只读、每格可复制、每行可清空；失败行「详情」展开末段 stderr；点众双槽（契约数组）= 行内分链展示。
            </p>
            <p>
              <b className="text-ink">▸ 送 L4</b>：成功行「送L4」把本行四键+平台+链打包跳到 L4 出策略页并自动进待发表格；「整仓送L4」= 所有成功行一次打包（点众双槽只取首段）。账号须 ∈ 本机 L4 服务集（电脑D=A、机器1=B，跨机行置灰）、须有命名码+启动页面，缺任一置灰。
            </p>
            <p className="text-warn">
              ▸ ⚠️ 这是写操作（平台真建推广链接）——须勾「我确认真建链」才发；执行机 panel 需以 L1_PROBE_ALLOW=1 启动（Mac 禁执行跑手，本机会拒绝）。
            </p>
            <p>
              <b className="text-ink">▸ 链口径</b>：常规 = 抖大 / 抖小前缀 + 常规充值回传；NB = 抖超超小-汪自立 / 抖超超小-向子龙前缀 + NB 充值回传（抖汐-xzl · ROI，AB 同值）。失败（非 0 退出码）只呈报不换路救；标号 / 卡点 / 金额均为各跑手缺省，本页不改参。
            </p>
          </Guide>
        </section>

        {/* 右 · 仓库 */}
        <section className="panel ticks flex min-h-[520px] flex-col overflow-hidden">
          <PanelBar kicker="OUTPUT STORE" title="仓库" running={running}>
            <CountPill n={store.length} title="出参行数" />
            {running && <Progress done={prog.done} total={prog.total} />}
            <span className="ml-auto flex items-center gap-2">
              <Btn
                size="mini"
                icon={Send}
                disabled={running || sendable.length === 0}
                title="把仓库里所有成功出参行打包送到 L4 出策略页（只收本机 L4 服务的账号）"
                onClick={() => sendToL4(sendable)}
              >
                整仓送 L4
              </Btn>
              <Btn
                size="mini"
                icon={Trash2}
                disabled={running || store.length === 0}
                onClick={() => {
                  setStore([])
                  setDet(new Set())
                }}
              >
                清空
              </Btn>
            </span>
          </PanelBar>

          {store.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <Empty
                icon={Send}
                title="store empty"
                hint="尚无出参 · 草稿填书名 → 备书 → 勾选确认 → 生成参数。成功行四键入仓，每格可复制、每行可送 L4。"
              />
            </div>
          ) : (
            <div className="max-h-[calc(100vh-260px)] min-h-0 flex-1 overflow-auto">
              <table className="tbl min-w-[1000px]">
                <colgroup>
                  <col style={{ width: 175 }} />
                  <col style={{ width: 92 }} />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 235 }} />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 96 }} />
                  <col style={{ width: 92 }} />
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

/* 变更默认项时的提示（同旧页 accTip 口径） */
function accTipFor (P, A, C) {
  if (C === 'nb') return `NB 链默认：前缀 ${A === 'A' ? '抖超超小-汪自立' : '抖超超小-向子龙'} · 充值=抖汐-xzl · 回传=ROI（AB 同值，2026-11-03 换号）`
  if (P === 'jz' && A === 'B') return '九州 B=抖音-都视故事会(21534) · 回传/充值=抖小-xzl(6622) · 金额200（2026-11-03 换新后现值）'
  return ''
}
