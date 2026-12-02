import React from 'react';

function placeLabels(faces, imageDims, fontSize, labelHeight) {
  const padding = fontSize * 0.6;
  const gap = fontSize * 0.3;
  const placed = [];

  return faces.map((face) => {
    const [x1, y1, x2] = face.bbox;

    // Status text
    let statusText = 'DETECTING';
    if (face.liveness?.status === 'spoof') statusText = 'SPOOF DETECTED';
    else if (face.liveness?.status === 'uncertain') statusText = 'CHECKING LIVENESS';
    else if (face.matched) statusText = (face.name || 'MATCH').toUpperCase();
    else if (face.roster_status === 'not_in_class') statusText = 'NOT IN THIS CLASS';
    else statusText = 'NO MATCH';

    // Score text
    const score = typeof face.similarity === 'number' ? ` ${(face.similarity * 100).toFixed(1)}%` : '';
    const text = `${statusText}${score}`;

    const estimatedTextWidth = text.length * fontSize * 0.6; // Slightly wider for mono
    const width = Math.min(estimatedTextWidth + padding * 2, imageDims.w);
    const preferredX = Math.max(0, Math.min(x1, imageDims.w - width));

    let position = null;
    for (let lane = 0; lane < 4; lane += 1) {
      const y = y1 - labelHeight - lane * (labelHeight + gap);
      if (y < 0) break;
      const candidate = { x: preferredX, y, width, height: labelHeight };
      const collides = placed.some(
        (other) =>
          candidate.x < other.x + other.width + gap &&
          candidate.x + candidate.width + gap > other.x &&
          candidate.y < other.y + other.height + gap &&
          candidate.y + candidate.height + gap > other.y
      );
      if (!collides) {
        position = candidate;
        break;
      }
    }

    if (!position) {
      position = {
        x: Math.max(0, Math.min(x2 - width, imageDims.w - width)),
        y: Math.min(y1 + gap, imageDims.h - labelHeight),
        width,
        height: labelHeight,
      };
    }
    placed.push(position);
    return { ...position, statusText, score, text, padding };
  });
}

/**
 * Draws bounding boxes over media using an SVG whose viewBox matches the exact
 * pixel coordinate space used for detection.
 */
export default function BoundingBoxOverlay({ faces, imageDims, matchColor = 'var(--status-success)', unknownColor = 'var(--status-error)', uncertainColor = 'var(--status-warning)' }) {
  if (!faces?.length || !imageDims?.w) return null;

  const labelHeight = Math.max(imageDims.h * 0.04, 26);
  const fontSize = Math.max(imageDims.h * 0.02, 13);
  const labels = placeLabels(faces, imageDims, fontSize, labelHeight);
  const accessibleSummary = faces.map((face, index) => {
    const [x1, y1, x2, y2] = face.bbox;
    const decision = face.liveness?.status === 'spoof' ? 'possible spoof'
      : face.liveness?.status === 'uncertain' ? 'liveness checking'
        : face.matched ? `potential match ${face.name || ''}`.trim()
          : face.roster_status === 'not_in_class' ? 'registered person not in this class' : 'no identity match';
    const similarity = typeof face.similarity === 'number' ? `, ${(face.similarity * 100).toFixed(1)} percent similarity` : '';
    return `Face ${index + 1}: ${decision}${similarity}, bounds ${x1}, ${y1}, ${x2}, ${y2}`;
  }).join('. ');

  // Corner bracket length
  const cl = Math.max(imageDims.w * 0.03, 15);
  const strokeW = Math.max(imageDims.w * 0.003, 2);

  return (
    <svg
      role="img"
      aria-label={accessibleSummary}
      viewBox={`0 0 ${imageDims.w} ${imageDims.h}`}
      className="absolute inset-0 w-full h-full pointer-events-none"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {faces.map((face, idx) => {
        const [x1, y1, x2, y2] = face.bbox;

        const isUncertain = face.liveness?.status === 'uncertain';
        const isLive = face.liveness?.status === 'live';
        const isSpoof = face.liveness?.status === 'spoof';

        let boxColor = face.liveness ? uncertainColor : (face.matched ? matchColor : unknownColor);
        if (isSpoof) boxColor = unknownColor;
        else if (isLive) {
          boxColor = face.matched ? matchColor : unknownColor;
        }

        const label = labels[idx];

        // Corner paths
        const tl = `M ${x1} ${y1 + cl} L ${x1} ${y1} L ${x1 + cl} ${y1}`;
        const tr = `M ${x2 - cl} ${y1} L ${x2} ${y1} L ${x2} ${y1 + cl}`;
        const bl = `M ${x1} ${y2 - cl} L ${x1} ${y2} L ${x1 + cl} ${y2}`;
        const br = `M ${x2 - cl} ${y2} L ${x2} ${y2} L ${x2} ${y2 - cl}`;

        return (
          <g key={idx}>
            {/* Corner Brackets */}
            <path d={`${tl} ${tr} ${bl} ${br}`} fill="none" stroke={boxColor} strokeWidth={strokeW} strokeLinecap="square" filter="url(#glow)" />

            {/* Minimal semi-transparent full box to show face region */}
            <rect x={x1} y={y1} width={x2-x1} height={y2-y1} fill={boxColor} opacity="0.05" />

            {/* Label Background */}
            <rect
              x={label.x}
              y={label.y}
              width={label.width}
              height={label.height}
              fill={boxColor}
              opacity="0.9"
            />

            {/* Label Text */}
            <text
              x={label.x + label.padding}
              y={label.y + label.height * 0.68}
              fill="#ffffff"
              fontSize={fontSize}
              fontFamily='ui-monospace, SFMono-Regular, "Roboto Mono", monospace'
              fontWeight="600"
              letterSpacing="0.05em"
            >
              {label.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
