import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { computePaymentViews, paymentErrorText } from '@/lib/payment-view'

export const dynamic = 'force-dynamic'

// Ödeme kayıtları sadece admin'e açıktır. (Eskiden herkese açıktı ve dışarıdan ödeme kaydı eklenebiliyordu.)
export async function GET(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))

        const [payments, orders] = await Promise.all([
            prisma.payment.findMany({
                include: {
                    order: {
                        include: {
                            user: {
                                select: { name: true, email: true }
                            },
                            items: {
                                include: {
                                    product: {
                                        select: { name: true }
                                    },
                                    variation: {
                                        include: {
                                            attributes: {
                                                include: {
                                                    attributeValue: {
                                                        include: {
                                                            attribute: {
                                                                select: { name: true }
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                orderBy: { createdAt: 'desc' }
            }),
            // Siparişlerin gerçek durumunu hesaplamak için hafif sorgu
            prisma.order.findMany({
                select: {
                    id: true, orderNumber: true, userId: true, status: true, paymentStatus: true, createdAt: true,
                    items: { select: { productId: true, variationId: true } },
                    payments: { select: { status: true, gatewayResponse: true, createdAt: true } }
                }
            })
        ])

        const views = computePaymentViews(orders)

        const formattedPayments = payments.map(payment => {
            let installments: string | undefined
            try {
                const g = JSON.parse(payment.gatewayResponse || '{}')
                const t = String(g.Instalment || g.taksit || '').trim()
                installments = t && t !== '0' && t !== '1' ? t : undefined
            } catch { }

            return {
                id: payment.id,
                orderId: payment.orderId,
                amount: Number(payment.amount),
                method: payment.method,
                status: payment.status,
                transactionId: payment.transactionId,
                createdAt: payment.createdAt.toISOString(),
                errorMessage: payment.status === 'FAILED' ? paymentErrorText(payment.gatewayResponse) : undefined,
                installments,
                order: {
                    orderNumber: payment.order.orderNumber,
                    paymentStatus: payment.order.paymentStatus,
                    paymentView: views.get(payment.orderId),
                    user: payment.order.user,
                    items: payment.order.items.map(item => ({
                        id: item.id,
                        product: {
                            name: item.product.name
                        },
                        variation: item.variation ? {
                            attributes: item.variation.attributes.map(attr => ({
                                attributeValue: {
                                    value: attr.attributeValue.value,
                                    attribute: {
                                        name: attr.attributeValue.attribute.name
                                    }
                                }
                            }))
                        } : null
                    }))
                }
            }
        })

        return NextResponse.json(formattedPayments)
    } catch (error) {
        return handleApiError(error)
    }
}
