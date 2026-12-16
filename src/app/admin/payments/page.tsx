'use client'

// KALICI ÇÖZÜM: Static generation'ı kapat
export const dynamic = 'force-dynamic'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { CreditCard, DollarSign, AlertCircle, CheckCircle2, Search } from 'lucide-react'

interface PaymentView {
  state: string
  label: string
  detail?: string
  relatedOrderNumbers?: string[]
}

interface Payment {
  id: string
  orderId: string
  amount: number
  method: string
  status: string
  transactionId?: string | null
  createdAt: string
  errorMessage?: string
  installments?: string
  order: {
    orderNumber: string
    paymentStatus: string
    paymentView?: PaymentView
    user: {
      name: string
      email: string
    }
    items: Array<{
      id: string
      product: {
        name: string
      }
      variation?: {
        attributes: Array<{
          attributeValue: {
            value: string
            attribute: {
              name: string
            }
          }
        }>
      } | null
    }>
  }
}

const FILTERS = [
  { id: 'all', label: 'Tümü' },
  { id: 'success', label: 'Başarılı' },
  { id: 'failed-open', label: 'Başarısız (hâlâ ödenmemiş)' },
  { id: 'failed-resolved', label: 'Başarısız (sonradan ödendi)' },
]

const formatTL = (v: number) => `₺${v.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`

// Başarısız bir denemenin ardından öğrencinin ödemesi alındı mı?
const isResolved = (p: Payment) => {
  const s = p.order.paymentView?.state
  return s === 'PAID' || s === 'PAID_DUPLICATE' || s === 'PAID_IN_OTHER_ORDER'
}

