import type { LucideIcon } from 'lucide-react';

/** The EmmyTechooooo! wordmark: "EmmyTech" in white (or brand blue), the shout in gold. Flat, no effects. */
export function Wordmark({ size = 'md', tone = 'light', className }: { size?: 'sm' | 'md' | 'lg' | 'xl'; tone?: 'light' | 'dark'; className?: string }) {
  return (
    <span className={`qz-wordmark qz-wordmark--${size} qz-wordmark--${tone}${className ? ` ${className}` : ''}`} aria-label="EmmyTechooooo!">
      <span className="qz-wm-base" aria-hidden>
        EmmyTech
      </span>
      <span className="qz-wm-os" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="qz-wm-o" style={{ ['--i' as string]: i }}>
            o
          </span>
        ))}
        <span className="qz-wm-bang">!</span>
      </span>
    </span>
  );
}

/** The triangle from the Emmy Technology logo, traced as a shape so it stays sharp at any size. */
export function LogoMark({ className, color = '#ffb100' }: { className?: string; color?: string }) {
  return (
    <svg className={`qz-logomark${className ? ` ${className}` : ''}`} viewBox="0 0 313 298" aria-hidden>
      <polygon points="157,8 190,70 173,101 157,72 58,258 255,258 237,224 270,224 305,290 8,290" fill={color} />
    </svg>
  );
}

/**
 * The background of every blue surface: deep brand blue, a fine dot grid, a soft gold light and
 * a large outline of the logo triangle as a watermark.
 */
export function Backdrop({ mark = true }: { mark?: boolean }) {
  return (
    <div className="qz-backdrop" aria-hidden>
      <span className="qz-backdrop-grid" />
      <span className="qz-backdrop-glow" />
      {mark && <LogoMark className="qz-backdrop-mark" color="rgba(255,255,255,0.06)" />}
    </div>
  );
}

/** A tinted icon square in the Emmytech OS style; used where a picture helps the words. */
export function Emblem({
  icon: Icon,
  tone = 0,
  size = 64,
  variant = 'soft',
  className,
}: {
  icon: LucideIcon;
  tone?: 0 | 1 | 2 | 3 | 'red';
  size?: number;
  variant?: 'soft' | 'solid' | 'glass';
  className?: string;
}) {
  return (
    <span
      className={`qz-emblem qz-emblem--${variant} qz-tone-${tone}${className ? ` ${className}` : ''}`}
      style={{ ['--s' as string]: `${size}px` }}
      aria-hidden
    >
      <Icon size={Math.round(size * 0.46)} strokeWidth={2.2} />
    </span>
  );
}
