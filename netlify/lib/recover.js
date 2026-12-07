// 사라진 정기 현장 일정 되살리기
//  1) 변경 기록(history-visits)에 남은 마지막 내용 — 내용이 가장 정확함
//  2) 네이버 캘린더에 들어가 있는 일정 — 기록에 없을 때 일정 설명에서 내용을 다시 읽어 냄
// 직접 삭제한 일정(삭제 기록이 있는 것)은 되살리지 않음

const unesc = (s) =>
  String(s || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\([,;\\])/g, '$1')

function icsField(text, name) {
  const unfolded = String(text).replace(/\r?\n[ \t]/g, '')
  const m = unfolded.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, 'm'))
  return m ? m[1].replace(/\r$/, '') : ''
}

// 네이버 일정 하나 → 사이트 일정
export function visitFromIcs(text, sites) {
  const uid = icsField(text, 'UID')
  const id = (uid.match(/^visit-(.+)@daechinam$/) || [])[1]
  if (!id) return null
  const d = icsField(text, 'DTSTART').replace(/T.*/, '')
  if (!/^\d{8}$/.test(d)) return null
  const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
  const summary = unesc(icsField(text, 'SUMMARY')).trim()
  const sm = summary.match(/^\[(점검|서비스|미팅)\]\s*(.+?)(\s*\(완료\))?$/)
  if (!sm) return null
  const type = sm[1] === '서비스' ? 'service' : sm[1] === '미팅' ? 'meeting' : 'inspection'
  const siteName = sm[2].trim()
  const site = sites.find((s) => s.name === siteName) || sites.find((s) => s.name.replace(/\s/g, '') === siteName.replace(/\s/g, ''))
  const lines = unesc(icsField(text, 'DESCRIPTION')).split('\n')
  const take = (prefix) => {
    const l = lines.find((x) => x.startsWith(prefix))
    return l ? l.slice(prefix.length).trim() : ''
  }
  const stamp = icsField(text, 'DTSTAMP')
  const at = /^\d{8}T\d{6}Z$/.test(stamp)
    ? `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}.000Z`
    : new Date().toISOString()
  const v = {
    id,
    siteId: site?.id || '',
    date,
    type,
    status: sm[3] || take('상태:') === '완료' ? 'done' : 'planned',
    memo: take('메모:'),
    createdAt: at,
    restoredFrom: 'naver'
  }
  if (type === 'inspection') Object.assign(v, { good: take('양호:'), lacking: take('부족:'), improve: take('개선·조치:') })
  if (type === 'service') {
    const name = take('서비스:')
    v.serviceName = name
    v.serviceId = (site?.services || []).find((x) => x.name === name)?.id || ''
  }
  if (type === 'meeting') {
    const head = lines.find((x) => x.startsWith('미팅')) || ''
    const hm = head.match(/^미팅(?:\s+(\d{1,2}:\d{2}))?(?:\s*·\s*(.*))?$/)
    Object.assign(v, {
      time: hm?.[1] || '',
      topic: (hm?.[2] || '').trim(),
      attendees: take('참석:'),
      discussion: take('협의:'),
      followUp: take('후속:'),
      showInReport: true
    })
  }
  return { visit: v, siteName, siteFound: !!site }
}

// 지금 목록에 없는 일정 찾기
export function findMissing({ visits, history, icsList, sites }) {
  const have = new Set(visits.map((v) => v.id))
  const deleted = new Set()
  const lastHist = new Map()
  for (const h of history || []) {
    const id = h?.item?.id
    if (!id) continue
    if (h.reason === 'delete') deleted.add(id)
    else lastHist.set(id, h.item)
  }
  const found = new Map()
  for (const [id, item] of lastHist) {
    if (have.has(id) || deleted.has(id)) continue
    const site = sites.find((s) => s.id === item.siteId)
    found.set(id, { visit: { ...item, restoredFrom: 'history' }, siteName: site?.name || '', siteFound: !!site, source: '변경 기록' })
  }
  for (const text of icsList || []) {
    const r = visitFromIcs(text, sites)
    if (!r || have.has(r.visit.id) || deleted.has(r.visit.id) || found.has(r.visit.id)) continue
    if (r.visit.type === 'service' && !r.visit.serviceId && !r.visit.serviceName) continue
    found.set(r.visit.id, { ...r, source: '네이버 캘린더' })
  }
  return [...found.values()].sort((a, b) => a.visit.date.localeCompare(b.visit.date))
}
