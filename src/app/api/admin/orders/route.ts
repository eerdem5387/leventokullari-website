import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin, handleApiError } from '@/lib/error-handler'
import { computePaymentViews } from '@/lib/payment-view'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
    try {
        requireAdmin(request.headers.get('authorization'))

        // Tüm siparişleri getir (admin için)
        const orders = await prisma.order.findMany({
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        email: true
                    }
                },
                items: {
                    include: {
                        product: {
                            include: {
                                category: {
                                    select: { id: true, name: true }
                                }
                            }
                        },
                        variation: {
                            include: {
                                attributes: {
                                    include: {
                                        attributeValue: {
                                            include: {
                                                attribute: true
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                },
                payments: {
                    select: { status: true, gatewayResponse: true, createdAt: true },
                    orderBy: { createdAt: 'desc' }
                },
                shippingAddress: true,
                billingAddress: true,
                _count: {
                    select: { items: true }
                }
            },
            orderBy: { createdAt: 'desc' }
        })

        const views = computePaymentViews(orders)

        const result = orders.map(({ payments, ...o }) => ({
            ...o,
            paymentAttempts: payments.length,
            paymentView: views.get(o.id),
            students: o.items.flatMap(i => i.variation?.attributes.map(a => a.attributeValue.value) || [])
        }))

        return NextResponse.json(result)
    } catch (error) {
        return handleApiError(error)
    }
}
