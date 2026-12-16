import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { emailService } from '@/lib/email'
import { handleApiError, NotFoundError, ValidationError, requireAuth, validateRequest } from '@/lib/error-handler'
import { z } from 'zod'

const orderItemSchema = z.object({
    productId: z.string().min(1, 'Ürün ID gerekli'),
    variationId: z.string().optional(),
    quantity: z.number().int().min(1, 'Miktar en az 1 olmalı').max(100)
})

const addressSchema = z.object({
    title: z.string().min(1, 'Adres başlığı gerekli'),
    firstName: z.string().min(1, 'Ad gerekli'),
    lastName: z.string().min(1, 'Soyad gerekli'),
    phone: z.string().min(1, 'Telefon gerekli'),
    city: z.string().min(1, 'Şehir gerekli'),
    district: z.string().min(1, 'İlçe gerekli'),
    fullAddress: z.string().min(1, 'Adres gerekli')
})

const createOrderSchema = z.object({
    items: z.array(orderItemSchema).min(1, 'En az bir ürün gerekli'),
    shippingAddress: addressSchema,
    billingAddress: addressSchema.optional(),
    notes: z.string().optional()
})

export async function GET(request: NextRequest) {
    try {
        // Authorization kontrolü
        const authHeader = request.headers.get('authorization')
        const user = requireAuth(authHeader)

        // Kullanıcıya ait siparişleri getir
        const orders = await prisma.order.findMany({
            where: { userId: user.userId },
            include: {
                user: {
                    select: { name: true, email: true }
                },
                items: {
                    include: {
                        product: {
                            select: {
                                id: true,
                                name: true,
                                images: true,
                                category: {
                                    select: {
                                        id: true,
                                        name: true
                                    }
                                }
                            }
                        },
                        variation: {
                            include: { attributes: { include: { attributeValue: true } } }
                        }
                    }
                },
                shippingAddress: true,
                billingAddress: true
            },
            orderBy: { createdAt: 'desc' }
        })

        return NextResponse.json(orders)
    } catch (error) {
        return handleApiError(error)
    }
}

type OrderItemInput = z.infer<typeof orderItemSchema>

function itemsSignature(items: { productId: string; variationId?: string | null; quantity: number }[]) {
    return items
        .map(i => `${i.productId}|${i.variationId || ''}|${i.quantity}`)
        .sort()
        .join(';')
}

// Aynı ürün aynı siparişte iki kez geldiyse birleştir
function mergeItems(items: OrderItemInput[]): OrderItemInput[] {
    const map = new Map<string, OrderItemInput>()
    for (const i of items) {
        const key = `${i.productId}|${i.variationId || ''}`
        const prev = map.get(key)
        map.set(key, prev ? { ...prev, quantity: prev.quantity + i.quantity } : { ...i })
    }
    return Array.from(map.values())
}

