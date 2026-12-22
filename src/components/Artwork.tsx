import { useState, useEffect } from 'react';
import { Disc3 } from 'lucide-react';
import { extractYouTubeVideoId } from '../utils/music';

interface ArtworkProps {
  src?: string;
  alt: string;
  videoId?: string;
  className?: string;
  rounded?: string;
  iconSize?: number;
}

const GRADIENTS = [
  'from-zinc-800 via-stone-800 to-zinc-900',
  'from-neutral-800 via-amber-950/70 to-zinc-950',
  'from-slate-800 via-zinc-800 to-neutral-950',
  'from-stone-800 via-orange-950/60 to-zinc-950',
];

export function Artwork({ src, alt, videoId, className = 'w-12 h-12', rounded = 'rounded-lg', iconSize = 18 }: ArtworkProps) {
  const [failed, setFailed] = useState(false);
  const [fallbackTried, setFallbackTried] = useState(false);
  const [currentSrc, setCurrentSrc] = useState(src || '');

  useEffect(() => {
    setFailed(false);
    setFallbackTried(false);
    setCurrentSrc(src || '');
  }, [src, videoId]);

  const id = extractYouTubeVideoId(videoId);
  const seed = (alt || id || 't').charCodeAt(0) % GRADIENTS.length;

  const tryFallbackOrFail = () => {
    if (!fallbackTried && id) {
      setFallbackTried(true);
      setCurrentSrc(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`);
      return;
    }
    setFailed(true);
  };

  if (!currentSrc || failed) {
    return (
      <div
        className={`${className} ${rounded} bg-gradient-to-br ${GRADIENTS[seed]} flex items-center justify-center shrink-0 text-white/30`}
        aria-label={alt}
      >
        <Disc3 size={iconSize} />
      </div>
    );
  }

  return (
    <img
      src={currentSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={tryFallbackOrFail}
      onLoad={(e) => {
        const img = e.currentTarget;
        // YouTube returns a 120x90 gray placeholder image when a thumbnail is missing
        if (img.naturalWidth === 120 && img.naturalHeight === 90) {
          tryFallbackOrFail();
        }
      }}
      className={`${className} ${rounded} object-cover shrink-0 bg-surface`}
    />
  );
}
