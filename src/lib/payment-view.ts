/**
 * Admin ekranları için siparişin "gerçek" ödeme durumunu hesaplar.
 *
 * Neden gerekli: veli kartı reddedilince tekrar denediğinde (eski sistemde) yeni sipariş oluşuyordu.
 * Bu yüzden listede aynı öğrenci için "Başarısız" ve "Ödendi" iki ayrı satır görünüyordu.
 * Burada her ödenmemiş sipariş için aynı öğrencinin başka bir siparişte ödenip ödenmediğine bakılır.
 */

export type PaymentViewState =
    | 'PAID'                 // Ödendi
    | 'PAID_DUPLICATE'       // Ödendi ama aynı öğrenci başka siparişte de ödenmiş (mükerrer, iade gerekebilir)
    | 'PAID_IN_OTHER_ORDER'  // Bu sipariş ödenmedi ama aynı öğrenci başka siparişte ödendi (sorun yok)
    | 'NEEDS_REVIEW'         // Banka para çekmiş görünüyor ama sipariş onaylanmadı (tutar uyuşmazlığı vb.)
    | 'DECLINED'             // Banka reddetti, sonra ödeme yapılmadı
    | 'ABANDONED'            // Veli banka sayfasına gitti/gitmedi ama ödemeyi tamamlamadı
    | 'AWAITING'             // Yeni oluşturuldu, ödeme bekleniyor
    | 'CANCELLED'            // İptal

export interface PaymentView {
    state: PaymentViewState
    label: string
    detail?: string
    relatedOrderNumbers?: string[]
}

interface OrderLike {
    id: string
    orderNumber: string
    userId: string
    status: string
    paymentStatus: string
    createdAt: Date | string
    items: { productId: string; variationId: string | null }[]
    payments?: { status: string; gatewayResponse: string | null; createdAt: Date | string }[]
}

const ABANDON_AFTER_MS = 30 * 60 * 1000
// Öğrencisiz (basit) ürünler aynı veli tarafından meşru olarak tekrar alınabilir (ör. yemek, kitap).
// Bu yüzden onlarda "başka siparişte ödendi" eşleşmesi sadece kısa süre içindeki sonraki ödemeye bakar
// ve mükerrer ödeme uyarısı verilmez.
const SIMPLE_RETRY_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

export function itemKey(order: { userId: string }, item: { productId: string; variationId: string | null }) {
    // Öğrencili ürünlerde anahtar öğrencidir (veli farklı e-postayla ödese bile eşleşir)
    return item.variationId ? `v:${item.variationId}` : `p:${order.userId}:${item.productId}`
}

export function paymentErrorText(gatewayResponse: string | null): string | undefined {
    if (!gatewayResponse) return undefined
    try {
        const g = JSON.parse(gatewayResponse)
        const msg = g.error || g.ErrMsg || g.rawError
        return typeof msg === 'string' && msg.trim() ? msg.trim() : undefined
    } catch {
        return undefined
    }
}

