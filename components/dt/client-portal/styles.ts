/**
 * Kundenbereich look (DESIGN_GUIDE.md): indigo #2E2E50 text, page #F4F4F7, white cards with a
 * 1px #ECECF1 border and 14px radius, pills fully rounded, buttons at least 44px high.
 * Mint #64FDC2 only on dark surfaces. Green #1FBF8A for "done".
 */

export const cpCard = "rounded-[14px] border border-sbkm-ink-200 bg-white";

export const cpCardPadding = "p-4 sm:p-5";

export const cpPill = "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold";

export const cpButtonBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sbkm-navy focus-visible:ring-offset-2";

/** On light surfaces: indigo button. */
export const cpButtonPrimary = `${cpButtonBase} bg-sbkm-navy text-white hover:bg-sbkm-ink-700`;

/** On dark surfaces: mint button with indigo text. */
export const cpButtonMint = `${cpButtonBase} bg-sbkm-mint text-sbkm-navy hover:bg-sbkm-mint-300 focus-visible:ring-sbkm-mint focus-visible:ring-offset-sbkm-navy`;

export const cpButtonSecondary = `${cpButtonBase} border border-sbkm-ink-200 bg-white text-sbkm-navy hover:bg-sbkm-ink-100`;

export const cpMuted = "text-sbkm-ink-600";

export const cpEyebrow = "text-[11px] font-bold uppercase tracking-[0.14em] text-sbkm-ink-600";
