import React from 'react';

interface BrandLogoProps {
  size?: number;
  subtitle?: string;
  compact?: boolean;
  active?: boolean;
  onClick?: () => void;
}

/**
 * Animated QuantOnEdge brand lockup pairing the bespoke Nano Banana obsidian prism crest
 * with a rotating Chartreuse-Lime & Ice-Mint orbital edge ring.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 32,
  subtitle,
  compact = false,
  active = false,
  onClick,
}) => {
  const content = (
    <>
      <span
        className={`kp-logo-orb ${active ? 'busy' : ''}`}
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
      >
        <img
          src="./icon-192.png"
          alt="QuantOnEdge"
          width={size}
          height={size}
          decoding="async"
          className="kp-logo-img"
          style={{ borderRadius: Math.max(6, Math.round(size * 0.24)) }}
        />
      </span>
      {!compact && (
        <span>
          <div className="kp-brand-title">
            Quant<span className="kp-brand-edge">OnEdge</span>
          </div>
          {subtitle && <div className="kp-brand-sub">{subtitle}</div>}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button type="button" className="kp-brand" onClick={onClick}>
        {content}
      </button>
    );
  }
  return <span className="kp-brand">{content}</span>;
};
