import { NextRequest, NextResponse } from 'next/server'
import { ziraatPaymentService } from '@/lib/ziraat-payment'
import { prisma } from '@/lib/prisma'
import { emailService } from '@/lib/email'
import { markOrderPaid, markOrderPaymentFailed, recordUnverifiedCallback } from '@/lib/order-payment'

// Helper to get base URL from request
function getBaseUrl(request: NextRequest): string {
    if (process.env.NEXT_PUBLIC_BASE_URL) {
        return process.env.NEXT_PUBLIC_BASE_URL
    }
    const host = request.headers.get('host') || ''
    const protocol = request.headers.get('x-forwarded-proto') ||
        (host.includes('localhost') ? 'http' : 'https')
    return `${protocol}://${host}`
}

// Banka cevabını loglarken kart/kimlik bilgilerini gizle
function redact(data: Record<string, any>) {
    const hidden = ['HASH', 'hash', 'cavv', 'md', 'xid', 'EXTRA.CARDHOLDERNAME', 'digest']
    const out: Record<string, any> = {}
    for (const [k, v] of Object.entries(data)) out[k] = hidden.includes(k) ? '***' : v
    return out
}

// POST formData ve GET searchParams için ortak işleyici
async function handleCallback(data: Record<string, any>, baseUrl: string) {
    const orderId = data['oid'] || data['OID'] || data['OrderId'] || data['ReturnOid']

    if (!orderId) {
        return { redirectUrl: `${baseUrl}/payment/fail?error=SiparisNoBulunamadi` }
    }

    const result = await ziraatPaymentService.verifyCallback(data)
    const amount = Number(data.amount || 0)
    const transactionId = data.TransId || null

    if (result.unverified) {
        // Cevap bankadan geldiği doğrulanamadı: siparişin durumuna dokunma
        console.error('Ziraat callback doğrulanamadı', redact(data))
        await recordUnverifiedCallback(orderId, redact(data)).catch(() => {})
        return { redirectUrl: `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent('Ödeme sonucu doğrulanamadı. Lütfen okulla iletişime geçin.')}` }
    }

    if (result.success) {
        const paid = await markOrderPaid({
            orderId,
            amount,
            transactionId,
            gatewayResponse: redact(data),
            source: 'Ziraat callback'
        })

        if (paid.status === 'AMOUNT_MISMATCH') {
            return { redirectUrl: `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent('Ödeme tutarı sipariş tutarıyla uyuşmuyor. Lütfen okulla iletişime geçin.')}` }
        }

        // E-postayı sadece ilk onayda gönder (banka aynı sonucu iki kez bildirebilir)
        if (paid.status === 'PAID') {
            try {
                const order = await prisma.order.findUnique({ where: { id: orderId }, include: { user: true } })
                if (order) await emailService.sendOrderStatusUpdate(order, order.user.email, 'CONFIRMED')
            } catch (e) {
                console.error('Email send error:', e)
            }
        }

        return { redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}` }
    }

    // Banka reddetti (doğrulanmış cevap)
    const failState = await markOrderPaymentFailed({
        orderId,
        amount,
        transactionId,
        gatewayResponse: {
            ...redact(data),
            error: result.error,
            errorCode: result.errorCode || null,
            rawError: result.rawError || null,
            procReturnCode: data['ProcReturnCode'] || data['procReturnCode'] || null,
            responseCode: data['ResponseCode'] || data['responseCode'] || null
        }
    })

    if (failState === 'IGNORED_ALREADY_PAID') {
        // Sipariş zaten ödenmiş; kullanıcıyı başarı sayfasına götür
        return { redirectUrl: `${baseUrl}/payment/success?orderId=${orderId}` }
    }

    return {
        redirectUrl: `${baseUrl}/payment/fail?orderId=${orderId}&error=${encodeURIComponent(result.error || 'OdemeBasarisiz')}`
    }
}

export async function POST(request: NextRequest) {
    const baseUrl = getBaseUrl(request)
    try {
        const formData = await request.formData()
        const data: Record<string, string> = {}
        formData.forEach((value, key) => {
            data[key] = value.toString()
        })

        const result = await handleCallback(data, baseUrl)
        return NextResponse.redirect(result.redirectUrl, 303)
    } catch (error) {
        console.error('Ziraat POST Callback Error:', error)
        return NextResponse.redirect(`${baseUrl}/payment/fail?error=SistemHatasi`, 303)
    }
}

export async function GET(request: NextRequest) {
    const baseUrl = getBaseUrl(request)
    try {
        const { searchParams } = new URL(request.url)
        const data: Record<string, string> = {}
        searchParams.forEach((value, key) => {
            data[key] = value
        })

        const result = await handleCallback(data, baseUrl)
        return NextResponse.redirect(result.redirectUrl, 303)
    } catch (error) {
        console.error('Ziraat GET Callback Error:', error)
        return NextResponse.redirect(`${baseUrl}/payment/fail?error=SistemHatasi`, 303)
    }
}
