import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, FileSpreadsheet, Search, Plus, Trash2, ArrowLeft } from 'lucide-react'
import { api } from '../lib/api'
import LoadingBar from './LoadingBar'
import { downloadXlsx } from '../lib/xlsx'
import PrintButton from './PrintButton'

/* 어플 '현장별 재고'(수량이 바뀔 때마다 변동 기록이 남음) + 용품 요청/구매 내역을 합쳐서
   "지금 재고 / 최근 60일 사용량 / 소진 예상일 / 최근 구매 단가"를 한 줄로 보여주는 화면(읽기 전용).
   사용량 = 변동 기록에서 수량이 줄어든 만큼. 입고 = 늘어난 만큼. */
const DAY = 864e5
const WINDOW = 60 // 사용 속도를 계산하는 최근 일수
const norm = (s) => (s || '').replace(/\s+/g, '').toLowerCase()
const fmt = (n) => Number(n).toLocaleString('ko-KR')
const mmdd = (t) => { const d = new Date(t + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }
const kst = (iso) => { const d = new Date(new Date(iso).getTime() + 9 * 3600e3); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}` }
const KIND = { out: '출고', in: '입고', set: '수량 수정', new: '등록', undo: '되돌림', 'transfer-out': '현장으로 지급', 'transfer-in': '본사에서 지급받음' }

const STATUS = {
  out: { label: '품절', cls: 'bg-violet-500/10 text-violet-500', rank: 0 },
  low: { label: '최소수량 이하', cls: 'bg-violet-500/10 text-violet-500', rank: 1 },
  order: { label: '발주 필요', cls: 'bg-violet-500/10 text-violet-500', rank: 1 },
  soon: { label: '주의', cls: 'bg-teal-500/10 text-teal-500', rank: 2 },
  ok: { label: '충분', cls: 'bg-base-800 text-base-300', rank: 3 },
  idle: { label: '사용 없음', cls: 'bg-base-800 text-base-400', rank: 4 },
  thin: { label: '기록 쌓는 중', cls: 'bg-base-800 text-base-400', rank: 5 }
}

function analyze(inventory, invLog, rows, now) {
  const logBy = new Map()
  invLog.forEach((l) => { if (!logBy.has(l.itemId)) logBy.set(l.itemId, []); logBy.get(l.itemId).push(l) })
  // 구매 내역: 현장+품목명(공백·대소문자 무시)이 같은 것끼리 연결
  const buyBy = new Map()
  rows.filter((r) => r.status !== 'declined').forEach((r) => {
    const k = norm(r.site) + '|' + norm(r.item)
    if (!buyBy.has(k)) buyBy.set(k, [])
    buyBy.get(k).push(r)
  })
  const since = now - WINDOW * DAY
  return inventory.map((it) => {
    const log = (logBy.get(it.id) || []).slice().sort((a, b) => a.at.localeCompare(b.at))
    let used = 0, added = 0
    for (let i = 1; i < log.length; i++) {
      if (new Date(log[i].at).getTime() < since) continue
      const d = log[i].qty - log[i - 1].qty
      if (d < 0) { if (!log[i].undone && log[i].kind !== 'transfer-out') used += -d } // 본사→현장 지급은 '사용'이 아님 // 스캔 후 '되돌리기'로 취소된 출고는 사용량으로 세지 않음
      else if (log[i].kind !== 'undo') added += d
    }
    const first = log.length ? new Date(log[0].at).getTime() : now
    const observed = Math.min(WINDOW, Math.max(1, Math.ceil((now - first) / DAY)))
    const daily = used / Math.max(observed, 7) // 기록이 너무 짧을 때 사용 속도가 부풀려지지 않게 최소 7일로 나눔
    const monthly = daily * 30
    const days = daily > 0 ? it.qty / daily : null
    let status
    const minQ = it.minQty != null ? it.minQty : null
    if (it.qty <= 0) status = 'out'
    else if (minQ != null && it.qty <= minQ) status = 'low'
    else if (used === 0) status = observed < 14 ? 'thin' : 'idle'
    else if (days <= 14) status = 'order'
    else if (days <= 30) status = 'soon'
    else status = 'ok'
    const buys = (buyBy.get(norm(it.site) + '|' + norm(it.name)) || []).slice().sort((a, b) => b.date.localeCompare(a.date))
    const priced = buys.find((b) => b.unitPrice != null || (b.amount != null && b.qty > 0))
    const unitPrice = priced ? (priced.unitPrice != null ? priced.unitPrice : Math.round(priced.amount / priced.qty)) : null
    const suggest = status === 'low' && it.reorderQty > 0 ? it.reorderQty : status === 'out' || status === 'low' || status === 'order' || status === 'soon' ? Math.max(1, Math.ceil(monthly - it.qty)) : 0
    return {
      ...it, used, added, observed, daily, monthly, days, status, unitPrice,
      lastBuy: buys[0] ? buys[0].date : '', suggest,
      suggestCost: unitPrice != null && suggest > 0 ? suggest * unitPrice : null,
      empty: days != null ? now + days * DAY : null
    }
  })
}

const Kpi = ({ label, value, sub, tone }) => (
  <div className="min-w-0 rounded-2xl border border-base-800 bg-base-950 p-3.5 sm:p-5">
    <div className="text-xs text-base-400 sm:text-sm">{label}</div>
    <div className={`mt-1 break-keep text-xl font-extrabold tracking-tight tabular-nums sm:text-2xl lg:text-3xl ${tone || 'text-base-100'}`}>{value}</div>
    <div className="mt-1 text-xs text-base-500">{sub}</div>
  </div>
)
const Card = ({ title, right, children }) => (
  <section className="mb-5 rounded-2xl border border-base-800 bg-base-950 p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-bold text-base-100">{title}</h2>
      {right}
    </div>
    {children}
  </section>
)
const Badge = ({ s }) => <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS[s].cls}`}>{STATUS[s].label}</span>

