// Runs the unmodified frontend build against local synthetic responses.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../frontend/dist');
const filled = process.argv.includes('--filled');
const shell = process.argv.includes('--phase2');
const phaseThree = process.argv.includes('--phase3');
const phaseOne = shell || phaseThree || process.argv.includes('--phase1');
const foundations = process.argv.includes('--foundations');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'iridai-capture-'));
const roles = new Set(['owner', 'org_admin', 'department_admin', 'teacher', 'super_admin', 'student', 'log_viewer', 'external_user']);
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const organizationId = 'audit-institution';
const membershipFor = role => ({ role, organizationId, organizationName: 'Audit University',
  memberId: 'audit-member', securityEnabled: true, attendanceEnabled: true,
  assessmentsEnabled: true, obeEnabled: true, timetableEnabled: true });
const collections = ['notifications', 'departments', 'teachers', 'rooms', 'courses', 'sections', 'semesters', 'offerings',
  'timetable', 'entries', 'inbox', 'sent', 'requests', 'organizations', 'enrollments', 'people', 'cameras',
  'identities', 'incidents', 'sessions', 'batches', 'assignments', 'items', 'records', 'logs', 'rows', 'students',
  'programs', 'programVersions', 'courseSpecifications', 'accreditationReferences', 'evaluationCases', 'evaluationSources', 'evaluationRuns'];
