import React, { useCallback, useId, useState, useRef } from 'react';
import { UploadCloud, X } from 'lucide-react';
import WebcamCapture from './WebcamCapture.jsx';

/**
 * Drag-and-drop / click-to-browse image upload zone.
 *
 * @param {Object} props
 * @param {File|null} props.file - Currently selected file.
 * @param {string|null} props.previewUrl - Object URL for the preview image.
 * @param {(file: File) => void} props.onFileSelect - Called when a valid image file is chosen.
 * @param {() => void} props.onClear - Called when the user removes the selected image.
 * @param {React.ReactNode} [props.overlay] - Optional overlay rendered on top of the preview image (e.g. bounding boxes).
 * @param {(dims: {w:number,h:number}) => void} [props.onImageLoad] - Called with natural image dimensions once loaded.
 * @param {React.Ref} [props.imgRef] - Ref forwarded to the <img> element.
 */
export default function UploadZone({
  file,
  previewUrl,
  onFileSelect,
  onClear,
  overlay = null,
  onImageLoad,
  imgRef,
  onError,
}) {
  const [isDragActive, setIsDragActive] = useState(false);
  const inputRef = useRef(null);
  const inputId = useId();

  const acceptFile = useCallback(
    (selected) => {
      if (!selected) return;
      if (!/^image\/(jpeg|png|webp)$/.test(selected.type)) {
        onError?.('Use a JPG, PNG, or WebP image.');
        return;
      }
      if (selected.size > 10 * 1024 * 1024) {
        onError?.('The image must be 10 MB or smaller.');
        return;
      }
      onFileSelect(selected);
    },
    [onFileSelect, onError]
  );

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragActive(false);
    const dropped = e.dataTransfer.files?.[0];
    acceptFile(dropped);
  };

  const handleInputChange = (e) => {
    const selected = e.target.files?.[0];
    acceptFile(selected);
    // Reset so selecting the same file again still fires onChange
    e.target.value = '';
  };

  if (previewUrl) {
    return (
      <div className="relative rounded-xl overflow-hidden border border-border-subtle bg-surface-base flex justify-center items-center group">
        <div className="relative max-w-full">
          <img
            ref={imgRef}
            src={previewUrl}
            alt={`Selected image preview${file?.name ? `: ${file.name}` : ''}`}
            className="block object-contain max-h-[420px] max-w-full w-auto"
            onLoad={(e) =>
              onImageLoad?.({ w: e.target.naturalWidth, h: e.target.naturalHeight })
            }
          />
          {overlay}
        </div>
        <button
          type="button"
          onClick={onClear}
          className="absolute top-md right-md p-2 min-w-[44px] min-h-[44px] bg-surface-elevated border border-border-subtle shadow-level-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-surface-hover transition-colors"
          aria-label="Remove image"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-sm">
    <label
      htmlFor={inputId}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragActive(true);
      }}
      onDragLeave={() => setIsDragActive(false)}
      onDrop={handleDrop}
      className={`flex flex-col items-center justify-center w-full min-h-[260px] border-2 border-dashed rounded-xl cursor-pointer transition-all duration-300 ease-in-out
        ${isDragActive
          ? 'border-accent-cyan bg-primary-soft'
          : 'border-border-subtle-light bg-surface-base hover:bg-surface-hover hover:border-border-subtle-hover'}`}
    >
      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={handleInputChange}
      />
      <div className="p-4 rounded-full bg-surface-elevated border border-border-subtle mb-md">
        <UploadCloud className="w-8 h-8 text-on-surface-variant" strokeWidth={1.5} />
      </div>
      <p className="text-on-surface font-medium text-center text-body-md">
        Drag &amp; drop an image here, or click to browse
      </p>
      <p className="text-on-surface-muted text-body-sm mt-xs text-center max-w-xs">
        JPG, PNG, or WebP · 10 MB maximum · processed locally before upload
      </p>
    </label>
    <WebcamCapture onCapture={acceptFile} label="Use webcam (test)" />
    </div>
  );
}
