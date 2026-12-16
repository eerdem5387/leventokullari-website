'use client'

// KALICI ÇÖZÜM: Static generation'ı kapat
export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import {
  ShoppingCart,
  Eye,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle,
  AlertTriangle,
  Search,
  Link2,
  Landmark,
  RefreshCw,
  Ban
} from 'lucide-react'

type PaymentViewState =
  | 'PAID'
  | 'PAID_DUPLICATE'
  | 'PAID_IN_OTHER_ORDER'
  | 'NEEDS_REVIEW'
  | 'DECLINED'
  | 'ABANDONED'
  | 'AWAITING'
  | 'CANCELLED'

interface PaymentView {
  state: PaymentViewState
  label: string
  detail?: string
  relatedOrderNumbers?: string[]
}

interface Order {
  id: string
  orderNumber: string
  status: string
  paymentStatus: string
  finalAmount: number | string
  createdAt: string
  notes?: string | null
  paymentAttempts?: number
  paymentView?: PaymentView
  students?: string[]
  user: {
    name: string
    email: string
  }
  items: Array<{
    id: string
    quantity: number
    product: {
      name: string
      images: string[]
    }
  }>
  _count?: {
    items: number
  }
}

const UNPAID_STATES: PaymentViewState[] = ['DECLINED', 'ABANDONED', 'AWAITING']
const REVIEW_STATES: PaymentViewState[] = ['NEEDS_REVIEW', 'PAID_DUPLICATE']

const TABS: { id: string; label: string; states?: PaymentViewState[] }[] = [
  { id: 'all', label: 'Tümü' },
  { id: 'paid', label: 'Ödendi', states: ['PAID', 'PAID_DUPLICATE'] },
  { id: 'unpaid', label: 'Ödenmedi', states: UNPAID_STATES },
  { id: 'review', label: 'Kontrol Gerekli', states: REVIEW_STATES },
  { id: 'other', label: 'Başka Siparişte Ödendi', states: ['PAID_IN_OTHER_ORDER'] },
  { id: 'cancelled', label: 'İptal', states: ['CANCELLED'] },
]

const VIEW_STYLE: Record<PaymentViewState, { color: string; icon: any }> = {
  PAID: { color: 'bg-green-50 text-green-700 border-green-200', icon: CheckCircle2 },
  PAID_DUPLICATE: { color: 'bg-orange-50 text-orange-700 border-orange-200', icon: AlertTriangle },
  PAID_IN_OTHER_ORDER: { color: 'bg-gray-50 text-gray-600 border-gray-200', icon: Link2 },
  NEEDS_REVIEW: { color: 'bg-orange-50 text-orange-700 border-orange-200', icon: AlertTriangle },
  DECLINED: { color: 'bg-red-50 text-red-700 border-red-200', icon: XCircle },
  ABANDONED: { color: 'bg-yellow-50 text-yellow-800 border-yellow-200', icon: Clock },
  AWAITING: { color: 'bg-blue-50 text-blue-700 border-blue-200', icon: Clock },
  CANCELLED: { color: 'bg-gray-100 text-gray-600 border-gray-200', icon: Ban },
}

const formatTL = (v: number | string) =>
  `₺${Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`

