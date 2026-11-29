import type { Product, ProductVariant } from '@/types/database.types';
import { money, unitPrice } from '@/lib/commerce';

export type WhatsAppPublicConfig = {
  enabled: boolean;
  phone: string;
  welcomeMessage: string;
  catalogId: string;
  hasAccessToken: boolean;
};

export const DEFAULT_WELCOME_MESSAGE = 'Hola Nutrición Laguna RR, me gustaría recibir información sobre sus suplementos.';

/** Normalizes a phone string into digits-only international format (auto-prefixes 52 for 10-digit Mexican numbers). */
export function normalizeWhatsAppPhone(raw: string | null | undefined, defaultCountryCode = '52'): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `${defaultCountryCode}${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return '';
}

export function buildWhatsAppUrl(phone: string, text?: string): string {
  const clean = normalizeWhatsAppPhone(phone);
  if (!clean) return '';
  const query = text?.trim() ? `?text=${encodeURIComponent(text.trim())}` : '';
  return `https://wa.me/${clean}${query}`;
}

export function buildProductWhatsAppMessage(product: Product, variant?: ProductVariant, productUrl?: string): string {
  const v = variant ?? product.variants?.[0];
  const price = money(unitPrice(product, v));
  const variantLabel = [v?.flavor, v?.size, v?.presentation].filter(Boolean).join(' · ');
  const lines = [
    `Hola Nutrición Laguna RR, me interesa este suplemento:`,
    `• Producto: ${product.name}`,
    variantLabel ? `• Presentación: ${variantLabel}` : '',
    v?.sku ? `• SKU: ${v.sku}` : '',
    `• Precio: ${price} MXN`,
    productUrl ? `• Ver ficha: ${productUrl}` : '',
    `¿Tienen disponibilidad para envío inmediato?`,
  ].filter(Boolean);
  return lines.join('\n');
}

export function buildCustomerOrderWhatsAppMessage(order: {
  number: number;
  total: number;
  subtotal: number;
  discount: number;
  shipping: number;
  items?: { product_name: string; variant_name?: string | null; quantity: number; price_at_purchase?: number }[];
  customerName?: string;
}): string {
  const itemLines = (order.items ?? []).map(
    item => `  - ${item.quantity}x ${item.product_name}${item.variant_name ? ` (${item.variant_name})` : ''}`
  );
  const lines = [
    `Hola Nutrición Laguna RR, acabo de registrar mi *Pedido #${order.number}* en la tienda y deseo confirmar el pago:`,
    order.customerName ? `• Cliente: ${order.customerName}` : '',
    ...(itemLines.length ? ['• Suplementos reservados:', ...itemLines] : []),
    `• Subtotal: ${money(order.subtotal)}`,
    order.discount > 0 ? `• Descuento: -${money(order.discount)}` : '',
    `• Envío: ${order.shipping === 0 ? 'Gratis' : money(order.shipping)}`,
    `• *Total a pagar: ${money(order.total)} MXN*`,
    `¿Me comparten los datos para completar mi pago?`,
  ].filter(Boolean);
  return lines.join('\n');
}

export function buildAdminOrderWhatsAppMessage(order: {
  order_number: number;
  status: string;
  total: number;
  customerName?: string;
  carrier?: string | null;
  tracking?: string | null;
}): string {
  const greeting = order.customerName ? `Hola ${order.customerName}` : 'Hola';
  if (order.status === 'enviado' && order.tracking) {
    return `${greeting}, te escribimos de *Nutrición Laguna RR*. Tu *Pedido #${order.order_number}* ya fue enviado por *${order.carrier || 'paquetería'}* con número de guía: *${order.tracking}*. ¡Gracias por tu compra!`;
  }
  if (order.status === 'pagado' || order.status === 'preparando') {
    return `${greeting}, te confirmamos de *Nutrición Laguna RR* que el pago de tu *Pedido #${order.order_number}* por *${money(order.total)} MXN* quedó acreditado y estamos preparando tus suplementos.`;
  }
  return `${greeting}, te contactamos de *Nutrición Laguna RR* respecto a tu *Pedido #${order.order_number}* por *${money(order.total)} MXN* reservado en nuestra tienda. Quedamos atentos para apoyarte con tu pago y envío.`;
}
