import type { Locale } from '../i18n'

export type Flow = 'sale' | 'cost' | 'payout'
export type FlowDay = {day: string; paid: number; income: number; refund: number; payout: number}
export type JournalEntry = {
  id: string
  kind: 'sale' | 'refund' | 'payout'
  title: string
  amount: number
  fee: number
  share: number
  at: number
  state: string
  note: string
  frozen: number
}
export type Statement = {
  paid: number; refunded: number; shareBeforeRefunds: number; reversed: number; fees: number
  salesCount: number; days: FlowDay[]; entries: JournalEntry[]; total: number
}

export const series = ['sale', 'cost', 'payout'] as const
export const yuan = (cents: number) =>
  '¥' + (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Originating sales book the fee once. Only the creator share is reversed on a refund.
// Payouts move the balance and must never enter expenses a second time.
export function flowDays(rows: FlowDay[], count: number, now = Date.now()) {
  const byDay = new Map(rows.map(row => [row.day, row]))
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(now + 8 * 3600_000 - (count - i - 1) * 86400_000).toISOString().slice(0,10)
    const row = byDay.get(day)
    return {
      day, sale: row?.paid ?? 0,
      cost: row ? row.paid - row.income + row.refund : 0,
      payout: row?.payout ?? 0,
    }
  })
}

export function ledger(entries: JournalEntry[]) {
  return entries.flatMap(entry => {
    const debit = entry.kind === 'payout' ? entry.state === 'done' : entry.kind === 'refund'
    const lines = [{
      entry, type: entry.kind, flow: entry.kind === 'refund' ? 'cost' as const : entry.kind,
      value: entry.kind === 'refund' ? entry.share : entry.amount,
      sign: debit ? '−' : entry.kind === 'sale' ? '+' : '',
    }] as { entry: JournalEntry; type: JournalEntry['kind'] | 'fee'; flow: Flow; value: number; sign: string }[]
    if (entry.kind === 'sale' && entry.fee > 0) {
      lines.push({entry, type: 'fee', flow: 'cost', value: entry.fee, sign: '−'})
    }
    return lines
  })
}

const labels = {
  available:'可提现余额|Available balance|출금 가능 잔액|出金可能額|Çekilebilir bakiye',
  demo:'演示账本|Demo wallet|데모 지갑|デモ口座|Demo cüzdan',
  sale:'销售收入|Sales|판매 수입|売上|Satışlar',
  cost:'支出|Expenses|지출|支出|Giderler',
  payout:'提现|Payouts|출금|出金|Para çekme',
  paidOut:'已提现|Paid out|출금 완료|出金済み|Ödenen',
  pending:'提现审核中|Payout pending|출금 심사 중|出金申請中|İncelemede',
  hold:'退款冻结|Refund hold|환불 보류|返金保留|Bloke iade',
  salesCount:'支付笔数|Paid orders|결제 건수|決済件数|Ödenen sipariş',
  fee:'平台分成|Platform fee|플랫폼 수수료|プラットフォーム手数料|Platform payı',
  refund:'退款冲回|Reversed earnings|수익 환수|返金による控除|İade kesintisi',
  share:'订单分成|Original share|주문 수익|当初の取り分|Sipariş payı',
  full:'全部提现|Withdraw all|전액 출금|全額出金|Tümünü çek',
  earnings:'累计净收益|Net earnings|누적 순수익|累計純収益|Toplam net kazanç',
  personal:'个人净消费|Personal purchases, net|개인 순지출|個人の純購入額|Net kişisel harcama',
  separate:'不从创作收益扣除|Separate from earnings|창작 수익과 별도|収益とは別会計|Kazançtan düşülmez',
  trend:'收支走势|Cash flow|수입과 지출|収支の推移|Nakit akışı',
  period:'统计周期|Period|기간|期間|Dönem',
  days90:'近 90 天|90 days|90일|90日|90 gün',
  lines:'收支流水|Transactions|거래 내역|取引履歴|Hesap hareketleri',
  how:'查看计算过程|How it adds up|계산 보기|計算の内訳|Hesaplamayı göster',
  costs:'平台分成和退款冲回计入支出，提现不重复扣减收益。|Expenses include fees and reversed earnings. Payouts do not reduce earnings.|지출에는 수수료와 환수액이 포함되며 출금액은 수익에서 다시 빼지 않습니다.|支出は手数料と返金による控除の合計です。出金額は収益から差し引きません。|Giderler platform payı ve iade kesintilerini içerir. Çekimler kazançtan tekrar düşülmez.',
  calc:'余额计算|Balance breakdown|잔액 계산|残高の内訳|Bakiye hesabı',
  bank:'提现申请|Payout request|출금 신청|出金申請|Para çekme talebi',
  ref:'订单编号|Order ID|주문 번호|注文番号|Sipariş numarası',
  unknown:'时间未记录|Date not recorded|기록 시간 없음|日時の記録なし|Tarih kaydı yok',
  search:'搜索作品、编号或备注|Search work, ID or note|작품, 번호, 메모 검색|作品・番号・メモを検索|Eser, numara veya not ara',
  none:'没有匹配的流水|No matching transactions|일치하는 거래 없음|該当する取引はありません|Eşleşen işlem yok',
  reason:'未扣款|Not debited|차감되지 않음|引き落としなし|Düşülmedi',
  first:'最近 200 笔交易|Latest 200 transactions|최근 거래 200건|直近の取引200件|Son 200 işlem',
  empty:'该时段暂无收支|No activity in this period|이 기간에 거래 없음|期間中の取引はありません|Bu dönemde hareket yok',
  date:'日期|Date|날짜|日付|Tarih',
  request:'本次申请|Requested amount|신청 금액|今回の申請額|Talep tutarı',
  after:'申请后可提现|Available after request|신청 후 잔액|申請後の出金可能額|Talep sonrası bakiye',
  min:'最低申请金额|Minimum payout|최소 출금액|最低申請額|Minimum tutar',
  searchLabel:'筛选流水|Filter transactions|거래 필터|取引を絞り込む|İşlemleri filtrele',
  select:'选择日期查看当日的收支|Select a day to see transactions|날짜를 선택해 수입과 지출 보기|日付を選択して収支を確認|Günlük hareketler için tarih seç',
  summary:'恢复周期汇总|Show period total|기간 합계 보기|期間合計に戻す|Dönem toplamına dön',
}
export function incomeWords(locale: Locale) {
  const col = {zh:0,en:1,ko:2,ja:3,tr:4}[locale]
  return Object.fromEntries(Object.entries(labels).map(([k, v]) => [k, v.split('|')[col]])) as Record<keyof typeof labels, string>
}