function PaymentBadge({ view }: { view?: PaymentView }) {
  if (!view) return null
  const style = VIEW_STYLE[view.state]
  const Icon = style.icon
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${style.color}`}>
      <Icon className="w-3 h-3 mr-1.5" />
      {view.label}
    </span>
  )
}

function PaymentDetail({ view }: { view?: PaymentView }) {
  if (!view || (!view.detail && !view.relatedOrderNumbers?.length)) return null
  return (
    <div className="mt-1 text-xs text-gray-500 max-w-xs">
      {view.state !== 'PAID' && view.detail && <div>{view.detail}</div>}
      {view.relatedOrderNumbers && view.relatedOrderNumbers.length > 0 && (
        <div className="mt-0.5 font-medium text-gray-600">
          {view.state === 'PAID_IN_OTHER_ORDER' ? 'Ödendiği sipariş: ' : 'Diğer ödeme: '}
          {view.relatedOrderNumbers.map(n => `#${n}`).join(', ')}
        </div>
      )}
    </div>
  )
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [activeTab, setActiveTab] = useState('all')
  const [hideSuperseded, setHideSuperseded] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [itemsPerPage] = useState(15)
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [syncState, setSyncState] = useState<{ running: boolean; message: string }>({ running: false, message: '' })

  const getToken = () => localStorage.getItem('token')

  const fetchOrders = async () => {
    try {
      setIsLoading(true)
      setLoadError('')
      const token = getToken()
      if (!token) return

      const response = await fetch('/api/admin/orders', {
        headers: { 'Authorization': `Bearer ${token}` },
        cache: 'no-store'
      })

      if (response.ok) {
        const data = await response.json()
        if (Array.isArray(data)) setOrders(data)
      } else {
        const err = await response.json().catch(() => ({}))
        setLoadError(err.error || 'Siparişler yüklenemedi')
      }
    } catch (error) {
      console.error('Error:', error)
      setLoadError('Siparişler yüklenemedi')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    fetchOrders()
  }, [])

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const tab of TABS) {
      c[tab.id] = tab.states
        ? orders.filter(o => o.paymentView && tab.states!.includes(o.paymentView.state)).length
        : orders.length
    }
    return c
  }, [orders])

  const stats = useMemo(() => {
    const paid = orders.filter(o => o.paymentView?.state === 'PAID' || o.paymentView?.state === 'PAID_DUPLICATE')
    return {
      paidCount: paid.length,
      paidTotal: paid.reduce((s, o) => s + Number(o.finalAmount), 0),
      unpaid: counts.unpaid || 0,
      review: counts.review || 0
    }
  }, [orders, counts])

  const filteredOrders = useMemo(() => {
    let result = [...orders]
    const tab = TABS.find(t => t.id === activeTab)
    if (tab?.states) {
      result = result.filter(o => o.paymentView && tab.states!.includes(o.paymentView.state))
    } else if (hideSuperseded) {
      result = result.filter(o => o.paymentView?.state !== 'PAID_IN_OTHER_ORDER')
    }

    if (searchTerm) {
      const t = searchTerm.toLocaleLowerCase('tr-TR')
      result = result.filter(order =>
        order.orderNumber.toLocaleLowerCase('tr-TR').includes(t) ||
        order.user.name.toLocaleLowerCase('tr-TR').includes(t) ||
        order.user.email.toLocaleLowerCase('tr-TR').includes(t) ||
        (order.students || []).some(s => s.toLocaleLowerCase('tr-TR').includes(t))
      )
    }
    return result
  }, [orders, activeTab, hideSuperseded, searchTerm])

  useEffect(() => {
    setCurrentPage(1)
  }, [activeTab, hideSuperseded, searchTerm])

  // Pagination
  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage)
  const currentData = filteredOrders.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  )

  const canCheckBank = (o: Order) =>
    !!o.paymentView && ['DECLINED', 'ABANDONED', 'AWAITING', 'NEEDS_REVIEW'].includes(o.paymentView.state)

  const checkWithBank = async (order: Order) => {
    setCheckingId(order.id)
    try {
      const res = await fetch(`/api/admin/orders/${order.id}/bank-status`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${getToken()}` }
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Sorgu başarısız')

      const messages: Record<string, string> = {
        PAID: data.changed
          ? `#${order.orderNumber}: Banka ödemeyi ONAYLAMIŞ. Sipariş "Ödendi" olarak güncellendi.`
          : `#${order.orderNumber}: Banka ödemeyi onaylamış.`,
        NOT_PAID: `#${order.orderNumber}: Bankada başarılı ödeme yok (red/iptal). Sistemdeki durum doğru.`,
        NOT_FOUND: `#${order.orderNumber}: Bankada bu siparişe ait işlem yok. Veli ödeme adımını tamamlamamış.`,
        ERROR: `#${order.orderNumber}: Banka sorgulanamadı. ${data.bankMessage || data.message || ''}`
      }
      alert(messages[data.state] || JSON.stringify(data))
      if (data.changed) await fetchOrders()
    } catch (e: any) {
      alert(e?.message || 'Banka sorgusu yapılamadı')
    } finally {
      setCheckingId(null)
    }
  }

  const syncAllWithBank = async () => {
    if (!confirm('Son 60 gündeki ödenmemiş görünen siparişler tek tek Ziraat Bankası\'na sorulacak. Banka onaylamış olanlar otomatik "Ödendi" yapılacak. Devam edilsin mi?')) return
    setSyncState({ running: true, message: 'Bankaya soruluyor...' })
    let offset: number | null = 0
    let fixed = 0
    let processed = 0
    const fixedOrders: string[] = []
    try {
      while (offset !== null) {
        const res: Response = await fetch('/api/admin/orders/bank-sync', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ days: 60, offset })
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Sorgu başarısız')
        if (data.error) throw new Error(data.error)
        processed += data.processed
        fixed += data.fixed
        for (const r of data.results || []) if (r.changed) fixedOrders.push(r.orderNumber)
        setSyncState({ running: true, message: `${processed} / ${data.total} sipariş soruldu...` })
        offset = data.nextOffset
      }
      setSyncState({
        running: false,
        message: fixed > 0
          ? `${processed} sipariş soruldu. ${fixed} sipariş bankada ödenmiş çıktı ve düzeltildi: ${fixedOrders.map(n => '#' + n).join(', ')}`
          : `${processed} sipariş soruldu. Sistemle banka arasında fark bulunmadı.`
      })
      if (fixed > 0) await fetchOrders()
    } catch (e: any) {
      setSyncState({ running: false, message: `Banka sorgusu yapılamadı: ${e?.message || e}` })
    }
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 tracking-tight">Sipariş Yönetimi</h1>
          <p className="text-gray-500 mt-1">{filteredOrders.length} sipariş listeleniyor</p>
        </div>
        <button
          onClick={syncAllWithBank}
          disabled={syncState.running}
          className="inline-flex items-center px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 mr-2 ${syncState.running ? 'animate-spin' : ''}`} />
          Ödenmemişleri Bankadan Doğrula
        </button>
      </div>

      {loadError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">{loadError}</div>
      )}
      {syncState.message && (
        <div className="bg-blue-50 border border-blue-200 text-blue-800 text-sm rounded-lg p-3">{syncState.message}</div>
      )}

      {/* Özet */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
          <p className="text-xs text-gray-500">Ödenen sipariş</p>
          <p className="text-xl font-bold text-gray-900">{stats.paidCount}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
          <p className="text-xs text-gray-500">Tahsil edilen</p>
          <p className="text-xl font-bold text-gray-900">{formatTL(stats.paidTotal)}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
          <p className="text-xs text-gray-500">Ödenmemiş (başka siparişte de ödenmemiş)</p>
          <p className="text-xl font-bold text-red-600">{stats.unpaid}</p>
        </div>
        <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
          <p className="text-xs text-gray-500">Kontrol gerekli</p>
          <p className="text-xl font-bold text-orange-600">{stats.review}</p>
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 space-y-4">
        {/* Tabs */}
        <div className="flex overflow-x-auto pb-2 sm:pb-0 gap-2 no-scrollbar">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                activeTab === tab.id
                  ? 'bg-gray-900 text-white shadow-md'
                  : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
              }`}
            >
              {tab.label} <span className="opacity-70">({counts[tab.id] || 0})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
            <input
              type="text"
              placeholder="Sipariş No, Veli Adı, E-posta veya Öğrenci ara..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
            />
          </div>
          {activeTab === 'all' && (
            <label className="inline-flex items-center text-sm text-gray-600 whitespace-nowrap">
              <input
                type="checkbox"
                checked={hideSuperseded}
                onChange={(e) => setHideSuperseded(e.target.checked)}
                className="mr-2 rounded"
              />
              Sonradan başka siparişte ödenen denemeleri gizle
            </label>
          )}
        </div>
      </div>

      {/* Table / Cards */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 font-semibold text-gray-600">Sipariş No</th>
                <th className="px-6 py-4 font-semibold text-gray-600">Veli</th>
                <th className="px-6 py-4 font-semibold text-gray-600">Öğrenci / Ürün</th>
                <th className="px-6 py-4 font-semibold text-gray-600">Tutar</th>
                <th className="px-6 py-4 font-semibold text-gray-600">Ödeme</th>
                <th className="px-6 py-4 font-semibold text-gray-600">Tarih</th>
                <th className="px-6 py-4 font-semibold text-gray-600 text-right">İşlem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {currentData.length > 0 ? (
                currentData.map((order) => (
                  <tr
                    key={order.id}
                    className={`hover:bg-blue-50/30 transition-colors group cursor-pointer ${
                      order.paymentView?.state === 'PAID_IN_OTHER_ORDER' ? 'opacity-60' : ''
                    }`}
                    onClick={() => window.location.href = `/admin/orders/${order.id}`}
                  >
                    <td className="px-6 py-4 font-medium text-gray-900 align-top">
                      #{order.orderNumber}
                      <div className="text-xs text-gray-500 font-normal mt-0.5">
                        {order._count?.items || order.items.length} ürün
                        {order.paymentAttempts ? ` • ${order.paymentAttempts} ödeme denemesi` : ''}
                      </div>
                    </td>
                    <td className="px-6 py-4 align-top">
                      <div className="font-medium text-gray-900">{order.user.name}</div>
                      <div className="text-xs text-gray-500">{order.user.email}</div>
                    </td>
                    <td className="px-6 py-4 align-top">
                      {order.students && order.students.length > 0 && (
                        <div className="font-medium text-gray-900">{order.students.join(', ')}</div>
                      )}
                      <div className="text-xs text-gray-500">
                        {Array.from(new Set(order.items.map(i => i.product?.name))).join(', ')}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-medium text-gray-900 align-top whitespace-nowrap">
                      {formatTL(order.finalAmount)}
                    </td>
                    <td className="px-6 py-4 align-top">
                      <PaymentBadge view={order.paymentView} />
                      <PaymentDetail view={order.paymentView} />
                    </td>
                    <td className="px-6 py-4 text-gray-500 align-top whitespace-nowrap">
                      {new Date(order.createdAt).toLocaleDateString('tr-TR')}
                      <div className="text-xs text-gray-400">
                        {new Date(order.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right align-top whitespace-nowrap">
                      {canCheckBank(order) && (
                        <button
                          title="Bankadan doğrula"
                          onClick={(e) => { e.stopPropagation(); checkWithBank(order) }}
                          disabled={checkingId === order.id}
                          className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition-colors disabled:opacity-50"
                        >
                          {checkingId === order.id
                            ? <RefreshCw className="w-4 h-4 animate-spin" />
                            : <Landmark className="w-4 h-4" />}
                        </button>
                      )}
                      <Link
                        href={`/admin/orders/${order.id}`}
                        className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-gray-100 text-gray-400 hover:text-gray-600 transition-colors"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Eye className="w-4 h-4" />
                      </Link>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-gray-500">
                    <div className="flex flex-col items-center justify-center">
                      <ShoppingCart className="h-10 w-10 text-gray-300 mb-3" />
                      <p>Sipariş bulunamadı.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-gray-100">
          {currentData.length > 0 ? (
            currentData.map((order) => (
              <div
                key={order.id}
                onClick={() => window.location.href = `/admin/orders/${order.id}`}
                className={`w-full text-left px-4 py-3 flex flex-col gap-2 active:bg-gray-50 ${
                  order.paymentView?.state === 'PAID_IN_OTHER_ORDER' ? 'opacity-60' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">#{order.orderNumber}</p>
                    <p className="text-xs text-gray-500">
                      {(order.students || []).join(', ') || `${order._count?.items || order.items.length} ürün`} • {formatTL(order.finalAmount)}
                    </p>
                  </div>
                  <PaymentBadge view={order.paymentView} />
                </div>
                <div className="flex justify-between items-center text-xs text-gray-500">
                  <span>{order.user.name}</span>
                  <span>
                    {new Date(order.createdAt).toLocaleDateString('tr-TR')}{' '}
                    {new Date(order.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <PaymentDetail view={order.paymentView} />
                {canCheckBank(order) && (
                  <button
                    onClick={(e) => { e.stopPropagation(); checkWithBank(order) }}
                    disabled={checkingId === order.id}
                    className="self-start inline-flex items-center text-xs text-blue-600"
                  >
                    <Landmark className="h-3 w-3 mr-1" />
                    {checkingId === order.id ? 'Soruluyor...' : 'Bankadan doğrula'}
                  </button>
                )}
              </div>
            ))
          ) : (
            <div className="px-4 py-8 text-center text-gray-500">
              <div className="flex flex-col items-center justify-center">
                <ShoppingCart className="h-10 w-10 text-gray-300 mb-3" />
                <p>Sipariş bulunamadı.</p>
              </div>
            </div>
          )}
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="bg-gray-50 px-6 py-4 border-t border-gray-100 flex items-center justify-between">
            <div className="text-sm text-gray-500">
              Sayfa <span className="font-medium text-gray-900">{currentPage}</span> / {totalPages}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setCurrentPage(Math.max(1, currentPage - 1))}
                disabled={currentPage === 1}
                className="px-4 py-2 border border-gray-300 rounded-lg bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Önceki
              </button>
              <button
                onClick={() => setCurrentPage(Math.min(totalPages, currentPage + 1))}
                disabled={currentPage === totalPages}
                className="px-4 py-2 border border-gray-300 rounded-lg bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                Sonraki
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Açıklama */}
      <div className="text-xs text-gray-500 space-y-1 bg-white rounded-xl border border-gray-100 p-4">
        <p><b>Ödendi:</b> Banka ödemeyi onayladı. <b>Banka reddetti:</b> Kart reddedildi, ödeme alınmadı (sebep altında yazar).</p>
        <p><b>Ödeme yapılmadı:</b> Veli ödeme adımını tamamlamadı. <b>Başka siparişte ödendi:</b> Bu deneme başarısız oldu ama aynı öğrenci için ödeme daha sonra alındı; işlem gerekmez.</p>
        <p><b>Kontrol gerekli / Mükerrer ödeme:</b> Para çekilmiş ama sipariş onaylanmamış ya da aynı öğrenci için iki kez ödeme alınmış; Sanal POS panelinden kontrol edip gerekirse iade edin.</p>
      </div>
    </div>
  )
}
