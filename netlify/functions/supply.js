// 용품 현황용 — 어플(daechinam-app)이 공개해 둔 /api/data 에서 용품 요청 내역 + 현장별 재고(와 재고 변동 기록)를
// 가져와 화면이 쓰기 좋게 정리해서 내려줍니다. (netlify/functions/attendance.js 와 같은 방식, 읽기 전용)
const SOURCE_URL = 'https://daechinam.netlify.app/api/data'

export default async (req) => {
  if (req.method !== 'GET') return new Response('Method Not Allowed', { status: 405 })
  try {
    const res = await fetch(SOURCE_URL)
    if (!res.ok) throw new Error(`원본 API 응답 오류 (${res.status})`)
    const data = await res.json()
    // '본사 창고'는 앱에서 현장과 같은 재고 자리(siteId='__hq__')로 관리됨
    const HQ = { id: '__hq__', name: '본사 창고' }
    const siteName = Object.fromEntries([HQ, ...(data.sites || [])].map((s) => [s.id, s.name]))

    const rows = (data.supplyRequests || []).map((r) => {
      const qty = Number(r.qty) || 0
      const unitPrice = r.unitPrice != null && r.unitPrice !== '' ? Number(r.unitPrice) : null
      // 금액: 구매 정보에 입력한 총액 우선, 없으면 단가 × 수량, 둘 다 없으면 null(미입력)
      let amount = null
      if (r.totalPrice != null && r.totalPrice !== '') amount = Number(r.totalPrice)
      else if (unitPrice != null) amount = Math.round(unitPrice * qty)
      return {
        id: r.id,
        date: r.date || (r.createdAt ? r.createdAt.slice(0, 10) : ''),
        site: r.siteName || siteName[r.siteId] || '현장 미지정',
        item: (r.itemName || '').trim(),
        qty,
        unitPrice,
        amount,
        vendor: r.vendor || '',
        method: r.purchaseMethod || '',
        status: r.status || 'requested', // requested | approved | delivered | declined
        worker: r.workerName || '',
        auto: !!r.auto,
        purchasedAt: r.purchasedAt || null,
        deliveredAt: r.deliveredAt || null
      }
    }).filter((r) => r.date && r.item)

    // 어플의 '현장별 재고'(팀장·관리자가 어플에서 입력) 와 수량이 바뀔 때마다 남는 변동 기록
    const inventory = (data.inventory || []).map((x) => ({
      id: x.id,
      siteId: x.siteId,
      site: siteName[x.siteId] || '현장 미지정',
      name: (x.name || '').trim(),
      qty: Number(x.qty) || 0,
      unit: x.unit || '',
      note: x.note || '',
      updatedAt: x.updatedAt || null,
      minQty: x.minQty != null && x.minQty !== '' ? Number(x.minQty) : null, // 이 수량 이하가 되면 앱이 자동으로 용품 요청
      reorderQty: x.reorderQty != null && x.reorderQty !== '' ? Number(x.reorderQty) : null, // 부족 시 자동 요청할 수량
      barcodes: Object.entries(data.barcodeMap || {})
        .filter(([, m]) => (m.siteItems && m.siteItems[x.siteId] === x.id) || (!(m.siteItems && m.siteItems[x.siteId]) && String(m.name || '').replace(/\s+/g, '').toLowerCase() === String(x.name || '').replace(/\s+/g, '').toLowerCase()))
        .map(([code]) => code)
    })).filter((x) => x.name)
    // 변동 기록: 누가(workerName)·언제(at)·몇 개(delta)·전→후·스캔/수동 여부까지 함께 내려줌.
    // undone=true 인 기록(스캔 직후 '되돌리기'로 취소된 것)은 통계에서 사용량으로 세지 않도록 표시를 같이 전달.
    const invLog = (data.inventoryLog || []).filter((l) => l.itemId && l.at).map((l) => ({
      id: l.id, itemId: l.itemId, siteId: l.siteId || null, site: siteName[l.siteId] || '', name: l.itemName || '',
      qty: Number(l.qty) || 0, at: l.at,
      delta: l.delta != null ? Number(l.delta) : null, before: l.before != null ? Number(l.before) : null,
      kind: l.kind || '', source: l.source || '', who: l.workerName || '', barcode: l.barcode || '',
      undone: !!l.undone, undoOf: l.undoOf || null
    }))

    const sites = [HQ, ...(data.sites || [])].map((s) => ({ id: s.id, name: s.name })).filter((s) => s.name)

    return new Response(JSON.stringify({ rows, inventory, invLog, sites, generatedAt: new Date().toISOString() }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    })
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
}

