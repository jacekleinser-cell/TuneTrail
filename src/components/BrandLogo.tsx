interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  className?: string;
}

export const TUNE_TRAIL_LOGO_URL = '/assets/aistudio/image_8d52e57c.png';

export function BrandLogo({ size = 'md', showWordmark = false, className = '' }: BrandLogoProps) {
  const heightClass =
    size === 'sm'
      ? 'h-9 w-auto'
      : size === 'lg'
        ? 'h-16 w-auto'
        : size === 'xl'
          ? 'h-24 w-auto'
          : 'h-11 w-auto';

  return (
    <span className={`inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0 ${className}`}>
      <img
        src={TUNE_TRAIL_LOGO_URL}
        alt="Tune Trail"
        referrerPolicy="no-referrer"
        className={`${heightClass} object-contain shrink-0 drop-shadow-[0_2px_10px_rgba(224,138,48,0.28)]`}
      />
      {showWordmark && (
        <span className="sr-only">Tune Trail</span>
      )}
    </span>
  );
}
