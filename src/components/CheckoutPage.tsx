'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MessageCircle, CreditCard } from 'lucide-react';
import { useStore, CatalogStatus } from '@/components/StoreProvider';
import { money } from '@/lib/commerce';

type Quote = { subtotal: number; discount: number; shipping: number; total: number; items: { name: string; quantity: number; price: number }[] };
type CheckoutAvailability = {
  available: boolean;
  mercadoPagoAvailable?: boolean;
  whatsappAvailable?: boolean;
  whatsappPhone?: string;
  privacyVersion?: string;
  message?: string;
};
const fields = [
  ['fullName', 'Nombre completo', 'text'],
  ['email', 'Correo electrónico', 'email'],
  ['phone', 'Teléfono (WhatsApp)', 'tel'],
  ['street', 'Calle, número y colonia', 'text'],
  ['city', 'Ciudad', 'text'],
  ['state', 'Estado', 'text'],
  ['postalCode', 'Código postal', 'text'],
] as const;

export default function CheckoutPage() {
  const store = useStore();
  const router = useRouter();
  const [customer, setCustomer] = useState({ fullName: '', email: '', phone: '', street: '', city: '', state: '', postalCode: '' });
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'mercado_pago' | 'whatsapp'>('whatsapp');
  const [config, setConfig] = useState<CheckoutAvailability | null>(null);
  const [coupon, setCoupon] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quotedCart, setQuotedCart] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const fingerprint = JSON.stringify({ items: store.lines, coupon: coupon.trim().toUpperCase() });
  const quoteValid = quotedCart === fingerprint && quote !== null;

  useEffect(() => {
    fetch('/api/checkout', { cache: 'no-store' })
      .then(response => response.json())
      .then((data: CheckoutAvailability) => {
        setConfig(data);
        if (data.mercadoPagoAvailable) setPaymentMethod('mercado_pago');
        else if (data.whatsappAvailable) setPaymentMethod('whatsapp');
      })
      .catch(() => setConfig({ available: false, message: 'No se pudo comprobar la disponibilidad del checkout.' }));
  }, []);

  async function getQuote() {
    setBusy(true);
    setError('');
    setQuote(null);
    try {
      const response = await fetch('/api/checkout/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: fingerprint });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setQuote(data);
      setQuotedCart(fingerprint);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || !privacyConsent || !quoteValid || !config?.available) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const payload = { items: store.lines, coupon, customer, privacyConsent, privacyVersion: config.privacyVersion, paymentMethod };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('');
      if (!attempt.current) {
        try {
          attempt.current = JSON.parse(sessionStorage.getItem('laguna-checkout-attempt') || 'null');
        } catch {
          /* Ignore invalid storage. */
        }
      }
      if (!attempt.current || attempt.current.fingerprint !== hash) attempt.current = { fingerprint: hash, key: crypto.randomUUID() };
      try {
        sessionStorage.setItem('laguna-checkout-attempt', JSON.stringify(attempt.current));
      } catch {
        /* In-memory retry remains safe. */
      }
      const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      try {
        sessionStorage.removeItem('laguna-checkout-attempt');
      } catch {
        /* No personal data is stored. */
      }
      attempt.current = null;
      store.clear();
      router.push(`/pedido/${result.id}`);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
      <h1 className="text-3xl font-bold">Finalizar compra</h1>
      <CatalogStatus />
      {!config && <p role="status">Comprobando métodos de compra…</p>}
      {config?.message && (
        <p role="status" className={`rounded-xl p-4 text-sm ${config.available ? 'border border-emerald-800/60 bg-emerald-950/40 text-emerald-200' : 'bg-amber-950 text-amber-200'}`}>
          {config.message}
        </p>
      )}
      {!store.loading && !store.lines.length ? (
        <Link href="/productos" className="underline">
          Tu carrito está vacío. Explorar catálogo.
        </Link>
      ) : (
        <form onSubmit={submit} aria-busy={busy} className="grid gap-6 md:grid-cols-2">
          <fieldset disabled={busy || !config?.available} className="glass-panel rounded-2xl p-6 space-y-4 disabled:opacity-60">
            <legend className="font-bold">Datos de envío y contacto</legend>
            {fields.map(([key, label, type]) => (
              <label key={key} className="block text-sm">
                {label}
                <input
                  name={key}
                  required
                  type={type}
                  maxLength={key === 'postalCode' ? 5 : key === 'email' ? 254 : key === 'street' ? 250 : key === 'phone' ? 20 : 120}
                  pattern={key === 'postalCode' ? '[0-9]{5}' : undefined}
                  autoComplete={{ fullName: 'name', email: 'email', phone: 'tel', street: 'street-address', city: 'address-level2', state: 'address-level1', postalCode: 'postal-code' }[key]}
                  value={customer[key]}
                  onChange={event => setCustomer({ ...customer, [key]: event.target.value })}
                  className="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-900 p-3"
                />
              </label>
            ))}

            {config?.available && (
              <div className="space-y-2 pt-2">
                <p className="text-sm font-semibold text-slate-200">Método para completar tu compra</p>
                <div className="grid gap-2">
                  {config.whatsappAvailable && (
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors ${paymentMethod === 'whatsapp' ? 'border-emerald-500 bg-emerald-950/40 text-emerald-100' : 'border-slate-700 bg-slate-900/60 text-slate-300'}`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="whatsapp"
                        checked={paymentMethod === 'whatsapp'}
                        onChange={() => setPaymentMethod('whatsapp')}
                        className="mt-1"
                      />
                      <span className="flex-1">
                        <span className="flex items-center gap-1.5 font-bold">
                          <MessageCircle className="h-4 w-4 text-emerald-400" /> Pedido por WhatsApp Business
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-400">
                          Aparta tu stock y lote FEFO por 24 horas y confirma transferencia o pago directo por WhatsApp.
                        </span>
                      </span>
                    </label>
                  )}
                  {config.mercadoPagoAvailable && (
                    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors ${paymentMethod === 'mercado_pago' ? 'border-red-500 bg-red-950/30 text-white' : 'border-slate-700 bg-slate-900/60 text-slate-300'}`}>
                      <input
                        type="radio"
                        name="paymentMethod"
                        value="mercado_pago"
                        checked={paymentMethod === 'mercado_pago'}
                        onChange={() => setPaymentMethod('mercado_pago')}
                        className="mt-1"
                      />
                      <span className="flex-1">
                        <span className="flex items-center gap-1.5 font-bold">
                          <CreditCard className="h-4 w-4 text-red-400" /> Pago en línea con Mercado Pago
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-400">
                          Tarjeta de crédito, débito o saldo Mercado Pago (reserva de 30 minutos).
                        </span>
                      </span>
                    </label>
                  )}
                </div>
              </div>
            )}

            <label className="flex gap-3 text-sm pt-1">
              <input type="checkbox" required checked={privacyConsent} onChange={event => setPrivacyConsent(event.target.checked)} />
              <span>
                Acepto el{' '}
                <Link href="/privacidad" target="_blank" className="text-red-400 underline">
                  aviso de privacidad
                </Link>{' '}
                para gestionar mi pedido y dar seguimiento a mi entrega.
              </span>
            </label>
          </fieldset>

          <div className="glass-panel p-6 rounded-2xl space-y-4 h-fit">
            <h2 className="font-bold">Resumen de compra</h2>
            {store.items.map(item => (
              <p key={item.variantId} className="text-sm">
                {item.quantity} × {item.product.name} · {money(item.price * item.quantity)}
              </p>
            ))}
            <label className="block text-sm">
              Cupón opcional
              <input value={coupon} maxLength={40} onChange={event => setCoupon(event.target.value)} disabled={busy} className="mt-1 block w-full bg-slate-900 border border-slate-600 rounded-lg p-3 uppercase" />
            </label>
            <button type="button" disabled={busy || !store.lines.length || !config?.available} onClick={() => void getQuote()} className="border border-slate-500 rounded-xl p-3 w-full disabled:opacity-40">
              {busy ? 'Procesando…' : 'Verificar existencias y total'}
            </button>
            {quoteValid && (
              <div aria-live="polite" className="space-y-2 text-sm">
                <p>Subtotal: {money(quote.subtotal)}</p>
                <p>Descuento: −{money(quote.discount)}</p>
                <p>Envío: {money(quote.shipping)}</p>
                <p className="text-xl font-bold">Total: {money(quote.total)} MXN</p>
              </div>
            )}
            {!quoteValid && <p className="text-sm text-slate-400">Verifica el total antes de confirmar. Los precios y existencias se revisan nuevamente al crear el pedido.</p>}
            <p className="text-sm text-slate-400">
              {paymentMethod === 'whatsapp'
                ? 'Al confirmar, reservamos tus suplementos con lote vigente y generamos tu folio para enviarlo por WhatsApp.'
                : 'Paga con tarjeta en Mercado Pago. Tendrás 30 minutos para completar el pago.'}
            </p>
            {error && (
              <p role="alert" aria-live="assertive" className="text-red-300">
                {error}
              </p>
            )}
            <button
              disabled={busy || !quoteValid || !privacyConsent || !config?.available || store.loading || !!store.error}
              className={`rounded-xl p-3.5 w-full font-bold disabled:opacity-40 ${paymentMethod === 'whatsapp' ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400' : 'bg-red-600 text-white hover:bg-red-500'}`}
            >
              {paymentMethod === 'whatsapp' ? 'Apartar pedido y continuar por WhatsApp' : 'Confirmar pedido'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