const empty = Object.fromEntries(collections.map(key => [key, []]));
const data = { ...empty, data: [], total: 0, totalEnrolled: 0, filteredCount: 0, count: 0, known: 0, unknown: 0 };
const attempts = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const role = (req.headers.cookie || '').match(/(?:^|; )auditRole=([a-z_]+)/)?.[1];
  const signedIn = roles.has(role);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:");
  if (pathname.startsWith('/api/')) {
    attempts.push({ path: pathname, method: req.method });
    const user = { id: 'audit-user', email: 'operator@example.invalid', name: 'Audit operator',
      emailVerified: true, twoFactorEnabled: true, role: role === 'super_admin' ? 'super_admin' : 'user' };
    const memberships = ['super_admin', 'external_user'].includes(role) ? [] : [membershipFor(role)];
    let body = data;
    if (pathname.endsWith('/get-session')) body = signedIn ? { user, session: { id: 'audit-session', userId: user.id, expiresAt: '2030-01-01T00:00:00Z' } } : null;
    else if (pathname === '/api/management/context') body = { user, memberships, allMemberships: memberships, activeOrganizationId: organizationId, externalTimetable: { enabled: role === 'external_user' } };
    else if (pathname === '/api/auth/token') body = { token: 'fixture.' + Buffer.from('{"exp":1893456000}').toString('base64url') + '.fixture' };
    else if (pathname.endsWith('/academic/catalog')) body = { ...data, catalog: data };
    else if (pathname.endsWith('/academics/obe/governance')) body = { ...data, role };
    else if (filled && pathname === '/api/management/teacher/schedule') body = { ...data, timetable: [
      { id: 'audit-class', offeringId: 'audit-offering', courseCode: 'AUD101', courseTitle: 'Sample course',
        department: 'Audit department', semester: '1', sectionCode: 'A', dayOfWeek: 1,
        startTime: '09:00', endTime: '10:00', roomCode: 'R01', roomName: 'Sample room' },
    ] };
    else if (filled && pathname === '/api/logs') body = { items: [
      { id: 'audit-event', timestamp: '2026-11-28T09:00:00+05:00', camera: 'Audit camera', status: 'unknown' },
    ], total: 1 };
    else if (pathname === '/api/logs') body = url.searchParams.get('paginated') === 'true' ? { items: [], total: 0 } : [];
    else if (pathname.endsWith('/announcements')) body = { ...data, audienceRole: ['org_admin', 'department_admin', 'teacher'].includes(role) ? role : null };
    else if (pathname.endsWith('/recognition') || pathname.endsWith('/stats')) body = { total: 0, known: 0, unknown: 0 };
    else if (pathname === '/api/cameras' || pathname === '/api/entities' || pathname === '/api/identities') body = [];
    if (req.method !== 'GET' && !pathname.endsWith('/get-session')) { res.statusCode = 405; body = {}; }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
    return;
  }
  let file = path.resolve(root, '.' + decodeURIComponent(pathname));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
  res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
    '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' })[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

async function main() {
  assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Build the frontend first.');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking',
      '--disable-component-update', '--disable-sync', '--remote-debugging-port=0',
      '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    for (let n = 0; !fs.existsSync(portFile) && n < 100; n++) await pause(100);
    let port = 0;
    for (let n = 0; !port && n < 50; n++) { try { port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]); } catch { await pause(100); } }
    const page = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' })).json();
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let seq = 0;
    let events = [];
    const pending = new Map();
    const requests = new Map();
    const localPath = url => { try { const u = new URL(url); return u.origin === base ? u.pathname : '(non-local resource)'; } catch { return '(resource)'; } };
    socket.addEventListener('message', ({ data: msg }) => {
      const event = JSON.parse(msg);
      const { id, method, params } = event;
      if (pending.has(id)) {
        const entry = pending.get(id); pending.delete(id);
        if (event.error) entry.reject(Error(event.error.message)); else entry.resolve(event.result);
      }
      if (method === 'Runtime.exceptionThrown') events.push('JavaScript exception: ' + (params.exceptionDetails.exception?.className || params.exceptionDetails.text));
      if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
        const args = params.args.map(item => item.value).filter(item => typeof item === 'string');
        const message = args.find(item => /React Router Future Flag Warning/.test(item));
        const flag = message?.match(/v7_\w+/)?.[0];
        events.push(flag ? 'React Router future flag warning: ' + flag : 'Console ' + params.type);
      }
      if (method === 'Network.requestWillBeSent') requests.set(params.requestId, localPath(params.request.url));
      if (method === 'Network.responseReceived' && params.response.status >= 400) events.push('HTTP ' + params.response.status + ' ' + localPath(params.response.url));
      if (method === 'Network.loadingFailed' && !params.canceled) events.push('Request failed: ' + (requests.get(params.requestId) || '(unknown)') + ' ' + params.errorText);
      if (method === 'Log.entryAdded' && ['warning', 'error'].includes(params.entry.level)) events.push('Browser log ' + params.entry.level + ' (' + params.entry.source + ')' + (phaseThree ? ': ' + String(params.entry.text).slice(0, 220) : ''));
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq; pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async expression => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
    for (const domain of ['Page', 'Runtime', 'Network', 'Log']) await call(domain + '.enable');
    if (foundations) {
      await require('./verify-foundations.cjs')({ call, evaluate, base, pause, readConsole: () => [...new Set(events)] });
      return;
    }
    const groups = [
      ['visitor', ['/', '/login', '/signup', '/two-factor', '/forgot-password', '/reset-password', '/verify-email', '/accept-invitation', '/missing-route']],
      ['org_admin', ['/welcome', '/tasks', '/dashboard', '/incidents', '/logs', '/live', '/recognize', '/enroll', '/bulk-enroll',
        '/administration', '/semester-scheduling', '/gradebook', '/obe', '/attendance-reports', '/announcements', '/attendance', '/reports', '/timetable', '/entities', '/account-security']],
      ['teacher', ['/teaching', '/welcome']],
      ...['owner', 'department_admin', 'super_admin', 'student', 'log_viewer', 'external_user'].map(role => [role, ['/welcome']]),
    ];
    const tablet = new Set(['/dashboard', '/signup', '/incidents', '/logs', '/live', '/recognize', '/enroll', '/bulk-enroll',
      '/administration', '/semester-scheduling', '/teaching', '/gradebook', '/obe', '/attendance-reports', '/attendance', '/timetable', '/entities']);
    const dark = new Set(['/', '/login', '/welcome', '/teaching', '/live', '/gradebook', '/obe', '/timetable', '/administration']);
    const idle = new Set(['/', '/login', '/signup', '/two-factor', '/forgot-password', '/reset-password', '/verify-email',
      '/accept-invitation', '/missing-route', '/recognize', '/live', '/enroll', '/bulk-enroll', '/account-security']);
    const only = new Set(process.argv.slice(2).filter(arg => !arg.startsWith('--')));
    const evidencePath = path.join(__dirname, phaseThree ? 'phase3-page-evidence.json' : shell ? 'phase2-shell-evidence.json' : phaseOne ? 'phase1-route-evidence.json' : 'baseline-evidence.json');
    const evidence = only.size && fs.existsSync(evidencePath) ? JSON.parse(fs.readFileSync(evidencePath, 'utf8')).filter(item => !only.has(item.slug) || Boolean(item.filled) !== filled) : [];
    for (const [role, routes] of groups) {
      await call('Network.setCookie', { name: 'auditRole', value: role, url: base });
      for (const route of routes) {
        const slug = route === '/' ? 'home' : route === '/welcome' && role !== 'org_admin' ? 'shell-' + role.replaceAll('_', '-') : route.slice(1);
        if (only.size && !only.has(slug)) continue;
        const sizes = phaseOne ? [320, 360, 768, 1280, 1536] : [320, 360, ...(tablet.has(route) ? [768] : []), 1280];
        for (const theme of (phaseOne || dark.has(route) ? ['light', 'dark'] : ['light'])) {
          for (const width of sizes) {
            if (!phaseOne && theme === 'dark' && width !== 1280) continue;
            events = []; attempts.length = 0; requests.clear();
            const themeScript = await call('Page.addScriptToEvaluateOnNewDocument', { source:
              'try{sessionStorage.clear();localStorage.setItem("irid-theme",' + JSON.stringify(theme) + ')}catch{};document.addEventListener("DOMContentLoaded",()=>{document.documentElement.dataset.theme=' + JSON.stringify(theme) + '})' });
            await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
            const query = route === '/reset-password' ? '?token=synthetic' : route === '/accept-invitation' ? '?id=synthetic' : '';
            const enterThroughShell = role !== 'visitor' && route !== '/welcome';
            const loaded = await call('Page.navigate', { url: base + (enterThroughShell ? '/welcome' : route + query) });
            if (loaded.errorText) throw Error(route + ' ' + loaded.errorText);
            if (enterThroughShell) {
              let shellReady = false;
              for (let n = 0; n < 60 && !shellReady; n++) {
                shellReady = await evaluate("document.readyState==='complete' && location.pathname==='/welcome' && Boolean(document.querySelector('main h1'))");
                if (!shellReady) await pause(90);
              }
              assert.ok(shellReady, 'Signed-in shell not ready for ' + role);
              await evaluate('history.pushState({idx:1},"",' + JSON.stringify(route + query) + ');dispatchEvent(new PopStateEvent("popstate",{state:history.state}));true');
            }
            let item;
            for (let n = 0; n < 35; n++) {
              item = await evaluate(`(()=>{const m=document.querySelector('main');return {route:location.pathname,ready:document.readyState==='complete',title:m?.querySelector('h1')?.textContent.trim(),hasContent:!!m?.innerText.trim()}})()`);
              if (item?.ready && item.title && (route === '/welcome' || !item.title.startsWith('Welcome,')) && (item.route === route || route === '/missing-route' && item.route === '/')) break;
              await pause(90);
            }
            await pause(route === '/logs' ? 1500 : 160);
            if (phaseOne) await call('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true });
            let out = await evaluate(`(()=>{const m=document.querySelector('main');const s=getComputedStyle(document.documentElement);return {route:location.pathname,title:m?.querySelector('h1')?.textContent.trim()||'',headings:m?.querySelectorAll('h1').length||0,theme:document.documentElement.dataset.theme,overflow:document.documentElement.scrollWidth-${phaseOne ? 'document.documentElement.clientWidth' : 'innerWidth'},tableCount:m?.querySelectorAll('table').length||0,visibleText:m?.innerText.split('\\n').filter(Boolean).slice(0,11)||[],colors:['--on-surface','--on-surface-variant','--on-surface-muted','--bg-color','--surface-elevated','--accent-primary','--on-primary-text','--status-success','--status-error','--status-warning','--status-info'].map(k=>[k,s.getPropertyValue(k).trim()])}})()`);
            if (filled && ['/logs', '/teaching'].includes(route)) {
              const marker = route === '/logs' ? 'Audit camera' : 'Sample course';
              assert.ok(await evaluate('document.querySelector("main")?.innerText.includes(' + JSON.stringify(marker) + ')'), route + ' did not render its fixture: ' + JSON.stringify(await evaluate('document.querySelector("main")?.innerText.slice(0,600)')) + ' api=' + JSON.stringify(attempts));
            }
            let file;
            const matchingBefore = width === 360 && theme === 'light' || width === 768 && theme === 'light' && tablet.has(route)
              || width === 1280 && (theme === 'light' || dark.has(route));
            if (width !== 320 && (shell || !phaseOne || matchingBefore)) {
              const state = !out?.title ? 'render-failed' : filled || route === '/welcome' ? 'filled' : idle.has(route) ? 'idle' : 'sparse';
              file = path.join('screens', slug, ...(phaseThree ? ['phase3'] : []), [shell ? 'shell' : phaseOne ? 'after' : 'before', state, width, theme].join('-') + '.png');
              const capture = await call('Page.captureScreenshot', { format: 'png' });
              fs.mkdirSync(path.dirname(path.join(__dirname, file)), { recursive: true });
              fs.writeFileSync(path.join(__dirname, file), Buffer.from(capture.data, 'base64'));
            }
            // Phase 3: extra workflow states, triggered in the page itself (no network writes).
            const stateTriggers = { '/login': ['error', 'document.querySelector("main form button[type=submit]").click();true'] };
            if (phaseThree && stateTriggers[route] && file && width !== 768) {
              const [stateName, trigger] = stateTriggers[route];
              await evaluate(trigger);
              await pause(200);
              const stateFile = path.join('screens', slug, 'phase3', ['after', stateName, width, theme].join('-') + '.png');
              const stateShot = await call('Page.captureScreenshot', { format: 'png' });
              fs.writeFileSync(path.join(__dirname, stateFile), Buffer.from(stateShot.data, 'base64'));
              out = { ...out, stateFile, stateErrors: await evaluate('[...document.querySelectorAll("main [aria-invalid=true]")].map(e=>e.id+":"+(e.getAttribute("aria-describedby")||""))') };
              await call('Page.reload');
              await pause(400);
            }
            const focus = [];
            const press = async (name, keyCode) => {
              const props = { key: name, code: name, windowsVirtualKeyCode: keyCode };
              await call('Input.dispatchKeyEvent', name === 'Enter'
                ? { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...props }
                : { type: 'rawKeyDown', ...props });
              await call('Input.dispatchKeyEvent', { type: 'keyUp', ...props });
            };
            if (width === 320 || phaseOne) for (let i = 0; i < (phaseOne ? 8 : 30); i++) {
              await press('Tab', 9);
              const step = await evaluate(`(()=>{const e=document.activeElement;const s=getComputedStyle(e);return {control:(e.getAttribute('aria-label')||e.innerText||e.id||e.tagName).trim().slice(0,55),main:!!e.closest('main'),visible:s.outlineStyle!=='none'||s.boxShadow!=='none',focusVisible:e.matches(':focus-visible'),skip:e.matches('.skip-link')}})()`);
              focus.push(step);
              if (phaseOne && step.skip) await press('Enter', 13);
              if (focus.filter(step => step.main).length >= 3) break;
            }
            if (shell && width < 1024) {
              await evaluate('document.querySelector("button[aria-controls=mobile-navigation]").focus()');
              await press('Enter', 13);
              await pause(40);
              assert.ok(await evaluate('!!document.querySelector("#mobile-navigation") && document.querySelector("main").inert'), 'Drawer opens and isolates main');
              if (width === 360) {
                const drawer = await call('Page.captureScreenshot', { format: 'png' });
                fs.writeFileSync(path.join(__dirname, 'screens', slug, 'drawer-360-' + theme + '.png'), Buffer.from(drawer.data, 'base64'));
              }
              await press('Escape', 27);
              await pause(40);
              assert.ok(await evaluate('!document.querySelector("#mobile-navigation") && !document.querySelector("main").inert && document.activeElement.getAttribute("aria-controls")==="mobile-navigation"'), 'Drawer closes and restores focus');
            }
            evidence.push({ slug, route, role, width, theme, filled, file, ...out, focus, console: [...new Set(events)], api: [...new Set(attempts.map(x=>x.method+' '+x.path))] });
            fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
            await call('Page.removeScriptToEvaluateOnNewDocument', { identifier: themeScript.identifier });
          }
          console.log(slug + ' ' + theme + ' captured');
        }
      }
    }
    console.log('Evidence records: ' + evidence.length + ', screenshots: ' + evidence.filter(x=>x.file).length);
  } finally { socket?.close(); chrome.kill(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => server.close());