export function computePaymentViews<T extends OrderLike>(orders: T[]): Map<string, PaymentView> {
    // Hangi öğrenci/ürün hangi ödenmiş siparişlerde var
    const paidBy = new Map<string, { orderNumber: string; at: number }[]>()
    for (const o of orders) {
        if (o.paymentStatus !== 'COMPLETED') continue
        for (const it of o.items) {
            const k = itemKey(o, it)
            const list = paidBy.get(k) || []
            if (!list.some(x => x.orderNumber === o.orderNumber)) list.push({ orderNumber: o.orderNumber, at: new Date(o.createdAt).getTime() })
            paidBy.set(k, list)
        }
    }

    // Ödenmemiş bir siparişteki kalem için onu karşılayan ödenmiş siparişler
    const coveringPaid = (o: OrderLike, it: { productId: string; variationId: string | null }) => {
        const list = paidBy.get(itemKey(o, it)) || []
        if (it.variationId) return list.map(x => x.orderNumber)
        const created = new Date(o.createdAt).getTime()
        return list.filter(x => x.at >= created && x.at - created <= SIMPLE_RETRY_WINDOW_MS).map(x => x.orderNumber)
    }

    const views = new Map<string, PaymentView>()
    const now = Date.now()

    for (const o of orders) {
        const payments = o.payments || []

        if (o.paymentStatus === 'COMPLETED') {
            const others = new Set<string>()
            for (const it of o.items) {
                if (!it.variationId) continue // mükerrer kontrolü sadece öğrencili ürünlerde
                for (const x of paidBy.get(itemKey(o, it)) || []) if (x.orderNumber !== o.orderNumber) others.add(x.orderNumber)
            }
            if (others.size > 0) {
                views.set(o.id, {
                    state: 'PAID_DUPLICATE',
                    label: 'Mükerrer ödeme',
                    detail: 'Aynı öğrenci için başka siparişte de ödeme alınmış. Kontrol edip gerekirse iade edin.',
                    relatedOrderNumbers: Array.from(others)
                })
            } else {
                views.set(o.id, { state: 'PAID', label: 'Ödendi' })
            }
            continue
        }

        if (o.status === 'CANCELLED') {
            views.set(o.id, { state: 'CANCELLED', label: 'İptal' })
            continue
        }

        // Para çekilmiş ama sipariş onaylanmamış
        if (payments.some(p => p.status === 'COMPLETED')) {
            views.set(o.id, {
                state: 'NEEDS_REVIEW',
                label: 'Kontrol gerekli',
                detail: 'Bankadan ödeme alınmış görünüyor ama sipariş onaylanmadı (ör. tutar uyuşmazlığı). Sipariş notlarına bakın.'
            })
            continue
        }
        const unverifiedApproved = payments.find(p => {
            try {
                const g = JSON.parse(p.gatewayResponse || '{}')
                return g.unverified && String(g.Response || '').toLowerCase() === 'approved'
            } catch { return false }
        })
        if (unverifiedApproved) {
            views.set(o.id, {
                state: 'NEEDS_REVIEW',
                label: 'Kontrol gerekli',
                detail: 'Banka onay bildirmiş ama cevap doğrulanamadı. Ziraat Sanal POS panelinden kontrol edin.'
            })
            continue
        }

        // Aynı öğrenci başka siparişte ödendiyse bu sipariş artık önemsiz
        const paidElsewhere = new Set<string>()
        let allPaid = o.items.length > 0
        for (const it of o.items) {
            const list = coveringPaid(o, it)
            if (list.length) list.forEach(n => paidElsewhere.add(n))
            else allPaid = false
        }
        if (allPaid) {
            views.set(o.id, {
                state: 'PAID_IN_OTHER_ORDER',
                label: 'Başka siparişte ödendi',
                detail: 'Bu deneme başarısız oldu ama ödeme daha sonra başka bir siparişle alındı. İşlem gerekmez.',
                relatedOrderNumbers: Array.from(paidElsewhere)
            })
            continue
        }

        const lastFailed = [...payments]
            .filter(p => p.status === 'FAILED')
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0]
        if (lastFailed || o.paymentStatus === 'FAILED') {
            views.set(o.id, {
                state: 'DECLINED',
                label: 'Banka reddetti',
                detail: paymentErrorText(lastFailed?.gatewayResponse ?? null) || 'Ödeme banka tarafından reddedildi'
            })
            continue
        }

        const age = now - new Date(o.createdAt).getTime()
        if (age > ABANDON_AFTER_MS) {
            views.set(o.id, {
                state: 'ABANDONED',
                label: 'Ödeme yapılmadı',
                detail: 'Veli ödeme adımını tamamlamadı (banka sayfasından işlem gelmedi).'
            })
        } else {
            views.set(o.id, { state: 'AWAITING', label: 'Ödeme bekleniyor' })
        }
    }

    return views
}
