# irid.ai frontend

React 18, Vite, Tailwind CSS, and the Better Auth React client power the operator interface.

## Development

```powershell
npm install
npm run dev
```

Vite proxies `/api/auth/*` to the Better Auth service on port 3005 and `/api/*` to FastAPI on port 8000. Set `VITE_AUTH_URL` or `VITE_API_URL` only when those services are hosted on different public origins.

## Image handling

Enrollment and recognition images are decoded and rewritten locally, resized to at most 1280 pixels on the longest edge, JPEG-compressed below 2.8 MB, and then base64-encoded. The backend decodes the transient JSON payload in memory. Do not add raw image persistence without a separate retention, authorization, encryption, deletion, and legal review.

## Accessibility contract

The product targets WCAG 2.2 AA. Preserve semantic controls, the skip link, visible focus, 44px primary targets, responsive reflow, reduced-motion support, field-linked errors, and complete dialog focus behavior. Validate with automated and manual keyboard/screen-reader testing.

## Build

```powershell
npm run build
```