export default function AdminPaymentsPage() {
  const [payments, setPayments] = useState<Payment[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const perPage = 20

  useEffect(() => {
    const fetchPayments = async () => {
      try {
        const token = localStorage.getItem('token')
        if (!token) {
          setLoadError('Oturum bulunamadı, lütfen tekrar giriş yapın.')
          return
        }

        const response = await fetch('/api/payments', {
          headers: { 'Authorization': `Bearer ${token}` },
          cache: 'no-store'
        })

        if (response.ok) {
          const data = await response.json()
          setPayments(Array.isArray(data) ? data : [])
        } else {
          const err = await response.json().catch(() => ({}))
          setLoadError(err.error || `Ödemeler yüklenemedi (${response.status})`)
        }
      } catch (error) {
        console.error('Error fetching payments:', error)
        setLoadError('Ödemeler yüklenemedi')
      } finally {
        setIsLoading(false)
      }
    }

    fetchPayments()
  }, [])

  const stats = useMemo(() => {
    const ok = payments.filter(p => p.status === 'COMPLETED')
    const failed = payments.filter(p => p.status === 'FAILED')
    return {
      successCount: ok.length,
      revenue: ok.reduce((s, p) => s + p.amount, 0),
      failedOpen: failed.filter(p => !isResolved(p)).length,
      failedResolved: failed.filter(p => isResolved(p)).length
    }
  }, [payments])

  const filtered = useMemo(() => {
    let r = payments
    if (filter === 'success') r = r.filter(p => p.status === 'COMPLETED')
    if (filter === 'failed-open') r = r.filter(p => p.status === 'FAILED' && !isResolved(p))
    if (filter === 'failed-resolved') r = r.filter(p => p.status === 'FAILED' && isResolved(p))
    if (search) {
      const t = search.toLocaleLowerCase('tr-TR')
      r = r.filter(p =>
        p.order.orderNumber.toLocaleLowerCase('tr-TR').includes(t) ||
        p.order.user.name.toLocaleLowerCase('tr-TR').includes(t) ||
        p.order.user.email.toLocaleLowerCase('tr-TR').includes(t) ||
        (p.transactionId || '').toLocaleLowerCase('tr-TR').includes(t) ||
        p.order.items.some(i => i.variation?.attributes.some(a => a.attributeValue.value.toLocaleLowerCase('tr-TR').includes(t)))
      )
    }
    return r
  }, [payments, filter, search])

  useEffect(() => setPage(1), [filter, search])
  const totalPages = Math.ceil(filtered.length / perPage)
  const pageData = filtered.slice((page - 1) * perPage, page * perPage)

  const students = (p: Payment) =>
    p.order.items.flatMap(i => i.variation?.attributes.map(a => a.attributeValue.value) || []).join(', ')

  const StatusCell = ({ p }: { p: Payment }) => {
    if (p.status === 'COMPLETED') {
      return (
        <span className="inline-flex px-2 py-1 text-xs font-semibold rounded-full bg-green-100 text-green-800">
          Başarılı
        </span>
      )
    }
    const resolved = isResolved(p)
    return (
      <div>
        <span className="inline-flex px-2 py-1 text-xs font-semibold rounded-full bg-red-100 text-red-800">
          Başarısız
        </span>
        {p.errorMessage && <div className="text-xs text-red-700 mt-1 max-w-xs">{p.errorMessage}</div>}
        {resolved ? (
          <div className="text-xs text-green-700 mt-1">
            ✓ Ödeme sonradan alındı
            {p.order.paymentView?.relatedOrderNumbers?.length
              ? ` (#${p.order.paymentView.relatedOrderNumbers.join(', #')})`
              : ''}
          </div>
        ) : (
          <div className="text-xs text-gray-500 mt-1">Bu öğrenci için henüz ödeme yok</div>
        )}
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Ödemeler</h1>
        <p className="text-sm sm:text-base text-gray-600">
          Bankaya yapılan her ödeme denemesi burada listelenir. Başarısız denemelerin altında, öğrencinin ödemesinin sonradan alınıp alınmadığı yazar.
        </p>
      </div>

      {loadError && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3">{loadError}</div>
      )}

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-6">
        <div className="bg-white p-4 rounded-lg shadow-sm border">
          <div className="flex items-center">
            <div className="p-2 bg-green-100 rounded-lg"><CheckCircle2 className="h-5 w-5 text-green-600" /></div>
            <div className="ml-3">
              <p className="text-xs sm:text-sm text-gray-600">Başarılı ödeme</p>
              <p className="text-lg sm:text-2xl font-bold text-gray-900">{stats.successCount}</p>
            </div>
          </div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow-sm border">
          <div className="flex items-center">
            <div className="p-2 bg-blue-100 rounded-lg"><DollarSign className="h-5 w-5 text-blue-600" /></div>
            <div className="ml-3">
              <p className="text-xs sm:text-sm text-gray-600">Tahsilat</p>
              <p className="text-lg sm:text-2xl font-bold text-gray-900">{formatTL(stats.revenue)}</p>
            </div>
          </div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow-sm border">
          <div className="flex items-center">
            <div className="p-2 bg-red-100 rounded-lg"><AlertCircle className="h-5 w-5 text-red-600" /></div>
            <div className="ml-3">
              <p className="text-xs sm:text-sm text-gray-600">Başarısız, hâlâ ödenmemiş</p>
              <p className="text-lg sm:text-2xl font-bold text-red-600">{stats.failedOpen}</p>
            </div>
          </div>
        </div>
        <div className="bg-white p-4 rounded-lg shadow-sm border">
          <div className="flex items-center">
            <div className="p-2 bg-gray-100 rounded-lg"><CreditCard className="h-5 w-5 text-gray-600" /></div>
            <div className="ml-3">
              <p className="text-xs sm:text-sm text-gray-600">Başarısız, sonradan ödendi</p>
              <p className="text-lg sm:text-2xl font-bold text-gray-900">{stats.failedResolved}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filtreler */}
      <div className="bg-white p-4 rounded-lg shadow-sm border space-y-3">
        <div className="flex overflow-x-auto gap-2">
          {FILTERS.map(f => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap ${
                filter === f.id ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Sipariş No, Veli, E-posta, Öğrenci veya Banka İşlem No ara..."
            className="w-full pl-10 pr-4 py-2.5 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>
      </div>

      {/* Payments Table - Desktop */}
      <div className="bg-white rounded-lg shadow-sm border overflow-hidden hidden lg:block">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Tarih</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Sipariş</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Öğrenci / Ürün</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Veli</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Tutar</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase">Sonuç</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {pageData.length > 0 ? (
                pageData.map((payment) => (
                  <tr key={payment.id} className={`hover:bg-gray-50 align-top ${payment.status === 'FAILED' && isResolved(payment) ? 'opacity-70' : ''}`}>
                    <td className="px-4 py-4 whitespace-nowrap text-sm text-gray-600">
                      {new Date(payment.createdAt).toLocaleDateString('tr-TR')}
                      <div className="text-xs text-gray-400">
                        {new Date(payment.createdAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-sm">
                      <Link href={`/admin/orders/${payment.orderId}`} className="font-medium text-blue-700 hover:underline">
                        #{payment.order.orderNumber}
                      </Link>
                      {payment.transactionId && (
                        <div className="text-xs text-gray-400 font-mono">İşlem: {payment.transactionId}</div>
                      )}
                    </td>
                    <td className="px-4 py-4 text-sm text-gray-900">
                      <div className="font-medium">{students(payment) || '-'}</div>
                      <div className="text-xs text-gray-500">
                        {Array.from(new Set(payment.order.items.map(i => i.product.name))).join(', ')}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-sm">
                      <div className="font-medium text-gray-900">{payment.order.user.name}</div>
                      <div className="text-xs text-gray-500">{payment.order.user.email}</div>
                    </td>
                    <td className="px-4 py-4 whitespace-nowrap text-sm font-medium text-gray-900">
                      {formatTL(payment.amount)}
                      {payment.installments && <div className="text-xs text-gray-500">{payment.installments} taksit</div>}
                    </td>
                    <td className="px-4 py-4 text-sm"><StatusCell p={payment} /></td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="px-6 py-4 text-center text-gray-500">Kayıt bulunamadı.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payments Card View - Mobile */}
      <div className="lg:hidden space-y-3">
        {pageData.length > 0 ? (
          pageData.map((payment) => (
            <div key={payment.id} className="bg-white rounded-lg shadow-sm border p-4 space-y-2">
              <div className="flex items-start justify-between">
                <div className="min-w-0">
                  <Link href={`/admin/orders/${payment.orderId}`} className="text-sm font-semibold text-blue-700">
                    #{payment.order.orderNumber}
                  </Link>
                  <p className="text-sm text-gray-900">{students(payment) || payment.order.items[0]?.product.name}</p>
                  <p className="text-xs text-gray-500 truncate">{payment.order.user.name} • {payment.order.user.email}</p>
                </div>
                <div className="text-right ml-2">
                  <p className="text-sm font-semibold">{formatTL(payment.amount)}</p>
                  <p className="text-xs text-gray-500">{new Date(payment.createdAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}</p>
                </div>
              </div>
              <StatusCell p={payment} />
            </div>
          ))
        ) : (
          <div className="bg-white rounded-lg shadow-sm border p-6 text-center text-gray-500">Kayıt bulunamadı.</div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-sm text-gray-500">Sayfa {page} / {totalPages} ({filtered.length} kayıt)</span>
          <div className="flex gap-2">
            <button onClick={() => setPage(Math.max(1, page - 1))} disabled={page === 1} className="px-4 py-2 border rounded-lg bg-white text-sm disabled:opacity-50">Önceki</button>
            <button onClick={() => setPage(Math.min(totalPages, page + 1))} disabled={page === totalPages} className="px-4 py-2 border rounded-lg bg-white text-sm disabled:opacity-50">Sonraki</button>
          </div>
        </div>
      )}
    </div>
  )
}