export async function POST(request: NextRequest) {
    try {
        const authHeader = request.headers.get('authorization')
        let userId: string | null = null

        // Try to authenticate; if fails, continue as guest
        try {
            if (authHeader) {
                const user = requireAuth(authHeader)
                userId = user.userId
            }
        } catch {
            userId = null
        }

        const body = await request.json()

        // Extend schema at runtime for guest email
        const guestOrderSchema = createOrderSchema.extend({
            customerEmail: z.string().email('Geçerli bir e-posta giriniz').optional(),
            customerName: z.string().optional(),
            customerPhone: z.string().optional()
        })

        const parsed = validateRequest(guestOrderSchema, body)
        const { shippingAddress, billingAddress, notes, customerEmail, customerName, customerPhone } = parsed
        const items = mergeItems(parsed.items)

        // Ürünleri ve fiyatları sunucudan doğrula (tarayıcıdaki fiyata güvenilmez)
        let subtotal = 0
        const pricedItems: { productId: string; variationId: string | null; quantity: number; unitPrice: number }[] = []
        for (const item of items) {
            if (item.variationId) {
                const variation = await prisma.productVariation.findUnique({
                    where: { id: item.variationId },
                    select: { price: true, stock: true, productId: true, isActive: true, product: { select: { isActive: true, productType: true } } }
                })
                if (!variation || variation.productId !== item.productId) {
                    throw new NotFoundError('Seçilen öğrenci/seçenek bulunamadı. Lütfen sepetinizi yenileyin.')
                }
                if (!variation.product.isActive || !variation.isActive) throw new ValidationError('Ürün aktif değil')

                // Öğrenci için daha önce ödeme alınmış mı?
                const paidBefore = await prisma.orderItem.findFirst({
                    where: { variationId: item.variationId, order: { paymentStatus: 'COMPLETED' } },
                    select: { id: true }
                })
                if (paidBefore || variation.stock === 0) {
                    throw new ValidationError('Seçtiğiniz öğrenci için ödeme daha önce alınmış. Tekrar ödeme yapmanız gerekmiyor; sorunuz varsa okulla iletişime geçin.')
                }
                if (variation.stock !== -1 && variation.stock < item.quantity) {
                    throw new ValidationError('Bu öğrenci için yalnızca bir ödeme yapılabilir. Lütfen adedi 1 yapın.')
                }
                const unitPrice = Number(variation.price)
                if (!(unitPrice > 0)) throw new ValidationError('Bu seçenek için tutar tanımlı değil. Lütfen okulla iletişime geçin.')
                pricedItems.push({ productId: item.productId, variationId: item.variationId, quantity: item.quantity, unitPrice })
                subtotal += unitPrice * item.quantity
            } else {
                const product = await prisma.product.findUnique({
                    where: { id: item.productId },
                    select: { price: true, stock: true, isActive: true, productType: true }
                })
                if (!product) throw new NotFoundError('Ürün bulunamadı. Lütfen sepetinizi yenileyin.')
                if (!product.isActive) throw new ValidationError('Ürün aktif değil')
                if (product.productType === 'VARIABLE') throw new ValidationError('Lütfen öğrenci seçerek tekrar sepete ekleyin.')
                if (product.stock !== -1 && product.stock < item.quantity) {
                    throw new ValidationError('Yetersiz stok')
                }
                const unitPrice = Number(product.price)
                if (!(unitPrice > 0)) throw new ValidationError('Bu ürün için tutar tanımlı değil. Lütfen okulla iletişime geçin.')
                pricedItems.push({ productId: item.productId, variationId: null, quantity: item.quantity, unitPrice })
                subtotal += unitPrice * item.quantity
            }
        }

        // If no auth user, require customerEmail for guest checkout
        if (!userId) {
            if (!customerEmail) {
                throw new ValidationError('Misafir sipariş için e-posta gereklidir')
            }
            const email = customerEmail.toLowerCase()
            const displayName = (customerName || `${shippingAddress.firstName} ${shippingAddress.lastName}`).trim() || 'Müşteri'

            // Var olan hesabın bilgileri misafir siparişiyle DEĞİŞTİRİLMEZ
            const existing = await prisma.user.findUnique({ where: { email } })
            if (existing) {
                userId = existing.id
            } else {
                const created = await prisma.user.create({
                    data: {
                        email,
                        password: 'guest',
                        name: displayName,
                        phone: customerPhone || shippingAddress.phone,
                        role: 'CUSTOMER'
                    }
                })
                userId = created.id
            }
        }

        // billingAddress undefined ise shippingAddress'i kullan
        const finalBillingAddress = billingAddress || shippingAddress

        // Kullanıcıyı veritabanından al
        const dbUser = await prisma.user.findUnique({ where: { id: userId! } })
        if (!dbUser) {
            throw new NotFoundError('Kullanıcı bulunamadı')
        }

        // Kargo ayarlarını Settings tablosundan oku
        let shippingFee = 0
        try {
            const [shippingCostSetting, freeThresholdSetting] = await Promise.all([
                prisma.settings.findUnique({ where: { key: 'shipping.defaultShippingCost' } }),
                prisma.settings.findUnique({ where: { key: 'shipping.freeShippingThreshold' } })
            ])

            const defaultShippingCost = shippingCostSetting ? parseFloat(shippingCostSetting.value) : 0
            const freeShippingThreshold = freeThresholdSetting ? parseFloat(freeThresholdSetting.value) : 0
            const cost = isFinite(defaultShippingCost) ? defaultShippingCost : 0

            if (!isFinite(freeShippingThreshold) || freeShippingThreshold <= 0) {
                shippingFee = cost
            } else {
                shippingFee = subtotal >= freeShippingThreshold ? 0 : cost
            }
        } catch (e) {
            console.error('Shipping settings read error:', e)
            shippingFee = 0
        }

        const taxAmount = 0
        const discountAmount = 0
        const finalAmount = subtotal + shippingFee - discountAmount

        // Adresleri kontrol et veya oluştur
        const findOrCreateAddress = async (addressData: any) => {
            const existingAddress = await prisma.address.findFirst({
                where: {
                    userId: dbUser.id,
                    title: addressData.title,
                    firstName: addressData.firstName,
                    lastName: addressData.lastName,
                    phone: addressData.phone,
                    city: addressData.city,
                    district: addressData.district,
                    fullAddress: addressData.fullAddress
                }
            })

            if (existingAddress) {
                return existingAddress
            }
            return await prisma.address.create({
                data: {
                    userId: dbUser.id,
                    title: addressData.title,
                    firstName: addressData.firstName,
                    lastName: addressData.lastName,
                    phone: addressData.phone,
                    country: 'Türkiye',
                    city: addressData.city,
                    district: addressData.district,
                    fullAddress: addressData.fullAddress
                }
            })
        }

        const shippingAddressRecord = await findOrCreateAddress(shippingAddress)
        const billingAddressRecord = await findOrCreateAddress(finalBillingAddress)

        // Ödemesi tamamlanmamış, aynı ürünleri içeren yakın tarihli bir sipariş varsa onu yeniden kullan.
        // Böylece "kart reddedildi → tekrar dene" her seferinde yeni sipariş oluşturmaz ve admin listesi karışmaz.
        const signature = itemsSignature(pricedItems)
        const recentUnpaid = await prisma.order.findMany({
            where: {
                userId: dbUser.id,
                paymentStatus: { in: ['PENDING', 'FAILED'] },
                status: 'PENDING',
                createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
            },
            include: { items: true },
            orderBy: { createdAt: 'desc' },
            take: 10
        })
        const reusable = recentUnpaid.find(o => itemsSignature(o.items) === signature)

        const orderInclude = {
            user: true,
            items: { include: { product: true } }
        } as const

        let order
        if (reusable) {
            order = await prisma.$transaction(async (tx) => {
                await tx.orderItem.deleteMany({ where: { orderId: reusable.id } })
                await tx.orderItem.createMany({
                    data: pricedItems.map(i => ({
                        orderId: reusable.id,
                        productId: i.productId,
                        variationId: i.variationId,
                        quantity: i.quantity,
                        unitPrice: i.unitPrice,
                        totalPrice: i.unitPrice * i.quantity
                    }))
                })
                return tx.order.update({
                    where: { id: reusable.id },
                    data: {
                        totalAmount: subtotal,
                        shippingFee,
                        taxAmount,
                        discountAmount,
                        finalAmount,
                        shippingAddressId: shippingAddressRecord.id,
                        billingAddressId: billingAddressRecord.id,
                        notes: notes || reusable.notes || '',
                        paymentStatus: 'PENDING'
                    },
                    include: orderInclude
                })
            })
            return NextResponse.json(order, { status: 200 })
        }

        order = await prisma.order.create({
            data: {
                userId: dbUser.id,
                orderNumber: `ORD-${Date.now()}${Math.floor(Math.random() * 90 + 10)}`,
                status: 'PENDING',
                paymentStatus: 'PENDING',
                totalAmount: subtotal,
                shippingFee: shippingFee,
                taxAmount: taxAmount,
                discountAmount: discountAmount,
                finalAmount: finalAmount,
                shippingAddressId: shippingAddressRecord.id,
                billingAddressId: billingAddressRecord.id,
                paymentMethod: 'CREDIT_CARD',
                notes: notes || '',
                // Sipariş ve kalemleri tek seferde (yarım sipariş oluşmasın)
                items: {
                    create: pricedItems.map(i => ({
                        productId: i.productId,
                        variationId: i.variationId,
                        quantity: i.quantity,
                        unitPrice: i.unitPrice,
                        totalPrice: i.unitPrice * i.quantity
                    }))
                }
            },
            include: orderInclude
        })

        // E-posta bildirimleri gönder
        try {
            await emailService.sendOrderConfirmation(order, dbUser.email)
            await emailService.sendOrderNotificationToAdmin(order)
        } catch { }

        return NextResponse.json(order, { status: 201 })
    } catch (error) {
        return handleApiError(error)
    }
}
