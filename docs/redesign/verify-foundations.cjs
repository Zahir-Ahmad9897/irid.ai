const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function verify({ call, evaluate, base, pause, readConsole }) {
  const destination = path.join(__dirname, 'screens', 'foundations');
  fs.mkdirSync(destination, { recursive: true });
  const evidence = [];
  const keys = { Tab: 9, Enter: 13, Escape: 27, End: 35, Home: 36, ArrowLeft: 37, ArrowRight: 39 };
  const key = async (name, modifiers = 0) => {
    const props = { key: name, code: name, modifiers, windowsVirtualKeyCode: keys[name] };
    await call('Input.dispatchKeyEvent', name === 'Enter'
      ? { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...props }
      : { type: 'rawKeyDown', ...props });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', ...props });
  };
  const waitFor = async expression => {
    for (let attempt = 0; attempt < 20; attempt++) {
      if (await evaluate(expression)) return;
      await pause(25);
    }
    assert.fail('Browser state did not settle: ' + expression);
  };
  const focus = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  const focused = () => evaluate('document.activeElement.textContent.trim()');
  const shot = async (filename, clip) => {
    const capture = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...clip, scale: 1 } });
    if (filename) fs.writeFileSync(path.join(destination, filename), Buffer.from(capture.data, 'base64'));
    return capture.data;
  };
  const resetScroll = () => evaluate('scrollTo(0, 0)');
  const viewport = async (width, theme) => {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const loaded = await call('Page.navigate', { url: base + '/foundation-qa/qa/foundations.html?theme=' + theme + '&width=' + width });
    assert.ok(!loaded.errorText, loaded.errorText);
    for (let attempt = 0; attempt < 50; attempt++) {
      if (await evaluate('Boolean(document.querySelector("#course-id"))')) break;
      await pause(100);
    }
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await call('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => true)', awaitPromise: true });
  };
  const showButtonStates = async () => {
    await resetScroll();
    const box = await evaluate(`(() => {
      const { x, y, width, height } = document.querySelector('#save-draft').getBoundingClientRect();
      return { x, y, width, height };
    })()`);
    const pointer = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    const clip = { x: box.x - 4, y: box.y - 4, width: box.width + 8, height: box.height + 8 };
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer });
    assert.equal(await evaluate('document.querySelector("#save-draft").matches(":hover")'), true);
    const hover = await shot(null, clip);
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...pointer });
    assert.equal(await evaluate('document.querySelector("#save-draft").matches(":active")'), true);
    const pressed = await shot(null, clip);
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...pointer });
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await evaluate(`(() => {
      for (const [label, data] of ${JSON.stringify([['Hover', hover], ['Pressed', pressed]])}) {
        const figure = document.createElement('figure');
        const caption = document.createElement('figcaption');
        caption.textContent = label;
        const image = document.createElement('img');
        image.alt = 'Save draft button';
        image.src = 'data:image/png;base64,' + data;
        figure.append(caption, image);
        document.querySelector('#action-preview').append(figure);
      }
    })()`);
  };
  const openDialog = async () => {
    await focus('#dialog-trigger');
    await key('Enter');
    await waitFor('document.querySelector("dialog").matches(":modal")');
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'), 'Close dialog');
  };

  for (const theme of ['light', 'dark']) {
    for (const width of [320, 360, 768, 1280, 1536]) {
      await viewport(width, theme);
      const record = await evaluate(`(() => {
        const css = getComputedStyle(document.documentElement);
        const field = document.querySelector('#course-id');
        const invalid = document.querySelector('input[aria-invalid=true]');
        const select = document.querySelector('select[aria-invalid=true]');
        return {
          width: innerWidth,
          theme: document.documentElement.dataset.theme,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
          skeletonDuration: getComputedStyle(document.querySelector('.ledger-skeleton')).animationDuration,
          required: field.required && field.labels[0].textContent.includes('Course code'),
          hint: document.getElementById(field.getAttribute('aria-describedby'))?.textContent,
          error: document.getElementById(invalid.getAttribute('aria-describedby'))?.textContent,
          selectError: document.getElementById(select.getAttribute('aria-describedby'))?.textContent,
          fonts: [...document.fonts].filter(font => font.status === 'loaded').map(font => font.family),
          colors: Object.fromEntries(['focus-ring','bg-color','surface-elevated','accent-primary-soft','control-border',
            'status-success','status-success-bg','status-warning','status-warning-bg','status-error','status-error-bg','status-info','status-info-bg']
            .map(key => [key, css.getPropertyValue('--' + key).trim()])),
        };
      })()`);
      assert.equal(record?.width, width);
      assert.equal(record.theme, theme);
      assert.equal(record.overflow, 0, 'specimens reflow at ' + width + ' px');
      assert.ok(record.reducedMotion && Number.parseFloat(record.skeletonDuration) < 0.01);
      assert.ok(record.required && record.hint && record.error && record.selectError);
      assert.deepEqual(record.fonts.sort(), ['IBM Plex Mono', 'Source Sans 3']);

      await key('Tab');
      assert.equal(await evaluate('document.activeElement.id'), 'toast-trigger');
      await key('Enter');
      await waitFor('document.querySelector(".ledger-notifications").innerText.includes("Draft saved")');
      await focus('.ledger-notifications button');
      await key('Enter');
      await waitFor('document.querySelector(".ledger-notifications").innerText === ""');

      await focus('#course-id');
      assert.equal(await evaluate('document.activeElement.matches(":focus-visible")'), true);
      const ring = await evaluate('getComputedStyle(document.activeElement).outlineStyle + " " + getComputedStyle(document.activeElement).outlineWidth');
      assert.equal(ring, 'solid 2px');

      await focus('[role="tab"][aria-selected=true]');
      await key('ArrowRight');
      assert.equal(await focused(), 'Notes');
      assert.equal(await evaluate('document.querySelector("[role=tab][aria-selected=true]").textContent.trim()'), 'Marks');
      await key('Enter');
      assert.equal(await evaluate('document.querySelector("[role=tabpanel]:not([hidden])").textContent.trim()'), 'No review notes have been added.');
      await key('Home');
      assert.equal(await focused(), 'Marks');
      await key('End');
      assert.equal(await focused(), 'Notes');
      await key('ArrowRight');
      assert.equal(await focused(), 'Marks');
      await key('Enter');

      await openDialog();
      await key('Tab');
      assert.equal(await focused(), 'Cancel');
      await key('Tab');
      assert.equal(await focused(), 'Finish review');
      await key('Tab');
      assert.equal(await evaluate('document.activeElement.matches("dialog *, body")'), true, 'Tab cannot focus the inert page');
      await focus('#course-id');
      assert.equal(await evaluate('document.activeElement.id === "course-id"'), false, 'background focus is blocked');

      if (width > 320) {
        const rect = await evaluate(`(() => {
          const { x, y, width, height } = document.querySelector('dialog').getBoundingClientRect();
          return { x: x + scrollX, y: y + scrollY, width, height };
        })()`);
        const dialogImage = await shot(null, rect);
        await evaluate(`(() => {
          const image = document.createElement('img');
          image.alt = 'Open Review draft dialog with Cancel and Finish review actions';
          image.src = 'data:image/png;base64,' + ${JSON.stringify(dialogImage)};
          document.querySelector('#dialog-preview').append(image);
        })()`);
      }

      await key('Escape');
      await waitFor('!document.querySelector("dialog").open');
      assert.equal(await evaluate('document.activeElement.id'), 'dialog-trigger');
      await openDialog();
      await key('Enter');
      await waitFor('!document.querySelector("dialog").open');
      assert.equal(await evaluate('document.activeElement.id'), 'dialog-trigger');

      if (width > 320) {
        if (width === 1280) {
          await showButtonStates();
          await key('Tab');
        }
        await focus('#course-id');
        await resetScroll();
        const { cssContentSize } = await call('Page.getLayoutMetrics');
        const file = width === 1280 && theme === 'light' ? 'primitive-sheet.png' : `sheet-${width}-${theme}.png`;
        await shot(file, { x: 0, y: 0, width, height: cssContentSize.height });
        record.file = file;
      }
      record.keyboard = ['toast launch and dismiss', '2px form focus', 'tab arrow skip, Home, End, wrap and Enter',
        'modal launch, focus containment, Escape, close button and focus return'];
      const logs = readConsole();
      assert.deepEqual(logs, [], 'specimen browser console and network');
      evidence.push({ ...record, logs });
      console.log(`Foundations ${width}px ${theme}: reflow, reduced motion, fonts, keyboard, console passed`);
    }
  }
  fs.writeFileSync(path.join(__dirname, 'phase1-foundation-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
};
