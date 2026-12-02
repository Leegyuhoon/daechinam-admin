// 불러오는 동안 보여 주는 DAECHINAM 글씨 — 회색 글씨 위로 포인트 색(골드)이 흘러가며 바뀜
// size 'md'(화면 전체를 불러올 때): 화면 한가운데 / 'sm'(카드·목록 안): 그 자리에 작게
// tone은 예전 호출과 호환용 ('dark' | 'light') — 바탕이 밝든 어둡든 보이도록 회색 톤만 조절
export default function LoadingBar({ tone = 'light', size = 'md', className = '' }) {
  const mark = <span className={`brand-loader ${size === 'sm' ? 'brand-loader-sm' : ''} ${tone === 'dark' ? 'brand-loader-dark' : ''}`} />
  if (size === 'sm')
    return (
      <div className={`flex justify-center py-3 ${className.replace(/!?py-\S+/g, '')}`} role="status" aria-label="불러오는 중">
        {mark}
      </div>
    )
  // 관리자 화면은 왼쪽 메뉴(256px)를 뺀 본문 한가운데, 업체 화면 등 메뉴가 없으면 화면 한가운데
  const hasSidebar = typeof document !== 'undefined' && !!document.querySelector('aside')
  return (
    <div className={`pointer-events-none fixed inset-0 z-40 flex items-center justify-center ${hasSidebar ? 'md:pl-64' : ''}`} role="status" aria-label="불러오는 중">
      {mark}
    </div>
  )
}