function CompareBars({ list }) {
  const max = Math.max(1, ...list.flatMap((x) => [x.qty, x.monthly]))
  return (
    <ul className="space-y-3">
      {list.map((x) => (
        <li key={x.id}>
          <div className="mb-1.5 flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate font-medium text-base-200">{x.name} <span className="font-normal text-base-500">· {x.site}</span></span>
            <Badge s={x.status} />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 text-base-500">현재 재고</span>
            <div className="h-3 flex-1 rounded bg-base-900"><div className="h-3 rounded" style={{ width: `${(x.qty / max) * 100}%`, background: '#2F6FB3' }} /></div>
            <span className="w-16 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-base-200">{fmt(x.qty)}{x.unit}</span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 text-base-500">30일 사용</span>
            <div className="h-3 flex-1 rounded bg-base-900"><div className="h-3 rounded" style={{ width: `${(x.monthly / max) * 100}%`, background: '#C3CBD2' }} /></div>
            <span className="w-16 shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-base-200">{fmt(Math.round(x.monthly * 10) / 10)}{x.unit}</span>
          </div>
        </li>
      ))}
    </ul>
  )
}

const emptyForm = { id: null, siteId: '', name: '', qty: '', unit: '', note: '', minQty: '', reorderQty: '' }

export default function Inventory() {
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [form, setForm] = useState(null) // null = 닫힘, 값 있으면 추가/수정 입력창
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [site, setSite] = useState('전체')
  const [flt, setFlt] = useState('all') // all | need
  const [q, setQ] = useState('')

  const load = () => api.getSupplyStats().then((d) => { setError(''); setData(d) }).catch((e) => setError(e.message))

  // 어플 재고에 바로 저장하고 다시 불러옴 (실패하면 이유를 보여줌)
  const run = async (fn) => {
    setNotice('')
    try { await fn(); await load(); return true } catch (e) {
      setNotice(String(e.message || e).replace(/^API \/inventory 실패 \(\d+\) /, '').replace(/^\{"error":"(.*)"\}$/, '$1'))
      return false
    }
  }
  const bump = async (it, delta) => { setBusyId(it.id); await run(() => api.adjustInventory(it.id, delta)); setBusyId('') }
  const remove = async (it) => {
    if (!window.confirm(`"${it.site} · ${it.name}" 재고를 삭제할까요? 앱에서도 사라져요.`)) return
    setBusyId(it.id); await run(() => api.deleteInventoryItem(it.id)); setBusyId('')
  }
  const submit = async (e) => {
    e.preventDefault()
    if (!form.name.trim()) { setNotice('품목명을 입력해 주세요'); return }
    if (!form.id && !form.siteId) { setNotice('현장을 선택해 주세요'); return }
    if (form.qty === '' || Number(form.qty) < 0) { setNotice('수량을 0 이상의 숫자로 입력해 주세요'); return }
    setSaving(true)
    const ok = await run(() => api.upsertInventoryItem({ id: form.id, siteId: form.siteId, name: form.name, qty: Number(form.qty), unit: form.unit, note: form.note, minQty: form.minQty, reorderQty: form.reorderQty }))
    setSaving(false)
    if (ok) setForm(null)
  }
  const openAdd = () => setForm({ ...emptyForm, siteId: (data?.sites || []).find((s) => s.name === site)?.id || '' })
  const openEdit = (it) => setForm({ id: it.id, siteId: it.siteId, name: it.name, qty: String(it.qty), unit: it.unit || '', note: it.note || '', minQty: it.minQty != null ? String(it.minQty) : '', reorderQty: it.reorderQty != null ? String(it.reorderQty) : '' })
  useEffect(() => {
    load()
  }, [])

  const now = useMemo(() => Date.now(), [data])
  const items = useMemo(() => (data ? analyze(data.inventory || [], data.invLog || [], data.rows || [], now) : []), [data, now])
  const sites = useMemo(() => ['전체', ...[...new Set(items.map((i) => i.site))].sort((a, b) => a.localeCompare(b, 'ko'))], [items])
  const shown = useMemo(() => items
    .filter((i) => (site === '전체' || i.site === site) && (!q.trim() || norm(i.name).includes(norm(q))) && (flt === 'all' || STATUS[i.status].rank <= 2))
    .sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || (a.days ?? 1e9) - (b.days ?? 1e9) || a.site.localeCompare(b.site, 'ko') || a.name.localeCompare(b.name, 'ko')),
  [items, site, q, flt])

  const scope = items.filter((i) => site === '전체' || i.site === site)
  const cnt = (s) => scope.filter((i) => i.status === s).length
  const needList = scope.filter((i) => STATUS[i.status].rank <= 2).sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank || (a.days ?? 0) - (b.days ?? 0))
  const needCost = needList.reduce((s, i) => s + (i.suggestCost || 0), 0)
  const needNoPrice = needList.filter((i) => i.suggest > 0 && i.suggestCost == null).length
  // 앱·이 화면에서 남긴 변동 기록(담당자·구분이 있는 것)만 최근순으로
  const recentLog = useMemo(() => (data?.invLog || [])
    .filter((l) => l.kind && (site === '전체' || l.site === site))
    .slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 40), [data, site])
  const compare = shown.filter((i) => i.monthly > 0).slice(0, 10)
  const noBuy = scope.filter((i) => !i.lastBuy).length

  const daysText = (i) => (i.status === 'out' ? '지금 없음' : i.days == null ? (i.status === 'low' ? '최소 수량 이하' : '—') : `약 ${Math.max(1, Math.round(i.days))}일 (${mmdd(i.empty)})`)

  const exportExcel = () => {
    const rows = [
      ['현장', '품목', '현재 재고', '단위', `최근 ${WINDOW}일 사용`, `최근 ${WINDOW}일 입고`, '30일 환산 사용', '소진 예상', '상태', '권장 발주 수량(30일치)', '최근 구매 단가', '예상 발주 금액', '최근 구매일', '메모'],
      ...shown.map((i) => [i.site, i.name, i.qty, i.unit, i.used, i.added, Math.round(i.monthly * 10) / 10, i.status === 'out' ? '품절' : i.days == null ? '' : `${Math.round(i.days)}일`, STATUS[i.status].label, i.suggest || '', i.unitPrice ?? '', i.suggestCost ?? '', i.lastBuy, i.note])
    ]
    downloadXlsx(rows, `재고소진예상_${site}_${new Date().toLocaleDateString('sv-SE')}`, '재고 현황')
  }

  if (error) return <div className="rounded-xl border border-page-border bg-page-soft p-4 text-sm text-page-text">{error}</div>
  if (!data) return <LoadingBar tone="dark" className="!py-20" />

  return (
    <div id="print-stock-status">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <h1 className="text-xl font-semibold text-page-text">재고 현황</h1>
        <div className="flex flex-wrap gap-2">
          <button onClick={openAdd} className="focus-ring flex items-center gap-1.5 rounded-lg bg-mist-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-mist-400"><Plus size={14} /> 품목 추가</button>
          <PrintButton targetId="print-stock-status" title={`재고 소진 예상_${new Date().toLocaleDateString('sv-SE')}`} />
          <button onClick={load} className="focus-ring flex items-center gap-1.5 rounded-lg border border-page-border bg-page-soft px-3 py-1.5 text-xs text-page-sub hover:text-page-text"><RefreshCw size={14} /> 새로고침</button>
          <button onClick={exportExcel} className="focus-ring flex items-center gap-1.5 rounded-lg border border-page-border bg-page-soft px-3 py-1.5 text-xs text-page-sub hover:text-page-text"><FileSpreadsheet size={14} /> 엑셀 다운로드</button>
          <button onClick={() => navigate(-1)} className="focus-ring flex items-center gap-1.5 rounded-lg border border-page-border bg-page-soft px-3 py-1.5 text-xs text-page-sub hover:bg-page-border hover:text-page-text"><ArrowLeft size={14} /> <span className="hidden sm:inline">뒤로가기</span></button>
        </div>
      </div>
      <p className="mb-4 text-xs leading-relaxed text-page-sub print:hidden"><span className="block">앱의 '현장별 재고'와 연동돼요.</span><span className="block">줄어든 수량을 사용량으로 계산해요.</span></p>
      {notice && <div className="mb-4 rounded-xl border border-page-border bg-page-soft p-3.5 text-sm text-page-text print:hidden">{notice}</div>}

      {form && (
        <form onSubmit={submit} className="mb-5 grid grid-cols-2 gap-3 rounded-2xl border border-base-800 bg-base-950 p-4 sm:grid-cols-6 print:hidden">
          <div className="col-span-2 text-sm font-semibold text-base-100 sm:col-span-6">{form.id ? '재고 수정' : '재고 품목 추가'}</div>
          <select disabled={!!form.id} value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })} className="focus-ring col-span-2 rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm disabled:opacity-60">
            <option value="">현장 선택</option>
            {(data?.sites || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="품목명" className="focus-ring col-span-2 rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500" />
          <input type="number" min="0" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} placeholder="수량" className="focus-ring rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500" />
          <input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="단위(개/box)" className="focus-ring rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500" />
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="메모 (예: 창고 A)" className="focus-ring col-span-2 rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500 sm:col-span-4" />
          <input type="number" min="0" value={form.minQty} onChange={(e) => setForm({ ...form, minQty: e.target.value })} placeholder="최소 수량 (이하면 자동 요청)" className="focus-ring col-span-2 rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500 sm:col-span-3" />
          <input type="number" min="0" value={form.reorderQty} onChange={(e) => setForm({ ...form, reorderQty: e.target.value })} placeholder="부족 시 요청 수량 (예: 10)" className="focus-ring col-span-2 rounded-lg border border-base-700 bg-base-900 px-3 py-2 text-sm placeholder:text-base-500 sm:col-span-3" />
          <div className="col-span-2 sm:col-span-6 text-xs text-base-500">최소 수량을 적어 두면, 앱에서 출고해서 그 수량 이하가 될 때 관리자에게 용품 요청이 자동으로 올라와요(이미 처리 안 된 요청이 있으면 또 만들지 않아요). 비워 두면 자동 요청을 쓰지 않아요.</div>
          <div className="col-span-2 flex gap-2">
            <button type="button" onClick={() => setForm(null)} className="focus-ring flex-1 rounded-lg border border-base-700 px-3 py-2 text-sm text-base-400 hover:bg-base-900">취소</button>
            <button type="submit" disabled={saving} className="focus-ring flex-1 rounded-lg bg-mist-500 px-3 py-2 text-sm font-medium text-white hover:bg-mist-400 disabled:opacity-50">{saving ? '저장 중…' : '저장'}</button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <div className="rounded-2xl border border-base-800 bg-base-950 p-10 text-center text-sm text-base-400">
          앱에 등록된 현장별 재고가 아직 없어요. 위의 '품목 추가'로 등록하거나, 앱 관리자 화면 → 재고에서 등록하면 여기에 나타납니다.
        </div>
      ) : (
        <>
          <div className="mb-5 space-y-3 rounded-2xl border border-page-border bg-page-soft p-4 print:hidden">
            <div className="flex flex-wrap gap-2">
              {sites.map((s) => (
                <button key={s} onClick={() => setSite(s)} className={`focus-ring rounded-full px-3.5 py-1.5 text-sm ${site === s ? 'bg-mist-500 font-semibold text-white' : 'border border-page-border text-page-sub hover:text-page-text'}`}>{s}</button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-base-500" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="품목 검색" className="focus-ring rounded-lg border border-base-700 bg-base-900 py-1.5 pl-8 pr-3 text-sm placeholder:text-base-500" />
              </div>
              <div className="inline-flex overflow-hidden rounded-lg border border-base-700 text-xs">
                {[['all', '전체'], ['need', '발주 필요·주의만']].map(([k, l]) => (
                  <button key={k} onClick={() => setFlt(k)} className={`px-3 py-1.5 font-medium ${flt === k ? 'bg-mist-500 text-white' : 'bg-base-950 text-base-400 hover:bg-base-900'}`}>{l}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="관리 품목" value={`${scope.length}개`} sub={site === '전체' ? `${sites.length - 1}개 현장` : site} />
            <Kpi label="발주 필요" value={`${cnt('out') + cnt('low') + cnt('order')}개`} sub="품절·14일 안 소진" tone={cnt('out') + cnt('low') + cnt('order') ? 'text-violet-500' : undefined} />
            <Kpi label="주의" value={`${cnt('soon')}개`} sub="15~30일 안 소진" tone={cnt('soon') ? 'text-teal-500' : undefined} />
            <Kpi label="예상 발주 금액" tone={needCost ? 'text-money-500' : undefined} value={needCost ? `${fmt(needCost)}원` : '—'} sub={needNoPrice ? `단가 없는 ${needNoPrice}개 제외` : '30일치 × 최근 단가'} />
          </div>

          {needList.length > 0 && (
            <Card title={`발주 필요 목록 (${needList.length}개)`}>
              <ul className="divide-y divide-base-800 sm:hidden">
                {needList.map((i) => (
                  <li key={i.id} className="py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-sm font-medium text-base-100">{i.name} <span className="font-normal text-base-500">· {i.site}</span></span>
                      <span className={`shrink-0 text-xs font-semibold ${i.status === 'soon' ? 'text-teal-500' : 'text-violet-500'}`}>{daysText(i)}</span>
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2 text-xs text-base-400">
                      <span className="whitespace-nowrap">재고 <b className="text-base-200">{fmt(i.qty)}{i.unit}</b> · 권장 <b className="text-base-200">{i.suggest ? `${fmt(i.suggest)}${i.unit}` : '—'}</b></span>
                      <span className="whitespace-nowrap font-semibold tabular-nums">{i.suggestCost != null ? <span className="text-money-500">{fmt(i.suggestCost)}원</span> : <span className="text-base-500">단가 없음</span>}</span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-base-800 text-left text-xs text-base-500">
                    <th className="py-2 pr-3 font-medium">품목</th><th className="py-2 pr-3 font-medium">현장</th><th className="py-2 pr-3 text-right font-medium">재고</th>
                    <th className="py-2 pr-3 font-medium">소진 예상</th><th className="py-2 pr-3 text-right font-medium">권장 발주(30일치)</th><th className="py-2 text-right font-medium">예상 금액</th>
                  </tr></thead>
                  <tbody>
                    {needList.map((i) => (
                      <tr key={i.id} className="border-b border-base-800/60 last:border-0">
                        <td className="py-2.5 pr-3 text-base-100">{i.name}</td>
                        <td className="py-2.5 pr-3 text-base-400">{i.site}</td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-base-200">{fmt(i.qty)}{i.unit}</td>
                        <td className={`py-2.5 pr-3 ${i.status === 'soon' ? 'text-teal-500' : 'text-violet-500'}`}>{daysText(i)}</td>
                        <td className="py-2.5 pr-3 text-right text-base-200">{i.suggest ? `${fmt(i.suggest)}${i.unit}` : '—'}</td>
                        <td className="py-2.5 text-right font-semibold tabular-nums text-money-500">{i.suggestCost != null ? `${fmt(i.suggestCost)}원` : <span className="text-base-500">단가 없음</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {compare.length > 0 && (
            <Card title="품목별 재고 vs 30일 사용량" right={<span className="text-xs text-base-500">급한 순</span>}>
              <CompareBars list={compare} />
            </Card>
          )}

          <Card title="최근 재고 변동 기록" right={<span className="text-xs text-base-500">앱 스캔·수정 포함</span>}>
            {recentLog.length === 0 ? (
              <p className="py-4 text-center text-sm text-base-500">아직 기록이 없어요.</p>
            ) : (
              <><p className="mb-1 text-xs text-base-500 sm:hidden">← 옆으로 밀어서 보기</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead><tr className="border-b border-base-800 text-left text-xs text-base-500">
                    <th className="py-2 pr-3 font-medium">일시</th><th className="py-2 pr-3 font-medium">현장</th><th className="py-2 pr-3 font-medium">품목</th>
                    <th className="py-2 pr-3 font-medium">구분</th><th className="py-2 pr-3 text-right font-medium">변동</th><th className="py-2 pr-3 text-right font-medium">전 → 후</th><th className="py-2 font-medium">담당자</th>
                  </tr></thead>
                  <tbody>
                    {recentLog.map((l) => (
                      <tr key={l.id} className={`border-b border-base-800/60 last:border-0 ${l.undone ? 'opacity-50' : ''}`}>
                        <td className="whitespace-nowrap py-2 pr-3 text-base-400">{kst(l.at)}</td>
                        <td className="py-2 pr-3 text-base-400">{l.site}</td>
                        <td className="py-2 pr-3 text-base-100">{l.name}{l.undone && <span className="ml-1 text-xs text-base-500">(취소됨)</span>}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-base-300">{KIND[l.kind] || '변동'}{l.source === 'scan' || l.source === 'scan-manual' ? <span className="ml-1 rounded bg-base-900 px-1.5 py-0.5 text-[10px] text-base-400">스캔</span> : null}</td>
                        <td className={`py-2 pr-3 text-right font-semibold ${l.delta > 0 ? 'text-teal-500' : l.delta < 0 ? 'text-violet-500' : 'text-base-300'}`}>{l.delta == null ? '—' : l.delta > 0 ? `+${fmt(l.delta)}` : fmt(l.delta)}</td>
                        <td className="whitespace-nowrap py-2 pr-3 text-right text-base-300">{l.before == null ? '—' : `${fmt(l.before)} → `}{fmt(l.qty)}</td>
                        <td className="py-2 text-base-300">{l.who || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div></>
            )}
          </Card>

          <Card title={`전체 재고 (${shown.length}개)`}>
            <ul className="divide-y divide-base-800 sm:hidden">
              {shown.map((i) => (
                <li key={i.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium text-base-100">{i.name} <span className="font-normal text-base-500">· {i.site}</span></span>
                    <Badge s={i.status} />
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-base-400">
                    <span className="min-w-0 truncate">재고 <b className="text-base-200">{fmt(i.qty)}{i.unit}</b> · {daysText(i)}{i.unitPrice != null && <> · 단가 <span className="font-semibold text-money-500">{fmt(i.unitPrice)}원</span></>}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 print:hidden">
                      <button disabled={busyId === i.id || i.qty <= 0} onClick={() => bump(i, -1)} className="focus-ring h-7 w-7 rounded-md border border-base-700 text-base-300 disabled:opacity-40" aria-label="1 줄이기">−</button>
                      <button disabled={busyId === i.id} onClick={() => bump(i, 1)} className="focus-ring h-7 w-7 rounded-md border border-base-700 text-base-300 disabled:opacity-40" aria-label="1 늘리기">+</button>
                      <button onClick={() => openEdit(i)} className="focus-ring rounded-md border border-base-700 px-2 py-1 text-xs text-base-400">수정</button>
                      <button disabled={busyId === i.id} onClick={() => remove(i)} className="focus-ring p-1 text-base-500 disabled:opacity-40" aria-label="삭제"><Trash2 size={14} /></button>
                    </span>
                  </div>
                </li>
              ))}
              {shown.length === 0 && <li className="py-8 text-center text-sm text-base-500">조건에 맞는 품목이 없어요.</li>}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[900px] text-sm">
                <thead><tr className="border-b border-base-800 text-left text-xs text-base-500">
                  <th className="py-2 pr-3 font-medium">현장</th><th className="py-2 pr-3 font-medium">품목</th><th className="py-2 pr-3 text-right font-medium">재고</th>
                  <th className="py-2 pr-3 text-right font-medium">{WINDOW}일 사용</th><th className="py-2 pr-3 text-right font-medium">{WINDOW}일 입고</th>
                  <th className="py-2 pr-3 font-medium">소진 예상</th><th className="py-2 pr-3 text-right font-medium">최근 단가</th><th className="py-2 pr-3 font-medium">상태</th><th className="py-2 text-right font-medium print:hidden">수량 조정</th>
                </tr></thead>
                <tbody>
                  {shown.map((i) => (
                    <tr key={i.id} className="border-b border-base-800/60 last:border-0">
                      <td className="py-2.5 pr-3 text-base-400">{i.site}</td>
                      <td className="py-2.5 pr-3 text-base-100">{i.name}{i.note && <span className="ml-1.5 text-xs text-base-500">{i.note}</span>}{i.barcodes && i.barcodes.length > 0 && <span className="ml-1.5 rounded bg-base-900 px-1.5 py-0.5 text-[10px] text-base-400">바코드 {i.barcodes.length}</span>}</td>
                      <td className="py-2.5 pr-3 text-right font-semibold text-base-200">{fmt(i.qty)}{i.unit}{i.minQty != null && <div className="text-xs font-normal text-base-500">최소 {fmt(i.minQty)}{i.reorderQty ? ` · 요청 ${fmt(i.reorderQty)}` : ''}</div>}</td>
                      <td className="py-2.5 pr-3 text-right text-base-300">{i.used ? `${fmt(i.used)}${i.unit}` : '—'}</td>
                      <td className="py-2.5 pr-3 text-right text-base-300">{i.added ? `${fmt(i.added)}${i.unit}` : '—'}</td>
                      <td className="py-2.5 pr-3 text-base-300">{daysText(i)}</td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-money-500">{i.unitPrice != null ? `${fmt(i.unitPrice)}원` : <span className="font-normal text-base-500">—</span>}</td>
                      <td className="py-2.5 pr-3"><Badge s={i.status} /></td>
                      <td className="py-2.5 text-right print:hidden">
                        <div className="inline-flex items-center gap-1 whitespace-nowrap">
                          <button disabled={busyId === i.id || i.qty <= 0} onClick={() => bump(i, -1)} className="focus-ring h-7 w-7 rounded-md border border-base-700 text-base-300 hover:bg-base-900 disabled:opacity-40" aria-label="1 줄이기">−</button>
                          <button disabled={busyId === i.id} onClick={() => bump(i, 1)} className="focus-ring h-7 w-7 rounded-md border border-base-700 text-base-300 hover:bg-base-900 disabled:opacity-40" aria-label="1 늘리기">+</button>
                          <button onClick={() => openEdit(i)} className="focus-ring ml-1 rounded-md border border-base-700 px-2 py-1 text-xs text-base-400 hover:bg-base-900">수정</button>
                          <button disabled={busyId === i.id} onClick={() => remove(i)} className="focus-ring p-1 text-base-500 hover:text-red-500 disabled:opacity-40" aria-label="삭제"><Trash2 size={14} /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-sm text-base-500">조건에 맞는 품목이 없어요.</td></tr>}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-base-500">
              <span className="block">· 사용량은 줄어든 수량으로 계산해요. 기록이 14일 미만이면 '기록 쌓는 중'이에요.</span>
              <span className="block">· 최근 단가는 같은 현장·품목명의 구매 내역에서 가져와요{noBuy ? ` (없는 품목 ${noBuy}개는 '—')` : ''}.</span>
            </p>
          </Card>
        </>
      )}
    </div>
  )
}
