'use client';

import { MessageCircle } from 'lucide-react';
import { useStore } from '@/components/StoreProvider';
import { buildWhatsAppUrl, DEFAULT_WELCOME_MESSAGE } from '@/lib/whatsapp';

export function WhatsAppFloatingButton() {
  const { whatsapp } = useStore();
  if (!whatsapp.enabled || !whatsapp.phone) return null;

  const url = buildWhatsAppUrl(whatsapp.phone, whatsapp.welcomeMessage || DEFAULT_WELCOME_MESSAGE);
  if (!url) return null;

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Atención por WhatsApp Business"
      className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full bg-emerald-500 px-4 py-3 text-sm font-bold text-zinc-950 shadow-xl shadow-emerald-500/30 transition-transform hover:scale-105 hover:bg-emerald-400"
    >
      <MessageCircle className="h-5 w-5 shrink-0" aria-hidden />
      <span className="hidden sm:inline">WhatsApp</span>
    </a>
  );
}
