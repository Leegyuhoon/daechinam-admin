// iCal(.ics) 만들기 — 캘린더 구독 주소와 네이버 캘린더(CalDAV) 보내기에서 함께 사용

export const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

// 한 줄 75바이트 넘으면 접기
export function fold(line) {
  const enc = new TextEncoder()
  if (enc.encode(line).length <= 75) return line
  const out = []
  let cur = ''
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ch
    } else cur += ch
  }
  out.push(cur)
  return out.join('\r\n ')
}

const ymd = (d) => d.replace(/-/g, '')
export const addDay = (d, n = 1) => {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
const stamp = (iso) => (iso || new Date().toISOString()).replace(/[-:]/g, '').replace(/\.\d+/, '').replace(/Z?$/, 'Z')

export function eventLines({ uid, start, end, summary, description, location, updatedAt }) {
  return [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp(updatedAt)}`,
    `DTSTART;VALUE=DATE:${ymd(start)}`,
    `DTEND;VALUE=DATE:${ymd(end)}`,
    `SUMMARY:${esc(summary)}`,
    description ? `DESCRIPTION:${esc(description)}` : null,
    location ? `LOCATION:${esc(location)}` : null,
    'TRANSP:TRANSPARENT',
    'END:VEVENT'
  ].filter(Boolean)
}

export function calendarText(events, { name, feed = false } = {}) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ELC Daechinam//Admin//KO',
    'CALSCALE:GREGORIAN',
    ...(feed ? ['METHOD:PUBLISH', `X-WR-CALNAME:${esc(name)}`, 'X-WR-TIMEZONE:Asia/Seoul', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'] : []),
    ...events.flat(),
    'END:VCALENDAR'
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

// 정기 현장 일정(점검·서비스·미팅) → 일정 정보
// 제목은 사이트 달력과 같이 "[구분] 현장명"만, 내용은 일정을 눌렀을 때 간략히
const oneLine = (t) =>
  String(t || '')
    .split('\n')
    .map((l) => l.replace(/^\s*[-·•]\s*/, '').trim())
    .filter(Boolean)
    .join(', ')
export function visitEvent(v, s) {
  const label = v.type === 'service' ? '서비스' : v.type === 'meeting' ? '미팅' : '점검'
  const what = `[${label}] ${s.name}`
  const head =
    v.type === 'service'
      ? `서비스: ${v.serviceName || ''}`
      : v.type === 'meeting'
        ? [`미팅${v.time ? ` ${v.time}` : ''}${v.topic ? ` · ${v.topic}` : ''}`, v.attendees ? `참석: ${v.attendees}` : ''].filter(Boolean).join('\n')
        : '정기 점검 방문'
  const desc = [
    head,
    v.status === 'done' ? '상태: 완료' : '상태: 예정',
    v.good ? `양호: ${oneLine(v.good)}` : '',
    v.lacking ? `부족: ${oneLine(v.lacking)}` : '',
    v.improve ? `개선·조치: ${oneLine(v.improve)}` : '',
    v.discussion ? `협의: ${oneLine(v.discussion)}` : '',
    v.followUp ? `후속: ${oneLine(v.followUp)}` : '',
    v.memo ? `메모: ${oneLine(v.memo)}` : '',
    s.workHours ? `근무 시간: ${s.workHours}` : '',
    s.teamLeaderName ? `현장 팀장: ${s.teamLeaderName}${s.teamLeaderPhone ? ` ${s.teamLeaderPhone}` : ''}` : '',
    s.contactName ? `업체 담당: ${s.contactName}${s.contactPhone ? ` ${s.contactPhone}` : ''}` : '',
    '(대치남 관리 사이트 자동 등록 — 수정은 사이트에서)'
  ]
    .filter(Boolean)
    .join('\n')
  return {
    uid: `visit-${v.id}@daechinam`,
    start: v.date,
    end: addDay(v.date),
    summary: what + (v.status === 'done' ? ' (완료)' : ''),
    description: desc,
    location: s.address || '',
    updatedAt: v.updatedAt || v.createdAt
  }
}

// 일회성 현장 → 일정 정보
export function spotEvent(j) {
  const people = [j.employeeCount ? `직원 ${j.employeeCount}명` : '', j.dayWorkerCount ? `일용직 ${j.dayWorkerCount}명` : ''].filter(Boolean).join(' · ')
  return {
    uid: `spot-${j.id}@daechinam`,
    start: j.date,
    end: addDay(j.endDate || j.date),
    summary: `[일회성] ${j.siteName}${j.days > 1 ? ` (${j.days}일)` : ''}`,
    description: [people, j.workDescription ? `작업: ${j.workDescription}` : '', '(대치남 통합 관리 사이트에서 자동 등록 — 수정은 사이트에서)'].filter(Boolean).join('\n'),
    updatedAt: j.updatedAt || j.createdAt
  }
}
