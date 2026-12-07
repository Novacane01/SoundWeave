import React, { useEffect, useState } from "react";

interface ArtworkImgProps {
  src?: string | null;
  alt?: string;
  fallbackLabel?: string;
  fallbackNode?: React.ReactNode;
  className?: string;
  placeholderClassName?: string;
  style?: React.CSSProperties;
  placeholderStyle?: React.CSSProperties;
  ariaHidden?: boolean;
}

/**
 * Renders an artwork <img> with automatic monogram / icon fallback on 404 or load failure,
 * resetting cleanly whenever `src` changes.
 */
export const ArtworkImg: React.FC<ArtworkImgProps> = ({
  src,
  alt = "",
  fallbackLabel,
  fallbackNode,
  className = "thumb",
  placeholderClassName = "thumb-placeholder",
  style,
  placeholderStyle,
  ariaHidden = true,
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    const initial = (fallbackLabel || alt || "?").trim().slice(0, 1).toUpperCase() || "?";
    return (
      <div
        className={placeholderClassName}
        style={placeholderStyle || style}
        aria-hidden={ariaHidden}
      >
        {fallbackNode ?? initial}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      aria-hidden={ariaHidden}
      className={className}
      style={style}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
};
