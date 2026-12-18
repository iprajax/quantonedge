import React from 'react';

/**
 * Google AdSense Auto Ads Alignment (ca-pub-9338664150963158 · matches prajax.com/dec-2026-bengaluru-krera/).
 *
 * Uses Google Auto Ads loaded via `<head>` (`adsbygoogle.js?client=ca-pub-9338664150963158`)
 * verified against `https://prajax.com/ads.txt`. We deliberately omit empty slotless `<ins>`
 * elements (which AdSense rejects without a `data-ad-slot` ID) so Auto Ads places clean,
 * policy-compliant placements automatically without ever breaking chat cards or D3 frames.
 */
export const AdSlot: React.FC<{ slotId?: string }> = ({ slotId }) => {
  const isProdHost = typeof window !== 'undefined' && /prajax\.com$/i.test(window.location.hostname);
  if (!isProdHost || !slotId) return null;

  return (
    <div className="kp-ads-slot-desktop" aria-label="Sponsored">
      <div style={{ fontSize: 10, color: 'var(--kp-text-3)', marginBottom: 4, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
        Sponsored · prajax.com
      </div>
      <ins
        className="adsbygoogle"
        style={{ display: 'block', minHeight: 90 }}
        data-ad-client="ca-pub-9338664150963158"
        data-ad-slot={slotId}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </div>
  );
};
