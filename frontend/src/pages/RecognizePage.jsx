import React, { useEffect, useState } from 'react';
import { Shield, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import UploadZone from '../components/UploadZone.jsx';
import StatusBanner from '../components/StatusBanner.jsx';
import BoundingBoxOverlay from '../components/BoundingBoxOverlay.jsx';
import { BiometricRecoveryPanel, RecognitionProgress } from '../components/BiometricFeedback.jsx';
import { recognizeFaces } from '../api.js';

export default function RecognizePage() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [imageDims, setImageDims] = useState({ w: 0, h: 0 });
  const [banner, setBanner] = useState(null);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileSelect = (selected) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    setResults([]);
    setBanner(null);
    setFailure('');
  };

  const clearSelection = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setResults([]);
    setFailure('');
  };

  const runRecognition = async () => {
    if (!file) {
      setBanner({ type: 'error', message: 'Please upload an image to recognize.' });
      return;
    }

    setLoading(true);
    setBanner(null);
    setFailure('');
    setResults([]);
    try {
      const { data, imageDims: coordinateSpace } = await recognizeFaces(file, 0.4);
      const faces = data.predictions;
      setImageDims(coordinateSpace);
      setResults(faces);
      if (faces.length === 0) {
        setFailure('No face detected in the image.');
      }
    } catch (err) {
      setFailure(err.message || 'Recognition failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    runRecognition();
  };

  return (
    <div className="max-w-6xl space-y-lg">
      <div className="border-b border-border-subtle pb-md">
        <h1 className="text-headline-lg text-on-surface">Image verification</h1>
        <p className="mt-xs text-body-md text-on-surface-variant">
          Upload an authorized image to generate match candidates for human review.
        </p>
        <p className="text-caption text-on-surface-muted mt-xs">The image is prepared in your browser, processed transiently, and not stored. A match is decision support—not proof of identity.</p>
      </div>

      <div className="grid gap-lg lg:grid-cols-3">
        {/* Left: upload + controls */}
        <div className="lg:col-span-2 space-y-lg">
          {banner && (
            <StatusBanner type={banner.type} message={banner.message} onDismiss={() => setBanner(null)} />
          )}
          {failure && <BiometricRecoveryPanel message={failure} onRetry={runRecognition} onReset={clearSelection} />}

          <h2 className="text-label-md uppercase tracking-wider text-on-surface-muted">Step 1 · Choose an authorized image</h2>
          <div className="flat-card p-sm bg-surface-base">
            <UploadZone
              file={file}
              previewUrl={previewUrl}
              onFileSelect={handleFileSelect}
              onClear={clearSelection}
              onError={(message) => setBanner({ type: 'error', message })}
              onImageLoad={setImageDims}
              overlay={<BoundingBoxOverlay faces={results} imageDims={imageDims} />}
            />
          </div>

          <h2 className="text-label-md uppercase tracking-wider text-on-surface-muted">Step 2 · Run verification</h2>
          <form onSubmit={handleSubmit} className="flat-card p-lg space-y-lg" aria-busy={loading}>
            <div className="rounded-md border border-status-warning-border bg-status-warning-bg p-md text-body-sm"><p className="font-semibold text-on-surface">Human review required</p><p className="mt-xs text-on-surface-variant">Confirm the person and operational context through an approved secondary method before taking a consequential action. Use the manual verification process when biometric verification is unavailable or inappropriate.</p></div>
            <p className="text-body-sm text-on-surface-muted">The match threshold is controlled by the server's calibrated security policy and cannot be lowered here.</p>

            <button
              type="submit"
              disabled={loading || !file}
              className="w-full btn-primary py-sm px-md rounded-lg flex items-center justify-center gap-sm text-body-md h-[44px]"
            >
              {loading ? <Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Shield className="w-5 h-5" aria-hidden="true" />}
              {loading ? 'Analyzing face…' : file ? 'Identify faces' : 'Choose an image first'}
            </button>
          </form>
        </div>

        {/* Right: results panel */}
        <div className="space-y-sm">
          <h2 className="text-label-md text-on-surface-muted uppercase tracking-wider mb-xs">Step 3 · Review results</h2>
          <div className="flat-card p-md min-h-[300px]" aria-live="polite" aria-busy={loading}>
            {loading ? <RecognitionProgress /> : results.length === 0 ? (
              <div className="flex h-full items-center justify-center text-center">
                <p className="text-body-sm text-on-surface-muted">
                  Choose an image and run verification. Each detected face appears here with its similarity score.
                </p>
              </div>
            ) : (
              <ul className="space-y-sm">
                {results.map((face, idx) => (
                  <li
                    key={idx}
                    className="flex items-center justify-between gap-sm rounded-lg border border-border-subtle bg-surface-base px-md py-sm hover:border-primary transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-body-sm font-medium text-on-surface truncate">
                        {face.matched ? face.name || 'Potential match' : 'No identity match'}
                      </p>
                      {typeof face.similarity === 'number' && (
                        <p className="text-caption text-on-surface-muted font-mono">
                          Similarity score {(face.similarity * 100).toFixed(1)}% · judged against the server-set acceptance threshold · not a probability
                        </p>
                      )}
                    </div>
                    {face.matched ? (
                      <span className="shrink-0 inline-flex items-center gap-xs text-caption font-semibold text-status-success">
                        <CheckCircle2 className="w-5 h-5" aria-hidden="true" />Review required
                      </span>
                    ) : (
                      <span className="shrink-0 inline-flex items-center gap-xs text-caption font-semibold text-status-error">
                        <XCircle className="w-5 h-5" aria-hidden="true" />No match
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
